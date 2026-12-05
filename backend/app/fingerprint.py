"""Multi-signal OS Fingerprinting engine (SNMP, SSH banner, HTTP/HTTPS, ICMP TTL, ARP/MAC OUI, Ports)."""

from __future__ import annotations

import asyncio
import platform
import re
import subprocess
from typing import Any, Optional

import httpx

# Curated MAC OUI prefix (XX:XX:XX) -> Hardware / Network Vendor
MAC_OUI_VENDORS: dict[str, str] = {
    # Virtualization & Hypervisors
    "00:05:69": "VMware",
    "00:0C:29": "VMware",
    "00:1C:14": "VMware",
    "00:50:56": "VMware",
    "08:00:27": "Oracle VirtualBox",
    "00:15:5D": "Microsoft Hyper-V",
    "52:54:00": "QEMU / KVM / Proxmox",
    "BC:24:11": "Proxmox VE",
    "00:16:3E": "Xen / XCP-ng",
    # Cisco Systems
    "00:00:0C": "Cisco",
    "00:01:42": "Cisco",
    "00:0A:41": "Cisco",
    "00:1B:D5": "Cisco",
    "00:1E:13": "Cisco",
    "00:21:55": "Cisco",
    "00:26:0B": "Cisco",
    "00:50:0F": "Cisco",
    "00:D0:BA": "Cisco",
    "0C:27:24": "Cisco",
    "1C:DF:0F": "Cisco",
    "2C:3F:38": "Cisco",
    "34:A8:4E": "Cisco",
    "58:AC:78": "Cisco",
    "68:99:CD": "Cisco",
    "70:81:05": "Cisco",
    "88:5A:92": "Cisco",
    "A4:93:4C": "Cisco",
    "C4:71:FE": "Cisco",
    "D0:C2:82": "Cisco",
    "F4:CF:E2": "Cisco",
    # Fortinet
    "00:09:0F": "Fortinet",
    "08:5B:0E": "Fortinet",
    "70:4C:A5": "Fortinet",
    "90:6C:AC": "Fortinet",
    "E8:1C:BA": "Fortinet",
    # MikroTik
    "00:0C:42": "MikroTik",
    "18:FD:74": "MikroTik",
    "2C:C8:1B": "MikroTik",
    "48:8F:5A": "MikroTik",
    "4C:5E:0C": "MikroTik",
    "64:D1:54": "MikroTik",
    "74:4D:28": "MikroTik",
    "B8:69:F4": "MikroTik",
    "C4:AD:34": "MikroTik",
    "D4:01:C3": "MikroTik",
    "DC:2C:6E": "MikroTik",
    "E4:8D:8C": "MikroTik",
    # Ubiquiti
    "00:27:22": "Ubiquiti",
    "04:18:D6": "Ubiquiti",
    "18:E8:29": "Ubiquiti",
    "24:5A:4C": "Ubiquiti",
    "44:D9:E7": "Ubiquiti",
    "68:72:51": "Ubiquiti",
    "74:83:C2": "Ubiquiti",
    "78:8A:20": "Ubiquiti",
    "80:2A:A8": "Ubiquiti",
    "B4:FB:E4": "Ubiquiti",
    "DC:9F:DB": "Ubiquiti",
    "E0:63:DA": "Ubiquiti",
    "F0:9F:C2": "Ubiquiti",
    "FC:EC:DA": "Ubiquiti",
    # Juniper / HPE / Aruba
    "00:05:85": "Juniper",
    "00:10:DB": "Juniper",
    "00:12:1E": "Juniper",
    "28:C0:DA": "Juniper",
    "00:0B:86": "Aruba / HPE",
    "00:1A:1E": "Aruba / HPE",
    "24:DE:C6": "Aruba / HPE",
    "9C:1C:12": "Aruba / HPE",
    "00:17:A4": "HP / HPE",
    "00:25:B3": "HP / HPE",
    "3C:D9:2B": "HP / HPE",
    "D4:C9:EF": "HP / HPE",
    # TP-Link / Netgear / D-Link / ASUS / ISP Routers (FR)
    "00:27:19": "TP-Link",
    "14:CC:20": "TP-Link",
    "50:C7:BF": "TP-Link",
    "60:E3:27": "TP-Link",
    "98:DA:C4": "TP-Link",
    "B0:BE:76": "TP-Link",
    "C0:25:E9": "TP-Link",
    "E8:94:F6": "TP-Link",
    "00:14:6C": "Netgear",
    "20:4E:7F": "Netgear",
    "A0:21:B7": "Netgear",
    "C4:04:15": "Netgear",
    "00:1B:11": "D-Link",
    "1C:7E:E5": "D-Link",
    "04:92:26": "ASUS",
    "1C:87:2C": "ASUS",
    "2C:56:DC": "ASUS",
    "F4:CA:E5": "Freebox (Free SAS)",
    "68:A3:78": "Freebox (Free SAS)",
    "E4:9E:12": "Freebox (Free SAS)",
    "18:62:2C": "Sagemcom (Box ISP)",
    "34:8A:AE": "Sagemcom (Box ISP)",
    "58:96:30": "Sagemcom (Box ISP)",
    "7C:03:D8": "Sagemcom (Box ISP)",
    "90:4D:4A": "Sagemcom (Box ISP)",
    "A0:1B:29": "Sagemcom (Box ISP)",
    "E8:AD:A6": "Sagemcom (Box ISP)",
    # Raspberry Pi / Single-board
    "B8:27:EB": "Raspberry Pi",
    "DC:A6:32": "Raspberry Pi",
    "E4:5F:01": "Raspberry Pi",
    "28:CD:C1": "Raspberry Pi",
    "D8:3A:DD": "Raspberry Pi",
    "2C:CF:67": "Raspberry Pi",
    # NAS & Cameras
    "00:11:32": "Synology NAS",
    "90:09:D0": "Synology NAS",
    "00:08:9B": "QNAP NAS",
    "24:5E:BE": "QNAP NAS",
    "44:19:B6": "Hikvision",
    "C0:56:E3": "Hikvision",
    "BC:AD:28": "Hikvision",
    # Servers & PCs (Dell, Lenovo, Intel, Realtek, Apple, Samsung)
    "00:14:22": "Dell",
    "18:03:73": "Dell",
    "24:B6:FD": "Dell",
    "D4:BE:D9": "Dell",
    "F0:1F:AF": "Dell",
    "00:1B:21": "Intel",
    "3C:97:0E": "Lenovo",
    "54:EE:75": "Lenovo",
    "00:1E:67": "Intel",
    "68:05:CA": "Intel",
    "A4:4C:C8": "Dell",
    "00:E0:4C": "Realtek",
    "00:03:93": "Apple",
    "00:1C:B3": "Apple",
    "3C:07:54": "Apple",
    "A4:5E:60": "Apple",
    "DC:A9:04": "Apple",
    "F0:18:98": "Apple",
    "00:16:32": "Samsung",
    "50:B7:C3": "Samsung",
    "88:32:9B": "Samsung",
}


