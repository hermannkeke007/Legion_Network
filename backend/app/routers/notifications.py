"""Notification channels CRUD, test dispatch, and delivery logs router."""

from __future__ import annotations

import json
import sqlite3

from fastapi import APIRouter, HTTPException

from ..database import db_session
from ..models import NotificationChannelCreate, NotificationChannelUpdate
from ..notifier import send_channel_message
from ..vault import ENC_PREFIX, encrypt_field

router = APIRouter(prefix="/api/notifications", tags=["notifications"])


def _prepare_config_for_storage(config: dict, existing_config: dict | None = None) -> dict:
    """Encrypt sensitive fields (SMTP password) and preserve existing secret on blank updates."""
    out = dict(config or {})
    out.pop("has_password", None)
    incoming_pw = str(out.get("password") or "")
    if incoming_pw.strip():
        out["password"] = encrypt_field(incoming_pw)
    elif existing_config and str(existing_config.get("password") or "").strip():
        out["password"] = encrypt_field(str(existing_config["password"]))
    elif "password" in out:
        out["password"] = ""
    return out


def migrate_plaintext_channel_secrets() -> int:
    """Encrypt any legacy plaintext SMTP passwords already stored in notification_channels."""
    migrated = 0
    with db_session() as conn:
        rows = conn.execute("SELECT id, config_json FROM notification_channels").fetchall()
        for row in rows:
            try:
                cfg = json.loads(row["config_json"] or "{}")
            except Exception:
                continue
            pw = str(cfg.get("password") or "")
            if pw.strip() and not pw.startswith(ENC_PREFIX):
                cfg["password"] = encrypt_field(pw)
                conn.execute(
                    "UPDATE notification_channels SET config_json = ? WHERE id = ?",
                    (json.dumps(cfg), row["id"]),
                )
                migrated += 1
    return migrated


def _serialize_channel(row: sqlite3.Row) -> dict:
    d = dict(row)
    try:
        cfg = json.loads(d.pop("config_json", "{}") or "{}")
    except Exception:
        cfg = {}
    if isinstance(cfg, dict):
        raw_pw = str(cfg.get("password") or "")
        if "password" in cfg or d.get("channel_type") == "email":
            cfg["has_password"] = bool(raw_pw.strip())
            cfg["password"] = ""
    d["config"] = cfg
    return d


@router.get("/channels")
async def list_channels() -> list[dict]:
    with db_session() as conn:
        rows = conn.execute("SELECT * FROM notification_channels ORDER BY id DESC").fetchall()
    return [_serialize_channel(r) for r in rows]


@router.post("/channels", status_code=201)
async def create_channel(payload: NotificationChannelCreate) -> dict:
    stored_cfg = _prepare_config_for_storage(payload.config)
    try:
        with db_session() as conn:
            cur = conn.execute(
                """
                INSERT INTO notification_channels (
                    name, channel_type, enabled, config_json,
                    notify_on_warning, notify_on_critical, notify_on_recovery
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    payload.name.strip(),
                    payload.channel_type,
                    1 if payload.enabled else 0,
                    json.dumps(stored_cfg),
                    1 if payload.notify_on_warning else 0,
                    1 if payload.notify_on_critical else 0,
                    1 if payload.notify_on_recovery else 0,
                ),
            )
            row = conn.execute(
                "SELECT * FROM notification_channels WHERE id = ?", (cur.lastrowid,)
            ).fetchone()
    except sqlite3.IntegrityError:
        raise HTTPException(status_code=409, detail=f"Channel '{payload.name}' already exists")
    return _serialize_channel(row)


@router.put("/channels/{channel_id}")
async def update_channel(channel_id: int, payload: NotificationChannelUpdate) -> dict:
    data = payload.model_dump(exclude_unset=True)
    if not data:
        raise HTTPException(status_code=400, detail="No fields provided")
    with db_session() as conn:
        existing = conn.execute(
            "SELECT id, config_json FROM notification_channels WHERE id = ?", (channel_id,)
        ).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Channel not found")
        try:
            existing_cfg = json.loads(existing["config_json"] or "{}")
        except Exception:
            existing_cfg = {}
        cols = []
        vals = []
        for k, v in data.items():
            if k == "config":
                cols.append("config_json = ?")
                vals.append(json.dumps(_prepare_config_for_storage(v, existing_cfg)))
            elif k in ("enabled", "notify_on_warning", "notify_on_critical", "notify_on_recovery"):
                cols.append(f"{k} = ?")
                vals.append(1 if v else 0)
            else:
                cols.append(f"{k} = ?")
                vals.append(v)
        vals.append(channel_id)
        conn.execute(f"UPDATE notification_channels SET {', '.join(cols)} WHERE id = ?", vals)
        row = conn.execute("SELECT * FROM notification_channels WHERE id = ?", (channel_id,)).fetchone()
    return _serialize_channel(row)


@router.delete("/channels/{channel_id}")
async def delete_channel(channel_id: int) -> dict:
    with db_session() as conn:
        cur = conn.execute("DELETE FROM notification_channels WHERE id = ?", (channel_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Channel not found")
    return {"deleted": True, "channel_id": channel_id}


@router.post("/channels/{channel_id}/test")
async def test_channel(channel_id: int) -> dict:
    with db_session() as conn:
        row = conn.execute("SELECT * FROM notification_channels WHERE id = ?", (channel_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Channel not found")
    ok, err = await send_channel_message(
        dict(row),
        host_name="legion-network-poller",
        service_name="Test-Notification",
        severity="INFO",
        message="Test notification triggered from Legion_Network Monitoring Console.",
    )
    return {"success": ok, "error": err}


@router.get("/logs")
async def list_notification_logs(limit: int = 80) -> list[dict]:
    with db_session() as conn:
        rows = conn.execute(
            "SELECT * FROM notification_logs ORDER BY sent_at DESC, id DESC LIMIT ?",
            (min(limit, 300),),
        ).fetchall()
    return [dict(r) for r in rows]
