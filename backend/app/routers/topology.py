"""Interactive Network Topology Map router (Centreon Map style) with unmanaged L2 devices."""

from __future__ import annotations

import asyncio
import json
import math
import re
import sqlite3
from typing import Any, Literal, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from ..checks.snmp_check import snmp_walk
from ..database import db_session
from ..discovery import discover_snmp_interfaces
from ..poller import poller, utc_now_str

router = APIRouter(prefix="/api/topology", tags=["topology"])

CANVAS_MIN_X, CANVAS_MAX_X = 80.0, 1040.0
CANVAS_MIN_Y, CANVAS_MAX_Y = 55.0, 545.0


def _clamp(val: float, lo: float, hi: float) -> float:
    return round(max(lo, min(hi, val)), 1)


def _norm_port_key(port_name: str) -> str:
    """Normalize Cisco/MikroTik/Linux interface names so topology ports match SNMP ifDescr."""
    p = (port_name or "").strip().lower()
    if not p:
        return ""
    p = re.sub(r"^gigabitethernet", "gig", p)
    p = re.sub(r"^fastethernet", "fa", p)
    p = re.sub(r"^tengigabitethernet", "te", p)
    p = re.sub(r"^gi(?=\d)", "gig", p)
    p = re.sub(r"^sfp-sfpplus", "sfp", p)
    # MikroTik style: Ether1-WAN -> ether1
    m_eth = re.match(r"^(ether\d+)", p)
    if m_eth:
        return m_eth.group(1)
    return re.sub(r"[\s_]+", "", p)


def _port_matches(link_port: str, snmp_iface: str) -> bool:
    lp = _norm_port_key(link_port)
    sp = _norm_port_key(snmp_iface)
    if not lp or not sp:
        return False
    if lp == sp:
        return True
    # Match Gig1 <-> ether1 (common on MikroTik topology ports)
    m_g = re.fullmatch(r"gig(\d+)", lp)
    m_e = re.fullmatch(r"ether(\d+)", sp)
    if m_g and m_e and m_g.group(1) == m_e.group(1):
        return True
    # Match numeric slot/port suffix (e.g. Gig0/0 <-> GigabitEthernet0/0)
    m_lp_num = re.search(r"(\d+(?:/\d+)+)$", lp)
    m_sp_num = re.search(r"(\d+(?:/\d+)+)$", sp)
    if m_lp_num and m_sp_num and m_lp_num.group(1) == m_sp_num.group(1):
        return True
    return False


def _short_rate(mbps: float) -> str:
    if mbps >= 1000.0:
        return f"{mbps / 1000.0:.2f} Gbps"
    if mbps >= 1.0:
        return f"{mbps:.2f} Mbps"
    kbps = mbps * 1000.0
    if kbps >= 1.0:
        return f"{kbps:.1f} kbps"
    return f"{int(round(kbps * 1000.0))} bps"


class NodePositionUpdate(BaseModel):
    x: float
    y: float
    icon: Literal["auto", "router", "switch", "firewall", "server", "cloud", "wifi"] = "auto"
    ports: Optional[list[str]] = None


DEFAULT_L2_PORTS = ["Gig0/0", "Gig0/1", "Gig0/2", "Gig0/3", "Gig1/0", "Gig2/0"]


class CustomNodeCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    subtitle: str = Field(default="Switch L2 non supervisé", max_length=120)
    icon: Literal["switch", "router", "firewall", "server", "cloud", "wifi"] = "switch"
    ports: list[str] = Field(default_factory=lambda: list(DEFAULT_L2_PORTS))
    x: float = 560.0
    y: float = 300.0


class CustomNodeUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=100)
    subtitle: Optional[str] = Field(default=None, max_length=120)
    icon: Optional[Literal["switch", "router", "firewall", "server", "cloud", "wifi"]] = None
    ports: Optional[list[str]] = None
    x: Optional[float] = None
    y: Optional[float] = None


class TopologyLinkCreate(BaseModel):
    source_key: Optional[str] = None
    target_key: Optional[str] = None
    source_host_id: Optional[int] = None
    target_host_id: Optional[int] = None
    source_port: str = Field(default="", max_length=40)
    target_port: str = Field(default="", max_length=40)
    label: str = Field(default="", max_length=80)
    bandwidth: str = Field(default="", max_length=40)


class TopologyZoneCreate(BaseModel):
    label: str = Field(default="Zone Réseau", min_length=1, max_length=80)
    color: Literal["sky", "emerald", "amber", "rose", "violet", "slate"] = "sky"
    x: float = 120.0
    y: float = 80.0
    width: float = Field(default=320.0, ge=120.0, le=1080.0)
    height: float = Field(default=220.0, ge=80.0, le=600.0)


