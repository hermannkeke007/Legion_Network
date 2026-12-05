"""Network CIDR auto-discovery scanner and SNMP IF-MIB interface discovery engine."""

from __future__ import annotations

import asyncio
import ipaddress
import platform
import re
import socket
import time
from typing import Any, Optional

from .checks.ping_check import run_ping_check
from .checks.snmp_check import snmp_get, snmp_walk
from .database import db_session
from .fingerprint import (
    classify_os,
    grab_http_fingerprint,
    grab_ssh_banner,
    read_arp_table,
)

COMMON_PORTS: list[tuple[int, str]] = [
    (22, "SSH"),
    (23, "Telnet"),
    (53, "DNS"),
    (80, "HTTP"),
    (135, "RPC"),
    (443, "HTTPS"),
    (445, "SMB"),
    (3389, "RDP"),
    (8006, "Proxmox"),
    (8080, "HTTP-Alt"),
]

IF_STATUS_NAMES = {
    1: "UP",
    2: "DOWN",
    3: "TESTING",
    4: "UNKNOWN",
    5: "DORMANT",
    6: "NOT_PRESENT",
    7: "LOWER_LAYER_DOWN",
}


def detect_local_subnets() -> list[dict[str, str]]:
    """Detect local IPv4 subnets on this Windows/Linux machine for 1-click scanning."""
    found: list[dict[str, str]] = []
    seen_cidrs: set[str] = set()

    if platform.system().lower().startswith("win"):
        import subprocess

        try:
            out = subprocess.check_output(
                ["ipconfig"], stderr=subprocess.DEVNULL, timeout=4
            ).decode("cp850", errors="ignore")
            current_adapter = "Interface locale"
            pending_ip: Optional[str] = None
            for raw_line in out.splitlines():
                line = raw_line.strip()
                if not line:
                    continue
                if raw_line and not raw_line.startswith(" ") and line.endswith(":"):
                    current_adapter = line.rstrip(":")
                    pending_ip = None
                    continue
                # Match IPv4 Address (FR & EN)
                ip_m = re.search(r"(?:IPv4|Adresse IPv4)[^:]*:\s*(\d+\.\d+\.\d+\.\d+)", line, re.IGNORECASE)
                if ip_m:
                    pending_ip = ip_m.group(1)
                    continue
                mask_m = re.search(r"(?:Subnet Mask|Masque de sous-r)[^:]*:\s*(\d+\.\d+\.\d+\.\d+)", line, re.IGNORECASE)
                if mask_m and pending_ip:
                    mask = mask_m.group(1)
                    try:
                        net = ipaddress.IPv4Network(f"{pending_ip}/{mask}", strict=False)
                        if not net.is_loopback and not net.is_link_local:
                            # Cap huge networks (/16, /8) to /24 around the local IP for fast scanning
                            scan_net = (
                                ipaddress.IPv4Network(f"{pending_ip}/24", strict=False)
                                if net.prefixlen < 22
                                else net
                            )
                            cidr = str(scan_net)
                            if cidr not in seen_cidrs:
                                seen_cidrs.add(cidr)
                                found.append(
                                    {
                                        "adapter": current_adapter,
                                        "local_ip": pending_ip,
                                        "cidr": cidr,
                                    }
                                )
                    except ValueError:
                        pass
                    pending_ip = None
        except Exception:
            pass

    if not found:
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            s.connect(("8.8.8.8", 80))
            local_ip = s.getsockname()[0]
            s.close()
            cidr = str(ipaddress.IPv4Network(f"{local_ip}/24", strict=False))
            found.append({"adapter": "Interface principale", "local_ip": local_ip, "cidr": cidr})
        except Exception:
            pass

    return found


def parse_target_ips(target: str, max_hosts: int = 256) -> list[str]:
    """Parse a CIDR block (192.168.1.0/24), IP range (192.168.1.1-50), or single IP."""
    text = target.strip()
    if "-" in text and "/" not in text:
        left, right = [p.strip() for p in text.split("-", 1)]
        start_ip = ipaddress.IPv4Address(left)
        if "." not in right:
            octets = left.split(".")
            octets[3] = right
            end_ip = ipaddress.IPv4Address(".".join(octets))
        else:
            end_ip = ipaddress.IPv4Address(right)
        if int(end_ip) < int(start_ip):
            raise ValueError("L'adresse IP de fin doit être supérieure à l'IP de début")
        count = int(end_ip) - int(start_ip) + 1
        if count > max_hosts:
            raise ValueError(f"Plage trop grande ({count} hôtes). Limite : {max_hosts} IP par scan.")
        return [str(ipaddress.IPv4Address(int(start_ip) + i)) for i in range(count)]

    if "/" in text:
        net = ipaddress.IPv4Network(text, strict=False)
        hosts = [str(ip) for ip in net.hosts()] if net.num_addresses > 2 else [str(ip) for ip in net]
        if len(hosts) > max_hosts:
            raise ValueError(
                f"Sous-réseau trop grand ({len(hosts)} hôtes). Utilisez un /24 ou plus petit (max {max_hosts} IP)."
            )
        return hosts

    # Single IP
    ip = ipaddress.IPv4Address(text)
    return [str(ip)]


