"""Overview & tactical summary router (Centreon Tactical Overview style)."""

from __future__ import annotations

from fastapi import APIRouter

from ..database import db_session
from ..poller import poller, utc_now_str

router = APIRouter(prefix="/api", tags=["overview"])


@router.get("/health")
async def health() -> dict:
    return {
        "status": "ok",
        "poller_running": poller.is_running,
        "checks_executed": poller.total_checks_executed,
        "server_time": utc_now_str(),
    }


@router.get("/overview")
async def get_overview() -> dict:
    with db_session() as conn:
        host_rows = conn.execute(
            "SELECT status, acknowledged, in_downtime, host_group FROM hosts WHERE enabled = 1"
        ).fetchall()
        svc_rows = conn.execute(
            """
            SELECT s.id, s.name, s.check_type, s.status, s.state_type,
                   s.acknowledged, s.in_downtime, s.metric_value, s.unit,
                   s.output, s.last_check, s.last_state_change,
                   h.id AS host_id, h.name AS host_name, h.address, h.host_group
            FROM services s
            JOIN hosts h ON h.id = s.host_id
            WHERE s.enabled = 1 AND h.enabled = 1
            """
        ).fetchall()

        recent_incidents = conn.execute(
            """
            SELECT i.*, h.name AS host_name, h.address, s.name AS service_name
            FROM incidents i
            JOIN hosts h ON h.id = i.host_id
            LEFT JOIN services s ON s.id = i.service_id
            ORDER BY CASE WHEN i.status = 'OPEN' THEN 0 WHEN i.status = 'ACKNOWLEDGED' THEN 1 ELSE 2 END,
                     i.started_at DESC
            LIMIT 12
            """
        ).fetchall()

        active_downtimes = conn.execute(
            """
            SELECT COUNT(*) FROM downtimes
            WHERE cancelled = 0 AND start_time <= datetime('now') AND end_time >= datetime('now')
            """
        ).fetchone()[0]

        avail_row = conn.execute(
            """
            SELECT
                COUNT(*) AS total,
                SUM(CASE WHEN status IN ('OK', 'WARNING') THEN 1 ELSE 0 END) AS up_count
            FROM check_results
            WHERE checked_at >= datetime('now', '-24 hours')
            """
        ).fetchone()

    hosts_summary = {"UP": 0, "DOWN": 0, "UNREACHABLE": 0, "PENDING": 0, "total": len(host_rows)}
    group_map: dict[str, dict[str, int]] = {}
    for h in host_rows:
        st = h["status"] if h["status"] in hosts_summary else "PENDING"
        hosts_summary[st] += 1
        grp = h["host_group"] or "Default"
        g = group_map.setdefault(grp, {"hosts": 0, "ok": 0, "warning": 0, "critical": 0, "unknown": 0})
        g["hosts"] += 1

    services_summary = {
        "OK": 0,
        "WARNING": 0,
        "CRITICAL": 0,
        "UNKNOWN": 0,
        "PENDING": 0,
        "unhandled_critical": 0,
        "unhandled_warning": 0,
        "acknowledged": 0,
        "in_downtime": 0,
        "total": len(svc_rows),
    }

    unhandled_problems = []
    latency_services = []

    for s in svc_rows:
        d = dict(s)
        st = d["status"] if d["status"] in services_summary else "PENDING"
        services_summary[st] += 1
        if d["acknowledged"]:
            services_summary["acknowledged"] += 1
        if d["in_downtime"]:
            services_summary["in_downtime"] += 1

        grp = d["host_group"] or "Default"
        g = group_map.setdefault(grp, {"hosts": 0, "ok": 0, "warning": 0, "critical": 0, "unknown": 0})
        if st == "OK":
            g["ok"] += 1
        elif st == "WARNING":
            g["warning"] += 1
        elif st == "CRITICAL":
            g["critical"] += 1
        elif st == "UNKNOWN":
            g["unknown"] += 1

        if st in ("CRITICAL", "WARNING", "UNKNOWN") and not d["acknowledged"] and not d["in_downtime"]:
            if st == "CRITICAL":
                services_summary["unhandled_critical"] += 1
            elif st == "WARNING":
                services_summary["unhandled_warning"] += 1
            unhandled_problems.append(d)

        if d["unit"] == "ms" and d["metric_value"] is not None:
            latency_services.append(
                {
                    "service_id": d["id"],
                    "label": f"{d['host_name']} / {d['name']}",
                    "value": d["metric_value"],
                    "status": d["status"],
                }
            )

    unhandled_problems.sort(key=lambda x: (0 if x["status"] == "CRITICAL" else 1, x["last_state_change"] or ""))
    latency_services.sort(key=lambda x: x["value"], reverse=True)

    avail_24h = 100.0
    if avail_row and avail_row["total"] > 0:
        avail_24h = round((avail_row["up_count"] / avail_row["total"]) * 100.0, 2)

    return {
        "poller": {
            "running": poller.is_running,
            "started_at": poller.started_at,
            "last_cycle_at": poller.last_cycle_at,
            "total_checks_executed": poller.total_checks_executed,
            "active_downtimes": active_downtimes,
            "availability_24h": avail_24h,
        },
        "hosts": hosts_summary,
        "services": services_summary,
        "host_groups": [{"name": k, **v} for k, v in sorted(group_map.items())],
        "unhandled_problems": unhandled_problems[:12],
        "top_latency": latency_services[:8],
        "recent_incidents": [dict(r) for r in recent_incidents],
    }