class TopologyZoneUpdate(BaseModel):
    label: Optional[str] = Field(default=None, min_length=1, max_length=80)
    color: Optional[Literal["sky", "emerald", "amber", "rose", "violet", "slate"]] = None
    x: Optional[float] = None
    y: Optional[float] = None
    width: Optional[float] = Field(default=None, ge=120.0, le=1080.0)
    height: Optional[float] = Field(default=None, ge=80.0, le=600.0)


def _infer_icon(name: str, os_type: str, host_group: str) -> str:
    txt = f"{name} {os_type} {host_group}".lower()
    if "firewall" in txt or "forti" in txt or "pfsense" in txt or "opnsense" in txt or "security" in txt:
        return "firewall"
    if "switch" in txt or "catalyst" in txt or txt.startswith("sw-") or txt.startswith("sw_"):
        return "switch"
    if (
        "router" in txt
        or "routeur" in txt
        or "mikrotik" in txt
        or "gateway" in txt
        or "cisco" in txt
        or "box" in txt
        or name.lower() in ("r1", "r2", "r3", "r4", "r5")
    ):
        return "router"
    if "wan" in txt or "internet" in txt or "cloud" in txt:
        return "cloud"
    if "wifi" in txt or "ap-" in txt or "unifi" in txt:
        return "wifi"
    return "server"


def _compute_grid_pos(idx: int, total: int) -> tuple[float, float]:
    cols = min(5, max(3, math.ceil(math.sqrt(max(total, 1)))))
    rows = max(1, math.ceil(total / cols))
    col = idx % cols
    row = idx // cols
    x_span = CANVAS_MAX_X - CANVAS_MIN_X
    y_span = CANVAS_MAX_Y - CANVAS_MIN_Y
    x = CANVAS_MIN_X + (x_span / (cols + 1)) * (col + 1)
    y = CANVAS_MIN_Y + (y_span / (rows + 1)) * (row + 1)
    return round(x, 1), round(y, 1)


