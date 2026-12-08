"""SNMP Hardware & Asset Inventory router (Model, IOS/RouterOS version, Serial, Uptime, CPU/RAM) with CSV & PDF export."""

from __future__ import annotations

import asyncio
import csv
import io
import re
from typing import Any, Optional

from fastapi import APIRouter
from fastapi.responses import Response, StreamingResponse

from ..checks.snmp_check import snmp_get
from ..database import db_session
from ..pdf_report import build_inventory_pdf
from ..poller import utc_now_str

router = APIRouter(prefix="/api/inventory", tags=["inventory"])


def _format_uptime(seconds: Optional[int]) -> str:
    if seconds is None or seconds < 0:
        return ""
    days, rem = divmod(seconds, 86400)
    hours, rem = divmod(rem, 3600)
    mins = rem // 60
    if days > 0:
        return f"{days}j {hours:02d}h {mins:02d}m"
    if hours > 0:
        return f"{hours}h {mins:02d}m"
    return f"{mins}m"


def _parse_sys_descr(sys_descr: str, fallback_os: str = "") -> tuple[str, str, str]:
    """Extract (vendor, model, os_version) from SNMP sysDescr."""
    sd = (sys_descr or "").strip()
    low = sd.lower()
    if "cisco" in low:
        vendor = "Cisco"
        m_ver = re.search(r"Version\s+([0-9A-Za-z.()\-]+)", sd, re.IGNORECASE)
        ver = f"IOS {m_ver.group(1).rstrip(',')}" if m_ver else "Cisco IOS"
        m_mod = re.search(r"(?:C\d{3,4}[A-Za-z0-9\-]*|CSR\d+V?|ISR\d+|IOSv|720\d|37\d\d|29\d\d|Catalyst\s+[A-Za-z0-9\-]+)", sd, re.IGNORECASE)
        model = m_mod.group(0) if m_mod else "Cisco Router/Switch"
        return vendor, model, ver
    if "routeros" in low or "mikrotik" in low:
        vendor = "MikroTik"
        m_mod = re.search(r"RouterOS\s+([^\s]+(?:\s+[^\s]+)?)", sd, re.IGNORECASE)
        model = m_mod.group(1) if m_mod else "MikroTik RouterBOARD"
        return vendor, model, "RouterOS"
    if "forti" in low:
        vendor = "Fortinet"
        return vendor, "FortiGate", sd[:42]
    if "linux" in low:
        vendor = "Linux"
        m_ver = re.search(r"Linux\s+\S+\s+([0-9.\-A-Za-z]+)", sd)
        return vendor, "Linux Server", f"Kernel {m_ver.group(1)}" if m_ver else "Linux"
    if "windows" in low:
        vendor = "Microsoft"
        return vendor, "Windows Host", sd[:42]
    return (fallback_os or "Réseau", sd[:32] if sd else "-", "")


async def _try_get(host: str, oid: str, community: str, port: int, version: str, timeout: float = 1.6) -> Any:
    try:
        res = await snmp_get(host, oid, community=community, port=port, version=version, timeout=timeout)
        if res.get("error_status") == 0 and res.get("varbinds"):
            vb = res["varbinds"][0]
            if vb.get("type") not in ("NoSuchObject", "NoSuchInstance", "EndOfMibView", "NULL"):
                return vb.get("value")
    except Exception:
        pass
    return None


