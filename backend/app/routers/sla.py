"""SLA & Availability reporting router with CSV export."""

from __future__ import annotations

import csv
import io

from typing import Literal, Optional

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, Field

from ..pdf_report import build_sla_pdf
from ..scheduler import get_sla_schedule, save_sla_schedule, send_sla_pdf_by_email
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


class SlaEmailSendRequest(BaseModel):
    period_hours: int = Field(default=24, ge=1, le=720)
    sla_target: float = Field(default=99.5, ge=50.0, le=100.0)
    channel_id: Optional[int] = None


class SlaScheduleUpdate(BaseModel):
    enabled: bool = False
    frequency: Literal["daily", "weekly"] = "weekly"
    day_of_week: int = Field(default=0, ge=0, le=6)
    hour: int = Field(default=8, ge=0, le=23)
    minute: int = Field(default=0, ge=0, le=59)
    period_hours: int = Field(default=168, ge=1, le=720)
    sla_target: float = Field(default=99.5, ge=50.0, le=100.0)
    channel_id: Optional[int] = None


@router.post("/send-email")
async def send_sla_email_now(payload: SlaEmailSendRequest) -> dict:
    try:
        return await send_sla_pdf_by_email(
            period_hours=payload.period_hours,
            sla_target=payload.sla_target,
            channel_id=payload.channel_id,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/schedule")
async def read_sla_schedule() -> dict:
    return get_sla_schedule()


@router.put("/schedule")
async def update_sla_schedule(payload: SlaScheduleUpdate) -> dict:
    return save_sla_schedule(payload.model_dump())
