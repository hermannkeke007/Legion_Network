"""SLA and availability computation engine (Centreon MBI style)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from .database import db_session


def compute_sla_report(period_hours: int = 24, sla_target: float = 99.5) -> dict[str, Any]:
    """Compute availability, downtime, MTTR, and SLA compliance over the selected window."""
    since_dt = datetime.now(timezone.utc) - timedelta(hours=period_hours)
    since_iso = since_dt.strftime("%Y-%m-%d %H:%M:%S")

    with db_session() as conn:
        services = conn.execute(
            """
            SELECT s.id, s.name, s.host_id, s.check_type, s.status, s.unit,
                   h.name AS host_name, h.host_group, h.address
            FROM services s
            JOIN hosts h ON h.id = s.host_id
            WHERE s.enabled = 1
            ORDER BY h.host_group, h.name, s.name
            """
        ).fetchall()

        results_agg = conn.execute(
            """
            SELECT
                service_id,
                COUNT(*) AS total_checks,
                SUM(CASE WHEN status = 'OK' THEN 1 ELSE 0 END) AS ok_checks,
                SUM(CASE WHEN status = 'WARNING' THEN 1 ELSE 0 END) AS warn_checks,
                SUM(CASE WHEN status = 'CRITICAL' THEN 1 ELSE 0 END) AS crit_checks,
                SUM(CASE WHEN status = 'UNKNOWN' THEN 1 ELSE 0 END) AS unk_checks,
                AVG(metric_value) AS avg_metric,
                MAX(metric_value) AS max_metric
            FROM check_results
            WHERE checked_at >= ?
            GROUP BY service_id
            """,
            (since_iso,),
        ).fetchall()

        incidents_rows = conn.execute(
            """
            SELECT service_id, host_id, severity, status, started_at, resolved_at
            FROM incidents
            WHERE started_at >= ? OR status != 'RESOLVED'
            """,
            (since_iso,),
        ).fetchall()

    agg_map = {r["service_id"]: dict(r) for r in results_agg}

    # Incident counts & MTTR per service
    svc_incidents: dict[int, list[dict[str, Any]]] = {}
    all_mttr_minutes: list[float] = []
    now_utc = datetime.now(timezone.utc)
    for inc in incidents_rows:
        d = dict(inc)
        sid = d["service_id"]
        if sid is not None:
            svc_incidents.setdefault(sid, []).append(d)
        if d["resolved_at"]:
            try:
                t1 = datetime.strptime(d["started_at"][:19], "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc)
                t2 = datetime.strptime(d["resolved_at"][:19], "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc)
                diff = max(0.0, (t2 - t1).total_seconds() / 60.0)
                all_mttr_minutes.append(diff)
            except Exception:
                pass

    service_reports: list[dict[str, Any]] = []
    host_buckets: dict[int, dict[str, Any]] = {}

    for svc in services:
        sid = svc["id"]
        agg = agg_map.get(sid)
        total = agg["total_checks"] if agg else 0
        ok = agg["ok_checks"] if agg else 0
        warn = agg["warn_checks"] if agg else 0
        crit = agg["crit_checks"] if agg else 0
        unk = agg["unk_checks"] if agg else 0

        if total > 0:
            # Standard SLA availability counts OK + WARNING (degraded but available) vs CRITICAL
            availability_pct = round(((ok + warn) / total) * 100.0, 3)
            ok_pct = round((ok / total) * 100.0, 3)
            downtime_minutes = round((crit / total) * period_hours * 60.0, 1)
        else:
            availability_pct = 100.0 if svc["status"] in ("OK", "WARNING", "PENDING") else 0.0
            ok_pct = 100.0 if svc["status"] == "OK" else 0.0
            downtime_minutes = 0.0

        inc_list = svc_incidents.get(sid, [])
        compliant = availability_pct >= sla_target

        entry = {
            "service_id": sid,
            "service_name": svc["name"],
            "host_id": svc["host_id"],
            "host_name": svc["host_name"],
            "host_group": svc["host_group"],
            "check_type": svc["check_type"],
            "current_status": svc["status"],
            "total_checks": total,
            "ok_checks": ok,
            "warn_checks": warn,
            "crit_checks": crit,
            "unk_checks": unk,
            "availability_pct": availability_pct,
            "ok_pct": ok_pct,
            "downtime_minutes": downtime_minutes,
            "incident_count": len(inc_list),
            "avg_metric": round(agg["avg_metric"], 2) if agg and agg["avg_metric"] is not None else None,
            "max_metric": round(agg["max_metric"], 2) if agg and agg["max_metric"] is not None else None,
            "unit": svc["unit"],
            "sla_compliant": compliant,
        }
        service_reports.append(entry)

        hb = host_buckets.setdefault(
            svc["host_id"],
            {
                "host_id": svc["host_id"],
                "host_name": svc["host_name"],
                "host_group": svc["host_group"],
                "address": svc["address"],
                "avail_values": [],
                "downtime_minutes": 0.0,
                "incident_count": 0,
                "service_count": 0,
            },
        )
        hb["avail_values"].append(availability_pct)
        hb["downtime_minutes"] += downtime_minutes
        hb["incident_count"] += len(inc_list)
        hb["service_count"] += 1

    host_reports = []
    for hb in host_buckets.values():
        avg_avail = round(sum(hb["avail_values"]) / len(hb["avail_values"]), 3) if hb["avail_values"] else 100.0
        host_reports.append(
            {
                "host_id": hb["host_id"],
                "host_name": hb["host_name"],
                "host_group": hb["host_group"],
                "address": hb["address"],
                "service_count": hb["service_count"],
                "availability_pct": avg_avail,
                "downtime_minutes": round(hb["downtime_minutes"], 1),
                "incident_count": hb["incident_count"],
                "sla_compliant": avg_avail >= sla_target,
            }
        )

    global_avail = (
        round(sum(s["availability_pct"] for s in service_reports) / len(service_reports), 3)
        if service_reports
        else 100.0
    )
    compliant_count = sum(1 for s in service_reports if s["sla_compliant"])
    avg_mttr = round(sum(all_mttr_minutes) / len(all_mttr_minutes), 1) if all_mttr_minutes else 0.0

    return {
        "period_hours": period_hours,
        "sla_target": sla_target,
        "generated_at": now_utc.strftime("%Y-%m-%d %H:%M:%S"),
        "summary": {
            "global_availability_pct": global_avail,
            "compliant_services": compliant_count,
            "total_services": len(service_reports),
            "total_incidents": len(incidents_rows),
            "avg_mttr_minutes": avg_mttr,
        },
        "hosts": sorted(host_reports, key=lambda x: x["availability_pct"]),
        "services": sorted(service_reports, key=lambda x: x["availability_pct"]),
    }