@router.get("")
async def get_topology() -> dict:
    with db_session() as conn:
        hosts = conn.execute(
            """
            SELECT h.id, h.name, h.alias, h.address, h.host_group, h.os_type,
                   h.status, h.latency_ms, h.ssh_credential_id,
                   n.x, n.y, n.icon, n.ports_json,
                   (SELECT COUNT(*) FROM services s WHERE s.host_id = h.id) AS service_count,
                   (SELECT COUNT(*) FROM services s WHERE s.host_id = h.id AND s.status = 'CRITICAL') AS crit_count,
                   (SELECT COUNT(*) FROM services s WHERE s.host_id = h.id AND s.status = 'WARNING') AS warn_count
            FROM hosts h
            LEFT JOIN topology_nodes n ON n.host_id = h.id
            ORDER BY h.host_group, h.name
            """
        ).fetchall()

        custom_nodes = conn.execute(
            "SELECT * FROM topology_custom_nodes ORDER BY id ASC"
        ).fetchall()

        edges = conn.execute(
            "SELECT * FROM topology_edges ORDER BY id ASC"
        ).fetchall()

        zones = conn.execute(
            "SELECT * FROM topology_zones ORDER BY id ASC"
        ).fetchall()

        snmp_traffic_rows = conn.execute(
            """
            SELECT id, host_id, name, config_json, perfdata_json
            FROM services
            WHERE check_type = 'snmp' AND enabled = 1
            """
        ).fetchall()

        ping_rows = conn.execute(
            "SELECT id, host_id FROM services WHERE check_type = 'ping' AND enabled = 1"
        ).fetchall()

    ping_service_by_host: dict[str, int] = {f"host:{r['host_id']}": int(r["id"]) for r in ping_rows}

    # Build per-host interface traffic lookup: host_key -> [(service_id, iface_name, rx_mbps, tx_mbps)]
    traffic_by_host: dict[str, list[tuple[int, str, float, float]]] = {}
    for sr in snmp_traffic_rows:
        try:
            perf = json.loads(sr["perfdata_json"] or "{}")
            cfg = json.loads(sr["config_json"] or "{}")
        except Exception:
            continue
        if "rx_mbps" not in perf and "tx_mbps" not in perf:
            continue
        iface_name = str(perf.get("interface") or cfg.get("interface_name") or sr["name"] or "")
        iface_name = re.sub(r"^IF-(?:Traffic|InOctets)-", "", iface_name, flags=re.IGNORECASE)
        rx_v = float(perf.get("rx_mbps") or 0.0)
        tx_v = float(perf.get("tx_mbps") or 0.0)
        hk = f"host:{sr['host_id']}"
        traffic_by_host.setdefault(hk, []).append((int(sr["id"]), iface_name, rx_v, tx_v))

    nodes = []
    status_by_key: dict[str, str] = {}
    latency_by_key: dict[str, Optional[float]] = {}
    total_hosts = len(hosts)

    for idx, h in enumerate(hosts):
        d = dict(h)
        if d["x"] is None or d["y"] is None:
            gx, gy = _compute_grid_pos(idx, total_hosts)
            d["x"], d["y"] = gx, gy
        else:
            # Always keep nodes inside visible canvas boundaries!
            d["x"] = _clamp(float(d["x"]), CANVAS_MIN_X, CANVAS_MAX_X)
            d["y"] = _clamp(float(d["y"]), CANVAS_MIN_Y, CANVAS_MAX_Y)

        d["icon"] = (
            d["icon"]
            if d["icon"] and d["icon"] != "auto"
            else _infer_icon(d["name"], d["os_type"], d["host_group"])
        )
        if d["status"] == "DOWN":
            eff = "DOWN"
        elif d["crit_count"] > 0:
            eff = "CRITICAL"
        elif d["warn_count"] > 0:
            eff = "WARNING"
        elif d["status"] == "UP":
            eff = "UP"
        else:
            eff = "PENDING"

        key = f"host:{d['id']}"
        try:
            raw_ports = json.loads(d.pop("ports_json", "[]") or "[]")
            d["ports"] = raw_ports if isinstance(raw_ports, list) else []
        except Exception:
            d["ports"] = []
        if not d["ports"]:
            if "mikrotik" in d["name"].lower() or "mikrotik" in d["os_type"].lower():
                d["ports"] = [f"Gig{i}" for i in range(1, 25)] + ["SFP1", "SFP2"]
            elif d["icon"] == "router":
                d["ports"] = ["Gig0/0", "Gig0/1", "Gig0/2", "Gig0/3"]
            elif d["icon"] == "switch":
                d["ports"] = list(DEFAULT_L2_PORTS)
            else:
                d["ports"] = ["eth0", "eth1"]
        d["node_key"] = key
        d["kind"] = "host"
        d["effective_status"] = eff
        status_by_key[key] = eff
        latency_by_key[key] = d.get("latency_ms")
        nodes.append(d)

    for cn in custom_nodes:
        cd = dict(cn)
        key = f"custom:{cd['id']}"
        status_by_key[key] = "UNMANAGED"
        try:
            ports = json.loads(cd.get("ports_json") or "[]")
            if not isinstance(ports, list):
                ports = list(DEFAULT_L2_PORTS)
        except Exception:
            ports = list(DEFAULT_L2_PORTS)
        nodes.append(
            {
                "id": cd["id"],
                "node_key": key,
                "kind": "custom",
                "name": cd["name"],
                "alias": cd["subtitle"],
                "address": cd["subtitle"] or "Non supervisé (L2)",
                "host_group": "Non supervisé",
                "os_type": "Équipement L2 / Passif",
                "status": "UP",
                "effective_status": "UNMANAGED",
                "latency_ms": None,
                "x": _clamp(float(cd["x"]), CANVAS_MIN_X, CANVAS_MAX_X),
                "y": _clamp(float(cd["y"]), CANVAS_MIN_Y, CANVAS_MAX_Y),
                "icon": cd["icon"] or "switch",
                "ports": ports,
                "service_count": 0,
                "crit_count": 0,
                "warn_count": 0,
            }
        )

    enriched_links = []
    for e in edges:
        ld = dict(e)
        s_key = ld["source_key"]
        t_key = ld["target_key"]
        if s_key not in status_by_key or t_key not in status_by_key:
            continue
        s_st = status_by_key[s_key]
        t_st = status_by_key[t_key]

        if "DOWN" in (s_st, t_st):
            link_st = "DOWN"
        elif "CRITICAL" in (s_st, t_st):
            link_st = "CRITICAL"
        elif "WARNING" in (s_st, t_st):
            link_st = "WARNING"
        elif "UP" in (s_st, t_st):
            link_st = "UP"
        elif s_st == "UNMANAGED" and t_st == "UNMANAGED":
            link_st = "UNMANAGED"
        else:
            link_st = "PENDING"

        ld["status"] = link_st
        s_lat = latency_by_key.get(s_key)
        t_lat = latency_by_key.get(t_key)
        lats = [v for v in (s_lat, t_lat) if v is not None]
        ld["latency_ms"] = round(max(lats), 1) if lats else None

        # Match live SNMP interface Rx/Tx throughput on either endpoint port
        rx_mbps: Optional[float] = None
        tx_mbps: Optional[float] = None
        traffic_service_id: Optional[int] = None
        for endpoint_key, endpoint_port in (
            (s_key, ld.get("source_port") or ""),
            (t_key, ld.get("target_port") or ""),
        ):
            if not endpoint_port:
                continue
            for sid, iface_name, r_v, t_v in traffic_by_host.get(endpoint_key, []):
                if _port_matches(endpoint_port, iface_name):
                    traffic_service_id = sid
                    rx_mbps, tx_mbps = round(r_v, 6), round(t_v, 6)
                    break
            if rx_mbps is not None:
                break

        ld["rx_mbps"] = round(rx_mbps, 6) if rx_mbps is not None else None
        ld["tx_mbps"] = round(tx_mbps, 6) if tx_mbps is not None else None
        ld["traffic_service_id"] = traffic_service_id
        ld["ping_service_id"] = ping_service_by_host.get(s_key) or ping_service_by_host.get(t_key)
        ld["traffic_label"] = (
            f"↓ {_short_rate(rx_mbps)}  ↑ {_short_rate(tx_mbps or 0.0)}"
            if rx_mbps is not None
            else None
        )
        enriched_links.append(ld)

    return {"nodes": nodes, "links": enriched_links, "zones": [dict(z) for z in zones]}


