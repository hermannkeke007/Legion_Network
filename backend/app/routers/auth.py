"""Optional zero-dependency Login/Password authentication (PBKDF2 + HMAC-SHA256 bearer tokens)."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import sqlite3
import time
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from ..database import db_session
from ..settings_store import get_setting, set_setting

router = APIRouter(prefix="/api/auth", tags=["auth"])

AUTH_SETTING_KEY = "auth_config"
TOKEN_TTL_SEC = 7 * 86400  # 7 days
LOGIN_MAX_FAILURES = 5
LOGIN_WINDOW_SEC = 60.0
_LOGIN_FAILURES: dict[str, list[float]] = {}


def _client_ip(request: Request) -> str:
    return (request.client.host if request.client else "unknown") or "unknown"


def _check_login_rate_limit(ip: str) -> None:
    now = time.monotonic()
    recent = [ts for ts in _LOGIN_FAILURES.get(ip, []) if now - ts < LOGIN_WINDOW_SEC]
    if recent:
        _LOGIN_FAILURES[ip] = recent
    else:
        _LOGIN_FAILURES.pop(ip, None)
    if len(recent) >= LOGIN_MAX_FAILURES:
        raise HTTPException(
            status_code=429,
            detail="Trop de tentatives de connexion échouées. Réessaie dans 60 secondes.",
        )


def _record_login_failure(ip: str) -> None:
    now = time.monotonic()
    recent = [ts for ts in _LOGIN_FAILURES.get(ip, []) if now - ts < LOGIN_WINDOW_SEC]
    recent.append(now)
    _LOGIN_FAILURES[ip] = recent


def _clear_login_failures(ip: str) -> None:
    _LOGIN_FAILURES.pop(ip, None)


def _get_auth_cfg() -> dict[str, Any]:
    return get_setting(
        AUTH_SETTING_KEY,
        {
            "enabled": False,
            "username": "admin",
            "password_hash": "",
            "salt": "",
            "signing_secret": "",
        },
    )


def _hash_password(password: str, salt_hex: str) -> str:
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt_hex), 120_000)
    return dk.hex()


def _sign_token(username: str, secret_hex: str, role: str = "admin") -> str:
    exp = int(time.time()) + TOKEN_TTL_SEC
    payload = base64.urlsafe_b64encode(
        json.dumps({"u": username, "r": role, "exp": exp}, separators=(",", ":")).encode("utf-8")
    ).decode("ascii")
    sig = hmac.new(bytes.fromhex(secret_hex), payload.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{payload}.{sig}"


def verify_auth_token_with_role(token: str) -> tuple[bool, str, str]:
    cfg = _get_auth_cfg()
    if not cfg.get("enabled"):
        return True, cfg.get("username") or "admin", "admin"
    secret_hex = str(cfg.get("signing_secret") or "")
    if not token or "." not in token or not secret_hex:
        return False, "", ""
    payload, sig = token.rsplit(".", 1)
    expected = hmac.new(bytes.fromhex(secret_hex), payload.encode("ascii"), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(sig, expected):
        return False, "", ""
    try:
        data = json.loads(base64.urlsafe_b64decode(payload.encode("ascii")).decode("utf-8"))
        if int(data.get("exp", 0)) < int(time.time()):
            return False, "", ""
        return True, str(data.get("u") or ""), str(data.get("r") or "admin")
    except Exception:
        return False, "", ""


def verify_auth_token(token: str) -> tuple[bool, str]:
    ok, user, _role = verify_auth_token_with_role(token)
    return ok, user


def record_audit_log(
    username: str,
    role: str,
    action: str,
    target: str,
    ip_address: str,
    status_code: int,
    details: str = "",
) -> None:
    try:
        with db_session() as conn:
            conn.execute(
                """
                INSERT INTO audit_logs (username, role, action, target, ip_address, status_code, details)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (username or "anonymous", role or "admin", action, target[:240], ip_address[:64], int(status_code), details[:300]),
            )
    except Exception:
        pass


def is_auth_enabled() -> bool:
    return bool(_get_auth_cfg().get("enabled"))


class AuthSetupRequest(BaseModel):
    username: str = Field(..., min_length=2, max_length=60)
    password: str = Field(..., min_length=4, max_length=128)


