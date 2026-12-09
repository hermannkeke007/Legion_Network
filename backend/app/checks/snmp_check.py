"""Pure-Python async SNMP v1/v2c check plugin (UDP GET & WALK) + realistic network device simulator."""

from __future__ import annotations

import asyncio
import math
import random
import socket
import time
from typing import Any, Optional

from . import CheckOutcome, evaluate_thresholds

# In-memory counter cache for real-time SNMP interface throughput (Rx/Tx bps delta)
# Key: (host_address, oid) -> (monotonic_ts, raw_octet_counter)
_SNMP_COUNTER_CACHE: dict[tuple[str, str], tuple[float, int]] = {}

_IF_OCTET_PREFIXES = (
    "1.3.6.1.2.1.2.2.1.10.",    # ifInOctets (32-bit)
    "1.3.6.1.2.1.2.2.1.16.",    # ifOutOctets (32-bit)
    "1.3.6.1.2.1.31.1.1.1.6.",  # ifHCInOctets (64-bit)
    "1.3.6.1.2.1.31.1.1.1.10.", # ifHCOutOctets (64-bit)
)


def format_rate_mbps(mbps: float) -> str:
    """Format a throughput value (in Mbps) cleanly as bps / kbps / Mbps / Gbps."""
    if mbps >= 1000.0:
        return f"{mbps / 1000.0:.2f} Gbps"
    if mbps >= 1.0:
        return f"{mbps:.2f} Mbps"
    kbps = mbps * 1000.0
    if kbps >= 1.0:
        return f"{kbps:.1f} kbps"
    return f"{int(round(kbps * 1000.0))} bps"


def _compute_rate_mbps(address: str, oid: str, raw_val: int, is_64bit: bool) -> Optional[float]:
    now_m = time.monotonic()
    key = (address, oid)
    prev = _SNMP_COUNTER_CACHE.get(key)
    _SNMP_COUNTER_CACHE[key] = (now_m, raw_val)
    if not prev:
        return None
    prev_ts, prev_val = prev
    dt = now_m - prev_ts
    if dt < 0.5:
        return None
    if raw_val >= prev_val:
        delta = raw_val - prev_val
    else:
        # Handle 32-bit or 64-bit counter wraparound
        modulus = (1 << 64) if is_64bit else (1 << 32)
        delta = (modulus - prev_val) + raw_val
    return round((delta * 8.0) / dt / 1_000_000.0, 6)


async def _fetch_interface_octets(
    address: str,
    if_index: str,
    community: str,
    port: int,
    version: str,
    timeout: float,
) -> tuple[Optional[int], Optional[int], bool]:
    """Fetch (in_octets, out_octets, is_64bit), preferring 64-bit HC counters on SNMP v2c."""
    if version != "1":
        hc_in_oid = f"1.3.6.1.2.1.31.1.1.1.6.{if_index}"
        hc_out_oid = f"1.3.6.1.2.1.31.1.1.1.10.{if_index}"
        try:
            r_in, r_out = await asyncio.gather(
                snmp_get(address, hc_in_oid, community=community, port=port, version=version, timeout=timeout),
                snmp_get(address, hc_out_oid, community=community, port=port, version=version, timeout=timeout),
            )
            vb_in = r_in["varbinds"][0] if r_in.get("varbinds") else None
            vb_out = r_out["varbinds"][0] if r_out.get("varbinds") else None
            if (
                vb_in
                and vb_out
                and isinstance(vb_in.get("value"), int)
                and isinstance(vb_out.get("value"), int)
            ):
                return int(vb_in["value"]), int(vb_out["value"]), True
        except Exception:
            pass

    # Fallback to standard 32-bit IF-MIB counters
    in_oid = f"1.3.6.1.2.1.2.2.1.10.{if_index}"
    out_oid = f"1.3.6.1.2.1.2.2.1.16.{if_index}"
    r_in, r_out = await asyncio.gather(
        snmp_get(address, in_oid, community=community, port=port, version=version, timeout=timeout),
        snmp_get(address, out_oid, community=community, port=port, version=version, timeout=timeout),
    )
    vb_in = r_in["varbinds"][0] if r_in.get("varbinds") else None
    vb_out = r_out["varbinds"][0] if r_out.get("varbinds") else None
    in_v = int(vb_in["value"]) if vb_in and isinstance(vb_in.get("value"), int) else None
    out_v = int(vb_out["value"]) if vb_out and isinstance(vb_out.get("value"), int) else None
    return in_v, out_v, False

