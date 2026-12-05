"""Notification channels CRUD, test dispatch, and delivery logs router."""

from __future__ import annotations

import json
import sqlite3

from fastapi import APIRouter, HTTPException

from ..database import db_session
from ..models import NotificationChannelCreate, NotificationChannelUpdate
from ..notifier import send_channel_message

router = APIRouter(prefix="/api/notifications", tags=["notifications"])


def _serialize_channel(row: sqlite3.Row) -> dict:
    d = dict(row)
    try:
        d["config"] = json.loads(d.pop("config_json", "{}") or "{}")
    except Exception:
        d["config"] = {}
    return d


@router.get("/channels")
async def list_channels() -> list[dict]:
    with db_session() as conn:
        rows = conn.execute("SELECT * FROM notification_channels ORDER BY id DESC").fetchall()
    return [_serialize_channel(r) for r in rows]


@router.post("/channels", status_code=201)
async def create_channel(payload: NotificationChannelCreate) -> dict:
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
                    json.dumps(payload.config),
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
        existing = conn.execute("SELECT id FROM notification_channels WHERE id = ?", (channel_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Channel not found")
        cols = []
        vals = []
        for k, v in data.items():
            if k == "config":
                cols.append("config_json = ?")
                vals.append(json.dumps(v))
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
    ch = _serialize_channel(row)
    ok, err = await send_channel_message(
        ch,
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