def read_arp_table() -> dict[str, str]:
    """Read local ARP cache (Windows `arp -a` or Linux `/proc/net/arp`) -> {ip: 'AA:BB:CC:DD:EE:FF'}."""
    table: dict[str, str] = {}
    if platform.system().lower().startswith("win"):
        try:
            out = subprocess.check_output(
                ["arp", "-a"], stderr=subprocess.DEVNULL, timeout=3
            ).decode("cp850", errors="ignore")
            for line in out.splitlines():
                m = re.search(
                    r"(\d+\.\d+\.\d+\.\d+)\s+([0-9a-fA-F]{2}(?:-[0-9a-fA-F]{2}){5})",
                    line,
                )
                if m:
                    ip = m.group(1)
                    mac = m.group(2).replace("-", ":").upper()
                    if mac not in ("FF:FF:FF:FF:FF:FF", "00:00:00:00:00:00"):
                        table[ip] = mac
        except Exception:
            pass
    else:
        try:
            with open("/proc/net/arp", "r", encoding="utf-8") as fh:
                for line in fh.readlines()[1:]:
                    parts = line.split()
                    if len(parts) >= 4:
                        ip, mac = parts[0], parts[3].upper()
                        if mac != "00:00:00:00:00:00":
                            table[ip] = mac
        except Exception:
            pass
    return table


def lookup_mac_vendor(mac: str) -> str:
    if not mac:
        return ""
    norm = mac.replace("-", ":").upper()
    prefix = norm[:8]
    return MAC_OUI_VENDORS.get(prefix, "")