async def _probe_tcp_port(ip: str, port: int, timeout: float = 0.45) -> bool:
    try:
        _, writer = await asyncio.wait_for(asyncio.open_connection(ip, port), timeout=timeout)
        writer.close()
        try:
            await writer.wait_closed()
        except Exception:
            pass
        return True
    except Exception:
        return False


def _reverse_dns(ip: str) -> str:
    try:
        host, _, _ = socket.gethostbyaddr(ip)
        return host
    except Exception:
        return ""


async def scan_subnet(
    target: str,
    snmp_community: str = "public",
    snmp_version: str = "2c",
    snmp_port: int = 161,
    probe_snmp: bool = True,
    probe_ports: bool = True,
) -> dict[str, Any]:
    """Scan a CIDR subnet / IP range concurrently with multi-signal OS fingerprinting."""
    t0 = time.perf_counter()
    ips = parse_target_ips(target, max_hosts=256)

    with db_session() as conn:
        existing_ips = {
            r["address"]: r["name"]
            for r in conn.execute("SELECT address, name FROM hosts").fetchall()
        }

    sem = asyncio.Semaphore(48)

    async def inspect_ip(ip: str) -> Optional[dict[str, Any]]:
        async with sem:
            ping_res = await run_ping_check(ip, {"count": 1, "timeout": 0.9})
            alive = ping_res.status != "CRITICAL"
            ttl = ping_res.perfdata.get("ttl") if ping_res.perfdata else None
            open_ports: list[int] = []

            if probe_ports:
                ports_to_check = [p for p, _ in COMMON_PORTS] if alive else [22, 80, 443, 445, 3389]
                checks = await asyncio.gather(
                    *[_probe_tcp_port(ip, p, timeout=0.45) for p in ports_to_check]
                )
                open_ports = [p for p, is_open in zip(ports_to_check, checks) if is_open]
                if open_ports:
                    alive = True

            if not alive:
                return None

            hostname = await asyncio.to_thread(_reverse_dns, ip)
            sys_descr = ""
            sys_name = ""
            snmp_reachable = False

            if probe_snmp and snmp_community:
                try:
                    d_resp = await snmp_get(
                        ip,
                        "1.3.6.1.2.1.1.1.0",
                        community=snmp_community,
                        port=snmp_port,
                        version=snmp_version,
                        timeout=0.85,
                    )
                    if d_resp.get("varbinds"):
                        vb = d_resp["varbinds"][0]
                        if vb["type"] not in ("NoSuchObject", "NoSuchInstance"):
                            sys_descr = str(vb["value"])
                            snmp_reachable = True
                    n_resp = await snmp_get(
                        ip,
                        "1.3.6.1.2.1.1.5.0",
                        community=snmp_community,
                        port=snmp_port,
                        version=snmp_version,
                        timeout=0.85,
                    )
                    if n_resp.get("varbinds"):
                        vb = n_resp["varbinds"][0]
                        if vb["type"] not in ("NoSuchObject", "NoSuchInstance") and vb["value"]:
                            sys_name = str(vb["value"])
                            snmp_reachable = True
                except Exception:
                    pass

            # Grab SSH banner & HTTP header/title concurrently if relevant ports are open
            ssh_task = grab_ssh_banner(ip, 22, timeout=0.85) if 22 in open_ports else asyncio.sleep(0, result="")
            http_task = (
                grab_http_fingerprint(ip, open_ports, timeout=1.1)
                if any(p in open_ports for p in (80, 443, 8080, 8006))
                else asyncio.sleep(0, result=("", ""))
            )
            ssh_banner, (http_server, http_title) = await asyncio.gather(ssh_task, http_task)

            return {
                "address": ip,
                "hostname": hostname,
                "latency_ms": ping_res.metric_value,
                "ttl": ttl,
                "open_ports": open_ports,
                "snmp_reachable": snmp_reachable,
                "sys_name": sys_name,
                "sys_descr": sys_descr,
                "ssh_banner": ssh_banner,
                "http_server": http_server,
                "http_title": http_title,
                "already_monitored": ip in existing_ips,
                "existing_host_name": existing_ips.get(ip),
            }

    raw_results = await asyncio.gather(*[inspect_ip(ip) for ip in ips])
    alive_items = [r for r in raw_results if r is not None]

    # Read local ARP table AFTER the ping sweep so LAN MAC addresses are freshly populated
    arp_map = await asyncio.to_thread(read_arp_table)

    devices: list[dict[str, Any]] = []
    for item in alive_items:
        ip = item["address"]
        mac = arp_map.get(ip, "")
        fp = classify_os(
            ip=ip,
            ttl=item["ttl"],
            open_ports=item["open_ports"],
            sys_descr=item["sys_descr"],
            ssh_banner=item["ssh_banner"],
            http_server=item["http_server"],
            http_title=item["http_title"],
            mac_address=mac,
        )
        best_name = (
            item["sys_name"].split(".")[0]
            if item["sys_name"]
            else item["hostname"].split(".")[0]
            if item["hostname"]
            else f"host-{ip.replace('.', '-')}"
        )
        best_name = re.sub(r"[^a-zA-Z0-9._-]", "-", best_name)[:60] or f"host-{ip}"

        devices.append(
            {
                **item,
                **fp,
                "suggested_name": best_name,
            }
        )

    devices.sort(key=lambda d: tuple(int(x) for x in d["address"].split(".")))

    return {
        "target": target,
        "scanned_count": len(ips),
        "found_count": len(devices),
        "duration_sec": round(time.perf_counter() - t0, 2),
        "devices": devices,
    }