@router.put("/nodes/{host_id}")
async def save_node_position(host_id: int, payload: NodePositionUpdate) -> dict:
    nx = _clamp(payload.x, CANVAS_MIN_X, CANVAS_MAX_X)
    ny = _clamp(payload.y, CANVAS_MIN_Y, CANVAS_MAX_Y)
    with db_session() as conn:
        exists = conn.execute("SELECT id FROM hosts WHERE id = ?", (host_id,)).fetchone()
        if not exists:
            raise HTTPException(status_code=404, detail="Hôte introuvable")
        if payload.ports is not None:
            clean_ports = json.dumps([p.strip() for p in payload.ports if p.strip()])
            conn.execute(
                """
                INSERT INTO topology_nodes (host_id, x, y, icon, ports_json)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(host_id) DO UPDATE SET x = excluded.x, y = excluded.y, icon = excluded.icon, ports_json = excluded.ports_json
                """,
                (host_id, nx, ny, payload.icon, clean_ports),
            )
        else:
            conn.execute(
                """
                INSERT INTO topology_nodes (host_id, x, y, icon)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(host_id) DO UPDATE SET x = excluded.x, y = excluded.y, icon = excluded.icon
                """,
                (host_id, nx, ny, payload.icon),
            )
    return {"saved": True, "host_id": host_id, "x": nx, "y": ny}


