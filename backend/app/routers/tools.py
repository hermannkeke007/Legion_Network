"""Network Diagnostic Toolbox (Traceroute, Port Scan, DNS, SSL Inspector) & Syslog Receiver router."""

from __future__ import annotations

import asyncio
import platform
import re
import socket
import time
from typing import Any, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from ..checks.ssl_check import inspect_ssl_certificate
from ..database import db_session
from ..syslog_server import syslog_server

router = APIRouter(prefix="/api", tags=["tools", "syslog"])

SAFE_TARGET_RE = re.compile(r"^[a-zA-Z0-9:][a-zA-Z0-9._:-]{0,254}$")

SCAN_PORT_CATALOG: list[tuple[int, str]] = [
    (21, "FTP"),
    (22, "SSH"),
    (23, "Telnet"),
    (25, "SMTP"),
    (53, "DNS"),
    (80, "HTTP"),
    (110, "POP3"),
    (123, "NTP"),
    (135, "MS-RPC"),
    (139, "NetBIOS"),
    (143, "IMAP"),
    (161, "SNMP"),
    (389, "LDAP"),
    (443, "HTTPS"),
    (445, "SMB"),
    (514, "Syslog/RSH"),
    (636, "LDAPS"),
    (1433, "MSSQL"),
    (3306, "MySQL"),
    (3389, "RDP"),
    (5432, "PostgreSQL"),
    (5900, "VNC"),
    (6379, "Redis"),
    (8006, "Proxmox VE"),
    (8080, "HTTP-Proxy"),
    (8443, "HTTPS-Alt"),
]


class TargetRequest(BaseModel):
    target: str = Field(..., min_length=1, max_length=255)
    port: int = Field(default=443, ge=1, le=65535)
    max_hops: int = Field(default=15, ge=3, le=30)


class SyslogStartRequest(BaseModel):
    port: int = Field(default=1514, ge=1, le=65535)


@router.post("/tools/traceroute")
async def run_traceroute(payload: TargetRequest) -> dict:
    target = payload.target.strip()
    if not SAFE_TARGET_RE.match(target):
        raise HTTPException(status_code=400, detail="Cible invalide")

    is_win = platform.system().lower().startswith("win")
    if is_win:
        cmd = ["tracert", "-d", "-h", str(payload.max_hops), "-w", "1000", target]
    else:
        cmd = ["traceroute", "-n", "-m", str(payload.max_hops), "-w", "1", target]

    t0 = time.perf_counter()
    try:
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        stdout_b, _ = await asyncio.wait_for(proc.communicate(), timeout=28.0)
        text = stdout_b.decode("cp850", errors="ignore") if is_win else stdout_b.decode("utf-8", errors="ignore")
    except asyncio.TimeoutError:
        try:
            proc.kill()
        except Exception:
            pass
        raise HTTPException(status_code=504, detail="Traceroute interrompu (délai dépassé)")

    hops: list[dict[str, Any]] = []
    for line in text.splitlines():
        m = re.match(r"^\s*(\d{1,2})\s+(.+)$", line)
        if not m:
            continue
        hop_num = int(m.group(1))
        rest = m.group(2).strip()
        ip_m = re.search(r"(\d+\.\d+\.\d+\.\d+)", rest)
        rtts = re.findall(r"(?:<)?(\d+(?:\.\d+)?)\s*ms", rest, re.IGNORECASE)
        avg_rtt = round(sum(float(x) for x in rtts) / len(rtts), 1) if rtts else None
        hops.append(
            {
                "hop": hop_num,
                "ip": ip_m.group(1) if ip_m else "*",
                "rtt_ms": avg_rtt,
                "raw": rest,
            }
        )

    return {
        "target": target,
        "duration_sec": round(time.perf_counter() - t0, 2),
        "hops": hops,
        "raw_output": text.strip(),
    }