async def fingerprint_single_host(
    address: str,
    snmp_community: str = "public",
    snmp_version: str = "2c",
    snmp_port: int = 161,
) -> dict[str, Any]:
    """Run deep OS fingerprinting on a single IP or hostname (for the Add Host auto-detect button)."""
    target = address.strip()
    try:
        resolved_ip = await asyncio.to_thread(socket.gethostbyname, target)
    except Exception:
        resolved_ip = target

    ping_res = await run_ping_check(resolved_ip, {"count": 2, "timeout": 1.5})
    ttl = ping_res.perfdata.get("ttl") if ping_res.perfdata else None

    ports_to_check = [p for p, _ in COMMON_PORTS]
    checks = await asyncio.gather(
        *[_probe_tcp_port(resolved_ip, p, timeout=0.65) for p in ports_to_check]
    )
    open_ports = [p for p, ok in zip(ports_to_check, checks) if ok]

    hostname = await asyncio.to_thread(_reverse_dns, resolved_ip)
    sys_descr = ""
    sys_name = ""
    snmp_reachable = False

    if snmp_community:
        try:
            d_resp = await snmp_get(resolved_ip, "1.3.6.1.2.1.1.1.0", snmp_community, snmp_port, snmp_version, 1.2)
            if d_resp.get("varbinds") and d_resp["varbinds"][0]["type"] not in ("NoSuchObject", "NoSuchInstance"):
                sys_descr = str(d_resp["varbinds"][0]["value"])
                snmp_reachable = True
            n_resp = await snmp_get(resolved_ip, "1.3.6.1.2.1.1.5.0", snmp_community, snmp_port, snmp_version, 1.2)
            if n_resp.get("varbinds") and n_resp["varbinds"][0]["type"] not in ("NoSuchObject", "NoSuchInstance"):
                sys_name = str(n_resp["varbinds"][0]["value"] or "")
        except Exception:
            pass

    ssh_task = grab_ssh_banner(resolved_ip, 22, timeout=1.0) if 22 in open_ports else asyncio.sleep(0, result="")
    http_task = (
        grab_http_fingerprint(resolved_ip, open_ports, timeout=1.4)
        if any(p in open_ports for p in (80, 443, 8080, 8006))
        else asyncio.sleep(0, result=("", ""))
    )
    ssh_banner, (http_server, http_title) = await asyncio.gather(ssh_task, http_task)
    arp_map = await asyncio.to_thread(read_arp_table)
    mac = arp_map.get(resolved_ip, "")

    fp = classify_os(
        ip=resolved_ip,
        ttl=ttl,
        open_ports=open_ports,
        sys_descr=sys_descr,
        ssh_banner=ssh_banner,
        http_server=http_server,
        http_title=http_title,
        mac_address=mac,
    )
    best_name = (
        sys_name.split(".")[0]
        if sys_name
        else hostname.split(".")[0]
        if hostname
        else f"host-{resolved_ip.replace('.', '-')}"
    )
    best_name = re.sub(r"[^a-zA-Z0-9._-]", "-", best_name)[:60] or target

    return {
        "address": target,
        "resolved_ip": resolved_ip,
        "reachable": ping_res.status != "CRITICAL" or len(open_ports) > 0 or snmp_reachable,
        "latency_ms": ping_res.metric_value,
        "suggested_name": best_name,
        "hostname": hostname,
        "open_ports": open_ports,
        "snmp_reachable": snmp_reachable,
        "sys_name": sys_name,
        "sys_descr": sys_descr,
        **fp,
    }


