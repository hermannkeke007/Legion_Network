"""Auto-discovery (CIDR scan), SNMP IF-MIB interface discovery, and Host Templates router."""

from __future__ import annotations

import json
import sqlite3
from typing import Literal, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from ..database import db_session
from ..discovery import (
    detect_local_subnets,
    discover_snmp_interfaces,
    fingerprint_single_host,
    scan_subnet,
)
from ..poller import utc_now_str
from ..templates import HOST_TEMPLATES, TEMPLATE_BY_ID, apply_template_to_host

router = APIRouter(prefix="/api", tags=["discovery"])


class ScanRequest(BaseModel):
    target: str = Field(..., min_length=3, max_length=80)
    snmp_community: str = Field(default="public", max_length=100)
    snmp_version: Literal["1", "2c"] = "2c"
    snmp_port: int = Field(default=161, ge=1, le=65535)
    probe_snmp: bool = True
    probe_ports: bool = True


class DiscoveredHostImport(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    address: str = Field(..., min_length=1, max_length=255)
    alias: str = Field(default="", max_length=200)
    host_group: str = Field(default="Réseau", max_length=80)
    os_type: str = Field(default="Generic", max_length=60)
    snmp_community: str = Field(default="public", max_length=100)
    snmp_version: Literal["1", "2c"] = "2c"
    snmp_port: int = Field(default=161, ge=1, le=65535)
    template_id: str = Field(default="generic_ping")


class BulkImportRequest(BaseModel):
    hosts: list[DiscoveredHostImport]


class ApplyTemplateRequest(BaseModel):
    template_id: str


class SnmpInterfacesRequest(BaseModel):
    host: str = Field(..., min_length=1, max_length=255)
    community: str = Field(default="public", max_length=100)
    port: int = Field(default=161, ge=1, le=65535)
    version: Literal["1", "2c"] = "2c"
    timeout: float = Field(default=2.5, ge=0.5, le=10.0)


class SnmpInterfaceSelection(BaseModel):
    if_index: str
    name: str
    alias: str = ""
    monitor_status: bool = True
    monitor_traffic: bool = False


class SnmpInterfacesImportRequest(BaseModel):
    host_id: int
    interfaces: list[SnmpInterfaceSelection]


@router.get("/templates")
async def list_templates() -> list[dict]:
    return HOST_TEMPLATES


@router.post("/hosts/{host_id}/apply-template")
async def apply_template(host_id: int, payload: ApplyTemplateRequest) -> dict:
    try:
        return apply_template_to_host(host_id, payload.template_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except KeyError:
        raise HTTPException(status_code=404, detail="Host not found")


class FingerprintRequest(BaseModel):
    address: str = Field(..., min_length=1, max_length=255)
    snmp_community: str = Field(default="public", max_length=100)
    snmp_version: Literal["1", "2c"] = "2c"
    snmp_port: int = Field(default=161, ge=1, le=65535)


@router.get("/discovery/local-subnets")
async def get_local_subnets() -> list[dict]:
    return detect_local_subnets()


@router.post("/discovery/fingerprint")
async def run_os_fingerprint(payload: FingerprintRequest) -> dict:
    return await fingerprint_single_host(
        address=payload.address,
        snmp_community=payload.snmp_community,
        snmp_version=payload.snmp_version,
        snmp_port=payload.snmp_port,
    )


@router.post("/discovery/scan")
async def run_subnet_scan(payload: ScanRequest) -> dict:
    try:
        return await scan_subnet(
            target=payload.target,
            snmp_community=payload.snmp_community,
            snmp_version=payload.snmp_version,
            snmp_port=payload.snmp_port,
            probe_snmp=payload.probe_snmp,
            probe_ports=payload.probe_ports,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Erreur lors du scan réseau : {exc}")


@router.post("/discovery/import")
async def bulk_import_discovered_hosts(payload: BulkImportRequest) -> dict:
    now_s = utc_now_str()
    imported: list[dict] = []
    skipped: list[dict] = []

    for item in payload.hosts:
        tpl_id = item.template_id if item.template_id in TEMPLATE_BY_ID else "generic_ping"
        try:
            with db_session() as conn:
                cur = conn.execute(
                    """
                    INSERT INTO hosts (
                        name, alias, address, host_group, os_type,
                        snmp_community, snmp_version, snmp_port,
                        is_simulated, enabled, check_interval, last_state_change
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 1, 30, ?)
                    """,
                    (
                        item.name.strip(),
                        item.alias.strip() or item.name.strip(),
                        item.address.strip(),
                        item.host_group.strip() or "Réseau",
                        item.os_type.strip() or "Generic",
                        item.snmp_community,
                        item.snmp_version,
                        item.snmp_port,
                        now_s,
                    ),
                )
                host_id = cur.lastrowid

            tpl_res = apply_template_to_host(host_id, tpl_id)
            imported.append(
                {
                    "host_id": host_id,
                    "name": item.name,
                    "address": item.address,
                    "template": tpl_id,
                    "services_created": len(tpl_res["created_services"]),
                }
            )
        except sqlite3.IntegrityError:
            skipped.append({"name": item.name, "address": item.address, "reason": "Nom déjà existant"})

    return {
        "imported_count": len(imported),
        "skipped_count": len(skipped),
        "imported": imported,
        "skipped": skipped,
    }


@router.post("/discovery/snmp-interfaces")
async def run_snmp_interface_discovery(payload: SnmpInterfacesRequest) -> dict:
    try:
        return await discover_snmp_interfaces(
            host=payload.host.strip(),
            community=payload.community,
            port=payload.port,
            version=payload.version,
            timeout=payload.timeout,
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc))


@router.post("/discovery/snmp-interfaces/import")
async def import_snmp_interfaces(payload: SnmpInterfacesImportRequest) -> dict:
    now_s = utc_now_str()
    created: list[str] = []
    skipped: list[str] = []

    with db_session() as conn:
        host = conn.execute("SELECT id, is_simulated FROM hosts WHERE id = ?", (payload.host_id,)).fetchone()
        if not host:
            raise HTTPException(status_code=404, detail="Hôte introuvable")

        for iface in payload.interfaces:
            clean_name = iface.name.replace(" ", "_")[:48]
            label_suffix = f" ({iface.alias})" if iface.alias else ""

            if iface.monitor_status:
                svc_name = f"IF-Status-{clean_name}"
                cfg = {
                    "oid": f"1.3.6.1.2.1.2.2.1.8.{iface.if_index}",
                    "label": f"{iface.name}{label_suffix} OperStatus",
                    "expected_value": 1,
                    "status_labels": {
                        "1": "UP (1)",
                        "2": "DOWN (2)",
                        "3": "TESTING (3)",
                        "4": "UNKNOWN (4)",
                        "5": "DORMANT (5)",
                        "6": "NOT_PRESENT (6)",
                        "7": "LOWER_LAYER_DOWN (7)",
                    },
                }
                try:
                    conn.execute(
                        """
                        INSERT INTO services (
                            host_id, name, check_type, config_json,
                            check_interval, retry_interval, max_check_attempts,
                            unit, enabled, is_simulated, next_check, last_state_change
                        ) VALUES (?, ?, 'snmp', ?, 30, 10, 2, 'state', 1, ?, ?, ?)
                        """,
                        (payload.host_id, svc_name, json.dumps(cfg), host["is_simulated"], now_s, now_s),
                    )
                    created.append(svc_name)
                except sqlite3.IntegrityError:
                    skipped.append(svc_name)

            if iface.monitor_traffic:
                svc_name = f"IF-Traffic-{clean_name}"
                cfg = {
                    "oid": f"1.3.6.1.2.1.2.2.1.10.{iface.if_index}",
                    "if_index": str(iface.if_index),
                    "interface_name": iface.name,
                    "mode": "interface_traffic",
                    "label": f"{iface.name}{label_suffix} Débit Rx/Tx",
                }
                try:
                    conn.execute(
                        """
                        INSERT INTO services (
                            host_id, name, check_type, config_json,
                            check_interval, retry_interval, max_check_attempts,
                            unit, enabled, is_simulated, next_check, last_state_change
                        ) VALUES (?, ?, 'snmp', ?, 2, 4, 2, 'Mbps', 1, ?, ?, ?)
                        """,
                        (payload.host_id, svc_name, json.dumps(cfg), host["is_simulated"], now_s, now_s),
                    )
                    created.append(svc_name)
                except sqlite3.IntegrityError:
                    skipped.append(svc_name)

    return {
        "host_id": payload.host_id,
        "created_count": len(created),
        "skipped_count": len(skipped),
        "created": created,
        "skipped": skipped,
    }