async def _scan_single_host(host: dict[str, Any]) -> dict[str, Any]:
    addr = host["address"]
    comm = host.get("snmp_community") or "public"
    port = int(host.get("snmp_port") or 161)
    ver = host.get("snmp_version") or "2c"
    now_s = utc_now_str()

    # Query standard MIB-II fields first
    sys_descr_v = await _try_get(addr, "1.3.6.1.2.1.1.1.0", comm, port, ver, timeout=2.0)
    if sys_descr_v is None:
        return {
            "host_id": host["id"],
            "vendor": host.get("os_type") or "",
            "model": "",
            "os_version": "",
            "serial_number": "",
            "sys_name": "",
            "sys_descr": "",
            "sys_location": "",
            "uptime_seconds": None,
            "uptime_human": "",
            "cpu_pct": None,
            "mem_pct": None,
            "interface_count": None,
            "snmp_ok": 0,
            "error_detail": f"SNMP injoignable ({addr}:{port})",
            "scanned_at": now_s,
        }

    sys_descr = str(sys_descr_v)
    vendor, model, os_version = _parse_sys_descr(sys_descr, host.get("os_type") or "")

    # Parallel secondary OID queries
    (
        sys_name_v,
        uptime_v,
        sys_loc_v,
        if_num_v,
        ent_model_v,
        ent_serial_v,
        cisco_cpu_v,
        mt_ver_v,
        mt_serial_v,
        hr_cpu_v,
    ) = await asyncio.gather(
        _try_get(addr, "1.3.6.1.2.1.1.5.0", comm, port, ver),
        _try_get(addr, "1.3.6.1.2.1.1.3.0", comm, port, ver),
        _try_get(addr, "1.3.6.1.2.1.1.6.0", comm, port, ver),
        _try_get(addr, "1.3.6.1.2.1.2.1.0", comm, port, ver),
        _try_get(addr, "1.3.6.1.2.1.47.1.1.1.1.13.1", comm, port, ver),
        _try_get(addr, "1.3.6.1.2.1.47.1.1.1.1.11.1", comm, port, ver),
        _try_get(addr, "1.3.6.1.4.1.9.9.109.1.1.1.1.7.1", comm, port, ver),
        _try_get(addr, "1.3.6.1.4.1.14988.1.1.4.4.0", comm, port, ver),
        _try_get(addr, "1.3.6.1.4.1.14988.1.1.7.3.0", comm, port, ver),
        _try_get(addr, "1.3.6.1.2.1.25.3.3.1.2.1", comm, port, ver),
    )

    if isinstance(ent_model_v, str) and ent_model_v.strip():
        model = ent_model_v.strip()
    serial = str(ent_serial_v).strip() if isinstance(ent_serial_v, str) and ent_serial_v.strip() else ""
    if isinstance(mt_ver_v, str) and mt_ver_v.strip():
        vendor = "MikroTik"
        os_version = f"RouterOS {mt_ver_v.strip()}"
    if isinstance(mt_serial_v, str) and mt_serial_v.strip():
        serial = mt_serial_v.strip()

    uptime_sec = int(uptime_v) // 100 if isinstance(uptime_v, int) else None
    cpu_pct: Optional[float] = None
    if isinstance(cisco_cpu_v, (int, float)):
        cpu_pct = round(float(cisco_cpu_v), 1)
    elif isinstance(hr_cpu_v, (int, float)):
        cpu_pct = round(float(hr_cpu_v), 1)

    return {
        "host_id": host["id"],
        "vendor": vendor,
        "model": model[:80],
        "os_version": os_version[:80],
        "serial_number": serial[:80],
        "sys_name": str(sys_name_v or "")[:80],
        "sys_descr": sys_descr[:280],
        "sys_location": str(sys_loc_v or "")[:100],
        "uptime_seconds": uptime_sec,
        "uptime_human": _format_uptime(uptime_sec),
        "cpu_pct": cpu_pct,
        "mem_pct": None,
        "interface_count": int(if_num_v) if isinstance(if_num_v, int) else None,
        "snmp_ok": 1,
        "error_detail": "",
        "scanned_at": now_s,
    }