@router.post("/custom-nodes", status_code=201)
async def create_custom_node(payload: CustomNodeCreate) -> dict:
    nx = _clamp(payload.x, CANVAS_MIN_X, CANVAS_MAX_X)
    ny = _clamp(payload.y, CANVAS_MIN_Y, CANVAS_MAX_Y)
    clean_ports = [p.strip() for p in payload.ports if p.strip()]
    with db_session() as conn:
        cur = conn.execute(
            """
            INSERT INTO topology_custom_nodes (name, subtitle, icon, ports_json, x, y)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                payload.name.strip(),
                payload.subtitle.strip() or "Switch L2 non supervisé",
                payload.icon,
                json.dumps(clean_ports),
                nx,
                ny,
            ),
        )
        row = conn.execute("SELECT * FROM topology_custom_nodes WHERE id = ?", (cur.lastrowid,)).fetchone()
    d = dict(row)
    d["node_key"] = f"custom:{d['id']}"
    d["ports"] = clean_ports
    return d


@router.put("/custom-nodes/{custom_id}")
async def update_custom_node(custom_id: int, payload: CustomNodeUpdate) -> dict:
    data = payload.model_dump(exclude_unset=True)
    if not data:
        raise HTTPException(status_code=400, detail="Aucun champ fourni")
    if "ports" in data:
        ports_val = data.pop("ports") or []
        data["ports_json"] = json.dumps([p.strip() for p in ports_val if p.strip()])
    if "x" in data and data["x"] is not None:
        data["x"] = _clamp(float(data["x"]), CANVAS_MIN_X, CANVAS_MAX_X)
    if "y" in data and data["y"] is not None:
        data["y"] = _clamp(float(data["y"]), CANVAS_MIN_Y, CANVAS_MAX_Y)

    with db_session() as conn:
        exists = conn.execute("SELECT id FROM topology_custom_nodes WHERE id = ?", (custom_id,)).fetchone()
        if not exists:
            raise HTTPException(status_code=404, detail="Équipement non supervisé introuvable")
        cols = [f"{k} = ?" for k in data]
        vals = list(data.values()) + [custom_id]
        conn.execute(f"UPDATE topology_custom_nodes SET {', '.join(cols)} WHERE id = ?", vals)
        row = conn.execute("SELECT * FROM topology_custom_nodes WHERE id = ?", (custom_id,)).fetchone()
    return dict(row)


@router.delete("/custom-nodes/{custom_id}")
async def delete_custom_node(custom_id: int) -> dict:
    key = f"custom:{custom_id}"
    with db_session() as conn:
        conn.execute("DELETE FROM topology_edges WHERE source_key = ? OR target_key = ?", (key, key))
        cur = conn.execute("DELETE FROM topology_custom_nodes WHERE id = ?", (custom_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Équipement non supervisé introuvable")
    return {"deleted": True, "id": custom_id}


@router.post("/auto-layout")
async def auto_layout_nodes() -> dict:
    """Arrange all monitored hosts & unmanaged L2 nodes cleanly inside the visible 1120x620 canvas."""
    with db_session() as conn:
        hosts = conn.execute(
            "SELECT id, name, os_type, host_group FROM hosts ORDER BY host_group, name"
        ).fetchall()
        customs = conn.execute(
            "SELECT id, icon FROM topology_custom_nodes ORDER BY id ASC"
        ).fetchall()

        # Group into visual tiers, wrapping at max 5 nodes per row so NOTHING ever goes off-canvas
        tiers: list[list[tuple[str, int]]] = [[], [], [], []]
        for h in hosts:
            ic = _infer_icon(h["name"], h["os_type"], h["host_group"])
            if ic in ("cloud", "firewall"):
                tiers[0].append(("host", h["id"]))
            elif ic == "router":
                tiers[1].append(("host", h["id"]))
            elif ic in ("switch", "wifi"):
                tiers[2].append(("host", h["id"]))
            else:
                tiers[3].append(("host", h["id"]))

        for c in customs:
            ic = c["icon"] or "switch"
            if ic in ("cloud", "firewall"):
                tiers[0].append(("custom", c["id"]))
            elif ic == "router":
                tiers[1].append(("custom", c["id"]))
            elif ic in ("switch", "wifi"):
                tiers[2].append(("custom", c["id"]))
            else:
                tiers[3].append(("custom", c["id"]))

        # Flatten tiers into rows of max 4-5 items
        rows: list[list[tuple[str, int]]] = []
        for tier in tiers:
            for i in range(0, len(tier), 4):
                rows.append(tier[i : i + 4])

        total_rows = max(len(rows), 1)
        y_step = (CANVAS_MAX_Y - CANVAS_MIN_Y) / (total_rows + 1)

        for r_idx, row_items in enumerate(rows):
            y = _clamp(CANVAS_MIN_Y + y_step * (r_idx + 1), CANVAS_MIN_Y, CANVAS_MAX_Y)
            x_step = (CANVAS_MAX_X - CANVAS_MIN_X) / (len(row_items) + 1)
            for c_idx, (kind, item_id) in enumerate(row_items):
                x = _clamp(CANVAS_MIN_X + x_step * (c_idx + 1), CANVAS_MIN_X, CANVAS_MAX_X)
                if kind == "host":
                    conn.execute(
                        """
                        INSERT INTO topology_nodes (host_id, x, y, icon)
                        VALUES (?, ?, ?, 'auto')
                        ON CONFLICT(host_id) DO UPDATE SET x = excluded.x, y = excluded.y
                        """,
                        (item_id, x, y),
                    )
                else:
                    conn.execute(
                        "UPDATE topology_custom_nodes SET x = ?, y = ? WHERE id = ?",
                        (x, y, item_id),
                    )

    return {"laid_out": len(hosts) + len(customs)}


@router.post("/links", status_code=201)
async def create_link(payload: TopologyLinkCreate) -> dict:
    s_key = payload.source_key or (f"host:{payload.source_host_id}" if payload.source_host_id else "")
    t_key = payload.target_key or (f"host:{payload.target_host_id}" if payload.target_host_id else "")
    if not s_key or not t_key:
        raise HTTPException(status_code=400, detail="Source et destination requises")
    if s_key == t_key:
        raise HTTPException(status_code=400, detail="Impossible de relier un équipement à lui-même")

    sp = payload.source_port.strip()
    tp = payload.target_port.strip()
    label = payload.label.strip()
    if not label and (sp or tp):
        label = f"{sp} ↔ {tp}" if (sp and tp) else (sp or tp)

    with db_session() as conn:
        cur = conn.execute(
            """
            INSERT INTO topology_edges (source_key, target_key, source_port, target_port, label, bandwidth)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (s_key, t_key, sp, tp, label, payload.bandwidth.strip()),
        )
        row = conn.execute("SELECT * FROM topology_edges WHERE id = ?", (cur.lastrowid,)).fetchone()
    return dict(row)


