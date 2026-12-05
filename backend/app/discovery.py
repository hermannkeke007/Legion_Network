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

COMMON_PORTS: list[tuple[int, str]] = [
    (22, "SSH"),
    (23, "Telnet"),
    (53, "DNS"),
    (80, "HTTP"),
    (443, "HTTPS"),
    (445, "SMB"),
    (3389, "RDP"),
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


def _classify_device(
    sys_descr: str, open_ports: list[int], ip: str
) -> tuple[str, str, str]:
    """Infer (os_type, suggested_template, host_group) from SNMP sysDescr and open ports."""
    low = sys_descr.lower()
    if "cisco" in low or "catalyst" in low or "ios" in low:
        return "Cisco IOS", "cisco_switch", "Network Switches"
    if "fortigate" in low or "fortios" in low:
        return "FortiOS", "fortigate_fw", "Security / Firewalls"
    if "mikrotik" in low or "routeros" in low or "juniper" in low or "aruba" in low or "ubiquiti" in low:
        return "Network OS", "router_gateway", "Network Switches"
    if "linux" in low or "ubuntu" in low or "debian" in low or "centos" in low or "red hat" in low:
        return "Linux", "linux_server", "Linux Servers"
    if "windows" in low:
        return "Windows", "windows_server", "Windows Servers"

    port_set = set(open_ports)
    if 3389 in port_set or 445 in port_set:
        return "Windows", "windows_server", "Windows Servers"
    if 53 in port_set and (80 in port_set or 443 in port_set):
        return "Router / Gateway", "router_gateway", "Gateways"
    if 22 in port_set and not (80 in port_set or 443 in port_set):
        return "Linux / Network", "linux_server", "Linux Servers"
    if 80 in port_set or 443 in port_set:
        return "Web / Appliance", "web_server", "Web Services"
    if ip.endswith(".1") or ip.endswith(".254"):
        return "Router / Gateway", "router_gateway", "Gateways"
    return "Generic", "generic_ping", "Réseau"


async def scan_subnet(
    target: str,
    snmp_community: str = "public",
    snmp_version: str = "2c",
    snmp_port: int = 161,
    probe_snmp: bool = True,
    probe_ports: bool = True,
) -> dict[str, Any]:
    """Scan a CIDR subnet / IP range concurrently and return discovered devices."""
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
            open_ports: list[int] = []

            if probe_ports:
                # If ICMP succeeded scan all common ports; if ICMP blocked, probe key TCP ports to catch firewalled hosts
                ports_to_check = [p for p, _ in COMMON_PORTS] if alive else [22, 80, 443, 3389]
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
                        timeout=0.9,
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
                        timeout=0.9,
                    )
                    if n_resp.get("varbinds"):
                        vb = n_resp["varbinds"][0]
                        if vb["type"] not in ("NoSuchObject", "NoSuchInstance") and vb["value"]:
                            sys_name = str(vb["value"])
                            snmp_reachable = True
                except Exception:
                    pass

            os_type, suggested_template, host_group = _classify_device(sys_descr, open_ports, ip)
            best_name = (
                sys_name.split(".")[0]
                if sys_name
                else hostname.split(".")[0]
                if hostname
                else f"host-{ip.replace('.', '-')}"
            )
            # Sanitize name
            best_name = re.sub(r"[^a-zA-Z0-9._-]", "-", best_name)[:60] or f"host-{ip}"

            return {
                "address": ip,
                "suggested_name": best_name,
                "hostname": hostname,
                "latency_ms": ping_res.metric_value,
                "open_ports": open_ports,
                "snmp_reachable": snmp_reachable,
                "sys_name": sys_name,
                "sys_descr": sys_descr,
                "os_type": os_type,
                "host_group": host_group,
                "suggested_template": suggested_template,
                "already_monitored": ip in existing_ips,
                "existing_host_name": existing_ips.get(ip),
            }

    raw_results = await asyncio.gather(*[inspect_ip(ip) for ip in ips])
    devices = [r for r in raw_results if r is not None]
    devices.sort(key=lambda d: tuple(int(x) for x in d["address"].split(".")))

    return {
        "target": target,
        "scanned_count": len(ips),
        "found_count": len(devices),
        "duration_sec": round(time.perf_counter() - t0, 2),
        "devices": devices,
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