# Common SNMP OID presets for Network Engineers (Cisco, FortiGate, MIB-II, Linux)
SNMP_PRESETS: list[dict[str, Any]] = [
    {
        "id": "sys_descr",
        "label": "System Description (MIB-II)",
        "oid": "1.3.6.1.2.1.1.1.0",
        "unit": "",
        "warning": None,
        "critical": None,
        "category": "MIB-II Standard",
    },
    {
        "id": "sys_uptime",
        "label": "System Uptime (MIB-II)",
        "oid": "1.3.6.1.2.1.1.3.0",
        "unit": "days",
        "warning": None,
        "critical": None,
        "category": "MIB-II Standard",
    },
    {
        "id": "if_oper_status",
        "label": "Interface OperStatus Gi1/0/1",
        "oid": "1.3.6.1.2.1.2.2.1.8.1",
        "unit": "state",
        "warning": None,
        "critical": None,
        "category": "Interfaces (IF-MIB)",
    },
    {
        "id": "if_in_traffic",
        "label": "Interface Traffic In (Mbps)",
        "oid": "1.3.6.1.2.1.2.2.1.10.1",
        "unit": "Mbps",
        "warning": 750.0,
        "critical": 920.0,
        "category": "Interfaces (IF-MIB)",
    },
    {
        "id": "cisco_cpu_5m",
        "label": "Cisco IOS CPU Load (5 min)",
        "oid": "1.3.6.1.4.1.9.9.109.1.1.1.1.8.1",
        "unit": "%",
        "warning": 75.0,
        "critical": 90.0,
        "category": "Cisco IOS / Catalyst",
    },
    {
        "id": "cisco_mem_used",
        "label": "Cisco Memory Usage (%)",
        "oid": "1.3.6.1.4.1.9.9.48.1.1.1.5.1",
        "unit": "%",
        "warning": 80.0,
        "critical": 92.0,
        "category": "Cisco IOS / Catalyst",
    },
    {
        "id": "fortigate_cpu",
        "label": "FortiGate CPU Usage (%)",
        "oid": "1.3.6.1.4.1.12356.101.4.1.3.0",
        "unit": "%",
        "warning": 75.0,
        "critical": 90.0,
        "category": "Fortinet FortiGate",
    },
    {
        "id": "fortigate_sessions",
        "label": "FortiGate Active Sessions",
        "oid": "1.3.6.1.4.1.12356.101.4.1.8.0",
        "unit": "sessions",
        "warning": 18000.0,
        "critical": 28000.0,
        "category": "Fortinet FortiGate",
    },
    {
        "id": "linux_load_1m",
        "label": "Linux UCD Load Average (1m)",
        "oid": "1.3.6.1.4.1.2021.10.1.3.1",
        "unit": "load",
        "warning": 4.0,
        "critical": 8.0,
        "category": "Linux Net-SNMP",
    },
    {
        "id": "bgp_peers",
        "label": "BGP Peer Sessions (BGP4-MIB)",
        "oid": "1.3.6.1.2.1.15.3.1.2",
        "unit": "peers",
        "warning": None,
        "critical": None,
        "category": "Routage BGP / OSPF",
    },
    {
        "id": "ospf_neighbors",
        "label": "OSPF Neighbors Full (OSPF-MIB)",
        "oid": "1.3.6.1.2.1.14.10.1.6",
        "unit": "neighbors",
        "warning": None,
        "critical": None,
        "category": "Routage BGP / OSPF",
    },
]

# ---------- Minimal ASN.1 / BER Encoder & Decoder for SNMP v1 / v2c ----------


def _encode_length(length: int) -> bytes:
    if length < 0x80:
        return bytes([length])
    chunks = []
    n = length
    while n > 0:
        chunks.append(n & 0xFF)
        n >>= 8
    chunks.reverse()
    return bytes([0x80 | len(chunks)]) + bytes(chunks)


def _encode_tlv(tag: int, value: bytes) -> bytes:
    return bytes([tag]) + _encode_length(len(value)) + value


