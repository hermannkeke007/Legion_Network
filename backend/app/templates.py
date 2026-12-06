"""Centreon-style Host Templates catalog and service provisioning helpers."""

from __future__ import annotations

import json
import sqlite3
from typing import Any

from .database import db_session
from .poller import utc_now_str

HOST_TEMPLATES: list[dict[str, Any]] = [
    {
        "id": "generic_ping",
        "name": "Générique (Ping ICMP)",
        "category": "Base",
        "os_type": "Generic",
        "host_group": "Réseau",
        "description": "Vérification de disponibilité et latence ICMP de base.",
        "services": [
            {
                "name": "PING-ICMP",
                "check_type": "ping",
                "config": {"count": 2, "timeout": 2},
                "warning_threshold": 600.0,
                "critical_threshold": 1500.0,
                "unit": "ms",
                "check_interval": 30,
            }
        ],
    },
    {
        "id": "cisco_switch",
        "name": "Switch / Routeur Cisco (IOS / IOS-XE)",
        "category": "Réseau",
        "os_type": "Cisco IOS",
        "host_group": "Network Switches",
        "description": "Ping, SSH 22, Uptime SNMP, SysDescr, CPU 5m et Mémoire Cisco.",
        "services": [
            {
                "name": "PING-ICMP",
                "check_type": "ping",
                "config": {"count": 2, "timeout": 2},
                "warning_threshold": 50.0,
                "critical_threshold": 150.0,
                "unit": "ms",
                "check_interval": 20,
            },
            {
                "name": "TCP-SSH-22",
                "check_type": "tcp",
                "config": {"port": 22, "timeout": 3},
                "warning_threshold": 150.0,
                "critical_threshold": 500.0,
                "unit": "ms",
                "check_interval": 30,
            },
            {
                "name": "SNMP-SysUpTime",
                "check_type": "snmp",
                "config": {"oid": "1.3.6.1.2.1.1.3.0", "label": "System Uptime"},
                "warning_threshold": None,
                "critical_threshold": None,
                "unit": "days",
                "check_interval": 60,
            },
            {
                "name": "SNMP-Cisco-CPU-5m",
                "check_type": "snmp",
                "config": {"oid": "1.3.6.1.4.1.9.9.109.1.1.1.1.8.1", "label": "Cisco CPU 5m"},
                "warning_threshold": 75.0,
                "critical_threshold": 90.0,
                "unit": "%",
                "check_interval": 30,
            },
            {
                "name": "SNMP-Cisco-Memory",
                "check_type": "snmp",
                "config": {"oid": "1.3.6.1.4.1.9.9.48.1.1.1.5.1", "label": "Cisco Memory"},
                "warning_threshold": 80.0,
                "critical_threshold": 92.0,
                "unit": "%",
                "check_interval": 60,
            },
        ],
    },
    {
        "id": "router_gateway",
        "name": "Routeur / Passerelle / Box",
        "category": "Réseau",
        "os_type": "Router / Gateway",
        "host_group": "Gateways",
        "description": "Ping, port DNS 53, interface Web 80/443 et Uptime SNMP.",
        "services": [
            {
                "name": "PING-ICMP",
                "check_type": "ping",
                "config": {"count": 2, "timeout": 2},
                "warning_threshold": 60.0,
                "critical_threshold": 180.0,
                "unit": "ms",
                "check_interval": 20,
            },
            {
                "name": "TCP-DNS-53",
                "check_type": "tcp",
                "config": {"port": 53, "timeout": 2},
                "warning_threshold": 100.0,
                "critical_threshold": 300.0,
                "unit": "ms",
                "check_interval": 30,
            },
            {
                "name": "TCP-Web-80",
                "check_type": "tcp",
                "config": {"port": 80, "timeout": 3},
                "warning_threshold": 150.0,
                "critical_threshold": 500.0,
                "unit": "ms",
                "check_interval": 30,
            },
            {
                "name": "TCP-HTTPS-443",
                "check_type": "tcp",
                "config": {"port": 443, "timeout": 3},
                "warning_threshold": 150.0,
                "critical_threshold": 500.0,
                "unit": "ms",
                "check_interval": 30,
            },
            {
                "name": "SNMP-SysUpTime",
                "check_type": "snmp",
                "config": {"oid": "1.3.6.1.2.1.1.3.0", "label": "System Uptime"},
                "warning_threshold": None,
                "critical_threshold": None,
                "unit": "days",
                "check_interval": 60,
            },
        ],
    },
    {
        "id": "fortigate_fw",
        "name": "Pare-feu FortiGate",
        "category": "Sécurité",
        "os_type": "FortiOS",
        "host_group": "Security / Firewalls",
        "description": "Ping, Admin HTTPS 443, Uptime, CPU FortiGate et Sessions actives.",
        "services": [
            {
                "name": "PING-ICMP",
                "check_type": "ping",
                "config": {"count": 2, "timeout": 2},
                "warning_threshold": 50.0,
                "critical_threshold": 150.0,
                "unit": "ms",
                "check_interval": 20,
            },
            {
                "name": "TCP-Admin-443",
                "check_type": "tcp",
                "config": {"port": 443, "timeout": 3},
                "warning_threshold": 150.0,
                "critical_threshold": 500.0,
                "unit": "ms",
                "check_interval": 30,
            },
            {
                "name": "SNMP-FortiGate-CPU",
                "check_type": "snmp",
                "config": {"oid": "1.3.6.1.4.1.12356.101.4.1.3.0", "label": "FortiGate CPU"},
                "warning_threshold": 75.0,
                "critical_threshold": 90.0,
                "unit": "%",
                "check_interval": 30,
            },
            {
                "name": "SNMP-Active-Sessions",
                "check_type": "snmp",
                "config": {"oid": "1.3.6.1.4.1.12356.101.4.1.8.0", "label": "Active Sessions"},
                "warning_threshold": 18000.0,
                "critical_threshold": 28000.0,
                "unit": "sessions",
                "check_interval": 30,
            },
        ],
    },
    {
        "id": "linux_server",
        "name": "Serveur Linux (SSH + Net-SNMP)",
        "category": "Serveurs",
        "os_type": "Linux",
        "host_group": "Linux Servers",
        "description": "Ping, SSH 22, Uptime SNMP et Load Average 1m (UCD-SNMP).",
        "services": [
            {
                "name": "PING-ICMP",
                "check_type": "ping",
                "config": {"count": 2, "timeout": 2},
                "warning_threshold": 60.0,
                "critical_threshold": 180.0,
                "unit": "ms",
                "check_interval": 25,
            },
            {
                "name": "TCP-SSH-22",
                "check_type": "tcp",
                "config": {"port": 22, "timeout": 3},
                "warning_threshold": 150.0,
                "critical_threshold": 500.0,
                "unit": "ms",
                "check_interval": 30,
            },
            {
                "name": "SNMP-SysUpTime",
                "check_type": "snmp",
                "config": {"oid": "1.3.6.1.2.1.1.3.0", "label": "System Uptime"},
                "warning_threshold": None,
                "critical_threshold": None,
                "unit": "days",
                "check_interval": 60,
            },
            {
                "name": "SNMP-Linux-Load-1m",
                "check_type": "snmp",
                "config": {"oid": "1.3.6.1.4.1.2021.10.1.3.1", "label": "Load Avg 1m"},
                "warning_threshold": 4.0,
                "critical_threshold": 8.0,
                "unit": "load",
                "check_interval": 30,
            },
        ],
    },
    {
        "id": "windows_server",
        "name": "Serveur / Poste Windows",
        "category": "Serveurs",
        "os_type": "Windows",
        "host_group": "Windows Servers",
        "description": "Ping ICMP, Bureau à distance RDP 3389 et partage SMB 445.",
        "services": [
            {
                "name": "PING-ICMP",
                "check_type": "ping",
                "config": {"count": 2, "timeout": 2},
                "warning_threshold": 60.0,
                "critical_threshold": 180.0,
                "unit": "ms",
                "check_interval": 25,
            },
            {
                "name": "TCP-RDP-3389",
                "check_type": "tcp",
                "config": {"port": 3389, "timeout": 3},
                "warning_threshold": 150.0,
                "critical_threshold": 500.0,
                "unit": "ms",
                "check_interval": 30,
            },
            {
                "name": "TCP-SMB-445",
                "check_type": "tcp",
                "config": {"port": 445, "timeout": 3},
                "warning_threshold": 150.0,
                "critical_threshold": 500.0,
                "unit": "ms",
                "check_interval": 30,
            },
        ],
    },
    {
        "id": "web_server",
        "name": "Serveur Web (HTTP / HTTPS)",
        "category": "Applications",
        "os_type": "Web Server",
        "host_group": "Web Services",
        "description": "Ping, ports 80/443 et vérification HTTP/HTTPS avec temps de réponse.",
        "services": [
            {
                "name": "PING-ICMP",
                "check_type": "ping",
                "config": {"count": 2, "timeout": 2},
                "warning_threshold": 600.0,
                "critical_threshold": 1500.0,
                "unit": "ms",
                "check_interval": 30,
            },
            {
                "name": "TCP-HTTP-80",
                "check_type": "tcp",
                "config": {"port": 80, "timeout": 3},
                "warning_threshold": 150.0,
                "critical_threshold": 500.0,
                "unit": "ms",
                "check_interval": 30,
            },
            {
                "name": "TCP-HTTPS-443",
                "check_type": "tcp",
                "config": {"port": 443, "timeout": 3},
                "warning_threshold": 150.0,
                "critical_threshold": 500.0,
                "unit": "ms",
                "check_interval": 30,
            },
            {
                "name": "HTTPS-Homepage",
                "check_type": "http",
                "config": {"ssl": True, "path": "/", "expected_status": 200, "timeout": 5, "verify_ssl": False},
                "warning_threshold": 600.0,
                "critical_threshold": 1500.0,
                "unit": "ms",
                "check_interval": 45,
            },
        ],
    },
]

