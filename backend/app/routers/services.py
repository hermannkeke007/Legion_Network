"""Services CRUD, force check, metrics history, acknowledgements & SNMP explorer router."""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timedelta, timezone
from typing import Literal, Optional

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

from ..checks.snmp_check import SNMP_PRESETS, simulated_snmp_mib, snmp_get, snmp_walk
from ..database import db_session
from ..models import AcknowledgeRequest, ServiceCreate, ServiceUpdate, SnmpQueryRequest
from ..poller import poller, utc_now_str

router = APIRouter(prefix="/api", tags=["services"])


def _serialize_service(row: sqlite3.Row) -> dict:
    d = dict(row)
    try:
        d["config"] = json.loads(d.pop("config_json", "{}") or "{}")
    except Exception:
        d["config"] = {}
    try:
        d["perfdata"] = json.loads(d.pop("perfdata_json", "{}") or "{}")
    except Exception:
        d["perfdata"] = {}
    return d


@router.get("/services")
async def list_services(
    host_id: Optional[int] = None,
    status: Optional[str] = None,
    check_type: Optional[str] = None,
    host_group: Optional[str] = None,
    unhandled: Optional[bool] = None,
    search: Optional[str] = None,
) -> list[dict]:
    with db_session() as conn:
        query = """
            SELECT s.*, h.name AS host_name, h.address AS host_address,
                   h.host_group, h.os_type, h.status AS host_status,
                   h.snmp_community, h.snmp_version, h.snmp_port,
                   h.is_simulated AS host_simulated
            FROM services s
            JOIN hosts h ON h.id = s.host_id
            WHERE 1=1
        """
        params: list = []
        if host_id is not None:
            query += " AND s.host_id = ?"
            params.append(host_id)
        if status:
            query += " AND s.status = ?"
            params.append(status.upper())
        if check_type:
            query += " AND s.check_type = ?"
            params.append(check_type.lower())
        if host_group:
            query += " AND h.host_group = ?"
            params.append(host_group)
        if unhandled:
            query += " AND s.status IN ('WARNING', 'CRITICAL', 'UNKNOWN') AND s.acknowledged = 0 AND s.in_downtime = 0"
        if search:
            query += " AND (LOWER(s.name) LIKE ? OR LOWER(h.name) LIKE ? OR LOWER(h.address) LIKE ? OR LOWER(s.output) LIKE ?)"
            pat = f"%{search.lower()}%"
            params.extend([pat, pat, pat, pat])

        query += """
            ORDER BY
                CASE s.status
                    WHEN 'CRITICAL' THEN 0
                    WHEN 'WARNING' THEN 1
                    WHEN 'UNKNOWN' THEN 2
                    WHEN 'PENDING' THEN 3
                    ELSE 4
                END,
                h.name, s.name
        """
        rows = conn.execute(query, params).fetchall()
    return [_serialize_service(r) for r in rows]


@router.get("/services/compare")
async def compare_services_metrics(
    service_ids: str,
    hours: int = 24,
) -> dict:
    """Return time-series metric arrays for up to 6 services for multi-host comparison charts."""
    ids = [int(x.strip()) for x in service_ids.split(",") if x.strip().isdigit()][:6]
    if not ids:
        return {"hours": hours, "series": []}
    hours_clamped = max(1, min(int(hours), 720))

    series: list[dict] = []
    with db_session() as conn:
        for sid in ids:
            svc = conn.execute(
                """
                SELECT s.id, s.name, s.unit, h.name AS host_name, h.address AS host_address
                FROM services s
                JOIN hosts h ON h.id = s.host_id
                WHERE s.id = ?
                """,
                (sid,),
            ).fetchone()
            if not svc:
                continue
            pts = conn.execute(
                """
                SELECT checked_at, metric_value, status
                FROM check_results
                WHERE service_id = ?
                  AND checked_at >= datetime('now', ?)
                  AND metric_value IS NOT NULL
                ORDER BY checked_at ASC
                LIMIT 400
                """,
                (sid, f"-{hours_clamped} hours"),
            ).fetchall()
            values = [float(p["metric_value"]) for p in pts]
            series.append(
                {
                    "service_id": svc["id"],
                    "label": f"{svc['host_name']} / {svc['name']}",
                    "host_name": svc["host_name"],
                    "service_name": svc["name"],
                    "unit": svc["unit"] or "",
                    "avg": round(sum(values) / len(values), 2) if values else None,
                    "max": round(max(values), 2) if values else None,
                    "min": round(min(values), 2) if values else None,
                    "points": [
                        {"checked_at": p["checked_at"], "value": float(p["metric_value"]), "status": p["status"]}
                        for p in pts
                    ],
                }
            )
    return {"hours": hours_clamped, "series": series}