async def grab_ssh_banner(ip: str, port: int = 22, timeout: float = 0.9) -> str:
    """Read the initial SSH protocol banner (e.g. 'SSH-2.0-OpenSSH_9.6p1 Ubuntu-3ubuntu13')."""
    try:
        reader, writer = await asyncio.wait_for(asyncio.open_connection(ip, port), timeout=timeout)
        try:
            raw = await asyncio.wait_for(reader.readline(), timeout=timeout)
            banner = raw.decode("utf-8", errors="ignore").strip()
            return banner[:120] if banner.startswith("SSH-") else ""
        finally:
            writer.close()
            try:
                await writer.wait_closed()
            except Exception:
                pass
    except Exception:
        return ""


async def grab_http_fingerprint(
    ip: str, open_ports: list[int], timeout: float = 1.2
) -> tuple[str, str]:
    """Probe the first available web port to extract HTTP Server header and HTML <title>."""
    candidates: list[tuple[str, int]] = []
    if 8006 in open_ports:
        candidates.append(("https", 8006))
    if 443 in open_ports:
        candidates.append(("https", 443))
    if 80 in open_ports:
        candidates.append(("http", 80))
    if 8080 in open_ports:
        candidates.append(("http", 8080))

    if not candidates:
        return "", ""

    async with httpx.AsyncClient(
        timeout=timeout,
        verify=False,
        follow_redirects=True,
        headers={"User-Agent": "Legion_Network-Scanner/1.0"},
    ) as client:
        for scheme, port in candidates[:2]:
            port_part = "" if (scheme == "http" and port == 80) or (scheme == "https" and port == 443) else f":{port}"
            url = f"{scheme}://{ip}{port_part}/"
            try:
                resp = await client.get(url)
                server_hdr = resp.headers.get("server", "").strip()[:80]
                powered = resp.headers.get("x-powered-by", "").strip()[:40]
                if powered and powered.lower() not in server_hdr.lower():
                    server_hdr = f"{server_hdr} ({powered})".strip()
                title_m = re.search(r"<title[^>]*>(.*?)</title>", resp.text[:4096], re.IGNORECASE | re.DOTALL)
                title = re.sub(r"\s+", " ", title_m.group(1)).strip()[:80] if title_m else ""
                if server_hdr or title:
                    return server_hdr, title
            except Exception:
                continue
    return "", ""