def _fetch_inventory_rows() -> list[dict[str, Any]]:
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT h.id AS host_id, h.name, h.address, h.host_group, h.os_type, h.status, h.latency_ms,
                   i.vendor, i.model, i.os_version, i.serial_number, i.sys_name, i.sys_descr,
                   i.sys_location, i.uptime_seconds, i.uptime_human, i.cpu_pct, i.mem_pct,
                   i.interface_count, i.snmp_ok, i.error_detail, i.scanned_at
            FROM hosts h
            LEFT JOIN host_inventory i ON i.host_id = h.id
            ORDER BY h.host_group, h.name
            """
        ).fetchall()
    return [dict(r) for r in rows]


@router.get("")
async def get_inventory() -> dict[str, Any]:
    items = _fetch_inventory_rows()
    snmp_ok_count = sum(1 for x in items if x.get("snmp_ok") == 1)
    vendors = sorted({x["vendor"] for x in items if x.get("vendor")})
    return {
        "total": len(items),
        "snmp_ok_count": snmp_ok_count,
        "vendors": vendors,
        "items": items,
    }


@router.post("/scan")
async def scan_inventory() -> dict[str, Any]:
    with db_session() as conn:
        hosts = [
            dict(r)
            for r in conn.execute(
                "SELECT id, name, address, os_type, snmp_community, snmp_version, snmp_port FROM hosts WHERE enabled = 1"
            ).fetchall()
        ]

    if hosts:
        results = await asyncio.gather(*[_scan_single_host(h) for h in hosts], return_exceptions=True)
        with db_session() as conn:
            for r in results:
                if not isinstance(r, dict):
                    continue
                conn.execute(
                    """
                    INSERT INTO host_inventory (
                        host_id, vendor, model, os_version, serial_number,
                        sys_name, sys_descr, sys_location, uptime_seconds, uptime_human,
                        cpu_pct, mem_pct, interface_count, snmp_ok, error_detail, scanned_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(host_id) DO UPDATE SET
                        vendor=excluded.vendor, model=excluded.model, os_version=excluded.os_version,
                        serial_number=excluded.serial_number, sys_name=excluded.sys_name,
                        sys_descr=excluded.sys_descr, sys_location=excluded.sys_location,
                        uptime_seconds=excluded.uptime_seconds, uptime_human=excluded.uptime_human,
                        cpu_pct=excluded.cpu_pct, mem_pct=excluded.mem_pct,
                        interface_count=excluded.interface_count, snmp_ok=excluded.snmp_ok,
                        error_detail=excluded.error_detail, scanned_at=excluded.scanned_at
                    """,
                    (
                        r["host_id"], r["vendor"], r["model"], r["os_version"], r["serial_number"],
                        r["sys_name"], r["sys_descr"], r["sys_location"], r["uptime_seconds"],
                        r["uptime_human"], r["cpu_pct"], r["mem_pct"], r["interface_count"],
                        r["snmp_ok"], r["error_detail"], r["scanned_at"],
                    ),
                )

    return await get_inventory()


@router.get("/export.csv")
async def export_inventory_csv() -> StreamingResponse:
    items = _fetch_inventory_rows()
    buf = io.StringIO()
    writer = csv.writer(buf, delimiter=";", lineterminator="\r\n")
    writer.writerow([
        "Groupe", "Hôte", "Adresse IP", "Statut", "Constructeur", "Modèle",
        "Version OS", "N° Série", "Uptime", "CPU (%)", "Ports", "SNMP", "Dernier scan",
    ])
    for x in items:
        writer.writerow([
            x.get("host_group") or "",
            x.get("name") or "",
            x.get("address") or "",
            x.get("status") or "",
            x.get("vendor") or x.get("os_type") or "",
            x.get("model") or "",
            x.get("os_version") or "",
            x.get("serial_number") or "",
            x.get("uptime_human") or "",
            str(x["cpu_pct"]).replace(".", ",") if x.get("cpu_pct") is not None else "",
            x["interface_count"] if x.get("interface_count") is not None else "",
            "OK" if x.get("snmp_ok") == 1 else "Non scanné / Hors ligne",
            x.get("scanned_at") or "",
        ])
    buf.seek(0)
    return StreamingResponse(
        iter(["\ufeff" + buf.getvalue()]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="legion_network-inventaire.csv"'},
    )


@router.get("/export.pdf")
async def export_inventory_pdf() -> Response:
    items = _fetch_inventory_rows()
    pdf_bytes = build_inventory_pdf(items)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": 'attachment; filename="legion_network-inventaire.pdf"'},
    )
