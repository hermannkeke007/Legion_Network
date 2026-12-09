"""Incidents, Comments, and Scheduled Downtimes router."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from ..database import db_session
from ..models import AcknowledgeRequest, CommentCreate, DowntimeCreate
from ..poller import poller, utc_now_str

router = APIRouter(prefix="/api", tags=["incidents"])


@router.get("/incidents")
async def list_incidents(status: Optional[str] = None, limit: int = 100) -> list[dict]:
    with db_session() as conn:
        query = """
            SELECT i.*, h.name AS host_name, h.address AS host_address, h.host_group,
                   s.name AS service_name, s.check_type
            FROM incidents i
            JOIN hosts h ON h.id = i.host_id
            LEFT JOIN services s ON s.id = i.service_id
            WHERE 1=1
        """
        params: list = []
        if status and status.upper() != "ALL":
            query += " AND i.status = ?"
            params.append(status.upper())
        query += " ORDER BY CASE WHEN i.status = 'OPEN' THEN 0 WHEN i.status = 'ACKNOWLEDGED' THEN 1 ELSE 2 END, i.started_at DESC LIMIT ?"
        params.append(min(limit, 500))
        rows = conn.execute(query, params).fetchall()
    return [dict(r) for r in rows]


@router.post("/incidents/{incident_id}/acknowledge")
async def acknowledge_incident(incident_id: int, payload: AcknowledgeRequest) -> dict:
    now_s = utc_now_str()
    with db_session() as conn:
        inc = conn.execute("SELECT * FROM incidents WHERE id = ?", (incident_id,)).fetchone()
        if not inc:
            raise HTTPException(status_code=404, detail="Incident not found")
        conn.execute(
            """
            UPDATE incidents
            SET status = 'ACKNOWLEDGED', acknowledged_at = ?, acknowledged_by = ?, ack_comment = ?
            WHERE id = ?
            """,
            (now_s, payload.author, payload.comment, incident_id),
        )
        if inc["service_id"]:
            conn.execute("UPDATE services SET acknowledged = 1 WHERE id = ?", (inc["service_id"],))
        conn.execute(
            "INSERT INTO comments (host_id, service_id, author, content, is_ack) VALUES (?, ?, ?, ?, 1)",
            (inc["host_id"], inc["service_id"], payload.author, payload.comment),
        )
    return {"acknowledged": True, "incident_id": incident_id}


@router.get("/comments")
async def list_comments(host_id: Optional[int] = None, service_id: Optional[int] = None) -> list[dict]:
    with db_session() as conn:
        query = """
            SELECT c.*, h.name AS host_name, s.name AS service_name
            FROM comments c
            JOIN hosts h ON h.id = c.host_id
            LEFT JOIN services s ON s.id = c.service_id
            WHERE 1=1
        """
        params: list = []
        if host_id is not None:
            query += " AND c.host_id = ?"
            params.append(host_id)
        if service_id is not None:
            query += " AND c.service_id = ?"
            params.append(service_id)
        query += " ORDER BY c.created_at DESC LIMIT 100"
        rows = conn.execute(query, params).fetchall()
    return [dict(r) for r in rows]


@router.post("/comments", status_code=201)
async def add_comment(payload: CommentCreate) -> dict:
    with db_session() as conn:
        cur = conn.execute(
            "INSERT INTO comments (host_id, service_id, author, content, is_ack) VALUES (?, ?, ?, ?, 0)",
            (payload.host_id, payload.service_id, payload.author, payload.content),
        )
        row = conn.execute("SELECT * FROM comments WHERE id = ?", (cur.lastrowid,)).fetchone()
    return dict(row)


@router.get("/downtimes")
async def list_downtimes(active_only: bool = False) -> list[dict]:
    now_s = utc_now_str()
    with db_session() as conn:
        query = """
            SELECT d.*, h.name AS host_name, s.name AS service_name,
                   CASE WHEN d.cancelled = 0 AND d.start_time <= ? AND d.end_time >= ? THEN 1 ELSE 0 END AS is_active
            FROM downtimes d
            JOIN hosts h ON h.id = d.host_id
            LEFT JOIN services s ON s.id = d.service_id
        """
        params: list = [now_s, now_s]
        if active_only:
            query += " WHERE d.cancelled = 0 AND d.end_time >= ?"
            params.append(now_s)
        query += " ORDER BY d.created_at DESC LIMIT 100"
        rows = conn.execute(query, params).fetchall()
    return [dict(r) for r in rows]


@router.post("/downtimes", status_code=201)
async def create_downtime(payload: DowntimeCreate) -> dict:
    if payload.start_time:
        try:
            start_dt = datetime.fromisoformat(payload.start_time.replace("Z", "+00:00")).astimezone(timezone.utc)
        except Exception:
            start_dt = datetime.now(timezone.utc)
    else:
        start_dt = datetime.now(timezone.utc)

    end_dt = start_dt + timedelta(minutes=payload.duration_minutes)
    start_s = start_dt.strftime("%Y-%m-%d %H:%M:%S")
    end_s = end_dt.strftime("%Y-%m-%d %H:%M:%S")

    with db_session() as conn:
        host = conn.execute("SELECT id FROM hosts WHERE id = ?", (payload.host_id,)).fetchone()
        if not host:
            raise HTTPException(status_code=404, detail="Host not found")
        cur = conn.execute(
            """
            INSERT INTO downtimes (host_id, service_id, author, reason, start_time, end_time)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (payload.host_id, payload.service_id, payload.author, payload.reason, start_s, end_s),
        )
        row = conn.execute("SELECT * FROM downtimes WHERE id = ?", (cur.lastrowid,)).fetchone()
    await poller._sync_downtimes()
    return dict(row)