def classify_os(
    ip: str,
    ttl: Optional[int] = None,
    open_ports: Optional[list[int]] = None,
    sys_descr: str = "",
    ssh_banner: str = "",
    http_server: str = "",
    http_title: str = "",
    mac_address: str = "",
) -> dict[str, Any]:
    """Fuse SNMP, SSH banner, HTTP server/title, ICMP TTL, open ports & MAC OUI into an OS verdict."""
    ports = set(open_ports or [])
    vendor = lookup_mac_vendor(mac_address)
    evidence: list[str] = []

    if ttl is not None:
        if ttl <= 64:
            evidence.append(f"TTL={ttl} (Linux/Unix)")
        elif ttl <= 128:
            evidence.append(f"TTL={ttl} (Windows)")
        else:
            evidence.append(f"TTL={ttl} (Réseau/IOS)")
    if vendor:
        evidence.append(f"MAC: {vendor}")
    if ssh_banner:
        evidence.append(f"SSH: {ssh_banner[:42]}")
    if http_server:
        evidence.append(f"HTTP: {http_server[:34]}")
    elif http_title:
        evidence.append(f"Web: {http_title[:34]}")

    os_type = "Generic"
    confidence = 35
    suggested_template = "generic_ping"
    host_group = "Réseau"

    sd = sys_descr.lower()
    sb = ssh_banner.lower()
    hs = f"{http_server} {http_title}".lower()
    vn = vendor.lower()

    # --- Tier 1: SNMP sysDescr (highest precision: 95-99%) ---
    if sd:
        evidence.insert(0, "SNMP sysDescr")
        if "cisco" in sd or "catalyst" in sd or "ios" in sd:
            os_type = "Cisco IOS-XE" if "ios-xe" in sd or "ios xe" in sd else "Cisco IOS"
            confidence, suggested_template, host_group = 99, "cisco_switch", "Network Switches"
        elif "fortigate" in sd or "fortios" in sd:
            os_type, confidence, suggested_template, host_group = "FortiOS (FortiGate)", 99, "fortigate_fw", "Security / Firewalls"
        elif "mikrotik" in sd or "routeros" in sd:
            os_type, confidence, suggested_template, host_group = "MikroTik RouterOS", 98, "router_gateway", "Network Switches"
        elif "juniper" in sd or "junos" in sd:
            os_type, confidence, suggested_template, host_group = "Juniper Junos", 98, "cisco_switch", "Network Switches"
        elif "ubuntu" in sd:
            os_type, confidence, suggested_template, host_group = "Ubuntu Linux", 98, "linux_server", "Linux Servers"
        elif "debian" in sd:
            os_type, confidence, suggested_template, host_group = "Debian Linux", 98, "linux_server", "Linux Servers"
        elif "linux" in sd:
            os_type, confidence, suggested_template, host_group = "Linux", 96, "linux_server", "Linux Servers"
        elif "windows" in sd:
            os_type, confidence, suggested_template, host_group = "Windows", 98, "windows_server", "Windows Servers"
        elif "synology" in sd:
            os_type, confidence, suggested_template, host_group = "Synology DSM (Linux)", 97, "linux_server", "Storage / NAS"
        else:
            os_type, confidence = sys_descr[:36].strip(), 90

    # --- Tier 2: SSH Banner (very high precision: 90-96%) ---
    elif sb:
        if "cisco" in sb:
            os_type, confidence, suggested_template, host_group = "Cisco IOS", 96, "cisco_switch", "Network Switches"
        elif "rosssh" in sb or "mikrotik" in sb:
            os_type, confidence, suggested_template, host_group = "MikroTik RouterOS", 96, "router_gateway", "Network Switches"
        elif "ubuntu" in sb:
            os_type, confidence, suggested_template, host_group = "Ubuntu Linux", 96, "linux_server", "Linux Servers"
        elif "debian" in sb:
            os_type, confidence, suggested_template, host_group = "Debian Linux", 96, "linux_server", "Linux Servers"
        elif "windows" in sb:
            os_type, confidence, suggested_template, host_group = "Windows (OpenSSH)", 95, "windows_server", "Windows Servers"
        elif "freebsd" in sb:
            os_type, confidence, suggested_template, host_group = "FreeBSD / pfSense", 94, "router_gateway", "Security / Firewalls"
        elif "dropbear" in sb:
            os_type, confidence, suggested_template, host_group = "Embedded Linux / OpenWrt", 91, "router_gateway", "Gateways"
        elif "forti" in sb:
            os_type, confidence, suggested_template, host_group = "FortiOS (FortiGate)", 95, "fortigate_fw", "Security / Firewalls"
        elif "openssh" in sb:
            os_type, confidence, suggested_template, host_group = "Linux / Unix (SSH)", 88, "linux_server", "Linux Servers"

    # --- Tier 3: HTTP Server / Title fingerprint (85-95%) ---
    if os_type in ("Generic", "Linux / Unix (SSH)") and hs.strip():
        if "proxmox" in hs or 8006 in ports:
            os_type, confidence, suggested_template, host_group = "Proxmox VE (Linux)", 95, "linux_server", "Virtualization"
        elif "esxi" in hs or "vmware" in hs:
            os_type, confidence, suggested_template, host_group = "VMware ESXi", 94, "web_server", "Virtualization"
        elif "fortigate" in hs or "fortinet" in hs:
            os_type, confidence, suggested_template, host_group = "FortiOS (FortiGate)", 94, "fortigate_fw", "Security / Firewalls"
        elif "pfsense" in hs or "opnsense" in hs:
            os_type, confidence, suggested_template, host_group = "pfSense / OPNsense", 94, "router_gateway", "Security / Firewalls"
        elif "synology" in hs or "diskstation" in hs:
            os_type, confidence, suggested_template, host_group = "Synology DSM", 94, "web_server", "Storage / NAS"
        elif "mikrotik" in hs or "routeros" in hs:
            os_type, confidence, suggested_template, host_group = "MikroTik RouterOS", 93, "router_gateway", "Network Switches"
        elif "microsoft-iis" in hs or "microsoft-httpapi" in hs:
            os_type, confidence, suggested_template, host_group = "Windows Server (IIS)", 93, "windows_server", "Windows Servers"
        elif "openwrt" in hs or "luci" in hs:
            os_type, confidence, suggested_template, host_group = "OpenWrt Linux", 92, "router_gateway", "Gateways"
        elif "livebox" in hs or "freebox" in hs or "bbox" in hs or "sfr" in hs:
            os_type, confidence, suggested_template, host_group = "Box / Passerelle ISP", 92, "router_gateway", "Gateways"
        elif "cisco" in hs:
            os_type, confidence, suggested_template, host_group = "Cisco Network Device", 91, "cisco_switch", "Network Switches"
        elif "unifi" in hs or "ubiquiti" in hs:
            os_type, confidence, suggested_template, host_group = "Ubiquiti UniFi", 92, "router_gateway", "Network Switches"

    # --- Tier 4: Ports + ICMP TTL + MAC Vendor fusion ---
    if os_type == "Generic":
        if 3389 in ports or 445 in ports or 135 in ports:
            os_type = "Windows"
            confidence = 92 if (ttl is not None and 65 <= ttl <= 128) else 84
            suggested_template, host_group = "windows_server", "Windows Servers"
        elif "cisco" in vn:
            os_type, confidence, suggested_template, host_group = "Cisco IOS", 85, "cisco_switch", "Network Switches"
        elif "fortinet" in vn:
            os_type, confidence, suggested_template, host_group = "FortiOS (FortiGate)", 85, "fortigate_fw", "Security / Firewalls"
        elif "mikrotik" in vn:
            os_type, confidence, suggested_template, host_group = "MikroTik RouterOS", 85, "router_gateway", "Network Switches"
        elif "ubiquiti" in vn:
            os_type, confidence, suggested_template, host_group = "Ubiquiti Network", 84, "router_gateway", "Network Switches"
        elif "raspberry pi" in vn:
            os_type, confidence, suggested_template, host_group = "Raspberry Pi OS (Linux)", 86, "linux_server", "Linux Servers"
        elif "apple" in vn:
            os_type, confidence, suggested_template, host_group = "macOS / iOS (Apple)", 84, "generic_ping", "Postes & Mobiles"
        elif "synology" in vn or "qnap" in vn:
            os_type, confidence, suggested_template, host_group = f"{vendor} (Linux)", 85, "web_server", "Storage / NAS"
        elif "freebox" in vn or "sagemcom" in vn or "tp-link" in vn or "netgear" in vn:
            os_type, confidence, suggested_template, host_group = f"Routeur / Box ({vendor})", 82, "router_gateway", "Gateways"
        elif ttl is not None:
            if ttl > 128:
                os_type, confidence, suggested_template, host_group = "Équipement Réseau (Cisco/IOS)", 78, "cisco_switch", "Network Switches"
            elif ttl > 64:
                os_type, confidence, suggested_template, host_group = "Windows", 76, "windows_server", "Windows Servers"
            else:
                if 53 in ports and (80 in ports or 443 in ports):
                    os_type, confidence, suggested_template, host_group = "Routeur / Passerelle (Linux)", 78, "router_gateway", "Gateways"
                elif 80 in ports or 443 in ports:
                    os_type, confidence, suggested_template, host_group = "Linux / Appliance Web", 74, "web_server", "Web Services"
                else:
                    os_type, confidence, suggested_template, host_group = "Linux / Unix / Mobile", 70, "linux_server" if 22 in ports else "generic_ping", "Réseau"
        elif 80 in ports or 443 in ports:
            os_type, confidence, suggested_template, host_group = "Web / Appliance", 65, "web_server", "Web Services"

    # Refine vendor hint for virtual machines
    if vendor in ("VMware", "Oracle VirtualBox", "QEMU / KVM / Proxmox", "Microsoft Hyper-V") and vendor.lower() not in os_type.lower():
        if os_type != "Generic":
            os_type = f"{os_type} ({vendor} VM)"

    return {
        "os_type": os_type,
        "confidence": confidence,
        "evidence": evidence[:5],
        "ttl": ttl,
        "mac_address": mac_address,
        "vendor": vendor,
        "ssh_banner": ssh_banner,
        "http_server": http_server,
        "http_title": http_title,
        "suggested_template": suggested_template,
        "host_group": host_group,
    }