class TopologyLinkUpdate(BaseModel):
    bandwidth: Optional[str] = Field(default=None, max_length=40)
    label: Optional[str] = Field(default=None, max_length=120)
    source_port: Optional[str] = Field(default=None, max_length=60)
    target_port: Optional[str] = Field(default=None, max_length=60)


@router.put("/links/{link_id}")
async def update_link(link_id: int, payload: TopologyLinkUpdate) -> dict:
    with db_session() as conn:
        row = conn.execute("SELECT * FROM topology_edges WHERE id = ?", (link_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Lien introuvable")
        d = dict(row)
        new_bw = payload.bandwidth.strip() if payload.bandwidth is not None else d["bandwidth"]
        new_label = payload.label.strip() if payload.label is not None else d["label"]
        new_sp = payload.source_port.strip() if payload.source_port is not None else d["source_port"]
        new_tp = payload.target_port.strip() if payload.target_port is not None else d["target_port"]
        conn.execute(
            """
            UPDATE topology_edges
            SET bandwidth = ?, label = ?, source_port = ?, target_port = ?
            WHERE id = ?
            """,
            (new_bw, new_label, new_sp, new_tp, link_id),
        )
        updated = conn.execute("SELECT * FROM topology_edges WHERE id = ?", (link_id,)).fetchone()
    return dict(updated)


@router.delete("/links/{link_id}")
async def delete_link(link_id: int) -> dict:
    with db_session() as conn:
        cur = conn.execute("DELETE FROM topology_edges WHERE id = ?", (link_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Lien introuvable")
    return {"deleted": True, "link_id": link_id}


@router.post("/zones", status_code=201)
async def create_zone(payload: TopologyZoneCreate) -> dict:
    with db_session() as conn:
        cur = conn.execute(
            """
            INSERT INTO topology_zones (label, color, x, y, width, height)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                payload.label.strip(),
                payload.color,
                round(payload.x, 1),
                round(payload.y, 1),
                round(payload.width, 1),
                round(payload.height, 1),
            ),
        )
        row = conn.execute("SELECT * FROM topology_zones WHERE id = ?", (cur.lastrowid,)).fetchone()
    return dict(row)


@router.put("/zones/{zone_id}")
async def update_zone(zone_id: int, payload: TopologyZoneUpdate) -> dict:
    with db_session() as conn:
        row = conn.execute("SELECT * FROM topology_zones WHERE id = ?", (zone_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Zone introuvable")
        d = dict(row)
        new_label = payload.label.strip() if payload.label is not None else d["label"]
        new_color = payload.color if payload.color is not None else d["color"]
        new_x = round(payload.x, 1) if payload.x is not None else d["x"]
        new_y = round(payload.y, 1) if payload.y is not None else d["y"]
        new_w = round(payload.width, 1) if payload.width is not None else d["width"]
        new_h = round(payload.height, 1) if payload.height is not None else d["height"]
        conn.execute(
            """
            UPDATE topology_zones
            SET label = ?, color = ?, x = ?, y = ?, width = ?, height = ?
            WHERE id = ?
            """,
            (new_label, new_color, new_x, new_y, new_w, new_h, zone_id),
        )
        updated = conn.execute("SELECT * FROM topology_zones WHERE id = ?", (zone_id,)).fetchone()
    return dict(updated)


@router.delete("/zones/{zone_id}")
async def delete_zone(zone_id: int) -> dict:
    with db_session() as conn:
        cur = conn.execute("DELETE FROM topology_zones WHERE id = ?", (zone_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Zone introuvable")
    return {"deleted": True, "zone_id": zone_id}


@router.post("/hosts/{host_id}/sync-snmp-traffic")
async def sync_host_snmp_traffic(host_id: int) -> dict:
    """1-click: discover SNMP interfaces on a host and enable live Rx/Tx traffic probes."""
    with db_session() as conn:
        host = conn.execute(
            "SELECT id, name, address, snmp_community, snmp_version, snmp_port, is_simulated FROM hosts WHERE id = ?",
            (host_id,),
        ).fetchone()
        if not host:
            raise HTTPException(status_code=404, detail="Hôte introuvable")
        hd = dict(host)

    try:
        disc = await discover_snmp_interfaces(
            host=hd["address"],
            community=hd["snmp_community"] or "public",
            port=int(hd["snmp_port"] or 161),
            version=hd["snmp_version"] or "2c",
            timeout=3.0,
        )
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=f"SNMP injoignable sur {hd['address']} (vérifie que SNMP v2c est activé avec la community '{hd['snmp_community'] or 'public'}') : {exc}",
        )

    interfaces = disc.get("interfaces") or []
    # Prefer UP physical interfaces (skip loopback/null)
    selected = [
        i
        for i in interfaces
        if not str(i.get("name", "")).lower().startswith(("lo", "null"))
        and (i.get("oper_status") == 1 or len(interfaces) <= 12)
    ][:26]

    now_s = utc_now_str()
    created_ids: list[int] = []
    created_names: list[str] = []
    skipped = 0

    with db_session() as conn:
        for iface in selected:
            raw_name = str(iface.get("name") or f"if{iface.get('if_index')}")
            clean_name = raw_name.replace(" ", "_")[:48]
            svc_name = f"IF-Traffic-{clean_name}"
            cfg = {
                "oid": f"1.3.6.1.2.1.2.2.1.10.{iface['if_index']}",
                "if_index": str(iface["if_index"]),
                "interface_name": raw_name,
                "mode": "interface_traffic",
                "label": f"{raw_name} Débit Rx/Tx",
            }
            try:
                cur = conn.execute(
                    """
                    INSERT INTO services (
                        host_id, name, check_type, config_json,
                        check_interval, retry_interval, max_check_attempts,
                        unit, enabled, is_simulated, next_check, last_state_change
                    ) VALUES (?, ?, 'snmp', ?, 2, 4, 2, 'Mbps', 1, ?, ?, ?)
                    """,
                    (host_id, svc_name, json.dumps(cfg), hd["is_simulated"], now_s, now_s),
                )
                created_ids.append(int(cur.lastrowid))
                created_names.append(raw_name)
            except sqlite3.IntegrityError:
                skipped += 1

    # Prime counters immediately so real Rx/Tx Mbps appears on the very next poll (20s)
    for sid in created_ids[:10]:
        try:
            await poller.execute_service_check(sid, forced=False)
        except Exception:
            pass

    return {
        "host_id": host_id,
        "host_name": hd["name"],
        "interfaces_found": len(interfaces),
        "created_count": len(created_ids),
        "skipped_count": skipped,
        "created_interfaces": created_names,
    }


class CdpLldpDiscoverRequest(BaseModel):
    community: str = Field(default="public", max_length=100)
    port: int = Field(default=161, ge=1, le=65535)
    version: Literal["1", "2c"] = "2c"
    timeout: float = Field(default=2.0, ge=0.5, le=8.0)


def _norm_host_token(name: str) -> str:
    s = (name or "").strip().lower()
    if "." in s and not re.match(r"^\d+\.\d+\.\d+\.\d+$", s):
        s = s.split(".", 1)[0]
    return re.sub(r"[^a-z0-9_-]", "", s)


async def _scan_host_neighbors(
    host: dict[str, Any], community: str, port: int, version: str, timeout: float
) -> tuple[bool, list[dict[str, str]]]:
    """Walk CDP (Cisco) & LLDP (IEEE 802.1AB) neighbor tables on one host."""
    addr = host["address"]
    neighbors: list[dict[str, str]] = []
    responded = False

    if host.get("is_simulated"):
        return False, []

    # 1. Cisco CDP (cdpCacheDeviceId / cdpCacheDevicePort)
    cdp_dev_oid = "1.3.6.1.4.1.9.9.23.1.2.1.1.6"
    cdp_port_oid = "1.3.6.1.4.1.9.9.23.1.2.1.1.7"
    try:
        dev_rows = await snmp_walk(
            addr, cdp_dev_oid, community=community, port=port, version=version, timeout=timeout, max_rows=48
        )
        if dev_rows:
            responded = True
            port_rows = await snmp_walk(
                addr, cdp_port_oid, community=community, port=port, version=version, timeout=timeout, max_rows=48
            )
            port_map = {
                r["oid"][len(cdp_port_oid) + 1 :]: str(r["value"]).strip()
                for r in port_rows
                if r["oid"].startswith(cdp_port_oid + ".")
            }
            for r in dev_rows:
                idx = r["oid"][len(cdp_dev_oid) + 1 :] if r["oid"].startswith(cdp_dev_oid + ".") else ""
                rem_name = str(r["value"] or "").strip()
                if rem_name:
                    neighbors.append(
                        {
                            "protocol": "CDP",
                            "remote_name": rem_name,
                            "remote_port": port_map.get(idx, ""),
                            "local_port": "",
                        }
                    )
    except Exception:
        pass

    # 2. IEEE LLDP (lldpRemSysName / lldpRemPortId)
    lldp_name_oid = "1.0.8802.1.1.2.1.4.1.1.9"
    lldp_port_oid = "1.0.8802.1.1.2.1.4.1.1.7"
    try:
        name_rows = await snmp_walk(
            addr, lldp_name_oid, community=community, port=port, version=version, timeout=timeout, max_rows=48
        )
        if name_rows:
            responded = True
            port_rows = await snmp_walk(
                addr, lldp_port_oid, community=community, port=port, version=version, timeout=timeout, max_rows=48
            )
            port_map = {
                r["oid"][len(lldp_port_oid) + 1 :]: str(r["value"]).strip()
                for r in port_rows
                if r["oid"].startswith(lldp_port_oid + ".")
            }
            for r in name_rows:
                idx = r["oid"][len(lldp_name_oid) + 1 :] if r["oid"].startswith(lldp_name_oid + ".") else ""
                rem_name = str(r["value"] or "").strip()
                if rem_name:
                    neighbors.append(
                        {
                            "protocol": "LLDP",
                            "remote_name": rem_name,
                            "remote_port": port_map.get(idx, ""),
                            "local_port": "",
                        }
                    )
    except Exception:
        pass

    return responded, neighbors


@router.post("/auto-discover-links")
async def auto_discover_cdp_lldp_links(payload: CdpLldpDiscoverRequest) -> dict[str, Any]:
    """Automatically discover and draw CDP / LLDP links between monitored hosts via SNMP."""
    with db_session() as conn:
        hosts = [
            dict(r)
            for r in conn.execute("SELECT id, name, address, is_simulated FROM hosts WHERE enabled = 1").fetchall()
        ]
        existing_edges = conn.execute("SELECT source_key, target_key FROM topology_edges").fetchall()

    if not hosts:
        return {"scanned_hosts": 0, "snmp_responsive": 0, "links_discovered": 0, "links_created": 0, "details": []}

    # Build fast lookup maps by normalized hostname and IP address
    by_token: dict[str, dict[str, Any]] = {}
    by_ip: dict[str, dict[str, Any]] = {}
    for h in hosts:
        tok = _norm_host_token(h["name"])
        if tok:
            by_token[tok] = h
        by_ip[str(h["address"]).strip()] = h

    existing_pairs: set[tuple[str, str]] = set()
    for e in existing_edges:
        a, b = str(e["source_key"]), str(e["target_key"])
        existing_pairs.add((min(a, b), max(a, b)))

    scan_results = await asyncio.gather(
        *[
            _scan_host_neighbors(h, payload.community, payload.port, payload.version, payload.timeout)
            for h in hosts
        ],
        return_exceptions=True,
    )

    snmp_responsive = 0
    discovered = 0
    created = 0
    details: list[dict[str, str]] = []

    with db_session() as conn:
        for h, res in zip(hosts, scan_results):
            if isinstance(res, Exception):
                continue
            ok, nbrs = res
            if ok:
                snmp_responsive += 1
            src_key = f"host:{h['id']}"
            for nb in nbrs:
                rem_raw = nb["remote_name"]
                target_host = by_ip.get(rem_raw) or by_token.get(_norm_host_token(rem_raw))
                if not target_host or target_host["id"] == h["id"]:
                    continue
                discovered += 1
                dst_key = f"host:{target_host['id']}"
                pair = (min(src_key, dst_key), max(src_key, dst_key))
                if pair in existing_pairs:
                    continue
                existing_pairs.add(pair)
                tp = nb.get("remote_port", "")[:40]
                proto = nb.get("protocol", "CDP")
                label = f"{proto}: {tp}" if tp else proto
                conn.execute(
                    """
                    INSERT INTO topology_edges (source_key, target_key, source_port, target_port, label, bandwidth)
                    VALUES (?, ?, '', ?, ?, '')
                    """,
                    (src_key, dst_key, tp, label),
                )
                created += 1
                details.append(
                    {
                        "protocol": proto,
                        "source": h["name"],
                        "target": target_host["name"],
                        "remote_port": tp,
                    }
                )

    return {
        "scanned_hosts": len(hosts),
        "snmp_responsive": snmp_responsive,
        "links_discovered": discovered,
        "links_created": created,
        "details": details,
    }