def _encode_int(val: int) -> bytes:
    if val == 0:
        return _encode_tlv(0x02, b"\x00")
    raw = []
    n = val
    if n > 0:
        while n > 0:
            raw.append(n & 0xFF)
            n >>= 8
        raw.reverse()
        if raw[0] & 0x80:
            raw.insert(0, 0x00)
    else:
        byte_len = (n.bit_length() + 8) // 8
        return _encode_tlv(0x02, n.to_bytes(byte_len, "big", signed=True))
    return _encode_tlv(0x02, bytes(raw))


def _encode_octet_string(text: str) -> bytes:
    return _encode_tlv(0x04, text.encode("utf-8"))


def _encode_oid(oid: str) -> bytes:
    parts = [int(p) for p in oid.strip().lstrip(".").split(".") if p != ""]
    if len(parts) < 2:
        raise ValueError(f"Invalid OID: {oid}")
    out = bytearray([parts[0] * 40 + parts[1]])
    for sub in parts[2:]:
        if sub == 0:
            out.append(0)
        else:
            enc = []
            v = sub
            while v > 0:
                enc.append(v & 0x7F)
                v >>= 7
            enc.reverse()
            for i in range(len(enc) - 1):
                out.append(enc[i] | 0x80)
            out.append(enc[-1])
    return _encode_tlv(0x06, bytes(out))


def build_snmp_packet(
    oid: str,
    community: str = "public",
    version: str = "2c",
    request_id: int = 1,
    pdu_type: int = 0xA0,  # 0xA0 = GetRequest, 0xA1 = GetNextRequest
) -> bytes:
    ver_int = 0 if version == "1" else 1
    varbind = _encode_tlv(0x30, _encode_oid(oid) + b"\x05\x00")
    varbind_list = _encode_tlv(0x30, varbind)
    pdu_body = _encode_int(request_id) + _encode_int(0) + _encode_int(0) + varbind_list
    pdu = _encode_tlv(pdu_type, pdu_body)
    msg_body = _encode_int(ver_int) + _encode_octet_string(community) + pdu
    return _encode_tlv(0x30, msg_body)


def _read_tlv(data: bytes, offset: int) -> tuple[int, bytes, int]:
    if offset >= len(data):
        raise ValueError("Truncated BER TLV")
    tag = data[offset]
    offset += 1
    if offset >= len(data):
        raise ValueError("Truncated BER length")
    first = data[offset]
    offset += 1
    if first < 0x80:
        length = first
    else:
        num_bytes = first & 0x7F
        length = int.from_bytes(data[offset : offset + num_bytes], "big")
        offset += num_bytes
    value = data[offset : offset + length]
    return tag, value, offset + length