TEMPLATE_BY_ID: dict[str, dict[str, Any]] = {t["id"]: t for t in HOST_TEMPLATES}


def apply_template_to_host(host_id: int, template_id: str) -> dict[str, Any]:
    """Attach all services from a template to an existing host (skipping duplicates)."""
    tpl = TEMPLATE_BY_ID.get(template_id)
    if not tpl:
        raise ValueError(f"Unknown template: {template_id}")

    now_s = utc_now_str()
    created: list[str] = []
    skipped: list[str] = []

    with db_session() as conn:
        host = conn.execute(
            "SELECT id, is_simulated FROM hosts WHERE id = ?", (host_id,)
        ).fetchone()
        if not host:
            raise KeyError("Host not found")

        for svc in tpl["services"]:
            try:
                conn.execute(
                    """
                    INSERT INTO services (
                        host_id, name, check_type, config_json,
                        check_interval, retry_interval, max_check_attempts,
                        warning_threshold, critical_threshold, unit,
                        enabled, is_simulated, next_check, last_state_change
                    ) VALUES (?, ?, ?, ?, ?, 10, 3, ?, ?, ?, 1, ?, ?, ?)
                    """,
                    (
                        host_id,
                        svc["name"],
                        svc["check_type"],
                        json.dumps(svc.get("config", {})),
                        svc.get("check_interval", 30),
                        svc.get("warning_threshold"),
                        svc.get("critical_threshold"),
                        svc.get("unit", "ms"),
                        host["is_simulated"],
                        now_s,
                        now_s,
                    ),
                )
                created.append(svc["name"])
            except sqlite3.IntegrityError:
                skipped.append(svc["name"])

    return {
        "host_id": host_id,
        "template_id": template_id,
        "template_name": tpl["name"],
        "created_services": created,
        "skipped_services": skipped,
    }
