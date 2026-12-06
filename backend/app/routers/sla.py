"""SLA & Availability reporting router with CSV export."""

from __future__ import annotations

import csv
import io

from fastapi import APIRouter, Query
from fastapi.responses import Response, StreamingResponse

from ..pdf_report import build_sla_pdf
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
    def _fr_num(val: object) -> str:
        if val is None or val == "":
            return ""
        return str(val).replace(".", ",")

    report = compute_sla_report(period_hours=period_hours, sla_target=sla_target)
    buf = io.StringIO()
    # Semicolon delimiter + CRLF + UTF-8 BOM so French Excel splits every column cleanly on double-click
    writer = csv.writer(buf, delimiter=";", lineterminator="\r\n")
    writer.writerow([
        "Groupe", "Hôte", "Service", "Sonde", "Statut",
        "Disponibilité (%)", "OK (%)", "Indisponibilité (min)", "Incidents",
        "Total Checks", "Moyenne Métrique", "Unité", f"Conformité SLA (>= {_fr_num(sla_target)}%)"
    ])
    for s in report["services"]:
        writer.writerow([
            s["host_group"], s["host_name"], s["service_name"], s["check_type"],
            s["current_status"], _fr_num(s["availability_pct"]), _fr_num(s["ok_pct"]),
            _fr_num(s["downtime_minutes"]), s["incident_count"], s["total_checks"],
            _fr_num(s["avg_metric"]) if s["avg_metric"] is not None else "",
            s["unit"], "OUI" if s["sla_compliant"] else "NON",
        ])
    buf.seek(0)
    csv_payload = "\ufeff" + buf.getvalue()
    return StreamingResponse(
        iter([csv_payload]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="legion_network-sla-{period_hours}h.csv"'},
    )


@router.get("/export.pdf")
async def export_sla_pdf(
    period_hours: int = Query(default=24, ge=1, le=720),
    sla_target: float = Query(default=99.5, ge=50.0, le=100.0),
) -> Response:
    report = compute_sla_report(period_hours=period_hours, sla_target=sla_target)
    pdf_bytes = build_sla_pdf(report)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="legion_network-sla-{period_hours}h.pdf"'},
    )