def _format_speed(bps: Any) -> str:
    try:
        val = int(bps)
    except Exception:
        return "—"
    if val <= 0:
        return "—"
    if val >= 1_000_000_000:
        return f"{val / 1_000_000_000:.1f} Gbps".replace(".0 ", " ")
    if val >= 1_000_000:
        return f"{val / 1_000_000:.0f} Mbps"
    if val >= 1_000:
        return f"{val / 1_000:.0f} Kbps"
    return f"{val} bps"


async def discover_snmp_interfaces(
    host: str,
    community: str = "public",
    port: int = 161,
    version: str = "2c",
    timeout: float = 2.5,
    max_interfaces: int = 64,
) -> dict[str, Any]:
    """Walk IF-MIB tables on a real SNMP device to enumerate network interfaces."""
    # Walk ifDescr, ifOperStatus, ifAdminStatus, ifSpeed, ifInOctets, ifAlias concurrently
    sys_name = ""
    sys_descr = ""
    try:
        sn = await snmp_get(host, "1.3.6.1.2.1.1.5.0", community, port, version, timeout)
        if sn.get("varbinds"):
            sys_name = str(sn["varbinds"][0]["value"] or "")
        sd = await snmp_get(host, "1.3.6.1.2.1.1.1.0", community, port, version, timeout)
        if sd.get("varbinds"):
            sys_descr = str(sd["varbinds"][0]["value"] or "")
    except Exception as exc:
        raise RuntimeError(
            f"Impossible de joindre l'agent SNMP sur {host}:{port} (communauté '{community}') : {exc}"
        )

    descr_rows, admin_rows, oper_rows, speed_rows, in_rows, alias_rows = await asyncio.gather(
        snmp_walk(host, "1.3.6.1.2.1.2.2.1.2", community, port, version, timeout, max_interfaces),
        snmp_walk(host, "1.3.6.1.2.1.2.2.1.7", community, port, version, timeout, max_interfaces),
        snmp_walk(host, "1.3.6.1.2.1.2.2.1.8", community, port, version, timeout, max_interfaces),
        snmp_walk(host, "1.3.6.1.2.1.2.2.1.5", community, port, version, timeout, max_interfaces),
        snmp_walk(host, "1.3.6.1.2.1.2.2.1.10", community, port, version, timeout, max_interfaces),
        snmp_walk(host, "1.3.6.1.2.1.31.1.1.1.18", community, port, version, timeout, max_interfaces),
        return_exceptions=True,
    )

    def to_index_map(rows: Any, base_prefix: str) -> dict[str, Any]:
        if isinstance(rows, Exception) or not isinstance(rows, list):
            return {}
        out: dict[str, Any] = {}
        pref = base_prefix.rstrip(".") + "."
        for r in rows:
            oid = str(r["oid"])
            if oid.startswith(pref):
                idx = oid[len(pref):]
                out[idx] = r["value"]
        return out

    descrs = to_index_map(descr_rows, "1.3.6.1.2.1.2.2.1.2")
    admins = to_index_map(admin_rows, "1.3.6.1.2.1.2.2.1.7")
    opers = to_index_map(oper_rows, "1.3.6.1.2.1.2.2.1.8")
    speeds = to_index_map(speed_rows, "1.3.6.1.2.1.2.2.1.5")
    in_octs = to_index_map(in_rows, "1.3.6.1.2.1.2.2.1.10")
    aliases = to_index_map(alias_rows, "1.3.6.1.2.1.31.1.1.1.18")

    indices = sorted(descrs.keys(), key=lambda x: int(x) if x.isdigit() else 999999)
    interfaces: list[dict[str, Any]] = []

    for idx in indices:
        oper_code = int(opers.get(idx, 4)) if str(opers.get(idx, "")).isdigit() else 4
        admin_code = int(admins.get(idx, 4)) if str(admins.get(idx, "")).isdigit() else 4
        interfaces.append(
            {
                "if_index": idx,
                "name": str(descrs[idx]),
                "alias": str(aliases.get(idx, "") or ""),
                "admin_status": IF_STATUS_NAMES.get(admin_code, str(admin_code)),
                "oper_status": IF_STATUS_NAMES.get(oper_code, str(oper_code)),
                "oper_code": oper_code,
                "speed_bps": speeds.get(idx),
                "speed_label": _format_speed(speeds.get(idx)),
                "in_octets": in_octs.get(idx),
                "oper_oid": f"1.3.6.1.2.1.2.2.1.8.{idx}",
                "in_octets_oid": f"1.3.6.1.2.1.2.2.1.10.{idx}",
            }
        )

    return {
        "host": host,
        "sys_name": sys_name,
        "sys_descr": sys_descr,
        "interface_count": len(interfaces),
        "interfaces": interfaces,
    }