def _decode_oid(raw: bytes) -> str:
    if not raw:
        return ""
    first = raw[0]
    parts = [first // 40, first % 40]
    val = 0
    for b in raw[1:]:
        val = (val << 7) | (b & 0x7F)
        if not (b & 0x80):
            parts.append(val)
            val = 0
    return ".".join(str(p) for p in parts)


def _decode_value(tag: int, raw: bytes) -> tuple[str, Any]:
    if tag == 0x02:  # INTEGER
        return "INTEGER", int.from_bytes(raw, "big", signed=True) if raw else 0
    if tag == 0x04:  # OCTET STRING
        try:
            text = raw.decode("utf-8")
            if all(32 <= ord(ch) < 127 or ch in "\r\n\t" for ch in text):
                return "OCTET STRING", text
        except UnicodeDecodeError:
            pass
        return "HEX STRING", raw.hex(":")
    if tag == 0x05:  # NULL
        return "NULL", None
    if tag == 0x06:  # OID
        return "OID", _decode_oid(raw)
    if tag == 0x40:  # IpAddress
        return "IpAddress", ".".join(str(b) for b in raw)
    if tag == 0x41:  # Counter32
        return "Counter32", int.from_bytes(raw, "big", signed=False)
    if tag == 0x42:  # Gauge32
        return "Gauge32", int.from_bytes(raw, "big", signed=False)
    if tag == 0x43:  # TimeTicks (hundredths of a second)
        return "TimeTicks", int.from_bytes(raw, "big", signed=False)
    if tag == 0x46:  # Counter64
        return "Counter64", int.from_bytes(raw, "big", signed=False)
    if tag == 0x80:
        return "NoSuchObject", "No Such Object"
    if tag == 0x81:
        return "NoSuchInstance", "No Such Instance"
    if tag == 0x82:
        return "EndOfMibView", "End of MIB View"
    return f"TAG_0x{tag:02x}", raw.hex()


def parse_snmp_response(packet: bytes) -> dict[str, Any]:
    tag, msg_val, _ = _read_tlv(packet, 0)
    if tag != 0x30:
        raise ValueError("Invalid SNMP message sequence")
    _, _ver_raw, pos = _read_tlv(msg_val, 0)
    _, _comm_raw, pos = _read_tlv(msg_val, pos)
    pdu_tag, pdu_val, _ = _read_tlv(msg_val, pos)
    if pdu_tag != 0xA2:
        raise ValueError(f"Unexpected SNMP PDU tag: 0x{pdu_tag:02x}")

    _, req_id_raw, p = _read_tlv(pdu_val, 0)
    _, err_status_raw, p = _read_tlv(pdu_val, p)
    _, err_index_raw, p = _read_tlv(pdu_val, p)
    _, vbl_raw, _ = _read_tlv(pdu_val, p)

    error_status = int.from_bytes(err_status_raw, "big", signed=True) if err_status_raw else 0
    error_index = int.from_bytes(err_index_raw, "big", signed=True) if err_index_raw else 0

    varbinds: list[dict[str, Any]] = []
    vp = 0
    while vp < len(vbl_raw):
        _, vb_raw, vp = _read_tlv(vbl_raw, vp)
        _, oid_raw, vbp = _read_tlv(vb_raw, 0)
        val_tag, val_raw, _ = _read_tlv(vb_raw, vbp)
        oid_str = _decode_oid(oid_raw)
        val_type, value = _decode_value(val_tag, val_raw)
        varbinds.append({"oid": oid_str, "type": val_type, "value": value})

    return {
        "request_id": int.from_bytes(req_id_raw, "big", signed=True) if req_id_raw else 0,
        "error_status": error_status,
        "error_index": error_index,
        "varbinds": varbinds,
    }


def _udp_exchange(host: str, port: int, payload: bytes, timeout: float) -> bytes:
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.settimeout(timeout)
    try:
        sock.sendto(payload, (host, port))
        data, _ = sock.recvfrom(65535)
        return data
    finally:
        sock.close()


async def snmp_get(
    host: str,
    oid: str,
    community: str = "public",
    port: int = 161,
    version: str = "2c",
    timeout: float = 2.5,
) -> dict[str, Any]:
    req_id = random.randint(1, 0x7FFF)
    pkt = build_snmp_packet(oid, community, version, req_id, pdu_type=0xA0)
    resp_bytes = await asyncio.to_thread(_udp_exchange, host, port, pkt, timeout)
    return parse_snmp_response(resp_bytes)


async def snmp_walk(
    host: str,
    base_oid: str,
    community: str = "public",
    port: int = 161,
    version: str = "2c",
    timeout: float = 2.5,
    max_rows: int = 25,
) -> list[dict[str, Any]]:
    base = base_oid.strip().lstrip(".")
    current = base
    rows: list[dict[str, Any]] = []
    for _ in range(max_rows):
        req_id = random.randint(1, 0x7FFF)
        pkt = build_snmp_packet(current, community, version, req_id, pdu_type=0xA1)
        resp_bytes = await asyncio.to_thread(_udp_exchange, host, port, pkt, timeout)
        parsed = parse_snmp_response(resp_bytes)
        if parsed["error_status"] != 0 or not parsed["varbinds"]:
            break
        vb = parsed["varbinds"][0]
        next_oid = vb["oid"]
        if vb["type"] in ("EndOfMibView", "NoSuchObject", "NoSuchInstance"):
            break
        if next_oid == current or not (next_oid == base or next_oid.startswith(base + ".")):
            break
        rows.append(vb)
        current = next_oid
    return rows


# ---------- Simulated Virtual Network Device SNMP MIB ----------


def simulated_snmp_mib(host: str) -> list[dict[str, Any]]:
    """Return realistic MIB rows for simulated network gear (Cisco / FortiGate / Router)."""
    t = time.time()
    wave = math.sin(t / 45.0)
    if "10.0.0.254" in host or "fw" in host.lower():
        return [
            {"oid": "1.3.6.1.2.1.1.1.0", "type": "OCTET STRING", "value": "FortiGate-100F v7.4.4,build2662 (GA)"},
            {"oid": "1.3.6.1.2.1.1.3.0", "type": "TimeTicks", "value": int((48 * 86400 + (t % 86400)) * 100)},
            {"oid": "1.3.6.1.2.1.1.5.0", "type": "OCTET STRING", "value": "fw-edge-01.corp.local"},
            {"oid": "1.3.6.1.4.1.12356.101.4.1.3.0", "type": "Gauge32", "value": round(34 + 9 * wave + random.uniform(-2, 2), 1)},
            {"oid": "1.3.6.1.4.1.12356.101.4.1.4.0", "type": "Gauge32", "value": round(52 + 4 * wave, 1)},
            {"oid": "1.3.6.1.4.1.12356.101.4.1.8.0", "type": "Gauge32", "value": int(21400 + 1800 * wave + random.randint(-300, 300))},
            {"oid": "1.3.6.1.2.1.2.2.1.2.1", "type": "OCTET STRING", "value": "wan1 (ISP Primary 1G)"},
            {"oid": "1.3.6.1.2.1.2.2.1.8.1", "type": "INTEGER", "value": 1},
            {"oid": "1.3.6.1.2.1.2.2.1.10.1", "type": "Gauge32", "value": round(410 + 85 * wave + random.uniform(-15, 15), 1)},
        ]
    return [
        {"oid": "1.3.6.1.2.1.1.1.0", "type": "OCTET STRING", "value": "Cisco IOS XE Software, Catalyst L3 Switch C9300-48P, Version 17.9.4a"},
        {"oid": "1.3.6.1.2.1.1.3.0", "type": "TimeTicks", "value": int((124 * 86400 + (t % 86400)) * 100)},
        {"oid": "1.3.6.1.2.1.1.5.0", "type": "OCTET STRING", "value": "sw-core-01.corp.local"},
        {"oid": "1.3.6.1.4.1.9.9.109.1.1.1.1.8.1", "type": "Gauge32", "value": round(24 + 8 * wave + random.uniform(-2, 3), 1)},
        {"oid": "1.3.6.1.4.1.9.9.48.1.1.1.5.1", "type": "Gauge32", "value": round(46 + 3 * wave, 1)},
        {"oid": "1.3.6.1.2.1.2.2.1.2.1", "type": "OCTET STRING", "value": "GigabitEthernet1/0/1 (Uplink Core)"},
        {"oid": "1.3.6.1.2.1.2.2.1.8.1", "type": "INTEGER", "value": 1},
        {"oid": "1.3.6.1.2.1.2.2.1.10.1", "type": "Gauge32", "value": round(340 + 110 * wave + random.uniform(-20, 20), 1)},
        {"oid": "1.3.6.1.2.1.2.2.1.2.2", "type": "OCTET STRING", "value": "GigabitEthernet1/0/2 (DMZ Trunk)"},
        {"oid": "1.3.6.1.2.1.2.2.1.8.2", "type": "INTEGER", "value": 1},
        {"oid": "1.3.6.1.2.1.2.2.1.10.2", "type": "Gauge32", "value": round(185 + 45 * wave + random.uniform(-10, 10), 1)},
    ]


async def run_snmp_check(
    address: str,
    config: dict[str, Any],
    warning_threshold: Optional[float] = None,
    critical_threshold: Optional[float] = None,
    unit: str = "",
    is_simulated: bool = False,
    sim_profile: str = "healthy",
) -> CheckOutcome:
    oid = str(config.get("oid") or "1.3.6.1.2.1.1.3.0").strip().lstrip(".")
    community = str(config.get("community") or "public")
    port = int(config.get("port") or 161)
    version = str(config.get("version") or "2c")
    timeout = float(config.get("timeout") or 2.5)
    label = str(config.get("label") or oid)
    scale = float(config.get("scale") or 1.0)

    if is_simulated:
        if config.get("mode") in ("bgp_peers", "ospf_neighbors") or oid.startswith(
            ("1.3.6.1.2.1.15.3.1.2", "1.3.6.1.2.1.14.10.1.6")
        ):
            proto = "BGP" if (config.get("mode") == "bgp_peers" or oid.startswith("1.3.6.1.2.1.15.3.1.2")) else "OSPF"
            healthy_state = "Established" if proto == "BGP" else "Full"
            if sim_profile == "critical":
                return CheckOutcome(
                    status="CRITICAL",
                    output=f"{proto} CRITICAL - 1/3 voisins {healthy_state} — DOWN: 10.0.1.2, 10.0.1.3 [SIM]",
                    metric_value=1.0,
                    unit="peers" if proto == "BGP" else "neighbors",
                    duration_ms=8.5,
                    perfdata={"protocol": proto, "up": 1, "total": 3, "down_peers": ["10.0.1.2", "10.0.1.3"]},
                )
            if sim_profile == "warning":
                return CheckOutcome(
                    status="WARNING",
                    output=f"{proto} WARNING - 2/3 voisins {healthy_state} — DOWN: 10.0.1.3 [SIM]",
                    metric_value=2.0,
                    unit="peers" if proto == "BGP" else "neighbors",
                    duration_ms=7.2,
                    perfdata={"protocol": proto, "up": 2, "total": 3, "down_peers": ["10.0.1.3"]},
                )
            return CheckOutcome(
                status="OK",
                output=f"{proto} OK - 3/3 voisins {healthy_state} [SIM]",
                metric_value=3.0,
                unit="peers" if proto == "BGP" else "neighbors",
                duration_ms=6.1,
                perfdata={"protocol": proto, "up": 3, "total": 3, "down_peers": []},
            )
        return _simulate_snmp(address, oid, label, warning_threshold, critical_threshold, unit, sim_profile)

    t0 = time.perf_counter()
    try:
        # BGP4-MIB / OSPF-MIB Neighbor Watch mode (SNMP WALK table evaluation)
        is_bgp = config.get("mode") == "bgp_peers" or oid.startswith("1.3.6.1.2.1.15.3.1.2")
        is_ospf = config.get("mode") == "ospf_neighbors" or oid.startswith("1.3.6.1.2.1.14.10.1.6")
        if is_bgp or is_ospf:
            base_oid = "1.3.6.1.2.1.15.3.1.2" if is_bgp else "1.3.6.1.2.1.14.10.1.6"
            proto = "BGP" if is_bgp else "OSPF"
            target_state = 6 if is_bgp else 8
            state_names = (
                {1: "Idle", 2: "Connect", 3: "Active", 4: "OpenSent", 5: "OpenConfirm", 6: "Established"}
                if is_bgp
                else {1: "Down", 2: "Attempt", 3: "Init", 4: "2-Way", 5: "ExStart", 6: "Exchange", 7: "Loading", 8: "Full"}
            )
            rows = await snmp_walk(
                address, base_oid, community=community, port=port, version=version, timeout=timeout, max_rows=64
            )
            elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)
            if not rows:
                return CheckOutcome(
                    status="WARNING",
                    output=f"{proto} WARNING - Aucune session/voisin {proto} trouvé via SNMP ({base_oid})",
                    metric_value=0.0,
                    unit=unit or ("peers" if is_bgp else "neighbors"),
                    duration_ms=elapsed_ms,
                    perfdata={"protocol": proto, "up": 0, "total": 0, "down_peers": []},
                )
            up_count = 0
            down_list: list[str] = []
            for vb in rows:
                suffix = vb["oid"][len(base_oid) + 1 :] if vb["oid"].startswith(base_oid + ".") else vb["oid"]
                peer_id = ".".join(suffix.split(".")[:4]) if suffix.count(".") >= 3 else suffix
                st = int(vb["value"]) if isinstance(vb["value"], int) else 0
                if st == target_state:
                    up_count += 1
                else:
                    down_list.append(f"{peer_id}({state_names.get(st, str(st))})")
            total = len(rows)
            healthy_lbl = "Established" if is_bgp else "Full"
            if down_list:
                status = "CRITICAL"
                out_msg = f"{proto} CRITICAL - {up_count}/{total} {healthy_lbl} — DOWN: {', '.join(down_list[:6])}"
            else:
                status = "OK"
                out_msg = f"{proto} OK - {up_count}/{total} voisins {healthy_lbl}"
            return CheckOutcome(
                status=status,
                output=out_msg,
                metric_value=float(up_count),
                unit=unit or ("peers" if is_bgp else "neighbors"),
                duration_ms=elapsed_ms,
                perfdata={"protocol": proto, "up": up_count, "total": total, "down_peers": down_list},
            )
        # Real-time Interface Throughput mode (Rx / Tx Mbps via IF-MIB counter delta)
        if_index = str(config.get("if_index") or "").strip()
        is_iface_traffic = config.get("mode") == "interface_traffic" or oid.startswith(_IF_OCTET_PREFIXES)
        if is_iface_traffic:
            if not if_index and oid.startswith(_IF_OCTET_PREFIXES):
                if_index = oid.rsplit(".", 1)[-1]
            if if_index.isdigit():
                in_oct, out_oct, is_64 = await _fetch_interface_octets(
                    address, if_index, community, port, version, timeout
                )
                elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)
                if in_oct is None and out_oct is None:
                    return CheckOutcome(
                        status="UNKNOWN",
                        output=f"SNMP UNKNOWN - Aucun compteur d'octets pour l'interface #{if_index}",
                        metric_value=None,
                        unit="Mbps",
                        duration_ms=elapsed_ms,
                    )
                in_key_oid = f"if_in_{if_index}"
                out_key_oid = f"if_out_{if_index}"
                rx_mbps = _compute_rate_mbps(address, in_key_oid, in_oct, is_64) if in_oct is not None else None
                tx_mbps = _compute_rate_mbps(address, out_key_oid, out_oct, is_64) if out_oct is not None else None
                iface_name = str(config.get("interface_name") or label)

                if rx_mbps is None and tx_mbps is None:
                    return CheckOutcome(
                        status="OK",
                        output=f"SNMP OK - {iface_name} : initialisation compteur (débit réel au prochain check)",
                        metric_value=0.0,
                        unit="Mbps",
                        duration_ms=elapsed_ms,
                        perfdata={
                            "interface": iface_name,
                            "if_index": if_index,
                            "rx_mbps": 0.0,
                            "tx_mbps": 0.0,
                            "total_mbps": 0.0,
                        },
                    )

                rx_v = rx_mbps or 0.0
                tx_v = tx_mbps or 0.0
                total_v = round(rx_v + tx_v, 3)
                status = evaluate_thresholds(total_v, warning_threshold, critical_threshold)
                return CheckOutcome(
                    status=status,
                    output=f"SNMP {status} - {iface_name} : Rx {format_rate_mbps(rx_v)} | Tx {format_rate_mbps(tx_v)}",
                    metric_value=total_v,
                    unit="Mbps",
                    duration_ms=elapsed_ms,
                    perfdata={
                        "interface": iface_name,
                        "if_index": if_index,
                        "rx_mbps": round(rx_v, 6),
                        "tx_mbps": round(tx_v, 6),
                        "total_mbps": total_v,
                    },
                )

        parsed = await snmp_get(address, oid, community=community, port=port, version=version, timeout=timeout)
        elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)
        if parsed["error_status"] != 0:
            return CheckOutcome(
                status="CRITICAL",
                output=f"SNMP CRITICAL - Agent returned error status {parsed['error_status']} for OID {oid}",
                metric_value=None,
                unit=unit,
                duration_ms=elapsed_ms,
            )
        if not parsed["varbinds"]:
            return CheckOutcome(
                status="UNKNOWN",
                output=f"SNMP UNKNOWN - Empty response for OID {oid}",
                metric_value=None,
                unit=unit,
                duration_ms=elapsed_ms,
            )

        vb = parsed["varbinds"][0]
        val_type = vb["type"]
        raw_val = vb["value"]
        if val_type in ("NoSuchObject", "NoSuchInstance", "EndOfMibView"):
            return CheckOutcome(
                status="UNKNOWN",
                output=f"SNMP UNKNOWN - {val_type} for OID {oid}",
                metric_value=None,
                unit=unit,
                duration_ms=elapsed_ms,
            )

        metric_val: Optional[float] = None
        display_val = str(raw_val)
        if val_type == "TimeTicks" and isinstance(raw_val, (int, float)):
            days = round(raw_val / 8640000.0, 2)
            metric_val = days
            display_val = f"{days:.2f} days"
        elif isinstance(raw_val, (int, float)):
            metric_val = round(float(raw_val) * scale, 2)
            display_val = f"{metric_val} {unit}".strip()
        else:
            try:
                metric_val = round(float(str(raw_val)) * scale, 2)
                display_val = f"{metric_val} {unit}".strip()
            except ValueError:
                metric_val = None

        status = evaluate_thresholds(metric_val, warning_threshold, critical_threshold)

        # Support expected_value check (e.g. IF-MIB ifOperStatus == 1 means UP, otherwise CRITICAL)
        expected_val = config.get("expected_value")
        if expected_val is not None and metric_val is not None:
            if float(metric_val) == float(expected_val):
                status = "OK"
                if config.get("status_labels"):
                    lbl_map = config["status_labels"]
                    display_val = str(lbl_map.get(str(int(metric_val)), display_val))
            else:
                status = "CRITICAL"
                if config.get("status_labels"):
                    lbl_map = config["status_labels"]
                    display_val = str(lbl_map.get(str(int(metric_val)), display_val))

        return CheckOutcome(
            status=status,
            output=f"SNMP {status} - {label} = {display_val} ({val_type}, {elapsed_ms:.1f} ms)",
            metric_value=metric_val,
            unit=unit or ("days" if val_type == "TimeTicks" else ""),
            duration_ms=elapsed_ms,
            perfdata={"oid": oid, "type": val_type, "raw_value": raw_val},
        )
    except socket.timeout:
        return CheckOutcome(
            status="CRITICAL",
            output=f"SNMP CRITICAL - Timeout ({timeout}s) querying {address}:{port} OID {oid}",
            metric_value=None,
            unit=unit,
            duration_ms=round((time.perf_counter() - t0) * 1000, 2),
        )
    except Exception as exc:
        return CheckOutcome(
            status="CRITICAL",
            output=f"SNMP CRITICAL - {exc}",
            metric_value=None,
            unit=unit,
            duration_ms=round((time.perf_counter() - t0) * 1000, 2),
        )