class AuthLoginRequest(BaseModel):
    username: str = Field(..., min_length=1, max_length=60)
    password: str = Field(..., min_length=1, max_length=128)


class AuthDisableRequest(BaseModel):
    password: str = Field(..., min_length=1, max_length=128)


@router.get("/status")
async def auth_status(request: Request) -> dict[str, Any]:
    cfg = _get_auth_cfg()
    enabled = bool(cfg.get("enabled"))
    if not enabled:
        return {"enabled": False, "authenticated": True, "username": cfg.get("username") or "admin", "role": "admin"}
    auth_hdr = request.headers.get("Authorization", "")
    token = auth_hdr[7:].strip() if auth_hdr.startswith("Bearer ") else ""
    ok, user, role = verify_auth_token_with_role(token)
    return {"enabled": True, "authenticated": ok, "username": user if ok else "", "role": role if ok else ""}


@router.post("/setup")
async def setup_auth(payload: AuthSetupRequest, request: Request) -> dict[str, Any]:
    cfg = _get_auth_cfg()
    # If auth is already enabled, require valid admin bearer token before changing credentials
    if cfg.get("enabled"):
        auth_hdr = request.headers.get("Authorization", "")
        token = auth_hdr[7:].strip() if auth_hdr.startswith("Bearer ") else ""
        ok, _, role = verify_auth_token_with_role(token)
        if not ok:
            raise HTTPException(status_code=401, detail="Authentification requise")
        if role != "admin":
            raise HTTPException(status_code=403, detail="Rôle administrateur requis")

    salt = secrets.token_hex(16)
    signing_secret = secrets.token_hex(32)
    pw_hash = _hash_password(payload.password, salt)
    user = payload.username.strip()
    set_setting(
        AUTH_SETTING_KEY,
        {
            "enabled": True,
            "username": user,
            "password_hash": pw_hash,
            "salt": salt,
            "signing_secret": signing_secret,
        },
    )
    with db_session() as conn:
        conn.execute(
            """
            INSERT INTO users (username, password_hash, salt, role, enabled)
            VALUES (?, ?, ?, 'admin', 1)
            ON CONFLICT(username) DO UPDATE SET
                password_hash = excluded.password_hash,
                salt = excluded.salt,
                role = 'admin',
                enabled = 1
            """,
            (user, pw_hash, salt),
        )
    token = _sign_token(user, signing_secret, role="admin")
    return {"enabled": True, "authenticated": True, "username": user, "role": "admin", "token": token}


@router.post("/login")
async def login_auth(payload: AuthLoginRequest, request: Request) -> dict[str, Any]:
    cfg = _get_auth_cfg()
    if not cfg.get("enabled"):
        return {
            "enabled": False,
            "authenticated": True,
            "username": cfg.get("username") or "admin",
            "role": "admin",
            "token": "",
        }

    ip = _client_ip(request)
    _check_login_rate_limit(ip)

    uname = payload.username.strip()
    matched_user = ""
    matched_role = "admin"

    # 1. Check multi-user RBAC table first
    with db_session() as conn:
        u_row = conn.execute(
            "SELECT username, password_hash, salt, role, enabled FROM users WHERE username = ?",
            (uname,),
        ).fetchone()
    if u_row and u_row["enabled"]:
        if hmac.compare_digest(_hash_password(payload.password, str(u_row["salt"])), str(u_row["password_hash"])):
            matched_user = str(u_row["username"])
            matched_role = str(u_row["role"] or "viewer")

    # 2. Fallback to primary auth_config admin
    if not matched_user:
        expected_user = str(cfg.get("username") or "")
        expected_hash = str(cfg.get("password_hash") or "")
        salt = str(cfg.get("salt") or "")
        user_ok = hmac.compare_digest(uname, expected_user)
        pw_ok = bool(salt) and hmac.compare_digest(_hash_password(payload.password, salt), expected_hash)
        if user_ok and pw_ok:
            matched_user = expected_user
            matched_role = "admin"

    if not matched_user:
        _record_login_failure(ip)
        record_audit_log(uname, "anonymous", "LOGIN_FAILED", "/api/auth/login", ip, 401)
        raise HTTPException(status_code=401, detail="Identifiant ou mot de passe incorrect")

    _clear_login_failures(ip)
    token = _sign_token(matched_user, str(cfg["signing_secret"]), role=matched_role)
    record_audit_log(matched_user, matched_role, "LOGIN_SUCCESS", "/api/auth/login", ip, 200)
    return {
        "enabled": True,
        "authenticated": True,
        "username": matched_user,
        "role": matched_role,
        "token": token,
    }


