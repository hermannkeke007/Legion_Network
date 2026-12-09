"""NetPulse FastAPI application entrypoint with WebSocket live feed and SPA static serving."""

from __future__ import annotations

import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from .database import init_db
from .poller import poller
from .routers import auth, backups, discovery, hosts, incidents, inventory, notifications, overview, services, sla, ssh, system_backup, tools, topology
from .scheduler import scheduler
from .seed import seed_if_empty
from .syslog_server import syslog_server


class ConnectionManager:
    def __init__(self) -> None:
        self.active: set[WebSocket] = set()

    async def connect(self, ws: WebSocket) -> None:
        await ws.accept()
        self.active.add(ws)

    def disconnect(self, ws: WebSocket) -> None:
        self.active.discard(ws)

    async def broadcast(self, message: dict[str, Any]) -> None:
        dead: list[WebSocket] = []
        for ws in list(self.active):
            try:
                await ws.send_json(message)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.active.discard(ws)


ws_manager = ConnectionManager()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    try:
        notifications.migrate_plaintext_channel_secrets()
    except Exception:
        pass
    if os.environ.get("NETPULSE_DEMO_SEED") == "1":
        seed_if_empty()
    poller.set_broadcaster(ws_manager.broadcast)
    syslog_server.set_broadcaster(ws_manager.broadcast)
    if os.environ.get("NETPULSE_DISABLE_POLLER") != "1":
        poller.start()
        scheduler.start()
        try:
            await syslog_server.start(port=1514)
        except Exception:
            pass
    yield
    await scheduler.stop()
    await syslog_server.stop()
    await poller.stop()


app = FastAPI(
    title="Legion_Network Monitoring API",
    description="Legion_Network — Centreon-inspired IT & Network Supervision Platform",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


_OPERATOR_ALLOWED_WRITE_SUFFIXES = (
    "/check",
    "/acknowledge",
    "/resolve",
    "/comments",
    "/downtimes",
)


@app.middleware("http")
async def optional_auth_middleware(request: Request, call_next):
    path = request.url.path
    method = request.method.upper()
    actor_user = "local"
    actor_role = "admin"
    if (
        path.startswith("/api/")
        and path != "/api/health"
        and not path.startswith("/api/auth/")
        and auth.is_auth_enabled()
    ):
        hdr = request.headers.get("Authorization", "")
        token = hdr[7:].strip() if hdr.startswith("Bearer ") else request.query_params.get("token", "")
        ok, actor_user, actor_role = auth.verify_auth_token_with_role(token)
        if not ok:
            resp = JSONResponse(status_code=401, content={"detail": "Authentification requise"})
            resp.headers["X-Content-Type-Options"] = "nosniff"
            resp.headers["X-Frame-Options"] = "SAMEORIGIN"
            resp.headers["Referrer-Policy"] = "same-origin"
            return resp
        # RBAC enforcement for non-admin roles
        if path.startswith("/api/system/") and actor_role != "admin":
            resp = JSONResponse(
                status_code=403,
                content={"detail": "Sauvegarde et restauration réservées aux administrateurs"},
            )
            resp.headers["X-Content-Type-Options"] = "nosniff"
            return resp
        if method not in ("GET", "HEAD", "OPTIONS"):
            if actor_role == "viewer":
                resp = JSONResponse(status_code=403, content={"detail": "Accès refusé (compte en lecture seule)"})
                resp.headers["X-Content-Type-Options"] = "nosniff"
                return resp
            if actor_role == "operator":
                allowed_op = method == "POST" and (
                    path.endswith(_OPERATOR_ALLOWED_WRITE_SUFFIXES) or path == "/api/downtimes"
                )
                if not allowed_op:
                    resp = JSONResponse(
                        status_code=403,
                        content={"detail": "Action réservée aux administrateurs (rôle opérateur)"},
                    )
                    resp.headers["X-Content-Type-Options"] = "nosniff"
                    return resp

    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    response.headers.setdefault("Referrer-Policy", "same-origin")

    if (
        path.startswith("/api/")
        and method in ("POST", "PUT", "DELETE")
        and path != "/api/auth/login"
    ):
        ip = (request.client.host if request.client else "") or ""
        auth.record_audit_log(actor_user, actor_role, method, path, ip, response.status_code)
    return response


app.include_router(auth.router)
app.include_router(overview.router)
app.include_router(hosts.router)
app.include_router(services.router)
app.include_router(incidents.router)
app.include_router(sla.router)
app.include_router(notifications.router)
app.include_router(discovery.router)
app.include_router(ssh.router)
app.include_router(topology.router)
app.include_router(backups.router)
app.include_router(tools.router)
app.include_router(inventory.router)
app.include_router(system_backup.router)


@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket) -> None:
    if auth.is_auth_enabled():
        token = ws.query_params.get("token", "")
        ok, _ = auth.verify_auth_token(token)
        if not ok:
            await ws.close(code=4401)
            return
    await ws_manager.connect(ws)
    try:
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        ws_manager.disconnect(ws)
    except Exception:
        ws_manager.disconnect(ws)


# Serve built React/Vite SPA when frontend/dist exists
FRONTEND_DIST = Path(__file__).resolve().parent.parent.parent / "frontend" / "dist"
if FRONTEND_DIST.exists():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    dist_root = FRONTEND_DIST.resolve()

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str):
        if full_path:
            try:
                candidate = (dist_root / full_path).resolve()
                if candidate.is_file() and candidate.is_relative_to(dist_root):
                    return FileResponse(str(candidate))
            except Exception:
                pass
        return FileResponse(str(dist_root / "index.html"))