def _simulate_snmp(
    address: str,
    oid: str,
    label: str,
    warning_threshold: Optional[float],
    critical_threshold: Optional[float],
    unit: str,
    sim_profile: str,
) -> CheckOutcome:
    mib = {row["oid"]: row for row in simulated_snmp_mib(address)}
    row = mib.get(oid)
    val_type = row["type"] if row else "Gauge32"
    raw_val = row["value"] if row else round(random.uniform(15.0, 45.0), 1)

    if val_type == "TimeTicks" and isinstance(raw_val, (int, float)):
        days = round(raw_val / 8640000.0, 2)
        if sim_profile == "critical":
            return CheckOutcome(
                status="CRITICAL",
                output=f"SNMP CRITICAL - Agent timeout on {address}:161 OID {oid} [SIM]",
                metric_value=None,
                unit="days",
                duration_ms=25.0,
            )
        return CheckOutcome(
            status="OK",
            output=f"SNMP OK - {label} = {days:.2f} days (sysUpTime) [SIM]",
            metric_value=days,
            unit="days",
            duration_ms=round(random.uniform(3.2, 9.5), 1),
            perfdata={"oid": oid, "type": val_type, "raw_value": raw_val},
        )

    if isinstance(raw_val, str):
        if sim_profile == "critical":
            return CheckOutcome(
                status="CRITICAL",
                output=f"SNMP CRITICAL - Agent unreachable on {address}:161 [SIM]",
                metric_value=None,
                unit=unit,
                duration_ms=21.0,
            )
        return CheckOutcome(
            status="OK",
            output=f"SNMP OK - {raw_val} [SIM]",
            metric_value=1.0,
            unit=unit,
            duration_ms=round(random.uniform(4.0, 11.0), 1),
            perfdata={"oid": oid, "type": val_type, "raw_value": raw_val},
        )

    metric = float(raw_val)
    if sim_profile == "warning" and warning_threshold is not None:
        upper = critical_threshold * 0.94 if critical_threshold else warning_threshold * 1.35
        metric = round(random.uniform(warning_threshold * 1.05, max(warning_threshold * 1.1, upper)), 1)
    elif sim_profile == "critical":
        if critical_threshold is not None:
            metric = round(random.uniform(critical_threshold * 1.05, critical_threshold * 1.25), 1)
        else:
            return CheckOutcome(
                status="CRITICAL",
                output=f"SNMP CRITICAL - Agent timeout on {address}:161 OID {oid} [SIM]",
                metric_value=None,
                unit=unit,
                duration_ms=30.0,
            )
    elif sim_profile == "flapping" and warning_threshold is not None:
        if random.random() > 0.5:
            metric = round(warning_threshold * 1.15, 1)

    status = evaluate_thresholds(metric, warning_threshold, critical_threshold)
    suffix = f" {unit}" if unit else ""
    return CheckOutcome(
        status=status,
        output=f"SNMP {status} - {label} = {metric}{suffix} ({val_type}) [SIM]",
        metric_value=metric,
        unit=unit,
        duration_ms=round(random.uniform(4.2, 14.5), 1),
        perfdata={"oid": oid, "type": val_type, "raw_value": metric},
    )
