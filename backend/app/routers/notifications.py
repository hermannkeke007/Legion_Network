"""Notification channels CRUD, test dispatch, and delivery logs router."""

from __future__ import annotations

import json
import sqlite3

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from ..database import db_session
from ..models import NotificationChannelCreate, NotificationChannelUpdate
from ..notifier import send_channel_message
from ..settings_store import get_setting, set_setting
from ..vault import ENC_PREFIX, encrypt_field

router = APIRouter(prefix="/api/notifications", tags=["notifications"])

_SECRET_CONFIG_FIELDS = ("password", "bot_token")

DEFAULT_ESCALATION_POLICY: dict = {
    "enabled": False,
    "delay_minutes": 15,
    "channel_ids": [],
}


class EscalationPolicyUpdate(BaseModel):
    enabled: bool = False
    delay_minutes: int = Field(default=15, ge=1, le=1440)
    channel_ids: list[int] = Field(default_factory=list)


def _prepare_config_for_storage(config: dict, existing_config: dict | None = None) -> dict:
    """Encrypt sensitive fields (SMTP password, Telegram bot_token) and preserve existing secrets on blank updates."""
    out = dict(config or {})
    for field in _SECRET_CONFIG_FIELDS:
        out.pop(f"has_{field}", None)
        incoming = str(out.get(field) or "")
        if incoming.strip():
            out[field] = encrypt_field(incoming)
        elif existing_config and str(existing_config.get(field) or "").strip():
            out[field] = encrypt_field(str(existing_config[field]))
        elif field in out:
            out[field] = ""
    return out


def migrate_plaintext_channel_secrets() -> int:
    """Encrypt any legacy plaintext secrets already stored in notification_channels."""
    migrated = 0
    with db_session() as conn:
        rows = conn.execute("SELECT id, config_json FROM notification_channels").fetchall()
        for row in rows:
            try:
                cfg = json.loads(row["config_json"] or "{}")
            except Exception:
                continue
            changed = False
            for field in _SECRET_CONFIG_FIELDS:
                val = str(cfg.get(field) or "")
                if val.strip() and not val.startswith(ENC_PREFIX):
                    cfg[field] = encrypt_field(val)
                    changed = True
            if changed:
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
        raw_tok = str(cfg.get("bot_token") or "")
        if "bot_token" in cfg or d.get("channel_type") == "telegram":
            cfg["has_bot_token"] = bool(raw_tok.strip())
            cfg["bot_token"] = ""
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


@router.get("/escalation")
async def get_escalation_policy() -> dict:
    return get_setting("escalation_policy", DEFAULT_ESCALATION_POLICY)


@router.put("/escalation")
async def update_escalation_policy(payload: EscalationPolicyUpdate) -> dict:
    clean_ids = sorted({int(cid) for cid in payload.channel_ids if int(cid) > 0})
    return set_setting(
        "escalation_policy",
        {
            "enabled": bool(payload.enabled),
            "delay_minutes": int(payload.delay_minutes),
            "channel_ids": clean_ids,
        },
    )
