"""Interactive Network Topology Map router (Centreon Map style) with unmanaged L2 devices."""

from __future__ import annotations

import json
import math
from typing import Literal, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from ..database import db_session

router = APIRouter(prefix="/api/topology", tags=["topology"])

CANVAS_MIN_X, CANVAS_MAX_X = 80.0, 1040.0
CANVAS_MIN_Y, CANVAS_MAX_Y = 55.0, 545.0


def _clamp(val: float, lo: float, hi: float) -> float:
    return round(max(lo, min(hi, val)), 1)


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

    nodes = []
    status_by_key: dict[str, str] = {}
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
        enriched_links.append(ld)

    return {"nodes": nodes, "links": enriched_links}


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


@router.delete("/links/{link_id}")
async def delete_link(link_id: int) -> dict:
    with db_session() as conn:
        cur = conn.execute("DELETE FROM topology_edges WHERE id = ?", (link_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Lien introuvable")
    return {"deleted": True, "link_id": link_id}