@router.delete("/downtimes/{downtime_id}")
async def cancel_downtime(downtime_id: int) -> dict:
    with db_session() as conn:
        cur = conn.execute("UPDATE downtimes SET cancelled = 1 WHERE id = ?", (downtime_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Downtime not found")
    await poller._sync_downtimes()
    return {"cancelled": True, "downtime_id": downtime_id}


class RecurringDowntimeCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    host_id: int
    service_id: Optional[int] = None
    day_of_week: int = Field(default=-1, ge=-1, le=6)  # -1=daily, 0=Mon..6=Sun
    start_hhmm: str = Field(default="02:00", pattern=r"^\d{2}:\d{2}$")
    duration_minutes: int = Field(default=60, ge=5, le=1440)
    reason: str = Field(default="Maintenance planifiée", max_length=300)
    enabled: bool = True


@router.get("/downtimes/recurring")
async def list_recurring_downtimes() -> list[dict]:
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT r.*, h.name AS host_name, s.name AS service_name
            FROM recurring_downtimes r
            JOIN hosts h ON h.id = r.host_id
            LEFT JOIN services s ON s.id = r.service_id
            ORDER BY r.id DESC
            """
        ).fetchall()
    return [dict(r) for r in rows]


@router.post("/downtimes/recurring", status_code=201)
async def create_recurring_downtime(payload: RecurringDowntimeCreate) -> dict:
    with db_session() as conn:
        h = conn.execute("SELECT id FROM hosts WHERE id = ?", (payload.host_id,)).fetchone()
        if not h:
            raise HTTPException(status_code=404, detail="Hôte introuvable")
        cur = conn.execute(
            """
            INSERT INTO recurring_downtimes (
                name, host_id, service_id, day_of_week, start_hhmm,
                duration_minutes, reason, enabled
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                payload.name.strip(),
                payload.host_id,
                payload.service_id,
                payload.day_of_week,
                payload.start_hhmm,
                payload.duration_minutes,
                payload.reason.strip(),
                1 if payload.enabled else 0,
            ),
        )
        row = conn.execute(
            """
            SELECT r.*, h.name AS host_name, s.name AS service_name
            FROM recurring_downtimes r
            JOIN hosts h ON h.id = r.host_id
            LEFT JOIN services s ON s.id = r.service_id
            WHERE r.id = ?
            """,
            (cur.lastrowid,),
        ).fetchone()
    return dict(row)


@router.delete("/downtimes/recurring/{rec_id}")
async def delete_recurring_downtime(rec_id: int) -> dict:
    with db_session() as conn:
        cur = conn.execute("DELETE FROM recurring_downtimes WHERE id = ?", (rec_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Plage récurrente introuvable")
    return {"deleted": True, "id": rec_id}