@router.post("/disable")
async def disable_auth(payload: AuthDisableRequest, request: Request) -> dict[str, Any]:
    cfg = _get_auth_cfg()
    if not cfg.get("enabled"):
        return {"enabled": False, "authenticated": True}
    auth_hdr = request.headers.get("Authorization", "")
    token = auth_hdr[7:].strip() if auth_hdr.startswith("Bearer ") else ""
    ok, _, role = verify_auth_token_with_role(token)
    if not ok:
        raise HTTPException(status_code=401, detail="Authentification requise")
    if role != "admin":
        raise HTTPException(status_code=403, detail="Rôle administrateur requis")
    if not hmac.compare_digest(_hash_password(payload.password, str(cfg.get("salt") or "")), str(cfg.get("password_hash") or "")):
        raise HTTPException(status_code=401, detail="Mot de passe incorrect")
    set_setting(AUTH_SETTING_KEY, {**cfg, "enabled": False})
    return {"enabled": False, "authenticated": True}


# ---------- Multi-User RBAC & Audit Log Endpoints ----------


class UserCreateRequest(BaseModel):
    username: str = Field(..., min_length=2, max_length=60)
    password: str = Field(..., min_length=4, max_length=128)
    role: Literal["admin", "operator", "viewer"] = "operator"


def _require_admin_request(request: Request) -> None:
    if not is_auth_enabled():
        return
    auth_hdr = request.headers.get("Authorization", "")
    token = auth_hdr[7:].strip() if auth_hdr.startswith("Bearer ") else ""
    ok, _, role = verify_auth_token_with_role(token)
    if not ok:
        raise HTTPException(status_code=401, detail="Authentification requise")
    if role != "admin":
        raise HTTPException(status_code=403, detail="Rôle administrateur requis")


@router.get("/users")
async def list_users(request: Request) -> list[dict[str, Any]]:
    _require_admin_request(request)
    with db_session() as conn:
        rows = conn.execute(
            "SELECT id, username, role, enabled, created_at FROM users ORDER BY id ASC"
        ).fetchall()
    return [dict(r) for r in rows]


@router.post("/users", status_code=201)
async def create_user(payload: UserCreateRequest, request: Request) -> dict[str, Any]:
    _require_admin_request(request)
    uname = payload.username.strip()
    salt = secrets.token_hex(16)
    pw_hash = _hash_password(payload.password, salt)
    try:
        with db_session() as conn:
            cur = conn.execute(
                "INSERT INTO users (username, password_hash, salt, role, enabled) VALUES (?, ?, ?, ?, 1)",
                (uname, pw_hash, salt, payload.role),
            )
            row = conn.execute(
                "SELECT id, username, role, enabled, created_at FROM users WHERE id = ?",
                (cur.lastrowid,),
            ).fetchone()
    except sqlite3.IntegrityError:
        raise HTTPException(status_code=409, detail=f"L'utilisateur '{uname}' existe déjà")
    return dict(row)


@router.delete("/users/{user_id}")
async def delete_user(user_id: int, request: Request) -> dict[str, Any]:
    _require_admin_request(request)
    with db_session() as conn:
        cur = conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Utilisateur introuvable")
    return {"deleted": True, "user_id": user_id}


@router.get("/audit-logs")
async def list_audit_logs(
    request: Request,
    search: str = "",
    limit: int = 120,
) -> list[dict[str, Any]]:
    _require_admin_request(request)
    with db_session() as conn:
        if search.strip():
            pat = f"%{search.strip().lower()}%"
            rows = conn.execute(
                """
                SELECT * FROM audit_logs
                WHERE LOWER(username) LIKE ? OR LOWER(action) LIKE ? OR LOWER(target) LIKE ?
                ORDER BY id DESC LIMIT ?
                """,
                (pat, pat, pat, min(limit, 500)),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?",
                (min(limit, 500),),
            ).fetchall()
    return [dict(r) for r in rows]