@router.get("/services/{service_id}")
async def get_service(service_id: int) -> dict:
    with db_session() as conn:
        row = conn.execute(
            """
            SELECT s.*, h.name AS host_name, h.address AS host_address,
                   h.host_group, h.os_type, h.status AS host_status
            FROM services s
            JOIN hosts h ON h.id = s.host_id
            WHERE s.id = ?
            """,
            (service_id,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Service not found")
        comments = conn.execute(
            "SELECT * FROM comments WHERE service_id = ? OR (host_id = ? AND service_id IS NULL) ORDER BY created_at DESC LIMIT 20",
            (service_id, row["host_id"]),
        ).fetchall()
        downtimes = conn.execute(
            "SELECT * FROM downtimes WHERE (service_id = ? OR (host_id = ? AND service_id IS NULL)) AND cancelled = 0 ORDER BY start_time DESC LIMIT 10",
            (service_id, row["host_id"]),
        ).fetchall()
    res = _serialize_service(row)
    res["comments"] = [dict(c) for c in comments]
    res["downtimes"] = [dict(dt) for dt in downtimes]
    return res


@router.post("/services", status_code=201)
async def create_service(payload: ServiceCreate) -> dict:
    now_s = utc_now_str()
    try:
        with db_session() as conn:
            host = conn.execute("SELECT id, is_simulated FROM hosts WHERE id = ?", (payload.host_id,)).fetchone()
            if not host:
                raise HTTPException(status_code=404, detail="Parent host not found")
            is_sim = 1 if (payload.is_simulated or host["is_simulated"]) else 0
            cur = conn.execute(
                """
                INSERT INTO services (
                    host_id, name, check_type, config_json,
                    check_interval, retry_interval, max_check_attempts,
                    warning_threshold, critical_threshold, unit,
                    enabled, is_simulated, sim_profile, next_check, last_state_change
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    payload.host_id,
                    payload.name.strip(),
                    payload.check_type,
                    json.dumps(payload.config),
                    payload.check_interval,
                    payload.retry_interval,
                    payload.max_check_attempts,
                    payload.warning_threshold,
                    payload.critical_threshold,
                    payload.unit,
                    1 if payload.enabled else 0,
                    is_sim,
                    payload.sim_profile,
                    now_s,
                    now_s,
                ),
            )
            svc_id = cur.lastrowid
            row = conn.execute(
                "SELECT s.*, h.name AS host_name, h.address AS host_address FROM services s JOIN hosts h ON h.id = s.host_id WHERE s.id = ?",
                (svc_id,),
            ).fetchone()
    except sqlite3.IntegrityError:
        raise HTTPException(status_code=409, detail="A service with this name already exists on this host")
    return _serialize_service(row)


@router.put("/services/{service_id}")
async def update_service(service_id: int, payload: ServiceUpdate) -> dict:
    data = payload.model_dump(exclude_unset=True)
    if not data:
        raise HTTPException(status_code=400, detail="No fields provided")
    with db_session() as conn:
        existing = conn.execute("SELECT id FROM services WHERE id = ?", (service_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Service not found")
        cols = []
        vals = []
        for k, v in data.items():
            if k == "config":
                cols.append("config_json = ?")
                vals.append(json.dumps(v))
            elif k in ("enabled", "is_simulated"):
                cols.append(f"{k} = ?")
                vals.append(1 if v else 0)
            else:
                cols.append(f"{k} = ?")
                vals.append(v)
        vals.append(service_id)
        conn.execute(f"UPDATE services SET {', '.join(cols)} WHERE id = ?", vals)
        row = conn.execute(
            "SELECT s.*, h.name AS host_name, h.address AS host_address FROM services s JOIN hosts h ON h.id = s.host_id WHERE s.id = ?",
            (service_id,),
        ).fetchone()
    return _serialize_service(row)


@router.delete("/services/{service_id}")
async def delete_service(service_id: int) -> dict:
    with db_session() as conn:
        cur = conn.execute("DELETE FROM services WHERE id = ?", (service_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Service not found")
    return {"deleted": True, "service_id": service_id}


@router.post("/services/{service_id}/check")
async def force_service_check(service_id: int) -> dict:
    res = await poller.execute_service_check(service_id, forced=True)
    if res is None:
        raise HTTPException(status_code=404, detail="Service not found")
    return res


class SimProfileRequest(BaseModel):
    sim_profile: Literal["healthy", "warning", "critical", "flapping"]


@router.post("/services/{service_id}/sim-profile")
async def change_sim_profile(service_id: int, payload: SimProfileRequest) -> dict:
    with db_session() as conn:
        cur = conn.execute(
            "UPDATE services SET sim_profile = ? WHERE id = ?",
            (payload.sim_profile, service_id),
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Service not found")
    res = await poller.execute_service_check(service_id, forced=True)
    return {"sim_profile": payload.sim_profile, "check": res}


@router.post("/services/{service_id}/acknowledge")
async def acknowledge_service(service_id: int, payload: AcknowledgeRequest) -> dict:
    now_s = utc_now_str()
    with db_session() as conn:
        svc = conn.execute("SELECT id, host_id FROM services WHERE id = ?", (service_id,)).fetchone()
        if not svc:
            raise HTTPException(status_code=404, detail="Service not found")
        conn.execute("UPDATE services SET acknowledged = 1 WHERE id = ?", (service_id,))
        conn.execute(
            """
            UPDATE incidents
            SET status = 'ACKNOWLEDGED', acknowledged_at = ?, acknowledged_by = ?, ack_comment = ?
            WHERE service_id = ? AND status = 'OPEN'
            """,
            (now_s, payload.author, payload.comment, service_id),
        )
        conn.execute(
            "INSERT INTO comments (host_id, service_id, author, content, is_ack) VALUES (?, ?, ?, ?, 1)",
            (svc["host_id"], service_id, payload.author, payload.comment),
        )
    return {"acknowledged": True, "service_id": service_id}


@router.post("/services/{service_id}/unacknowledge")
async def unacknowledge_service(service_id: int) -> dict:
    with db_session() as conn:
        cur = conn.execute("UPDATE services SET acknowledged = 0 WHERE id = ?", (service_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Service not found")
        conn.execute(
            "UPDATE incidents SET status = 'OPEN' WHERE service_id = ? AND status = 'ACKNOWLEDGED'",
            (service_id,),
        )
    return {"acknowledged": False, "service_id": service_id}


@router.get("/services/{service_id}/metrics")
async def get_service_metrics(
    service_id: int,
    hours: int = Query(default=24, ge=1, le=168),
) -> dict:
    since_iso = (datetime.now(timezone.utc) - timedelta(hours=hours)).strftime("%Y-%m-%d %H:%M:%S")
    with db_session() as conn:
        svc = conn.execute(
            "SELECT id, name, unit, warning_threshold, critical_threshold FROM services WHERE id = ?",
            (service_id,),
        ).fetchone()
        if not svc:
            raise HTTPException(status_code=404, detail="Service not found")
        rows = conn.execute(
            """
            SELECT checked_at, metric_value, status, duration_ms, output
            FROM check_results
            WHERE service_id = ? AND checked_at >= ?
            ORDER BY checked_at ASC
            LIMIT 400
            """,
            (service_id, since_iso),
        ).fetchall()
    return {
        "service_id": svc["id"],
        "service_name": svc["name"],
        "unit": svc["unit"],
        "warning_threshold": svc["warning_threshold"],
        "critical_threshold": svc["critical_threshold"],
        "points": [dict(r) for r in rows],
    }


@router.get("/snmp/presets")
async def get_snmp_presets() -> list[dict]:
    return SNMP_PRESETS


@router.post("/snmp/query")
async def run_adhoc_snmp_query(payload: SnmpQueryRequest) -> dict:
    oid = payload.oid.strip().lstrip(".")
    if payload.simulated:
        mib = simulated_snmp_mib(payload.host)
        if payload.mode == "walk":
            rows = [r for r in mib if r["oid"] == oid or r["oid"].startswith(oid + ".")]
            if not rows:
                rows = mib
            return {"mode": "walk", "host": payload.host, "simulated": True, "varbinds": rows}
        exact = next((r for r in mib if r["oid"] == oid), None)
        return {
            "mode": "get",
            "host": payload.host,
            "simulated": True,
            "varbinds": [exact] if exact else [{"oid": oid, "type": "NoSuchObject", "value": "OID not in demo MIB"}],
        }

    try:
        if payload.mode == "walk":
            rows = await snmp_walk(
                payload.host,
                oid,
                community=payload.community,
                port=payload.port,
                version=payload.version,
                timeout=payload.timeout,
                max_rows=payload.max_rows,
            )
            return {"mode": "walk", "host": payload.host, "simulated": False, "varbinds": rows}
        parsed = await snmp_get(
            payload.host,
            oid,
            community=payload.community,
            port=payload.port,
            version=payload.version,
            timeout=payload.timeout,
        )
        return {
            "mode": "get",
            "host": payload.host,
            "simulated": False,
            "error_status": parsed["error_status"],
            "varbinds": parsed["varbinds"],
        }
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"SNMP query failed: {exc}")