@router.post("/tools/port-scan")
async def run_port_scan(payload: TargetRequest) -> dict:
    target = payload.target.strip()
    if not SAFE_TARGET_RE.match(target):
        raise HTTPException(status_code=400, detail="Cible invalide")

    t0 = time.perf_counter()

    async def probe(port: int, svc: str) -> dict[str, Any]:
        pt0 = time.perf_counter()
        try:
            _, writer = await asyncio.wait_for(asyncio.open_connection(target, port), timeout=0.9)
            ms = round((time.perf_counter() - pt0) * 1000, 1)
            writer.close()
            try:
                await writer.wait_closed()
            except Exception:
                pass
            return {"port": port, "service": svc, "open": True, "latency_ms": ms}
        except Exception:
            return {"port": port, "service": svc, "open": False, "latency_ms": None}

    results = await asyncio.gather(*[probe(p, name) for p, name in SCAN_PORT_CATALOG])
    open_ports = [r for r in results if r["open"]]
    return {
        "target": target,
        "scanned": len(results),
        "open_count": len(open_ports),
        "duration_sec": round(time.perf_counter() - t0, 2),
        "open_ports": open_ports,
        "all_ports": results,
    }


@router.post("/tools/dns-lookup")
async def run_dns_lookup(payload: TargetRequest) -> dict:
    target = payload.target.strip()
    if not SAFE_TARGET_RE.match(target):
        raise HTTPException(status_code=400, detail="Cible invalide")

    t0 = time.perf_counter()
    try:
        infos = await asyncio.to_thread(socket.getaddrinfo, target, None, 0, socket.SOCK_STREAM)
        ipv4 = sorted({i[4][0] for i in infos if i[0] == socket.AF_INET})
        ipv6 = sorted({i[4][0] for i in infos if i[0] == socket.AF_INET6})
        ptr = ""
        if ipv4:
            try:
                ptr = (await asyncio.to_thread(socket.gethostbyaddr, ipv4[0]))[0]
            except Exception:
                ptr = ""
        return {
            "target": target,
            "ipv4": ipv4,
            "ipv6": ipv6,
            "ptr": ptr,
            "duration_ms": round((time.perf_counter() - t0) * 1000, 1),
        }
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Résolution DNS échouée : {exc}")


@router.post("/tools/ssl-inspect")
async def run_ssl_inspect(payload: TargetRequest) -> dict:
    target = payload.target.strip()
    if not SAFE_TARGET_RE.match(target):
        raise HTTPException(status_code=400, detail="Cible invalide")
    try:
        return await inspect_ssl_certificate(target, port=payload.port, timeout=5.0)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Inspection SSL impossible : {exc}")


# ---------- Real-time Syslog Receiver API ----------


@router.get("/syslog/status")
async def get_syslog_status() -> dict:
    return syslog_server.status()


@router.post("/syslog/start")
async def start_syslog(payload: SyslogStartRequest) -> dict:
    try:
        return await syslog_server.start(port=payload.port)
    except OSError as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Impossible d'écouter sur UDP/{payload.port} ({exc}). Essayez le port 1514.",
        )


@router.post("/syslog/stop")
async def stop_syslog() -> dict:
    return await syslog_server.stop()


@router.post("/syslog/test")
async def send_test_syslog() -> dict:
    if not syslog_server.running:
        await syslog_server.start(port=syslog_server.port)
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        msg = b"<187>Legion_Network-Test: %LINK-3-UPDOWN: Interface GigabitEthernet0/1, changed state to up"
        sock.sendto(msg, ("127.0.0.1", syslog_server.port))
    finally:
        sock.close()
    await asyncio.sleep(0.1)
    return {"sent": True, "port": syslog_server.port}


@router.get("/syslog")
async def list_syslog(
    severity: Optional[str] = None,
    search: Optional[str] = None,
    limit: int = 150,
) -> dict:
    with db_session() as conn:
        query = "SELECT * FROM syslog_messages WHERE 1=1"
        params: list[Any] = []
        if severity and severity.upper() != "ALL":
            if severity.upper() == "HIGH":
                query += " AND severity <= 3"
            else:
                query += " AND severity_label = ?"
                params.append(severity.upper())
        if search:
            pat = f"%{search.lower()}%"
            query += " AND (LOWER(message) LIKE ? OR LOWER(source_ip) LIKE ? OR LOWER(host_name) LIKE ?)"
            params.extend([pat, pat, pat])
        query += " ORDER BY id DESC LIMIT ?"
        params.append(min(limit, 500))
        rows = conn.execute(query, params).fetchall()
    return {
        "status": syslog_server.status(),
        "messages": [dict(r) for r in rows],
    }


@router.delete("/syslog")
async def clear_syslog() -> dict:
    with db_session() as conn:
        conn.execute("DELETE FROM syslog_messages")
    return {"cleared": True}
