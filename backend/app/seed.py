"""Initial database seeding with real live hosts + simulated network gear + 24h metrics history."""

from __future__ import annotations

import json
import math
import random
from datetime import datetime, timedelta, timezone

from .database import db_session


def seed_if_empty() -> None:
    with db_session() as conn:
        count = conn.execute("SELECT COUNT(*) FROM hosts").fetchone()[0]
        if count > 0:
            return

    now = datetime.now(timezone.utc)
    now_s = now.strftime("%Y-%m-%d %H:%M:%S")

    hosts_data = [
        # --- REAL LIVE HOSTS ---
        {
            "name": "localhost-poller",
            "alias": "Local Legion_Network Poller & API",
            "address": "127.0.0.1",
            "host_group": "Core Servers",
            "os_type": "Windows",
            "is_simulated": 0,
            "status": "UP",
            "output": "HOST UP - RTA 0.5 ms",
            "latency_ms": 0.5,
            "services": [
                {
                    "name": "PING-Loopback",
                    "check_type": "ping",
                    "config": {"count": 2, "timeout": 2},
                    "warning_threshold": 50.0,
                    "critical_threshold": 150.0,
                    "unit": "ms",
                    "check_interval": 20,
                    "base": 0.6,
                    "jitter": 0.4,
                    "status": "OK",
                },
                {
                    "name": "HTTP-Legion_Network-Health",
                    "check_type": "http",
                    "config": {"url": "http://127.0.0.1:8000/api/health", "expected_status": 200, "keyword": "ok"},
                    "warning_threshold": 300.0,
                    "critical_threshold": 1000.0,
                    "unit": "ms",
                    "check_interval": 20,
                    "base": 6.5,
                    "jitter": 3.0,
                    "status": "OK",
                },
                {
                    "name": "TCP-API-8000",
                    "check_type": "tcp",
                    "config": {"port": 8000, "timeout": 2},
                    "warning_threshold": 100.0,
                    "critical_threshold": 400.0,
                    "unit": "ms",
                    "check_interval": 25,
                    "base": 1.8,
                    "jitter": 0.8,
                    "status": "OK",
                },
            ],
        },
        {
            "name": "cloudflare-dns",
            "alias": "Cloudflare Public DNS (1.1.1.1)",
            "address": "1.1.1.1",
            "host_group": "WAN / Internet",
            "os_type": "Network / Anycast",
            "is_simulated": 0,
            "status": "UP",
            "output": "HOST UP - RTA 12.4 ms",
            "latency_ms": 12.4,
            "services": [
                {
                    "name": "PING-ICMP",
                    "check_type": "ping",
                    "config": {"count": 2, "timeout": 2},
                    "warning_threshold": 80.0,
                    "critical_threshold": 200.0,
                    "unit": "ms",
                    "check_interval": 25,
                    "base": 12.5,
                    "jitter": 3.5,
                    "status": "OK",
                },
                {
                    "name": "TCP-DNS-53",
                    "check_type": "tcp",
                    "config": {"port": 53, "timeout": 3},
                    "warning_threshold": 120.0,
                    "critical_threshold": 400.0,
                    "unit": "ms",
                    "check_interval": 30,
                    "base": 14.0,
                    "jitter": 4.0,
                    "status": "OK",
                },
                {
                    "name": "HTTPS-Endpoint",
                    "check_type": "http",
                    "config": {"url": "https://1.1.1.1", "expected_status": 200, "timeout": 5},
                    "warning_threshold": 600.0,
                    "critical_threshold": 1500.0,
                    "unit": "ms",
                    "check_interval": 45,
                    "base": 75.0,
                    "jitter": 25.0,
                    "status": "OK",
                },
            ],
        },
        {
            "name": "google-dns",
            "alias": "Google Public DNS (8.8.8.8)",
            "address": "8.8.8.8",
            "host_group": "WAN / Internet",
            "os_type": "Network / Anycast",
            "is_simulated": 0,
            "status": "UP",
            "output": "HOST UP - RTA 14.8 ms",
            "latency_ms": 14.8,
            "services": [
                {
                    "name": "PING-ICMP",
                    "check_type": "ping",
                    "config": {"count": 2, "timeout": 2},
                    "warning_threshold": 80.0,
                    "critical_threshold": 200.0,
                    "unit": "ms",
                    "check_interval": 30,
                    "base": 15.2,
                    "jitter": 4.2,
                    "status": "OK",
                },
                {
                    "name": "TCP-HTTPS-443",
                    "check_type": "tcp",
                    "config": {"port": 443, "timeout": 3},
                    "warning_threshold": 150.0,
                    "critical_threshold": 450.0,
                    "unit": "ms",
                    "check_interval": 35,
                    "base": 18.5,
                    "jitter": 5.0,
                    "status": "OK",
                },
            ],
        },
        {
            "name": "web-portal-ext",
            "alias": "External HTTPS Web Probe",
            "address": "example.com",
            "host_group": "Web Services",
            "os_type": "Linux / Nginx",
            "is_simulated": 0,
            "status": "UP",
            "output": "HOST UP - All services nominal",
            "latency_ms": 28.0,
            "services": [
                {
                    "name": "HTTPS-Homepage",
                    "check_type": "http",
                    "config": {"url": "https://example.com", "expected_status": 200, "keyword": "Example Domain", "timeout": 6},
                    "warning_threshold": 800.0,
                    "critical_threshold": 2000.0,
                    "unit": "ms",
                    "check_interval": 45,
                    "base": 185.0,
                    "jitter": 45.0,
                    "status": "OK",
                },
                {
                    "name": "TCP-TLS-443",
                    "check_type": "tcp",
                    "config": {"port": 443, "timeout": 3},
                    "warning_threshold": 200.0,
                    "critical_threshold": 600.0,
                    "unit": "ms",
                    "check_interval": 40,
                    "base": 36.0,
                    "jitter": 10.0,
                    "status": "OK",
                },
            ],
        },
        # --- SIMULATED NETWORK INFRASTRUCTURE (SNMP + DEMO INCIDENTS) ---
        {
            "name": "sw-core-01",
            "alias": "Cisco Catalyst 9300-48P Core Switch [Demo]",
            "address": "10.0.1.1",
            "host_group": "Network Switches",
            "os_type": "Cisco IOS-XE",
            "snmp_community": "public",
            "is_simulated": 1,
            "status": "UP",
            "output": "HOST UP - RTA 2.3 ms",
            "latency_ms": 2.3,
            "services": [
                {
                    "name": "PING-Mgmt",
                    "check_type": "ping",
                    "config": {"count": 2},
                    "warning_threshold": 50.0,
                    "critical_threshold": 150.0,
                    "unit": "ms",
                    "check_interval": 20,
                    "is_simulated": 1,
                    "sim_profile": "healthy",
                    "base": 2.4,
                    "jitter": 0.9,
                    "status": "OK",
                },
                {
                    "name": "SNMP-CPU-5min",
                    "check_type": "snmp",
                    "config": {"oid": "1.3.6.1.4.1.9.9.109.1.1.1.1.8.1", "label": "Cisco CPU 5m"},
                    "warning_threshold": 75.0,
                    "critical_threshold": 90.0,
                    "unit": "%",
                    "check_interval": 20,
                    "is_simulated": 1,
                    "sim_profile": "healthy",
                    "base": 26.0,
                    "jitter": 8.0,
                    "status": "OK",
                },
                {
                    "name": "SNMP-Gi1/0/1-Traffic",
                    "check_type": "snmp",
                    "config": {"oid": "1.3.6.1.2.1.2.2.1.10.1", "label": "Gi1/0/1 Uplink In"},
                    "warning_threshold": 750.0,
                    "critical_threshold": 920.0,
                    "unit": "Mbps",
                    "check_interval": 20,
                    "is_simulated": 1,
                    "sim_profile": "healthy",
                    "base": 360.0,
                    "jitter": 95.0,
                    "status": "OK",
                },
                {
                    "name": "SNMP-SysUpTime",
                    "check_type": "snmp",
                    "config": {"oid": "1.3.6.1.2.1.1.3.0", "label": "System Uptime"},
                    "warning_threshold": None,
                    "critical_threshold": None,
                    "unit": "days",
                    "check_interval": 40,
                    "is_simulated": 1,
                    "sim_profile": "healthy",
                    "base": 124.5,
                    "jitter": 0.1,
                    "status": "OK",
                },
            ],
        },
        {
            "name": "fw-edge-01",
            "alias": "FortiGate 100F Perimeter Firewall [Demo]",
            "address": "10.0.0.254",
            "host_group": "Security / Firewalls",
            "os_type": "FortiOS 7.4",
            "snmp_community": "corp-ro",
            "is_simulated": 1,
            "status": "UP",
            "output": "HOST UP (0 critical, 1 warning services)",
            "latency_ms": 3.8,
            "services": [
                {
                    "name": "SNMP-Active-Sessions",
                    "check_type": "snmp",
                    "config": {"oid": "1.3.6.1.4.1.12356.101.4.1.8.0", "label": "Active NAT Sessions"},
                    "warning_threshold": 18000.0,
                    "critical_threshold": 28000.0,
                    "unit": "sessions",
                    "check_interval": 20,
                    "is_simulated": 1,
                    "sim_profile": "warning",
                    "base": 21200.0,
                    "jitter": 1400.0,
                    "status": "WARNING",
                },
                {
                    "name": "SNMP-CPU-Load",
                    "check_type": "snmp",
                    "config": {"oid": "1.3.6.1.4.1.12356.101.4.1.3.0", "label": "FortiGate CPU"},
                    "warning_threshold": 75.0,
                    "critical_threshold": 90.0,
                    "unit": "%",
                    "check_interval": 25,
                    "is_simulated": 1,
                    "sim_profile": "healthy",
                    "base": 36.0,
                    "jitter": 9.0,
                    "status": "OK",
                },
                {
                    "name": "TCP-Admin-443",
                    "check_type": "tcp",
                    "config": {"port": 443},
                    "warning_threshold": 150.0,
                    "critical_threshold": 400.0,
                    "unit": "ms",
                    "check_interval": 30,
                    "is_simulated": 1,
                    "sim_profile": "healthy",
                    "base": 6.2,
                    "jitter": 2.0,
                    "status": "OK",
                },
            ],
        },
        {
            "name": "db-replica-02",
            "alias": "PostgreSQL Standby Node [Demo]",
            "address": "10.0.2.20",
            "host_group": "Databases",
            "os_type": "Ubuntu 24.04",
            "is_simulated": 1,
            "status": "UP",
            "output": "HOST UP (1 critical, 0 warning services)",
            "latency_ms": 4.1,
            "services": [
                {
                    "name": "TCP-PostgreSQL-5432",
                    "check_type": "tcp",
                    "config": {"port": 5432},
                    "warning_threshold": 100.0,
                    "critical_threshold": 300.0,
                    "unit": "ms",
                    "check_interval": 20,
                    "is_simulated": 1,
                    "sim_profile": "critical",
                    "base": 12.0,
                    "jitter": 3.0,
                    "status": "CRITICAL",
                },
                {
                    "name": "PING-ICMP",
                    "check_type": "ping",
                    "config": {"count": 2},
                    "warning_threshold": 60.0,
                    "critical_threshold": 180.0,
                    "unit": "ms",
                    "check_interval": 25,
                    "is_simulated": 1,
                    "sim_profile": "healthy",
                    "base": 4.2,
                    "jitter": 1.1,
                    "status": "OK",
                },
            ],
        },
    ]

    with db_session() as conn:
        for h in hosts_data:
            cur = conn.execute(
                """
                INSERT INTO hosts (
                    name, alias, address, host_group, os_type,
                    snmp_community, is_simulated, enabled,
                    status, output, latency_ms, last_check, last_state_change
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)
                """,
                (
                    h["name"],
                    h["alias"],
                    h["address"],
                    h["host_group"],
                    h["os_type"],
                    h.get("snmp_community", "public"),
                    h["is_simulated"],
                    h["status"],
                    h["output"],
                    h["latency_ms"],
                    now_s,
                    now_s,
                ),
            )
            host_id = cur.lastrowid

            for svc in h["services"]:
                st = svc["status"]
                output = (
                    f"TCP CRITICAL - Connection refused on {h['address']}:5432 [SIM]"
                    if st == "CRITICAL"
                    else f"SNMP WARNING - Active NAT Sessions = 21450 sessions [SIM]"
                    if st == "WARNING"
                    else f"{svc['check_type'].upper()} OK - Nominal ({svc['base']} {svc['unit']})"
                )
                scur = conn.execute(
                    """
                    INSERT INTO services (
                        host_id, name, check_type, config_json,
                        check_interval, retry_interval, max_check_attempts,
                        current_attempt, state_type, warning_threshold, critical_threshold,
                        unit, enabled, is_simulated, sim_profile,
                        status, output, metric_value, last_check, next_check, last_state_change
                    ) VALUES (?, ?, ?, ?, ?, 10, 3, ?, 'HARD', ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        host_id,
                        svc["name"],
                        svc["check_type"],
                        json.dumps(svc["config"]),
                        svc["check_interval"],
                        3 if st != "OK" else 1,
                        svc["warning_threshold"],
                        svc["critical_threshold"],
                        svc["unit"],
                        svc.get("is_simulated", h["is_simulated"]),
                        svc.get("sim_profile", "healthy"),
                        st,
                        output,
                        None if st == "CRITICAL" else svc["base"],
                        now_s,
                        now_s,
                        (now - timedelta(minutes=42 if st != "OK" else 360)).strftime("%Y-%m-%d %H:%M:%S"),
                    ),
                )
                svc_id = scur.lastrowid

                # Seed 48 historical points over the last 24 hours (every 30 min)
                for idx in range(48, 0, -1):
                    ts = (now - timedelta(minutes=idx * 30)).strftime("%Y-%m-%d %H:%M:%S")
                    wave = math.sin(idx / 5.0)
                    val = max(0.2, round(svc["base"] + wave * svc["jitter"] * 0.6 + random.uniform(-svc["jitter"] * 0.4, svc["jitter"] * 0.4), 2))
                    hist_status = "OK"
                    if st == "CRITICAL" and idx <= 2:
                        hist_status = "CRITICAL"
                        val = None
                    elif st == "WARNING" and idx <= 4:
                        hist_status = "WARNING"
                        val = round(svc["base"] + random.uniform(400, 1800), 1)
                    elif h["name"] == "sw-core-01" and svc["name"] == "SNMP-Gi1/0/1-Traffic" and idx in (18, 19):
                        hist_status = "WARNING"
                        val = round(random.uniform(780, 860), 1)

                    conn.execute(
                        """
                        INSERT INTO check_results (
                            service_id, host_id, status, state_type,
                            metric_value, unit, output, duration_ms, checked_at
                        ) VALUES (?, ?, ?, 'HARD', ?, ?, ?, ?, ?)
                        """,
                        (
                            svc_id,
                            host_id,
                            hist_status,
                            val,
                            svc["unit"],
                            f"{svc['check_type'].upper()} {hist_status}",
                            round(random.uniform(3.0, 25.0), 1),
                            ts,
                        ),
                    )

                # Seed open/resolved incidents
                if st in ("CRITICAL", "WARNING"):
                    conn.execute(
                        """
                        INSERT INTO incidents (host_id, service_id, severity, status, summary, output, started_at)
                        VALUES (?, ?, ?, 'OPEN', ?, ?, ?)
                        """,
                        (
                            host_id,
                            svc_id,
                            st,
                            f"{h['name']} / {svc['name']} is {st}",
                            output,
                            (now - timedelta(minutes=42 if st == "CRITICAL" else 75)).strftime("%Y-%m-%d %H:%M:%S"),
                        ),
                    )
                elif h["name"] == "sw-core-01" and svc["name"] == "SNMP-Gi1/0/1-Traffic":
                    conn.execute(
                        """
                        INSERT INTO incidents (
                            host_id, service_id, severity, status, summary, output,
                            started_at, resolved_at, acknowledged_by, ack_comment
                        ) VALUES (?, ?, 'WARNING', 'RESOLVED', ?, ?, ?, ?, 'ops-team', 'Backup traffic spike expected during nightly sync')
                        """,
                        (
                            host_id,
                            svc_id,
                            "sw-core-01 / SNMP-Gi1/0/1-Traffic is WARNING",
                            "SNMP WARNING - Gi1/0/1 Uplink In = 842.3 Mbps",
                            (now - timedelta(hours=9, minutes=20)).strftime("%Y-%m-%d %H:%M:%S"),
                            (now - timedelta(hours=8, minutes=35)).strftime("%Y-%m-%d %H:%M:%S"),
                        ),
                    )

        # Seed a disabled example Discord webhook channel so the user sees how easy it is to configure
        conn.execute(
            """
            INSERT INTO notification_channels (
                name, channel_type, enabled, config_json,
                notify_on_warning, notify_on_critical, notify_on_recovery
            ) VALUES (?, ?, 0, ?, 1, 1, 1)
            """,
            (
                "Ops Discord Webhook (example)",
                "discord",
                json.dumps({"webhook_url": ""}),
            ),
        )
