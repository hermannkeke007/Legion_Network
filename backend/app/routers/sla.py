"""SLA & Availability reporting router with CSV export."""

from __future__ import annotations

import csv
import io

from fastapi import APIRouter, Query
from fastapi.responses import StreamingResponse

from ..sla import compute_sla_report

router = APIRouter(prefix="/api/sla", tags=["sla"])


@router.get("")
async def get_sla(
    period_hours: int = Query(default=24, ge=1, le=720),
    sla_target: float = Query(default=99.5, ge=50.0, le=100.0),
) -> dict:
    return compute_sla_report(period_hours=period_hours, sla_target=sla_target)


@router.get("/export.csv")
async def export_sla_csv(
    period_hours: int = Query(default=24, ge=1, le=720),
    sla_target: float = Query(default=99.5, ge=50.0, le=100.0),
) -> StreamingResponse:
    report = compute_sla_report(period_hours=period_hours, sla_target=sla_target)
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow([
        "Host Group", "Host", "Service", "Check Type", "Current Status",
        "Availability (%)", "OK (%)", "Downtime (min)", "Incidents",
        "Total Checks", "Avg Metric", "Unit", f"SLA Compliant (>= {sla_target}%)"
    ])
    for s in report["services"]:
        writer.writerow([
            s["host_group"], s["host_name"], s["service_name"], s["check_type"],
            s["current_status"], s["availability_pct"], s["ok_pct"],
            s["downtime_minutes"], s["incident_count"], s["total_checks"],
            s["avg_metric"] if s["avg_metric"] is not None else "",
            s["unit"], "YES" if s["sla_compliant"] else "NO",
        ])
    buf.seek(0)
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="legion_network-sla-{period_hours}h.csv"'},
    )
