"""Hosts CRUD and host actions router."""

from __future__ import annotations

import asyncio
import json
import sqlite3
from typing import Optional

from fastapi import APIRouter, HTTPException

from ..database import db_session
from ..models import AcknowledgeRequest, HostCreate, HostUpdate
from ..poller import poller, utc_now_str
from ..templates import TEMPLATE_BY_ID, apply_template_to_host

router = APIRouter(prefix="/api/hosts", tags=["hosts"])


@router.get("")
async def list_hosts(group: Optional[str] = None, status: Optional[str] = None, search: Optional[str] = None) -> list[dict]:
    with db_session() as conn:
        query = """
            SELECT h.*,
                (SELECT COUNT(*) FROM services s WHERE s.host_id = h.id) AS service_count,
                (SELECT COUNT(*) FROM services s WHERE s.host_id = h.id AND s.status = 'OK') AS ok_count,
                (SELECT COUNT(*) FROM services s WHERE s.host_id = h.id AND s.status = 'WARNING') AS warn_count,
                (SELECT COUNT(*) FROM services s WHERE s.host_id = h.id AND s.status = 'CRITICAL') AS crit_count
            FROM hosts h
            WHERE 1=1
        """
        params: list = []
        if group:
            query += " AND h.host_group = ?"
            params.append(group)
        if status:
            query += " AND h.status = ?"
            params.append(status.upper())
        if search:
            query += " AND (LOWER(h.name) LIKE ? OR LOWER(h.address) LIKE ? OR LOWER(h.alias) LIKE ?)"
            pat = f"%{search.lower()}%"
            params.extend([pat, pat, pat])
        query += " ORDER BY h.host_group, h.name"
        rows = conn.execute(query, params).fetchall()
    return [dict(r) for r in rows]


@router.get("/{host_id}")
async def get_host(host_id: int) -> dict:
    with db_session() as conn:
        host = conn.execute("SELECT * FROM hosts WHERE id = ?", (host_id,)).fetchone()
        if not host:
            raise HTTPException(status_code=404, detail="Host not found")
        services = conn.execute(
            "SELECT * FROM services WHERE host_id = ? ORDER BY name",
            (host_id,),
        ).fetchall()
        comments = conn.execute(
            "SELECT * FROM comments WHERE host_id = ? ORDER BY created_at DESC LIMIT 20",
            (host_id,),
        ).fetchall()
    res = dict(host)
    res["services"] = [
        {**dict(s), "config": json.loads(s["config_json"] or "{}")}
        for s in services
    ]
    res["comments"] = [dict(c) for c in comments]
    return res


@router.post("", status_code=201)
async def create_host(payload: HostCreate) -> dict:
    now_s = utc_now_str()
    try:
        with db_session() as conn:
            cur = conn.execute(
                """
                INSERT INTO hosts (
                    name, alias, address, host_group, os_type,
                    snmp_community, snmp_version, snmp_port,
                    is_simulated, enabled, check_interval, last_state_change
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    payload.name.strip(),
                    payload.alias.strip() or payload.name.strip(),
                    payload.address.strip(),
                    payload.host_group.strip() or "Default",
                    payload.os_type.strip() or "Linux",
                    payload.snmp_community,
                    payload.snmp_version,
                    payload.snmp_port,
                    1 if payload.is_simulated else 0,
                    1 if payload.enabled else 0,
                    payload.check_interval,
                    now_s,
                ),
            )
            host_id = cur.lastrowid
    except sqlite3.IntegrityError:
        raise HTTPException(status_code=409, detail=f"Host '{payload.name}' already exists")

    tpl_id = payload.template_id if payload.template_id in TEMPLATE_BY_ID else "generic_ping"
    apply_template_to_host(host_id, tpl_id)

    with db_session() as conn:
        row = conn.execute("SELECT * FROM hosts WHERE id = ?", (host_id,)).fetchone()
    return dict(row)


@router.put("/{host_id}")
async def update_host(host_id: int, payload: HostUpdate) -> dict:
    data = payload.model_dump(exclude_unset=True)
    if not data:
        raise HTTPException(status_code=400, detail="No fields provided")
    with db_session() as conn:
        existing = conn.execute("SELECT id FROM hosts WHERE id = ?", (host_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Host not found")

        cols = []
        vals = []
        for k, v in data.items():
            if k in ("is_simulated", "enabled"):
                v = 1 if v else 0
            cols.append(f"{k} = ?")
            vals.append(v)
        vals.append(host_id)
        conn.execute(f"UPDATE hosts SET {', '.join(cols)} WHERE id = ?", vals)
        row = conn.execute("SELECT * FROM hosts WHERE id = ?", (host_id,)).fetchone()
    return dict(row)


@router.delete("/{host_id}")
async def delete_host(host_id: int) -> dict:
    with db_session() as conn:
        cur = conn.execute("DELETE FROM hosts WHERE id = ?", (host_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Host not found")
    return {"deleted": True, "host_id": host_id}


@router.post("/{host_id}/check")
async def force_host_check(host_id: int) -> dict:
    with db_session() as conn:
        host = conn.execute("SELECT id FROM hosts WHERE id = ?", (host_id,)).fetchone()
        if not host:
            raise HTTPException(status_code=404, detail="Host not found")
        svc_ids = [
            r["id"]
            for r in conn.execute(
                "SELECT id FROM services WHERE host_id = ? AND enabled = 1", (host_id,)
            ).fetchall()
        ]
    results = await asyncio.gather(
        *[poller.execute_service_check(sid, forced=True) for sid in svc_ids],
        return_exceptions=False,
    )
    return {"host_id": host_id, "checked_services": len(results), "results": results}


@router.post("/{host_id}/acknowledge")
async def acknowledge_host(host_id: int, payload: AcknowledgeRequest) -> dict:
    now_s = utc_now_str()
    with db_session() as conn:
        host = conn.execute("SELECT id FROM hosts WHERE id = ?", (host_id,)).fetchone()
        if not host:
            raise HTTPException(status_code=404, detail="Host not found")
        conn.execute("UPDATE hosts SET acknowledged = 1 WHERE id = ?", (host_id,))
        conn.execute(
            "UPDATE services SET acknowledged = 1 WHERE host_id = ? AND status != 'OK'",
            (host_id,),
        )
        conn.execute(
            """
            UPDATE incidents
            SET status = 'ACKNOWLEDGED', acknowledged_at = ?, acknowledged_by = ?, ack_comment = ?
            WHERE host_id = ? AND status = 'OPEN'
            """,
            (now_s, payload.author, payload.comment, host_id),
        )
        conn.execute(
            "INSERT INTO comments (host_id, service_id, author, content, is_ack) VALUES (?, NULL, ?, ?, 1)",
            (host_id, payload.author, payload.comment),
        )
    return {"acknowledged": True, "host_id": host_id}
