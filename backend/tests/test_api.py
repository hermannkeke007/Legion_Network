"""Automated test suite for NetPulse monitoring backend."""

from __future__ import annotations

import asyncio
from pathlib import Path

import httpx
import pytest


def _setup_db(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    db_file = tmp_path / "test_netpulse.db"
    monkeypatch.setenv("NETPULSE_DB_PATH", str(db_file))
    monkeypatch.setenv("NETPULSE_DISABLE_POLLER", "1")
    from app.database import init_db
    from app.seed import seed_if_empty

    init_db()
    seed_if_empty()


def test_health_and_overview(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    _setup_db(tmp_path, monkeypatch)
    from app.main import app

    async def _run():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            r = await client.get("/api/health")
            assert r.status_code == 200
            assert r.json()["status"] == "ok"

            ov = await client.get("/api/overview")
            assert ov.status_code == 200
            data = ov.json()
            assert data["hosts"]["total"] >= 7
            assert data["services"]["total"] >= 15
            assert data["services"]["unhandled_critical"] >= 1
            assert data["services"]["unhandled_warning"] >= 1

    asyncio.run(_run())


def test_host_service_crud_and_forced_check(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    _setup_db(tmp_path, monkeypatch)
    from app.main import app

    async def _run():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            create_host = await client.post(
                "/api/hosts",
                json={
                    "name": "lab-router-01",
                    "alias": "EVE-NG Core Router",
                    "address": "10.99.0.1",
                    "host_group": "Lab",
                    "os_type": "Cisco IOS",
                    "is_simulated": True,
                },
            )
            assert create_host.status_code == 201
            host_id = create_host.json()["id"]

            create_svc = await client.post(
                "/api/services",
                json={
                    "host_id": host_id,
                    "name": "SNMP-CPU",
                    "check_type": "snmp",
                    "config": {"oid": "1.3.6.1.4.1.9.9.109.1.1.1.1.8.1", "label": "CPU 5m"},
                    "warning_threshold": 70.0,
                    "critical_threshold": 90.0,
                    "unit": "%",
                    "is_simulated": True,
                    "sim_profile": "healthy",
                },
            )
            assert create_svc.status_code == 201
            svc_id = create_svc.json()["id"]

            chk = await client.post(f"/api/services/{svc_id}/check")
            assert chk.status_code == 200
            assert chk.json()["status"] == "OK"

            sim_crit = await client.post(
                f"/api/services/{svc_id}/sim-profile", json={"sim_profile": "critical"}
            )
            assert sim_crit.status_code == 200
            assert sim_crit.json()["check"]["status"] == "CRITICAL"

            ack = await client.post(
                f"/api/services/{svc_id}/acknowledge",
                json={"author": "netops", "comment": "Investigating CPU spike"},
            )
            assert ack.status_code == 200
            svc_detail = (await client.get(f"/api/services/{svc_id}")).json()
            assert svc_detail["acknowledged"] == 1
            assert len(svc_detail["comments"]) >= 1

            dt = await client.post(
                "/api/downtimes",
                json={
                    "host_id": host_id,
                    "service_id": svc_id,
                    "author": "netops",
                    "reason": "IOS upgrade",
                    "duration_minutes": 30,
                },
            )
            assert dt.status_code == 201
            svc_detail2 = (await client.get(f"/api/services/{svc_id}")).json()
            assert svc_detail2["in_downtime"] == 1

            sim_ok = await client.post(
                f"/api/services/{svc_id}/sim-profile", json={"sim_profile": "healthy"}
            )
            assert sim_ok.status_code == 200
            assert sim_ok.json()["check"]["status"] == "OK"
            assert (await client.get(f"/api/services/{svc_id}")).json()["acknowledged"] == 0

            deleted = await client.delete(f"/api/hosts/{host_id}")
            assert deleted.status_code == 200

    asyncio.run(_run())


def test_snmp_ber_and_adhoc_query(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    _setup_db(tmp_path, monkeypatch)
    from app.checks.snmp_check import _decode_oid, _encode_oid, build_snmp_packet
    from app.main import app

    enc = _encode_oid("1.3.6.1.2.1.1.3.0")
    assert enc[0] == 0x06
    assert _decode_oid(enc[2:]) == "1.3.6.1.2.1.1.3.0"

    pkt = build_snmp_packet("1.3.6.1.2.1.1.1.0", community="public", version="2c", request_id=42)
    assert pkt[0] == 0x30

    async def _run():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            q = await client.post(
                "/api/snmp/query",
                json={
                    "host": "10.0.1.1",
                    "oid": "1.3.6.1.2.1.1",
                    "mode": "walk",
                    "simulated": True,
                },
            )
            assert q.status_code == 200
            assert len(q.json()["varbinds"]) >= 2

    asyncio.run(_run())


def test_sla_and_notifications(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    _setup_db(tmp_path, monkeypatch)
    from app.main import app

    async def _run():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            sla = await client.get("/api/sla?period_hours=24&sla_target=99.0")
            assert sla.status_code == 200
            body = sla.json()
            assert body["summary"]["total_services"] >= 15
            assert 0.0 <= body["summary"]["global_availability_pct"] <= 100.0

            csv_resp = await client.get("/api/sla/export.csv?period_hours=24")
            assert csv_resp.status_code == 200
            assert "Disponibilité (%)" in csv_resp.text

            pdf_resp = await client.get("/api/sla/export.pdf?period_hours=24")
            assert pdf_resp.status_code == 200
            assert pdf_resp.content.startswith(b"%PDF-1.4")

            auth_st = await client.get("/api/auth/status")
            assert auth_st.status_code == 200
            assert auth_st.json()["enabled"] is False

            ch = await client.post(
                "/api/notifications/channels",
                json={
                    "name": "Test Webhook",
                    "channel_type": "webhook",
                    "enabled": True,
                    "config": {"webhook_url": ""},
                },
            )
            assert ch.status_code == 201
            ch_id = ch.json()["id"]

            test_res = await client.post(f"/api/notifications/channels/{ch_id}/test")
            assert test_res.status_code == 200
            assert test_res.json()["success"] is False

            logs = (await client.get("/api/notifications/logs")).json()
            assert len(logs) >= 1

    asyncio.run(_run())


def test_templates_discovery_and_interface_import(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    _setup_db(tmp_path, monkeypatch)
    from app.discovery import parse_target_ips
    from app.main import app

    assert parse_target_ips("192.168.10.1-3") == ["192.168.10.1", "192.168.10.2", "192.168.10.3"]
    assert len(parse_target_ips("10.0.0.0/29")) == 6

    async def _run():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            tpls = (await client.get("/api/templates")).json()
            assert any(t["id"] == "cisco_switch" for t in tpls)

            imp = await client.post(
                "/api/discovery/import",
                json={
                    "hosts": [
                        {
                            "name": "sw-lab-01",
                            "address": "10.50.0.1",
                            "host_group": "Lab",
                            "os_type": "Cisco IOS",
                            "template_id": "cisco_switch",
                        }
                    ]
                },
            )
            assert imp.status_code == 200
            data = imp.json()
            assert data["imported_count"] == 1
            assert data["imported"][0]["services_created"] >= 4
            host_id = data["imported"][0]["host_id"]

            if_imp = await client.post(
                "/api/discovery/snmp-interfaces/import",
                json={
                    "host_id": host_id,
                    "interfaces": [
                        {
                            "if_index": "1",
                            "name": "GigabitEthernet0/1",
                            "alias": "Uplink Core",
                            "monitor_status": True,
                            "monitor_traffic": True,
                        }
                    ],
                },
            )
            assert if_imp.status_code == 200
            assert if_imp.json()["created_count"] == 2

    asyncio.run(_run())


def test_os_fingerprinting_classifier():
    from app.fingerprint import classify_os, lookup_mac_vendor

    assert lookup_mac_vendor("00:50:56:AA:BB:CC") == "VMware"
    assert lookup_mac_vendor("B8:27:EB:11:22:33") == "Raspberry Pi"

    win = classify_os("192.168.1.20", ttl=128, open_ports=[445, 3389], mac_address="00:50:56:12:34:56")
    assert "Windows" in win["os_type"]
    assert "VMware" in win["os_type"]
    assert win["confidence"] >= 90
    assert win["suggested_template"] == "windows_server"

    ubuntu = classify_os("10.0.0.10", ttl=64, open_ports=[22], ssh_banner="SSH-2.0-OpenSSH_9.6p1 Ubuntu-3ubuntu13")
    assert ubuntu["os_type"] == "Ubuntu Linux"
    assert ubuntu["confidence"] >= 95
    assert ubuntu["suggested_template"] == "linux_server"

    cisco = classify_os("10.0.1.1", ttl=255, open_ports=[22], mac_address="00:1E:13:AA:BB:CC")
    assert "Cisco" in cisco["os_type"]
    assert cisco["suggested_template"] == "cisco_switch"

    proxmox = classify_os("192.168.1.50", ttl=64, open_ports=[22, 8006], http_title="Proxmox Virtual Environment")
    assert "Proxmox" in proxmox["os_type"]


def test_ssh_clients_and_validation(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    _setup_db(tmp_path, monkeypatch)
    from app.main import app

    async def _run():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            r = await client.get("/api/ssh/clients")
            assert r.status_code == 200
            body = r.json()
            assert "putty_available" in body and "openssh_available" in body

            bad = await client.post(
                "/api/ssh/launch-external",
                json={"host": "192.168.1.1; whoami", "port": 22, "username": "admin", "client": "putty"},
            )
            assert bad.status_code == 400

            # Test encrypted SSH vault (password must NEVER be returned in plaintext)
            cred = await client.post(
                "/api/ssh/credentials",
                json={
                    "name": "Cisco Lab",
                    "username": "cisco",
                    "password": "SuperSecretPassword123!",
                    "enable_password": "EnableSecret!",
                    "port": 22,
                    "device_mode": "cisco",
                },
            )
            assert cred.status_code == 201
            cred_data = cred.json()
            assert cred_data["has_password"] == 1
            assert cred_data["has_enable_password"] == 1
            assert "SuperSecretPassword123!" not in str(cred_data)

            listed = (await client.get("/api/ssh/credentials")).json()
            assert len(listed) == 1
            assert "SuperSecretPassword123!" not in str(listed)

            # Verify vault decryption works internally
            from app.routers.ssh import _resolve_credential
            u, p, en, port = _resolve_credential(cred_data["id"], "", "", "", 22)
            assert u == "cisco" and p == "SuperSecretPassword123!" and en == "EnableSecret!" and port == 22

            # Verify per-router credential resolution (different passwords per router!)
            cred2 = (
                await client.post(
                    "/api/ssh/credentials",
                    json={
                        "name": "Router2 Admin",
                        "username": "r2admin",
                        "password": "R2DifferentPassword!",
                        "enable_password": "",
                        "port": 2222,
                        "device_mode": "cisco",
                    },
                )
            ).json()

            h1 = (
                await client.post(
                    "/api/hosts",
                    json={
                        "name": "r1-edge",
                        "address": "10.10.1.1",
                        "ssh_credential_id": cred_data["id"],
                        "is_simulated": True,
                    },
                )
            ).json()
            h2 = (
                await client.post(
                    "/api/hosts",
                    json={
                        "name": "r2-core",
                        "address": "10.10.1.2",
                        "ssh_credential_id": cred2["id"],
                        "is_simulated": True,
                    },
                )
            ).json()

            from app.routers.ssh import AutomationTarget, _resolve_target_credential

            u1, p1, en1, port1, lbl1 = _resolve_target_credential(
                AutomationTarget(host_id=h1["id"], name="r1-edge", address="10.10.1.1"),
                None, "", "", "", 22,
            )
            u2, p2, en2, port2, lbl2 = _resolve_target_credential(
                AutomationTarget(host_id=h2["id"], name="r2-core", address="10.10.1.2"),
                None, "", "", "", 22,
            )
            assert (u1, p1, en1, port1, lbl1) == ("cisco", "SuperSecretPassword123!", "EnableSecret!", 22, "Cisco Lab")
            assert (u2, p2, en2, port2, lbl2) == ("r2admin", "R2DifferentPassword!", "", 2222, "Router2 Admin")

            # Verify direct per-target inline username/password override (no vault profile needed)
            u3, p3, en3, port3, lbl3 = _resolve_target_credential(
                AutomationTarget(
                    name="r3",
                    address="10.10.1.3",
                    port=2200,
                    username="r3user",
                    password="InlineR3Password!",
                    enable_password="InlineEnable!",
                ),
                cred_data["id"], "", "", "", 22,
            )
            assert (u3, p3, en3, port3) == ("r3user", "InlineR3Password!", "InlineEnable!", 2200)
            assert "Individuel" in lbl3

            # Verify direct per-host SSH credential save & delete endpoints
            save_h1 = await client.post(
                f"/api/hosts/{h1['id']}/ssh-credentials",
                json={"username": "direct-r1", "password": "DirectPassword1!", "enable_password": "En1", "port": 22},
            )
            assert save_h1.status_code == 200
            assert save_h1.json()["saved"] is True

            del_h1 = await client.delete(f"/api/hosts/{h1['id']}/ssh-credentials")
            assert del_h1.status_code == 200
            assert del_h1.json()["deleted"] is True
            assert del_h1.json()["erased_vault_profile"] is True
            h1_after = (await client.get(f"/api/hosts/{h1['id']}")).json()
            assert h1_after["ssh_credential_id"] is None

            # Playbooks endpoint
            pbs = (await client.get("/api/automation/playbooks")).json()
            assert any(pb["id"] == "cisco_backup_config" for pb in pbs)

            # Delete credentials
            assert (await client.delete(f"/api/ssh/credentials/{cred_data['id']}")).status_code == 200
            assert (await client.delete(f"/api/ssh/credentials/{cred2['id']}")).status_code == 200

    asyncio.run(_run())


def test_topology_backups_diff_and_syslog(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    _setup_db(tmp_path, monkeypatch)
    from app.main import app
    from app.syslog_server import parse_syslog_datagram

    fac, sev, label, body = parse_syslog_datagram("<187>R1: %LINK-3-UPDOWN: Interface Gi0/1 up")
    assert sev == 3 and label == "ERR" and "Gi0/1" in body

    async def _run():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            # Topology nodes + link + position save
            topo = (await client.get("/api/topology")).json()
            assert len(topo["nodes"]) >= 2
            n1, n2 = topo["nodes"][0]["id"], topo["nodes"][1]["id"]

            pos = await client.put(f"/api/topology/nodes/{n1}", json={"x": 320, "y": 210, "icon": "router"})
            assert pos.status_code == 200

            lnk = await client.post(
                "/api/topology/links",
                json={"source_host_id": n1, "target_host_id": n2, "label": "Gi0/1 <-> Gi0/2", "bandwidth": "1 Gbps"},
            )
            assert lnk.status_code == 201
            link_id = lnk.json()["id"]
            assert (await client.delete(f"/api/topology/links/{link_id}")).status_code == 200

            # Unmanaged L2 Switch custom node + link to monitored host
            sw = await client.post(
                "/api/topology/custom-nodes",
                json={"name": "Switch-L2-Bureau", "subtitle": "Switch L2 24p non managé", "icon": "switch", "x": 500, "y": 300},
            )
            assert sw.status_code == 201
            sw_key = sw.json()["node_key"]
            sw_lnk = await client.post(
                "/api/topology/links",
                json={"source_key": f"host:{n1}", "target_key": sw_key, "label": "Trunk L2", "bandwidth": "1 Gbps"},
            )
            assert sw_lnk.status_code == 201
            topo2 = (await client.get("/api/topology")).json()
            assert any(node["node_key"] == sw_key for node in topo2["nodes"])
            assert (await client.delete(f"/api/topology/custom-nodes/{sw.json()['id']}")).status_code == 200

            # Manual config backups + Diff
            b1 = (
                await client.post(
                    "/api/backups/manual",
                    json={
                        "host_id": n1,
                        "host_name": "R1-Core",
                        "address": "10.0.0.1",
                        "config_text": "hostname R1-Core\ninterface Gi0/1\n ip address 10.0.0.1 255.255.255.0\n",
                    },
                )
            ).json()
            b2 = (
                await client.post(
                    "/api/backups/manual",
                    json={
                        "host_id": n1,
                        "host_name": "R1-Core",
                        "address": "10.0.0.1",
                        "config_text": "hostname R1-Core\ninterface Gi0/1\n ip address 10.0.0.1 255.255.255.0\n ntp server 192.168.1.10\n",
                    },
                )
            ).json()
            assert b2["changed_from_prev"] == 1

            diff = (await client.get(f"/api/backups/diff?left_id={b1['id']}&right_id={b2['id']}")).json()
            assert diff["added"] == 1
            assert diff["removed"] == 0
            assert diff["identical"] is False

            # SSL & DNS service creation
            ssl_svc = await client.post(
                "/api/services",
                json={
                    "host_id": n1,
                    "name": "SSL-Cert-443",
                    "check_type": "ssl",
                    "config": {"port": 443},
                    "warning_threshold": 30,
                    "critical_threshold": 7,
                    "unit": "days",
                    "is_simulated": True,
                },
            )
            assert ssl_svc.status_code == 201

    asyncio.run(_run())


def test_security_hardening_auth_ws_smtp_backup_and_retention(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    _setup_db(tmp_path, monkeypatch)
    from starlette.testclient import TestClient
    from starlette.websockets import WebSocketDisconnect

    from app.database import db_session
    from app.main import app
    from app.routers.notifications import migrate_plaintext_channel_secrets
    from app.scheduler import run_db_retention_purge
    from app.vault import ENC_PREFIX, decrypt_field

    async def _run():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            # 1. Security headers present on responses
            h = await client.get("/api/health")
            assert h.status_code == 200
            assert h.headers.get("x-content-type-options") == "nosniff"
            assert h.headers.get("x-frame-options") == "SAMEORIGIN"
            assert h.headers.get("referrer-policy") == "same-origin"

            # 2. SMTP password encrypted at rest, masked in API, preserved on blank PUT
            ch = await client.post(
                "/api/notifications/channels",
                json={
                    "name": "Gmail NOC",
                    "channel_type": "email",
                    "enabled": True,
                    "config": {
                        "smtp_host": "smtp.gmail.com",
                        "smtp_port": 587,
                        "username": "noc@gmail.com",
                        "password": "abcd efgh ijkl mnop",
                        "to_email": "ops@example.com",
                        "use_tls": True,
                    },
                },
            )
            assert ch.status_code == 201
            ch_body = ch.json()
            assert ch_body["config"]["password"] == ""
            assert ch_body["config"]["has_password"] is True
            assert "abcd efgh ijkl mnop" not in str(ch_body)

            import json
            with db_session() as conn:
                raw_cfg = json.loads(
                    conn.execute(
                        "SELECT config_json FROM notification_channels WHERE id = ?",
                        (ch_body["id"],),
                    ).fetchone()["config_json"]
                )
            assert raw_cfg["password"].startswith(ENC_PREFIX)
            assert decrypt_field(raw_cfg["password"]) == "abcd efgh ijkl mnop"

            # Update channel scope with blank password -> must NOT wipe stored password
            upd = await client.put(
                f"/api/notifications/channels/{ch_body['id']}",
                json={"config": {**ch_body["config"], "service_ids": [1, 2]}},
            )
            assert upd.status_code == 200
            assert upd.json()["config"]["has_password"] is True
            assert upd.json()["config"]["password"] == ""
            with db_session() as conn:
                raw_cfg2 = json.loads(
                    conn.execute(
                        "SELECT config_json FROM notification_channels WHERE id = ?",
                        (ch_body["id"],),
                    ).fetchone()["config_json"]
                )
            assert decrypt_field(raw_cfg2["password"]) == "abcd efgh ijkl mnop"

            # Legacy plaintext migration helper
            with db_session() as conn:
                legacy_cfg = dict(raw_cfg2)
                legacy_cfg["password"] = "legacy-plain-pw"
                conn.execute(
                    "UPDATE notification_channels SET config_json = ? WHERE id = ?",
                    (json.dumps(legacy_cfg), ch_body["id"]),
                )
            assert migrate_plaintext_channel_secrets() == 1
            with db_session() as conn:
                migrated_cfg = json.loads(
                    conn.execute(
                        "SELECT config_json FROM notification_channels WHERE id = ?",
                        (ch_body["id"],),
                    ).fetchone()["config_json"]
                )
            assert migrated_cfg["password"].startswith(ENC_PREFIX)
            assert decrypt_field(migrated_cfg["password"]) == "legacy-plain-pw"

            # 3. Encrypted .legionbak export & restore round-trip + wrong password check
            import base64

            exp = await client.post(
                "/api/system/backup",
                json={"encrypt_password": "StrongBackupPassword!", "include_secrets": True},
            )
            assert exp.status_code == 200
            assert exp.content.startswith(b"LEGIONENC1")
            b64_payload = base64.b64encode(exp.content).decode("ascii")

            bad_rst = await client.post(
                "/api/system/restore",
                json={
                    "filename": "backup.legionbak",
                    "zip_base64": b64_payload,
                    "decrypt_password": "WrongPassword!",
                },
            )
            assert bad_rst.status_code == 400

            good_rst = await client.post(
                "/api/system/restore",
                json={
                    "filename": "backup.legionbak",
                    "zip_base64": b64_payload,
                    "decrypt_password": "StrongBackupPassword!",
                },
            )
            assert good_rst.status_code == 200
            assert good_rst.json()["restored"] is True

            # 4. Enable Auth -> 401 without token -> 200 with Bearer token
            setup = await client.post(
                "/api/auth/setup",
                json={"username": "admin", "password": "SuperAdminPassword!"},
            )
            assert setup.status_code == 200
            token = setup.json()["token"]
            assert token

            unauth = await client.get("/api/overview")
            assert unauth.status_code == 401

            authed = await client.get(
                "/api/overview", headers={"Authorization": f"Bearer {token}"}
            )
            assert authed.status_code == 200

            # 5. WebSockets /ws and /ws/ssh must reject missing/invalid token when auth is enabled
            sync_client = TestClient(app)
            with pytest.raises(WebSocketDisconnect) as exc_ws:
                with sync_client.websocket_connect("/ws"):
                    pass
            assert exc_ws.value.code == 4401

            with pytest.raises(WebSocketDisconnect) as exc_ssh:
                with sync_client.websocket_connect("/ws/ssh"):
                    pass
            assert exc_ssh.value.code == 4401

            with sync_client.websocket_connect(f"/ws?token={token}"):
                pass

            # 5b. Anti-brute-force rate limiting on /api/auth/login (5 failures -> 429)
            from app.routers import auth as auth_mod

            auth_mod._LOGIN_FAILURES.clear()
            for _ in range(5):
                bad_login = await client.post(
                    "/api/auth/login",
                    json={"username": "admin", "password": "wrong-password"},
                )
                assert bad_login.status_code == 401
            locked = await client.post(
                "/api/auth/login",
                json={"username": "admin", "password": "SuperAdminPassword!"},
            )
            assert locked.status_code == 429
            auth_mod._LOGIN_FAILURES.clear()

            # 5c. Reject leading '-' argument injection on tools & ssh
            bad_tr = await client.post(
                "/api/tools/traceroute",
                json={"target": "-f"},
                headers={"Authorization": f"Bearer {token}"},
            )
            assert bad_tr.status_code == 400

            bad_ssh = await client.post(
                "/api/ssh/launch-external",
                json={"host": "-oProxyCommand=calc", "port": 22, "username": "admin", "client": "putty"},
                headers={"Authorization": f"Bearer {token}"},
            )
            assert bad_ssh.status_code == 400

            bad_ssh_user = await client.post(
                "/api/ssh/launch-external",
                json={"host": "192.168.1.1", "port": 22, "username": "-oProxyCommand=calc", "client": "openssh"},
                headers={"Authorization": f"Bearer {token}"},
            )
            assert bad_ssh_user.status_code == 400

            # Disable auth cleanly
            dis = await client.post(
                "/api/auth/disable",
                json={"password": "SuperAdminPassword!"},
                headers={"Authorization": f"Bearer {token}"},
            )
            assert dis.status_code == 200

            # 6. DB retention purge deletes old check_results (> 30 days)
            with db_session() as conn:
                row = conn.execute("SELECT id, host_id FROM services LIMIT 1").fetchone()
                conn.execute(
                    """
                    INSERT INTO check_results (host_id, service_id, status, metric_value, output, checked_at)
                    VALUES (?, ?, 'OK', 1.0, 'old row', datetime('now', '-45 days'))
                    """,
                    (row["host_id"], row["id"]),
                )
            purge_stats = run_db_retention_purge(retention_days=30)
            assert purge_stats["check_results_deleted"] >= 1

    asyncio.run(_run())


def test_phase1_noc_telegram_escalation_bgp_ospf_and_cdp(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    _setup_db(tmp_path, monkeypatch)
    import json

    from app.checks.snmp_check import SNMP_PRESETS, run_snmp_check
    from app.database import db_session
    from app.main import app
    from app.scheduler import run_incident_escalations
    from app.vault import ENC_PREFIX, decrypt_field

    assert any(p["id"] == "bgp_peers" for p in SNMP_PRESETS)
    assert any(p["id"] == "ospf_neighbors" for p in SNMP_PRESETS)

    async def _run():
        # 1. BGP & OSPF simulated SNMP watch checks
        bgp_ok = await run_snmp_check(
            "10.0.0.1", {"oid": "1.3.6.1.2.1.15.3.1.2", "mode": "bgp_peers"}, is_simulated=True, sim_profile="healthy"
        )
        assert bgp_ok.status == "OK" and "BGP OK" in bgp_ok.output

        bgp_crit = await run_snmp_check(
            "10.0.0.1", {"oid": "1.3.6.1.2.1.15.3.1.2", "mode": "bgp_peers"}, is_simulated=True, sim_profile="critical"
        )
        assert bgp_crit.status == "CRITICAL" and "BGP CRITICAL" in bgp_crit.output

        ospf_ok = await run_snmp_check(
            "10.0.0.1", {"oid": "1.3.6.1.2.1.14.10.1.6", "mode": "ospf_neighbors"}, is_simulated=True, sim_profile="healthy"
        )
        assert ospf_ok.status == "OK" and "OSPF OK" in ospf_ok.output

        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            # 2. Telegram channel with encrypted & masked bot_token
            tg = await client.post(
                "/api/notifications/channels",
                json={
                    "name": "Telegram NOC",
                    "channel_type": "telegram",
                    "enabled": True,
                    "config": {"bot_token": "999888777:AAFakeTokenSecret", "chat_id": "-100123456"},
                },
            )
            assert tg.status_code == 201
            tg_body = tg.json()
            assert tg_body["config"]["bot_token"] == ""
            assert tg_body["config"]["has_bot_token"] is True
            assert "AAFakeTokenSecret" not in str(tg_body)

            with db_session() as conn:
                raw_cfg = json.loads(
                    conn.execute(
                        "SELECT config_json FROM notification_channels WHERE id = ?",
                        (tg_body["id"],),
                    ).fetchone()["config_json"]
                )
            assert raw_cfg["bot_token"].startswith(ENC_PREFIX)
            assert decrypt_field(raw_cfg["bot_token"]) == "999888777:AAFakeTokenSecret"

            # 3. Escalation policy N1 -> N2
            esc_put = await client.put(
                "/api/notifications/escalation",
                json={"enabled": True, "delay_minutes": 10, "channel_ids": [tg_body["id"]]},
            )
            assert esc_put.status_code == 200
            assert esc_put.json()["enabled"] is True

            # Insert an unacknowledged CRITICAL incident older than 10 minutes
            with db_session() as conn:
                h_row = conn.execute("SELECT id, name FROM hosts LIMIT 1").fetchone()
                conn.execute(
                    """
                    INSERT INTO incidents (host_id, service_id, severity, status, summary, output, started_at, escalated)
                    VALUES (?, NULL, 'CRITICAL', 'OPEN', 'BGP peer down', 'BGP CRITICAL - peer unreachable', datetime('now', '-30 minutes'), 0)
                    """,
                    (h_row["id"],),
                )
            # Trigger escalation (mocking Telegram HTTP call is not needed because send_channel_message handles errors gracefully and still marks escalated=1)
            esc_count = await run_incident_escalations()
            assert esc_count >= 1
            # Second run must NOT re-escalate the same incident
            assert await run_incident_escalations() == 0

            # 4. CDP/LLDP Auto-Discovery endpoint
            cdp = await client.post("/api/topology/auto-discover-links", json={"community": "public"})
            assert cdp.status_code == 200
            assert "scanned_hosts" in cdp.json() and "links_created" in cdp.json()

    asyncio.run(_run())


def test_phase2_rbac_audit_recurring_downtimes_and_compare(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    _setup_db(tmp_path, monkeypatch)
    from datetime import datetime

    from app.main import app
    from app.scheduler import run_recurring_downtimes

    async def _run():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            # 1. Multi-host comparison endpoint
            svcs = (await client.get("/api/services")).json()
            ids_str = ",".join(str(s["id"]) for s in svcs[:3])
            cmp_res = await client.get(f"/api/services/compare?service_ids={ids_str}&hours=24")
            assert cmp_res.status_code == 200
            assert len(cmp_res.json()["series"]) == 3

            # 2. Recurring downtime CRUD + scheduler execution
            hosts = (await client.get("/api/hosts")).json()
            hid = hosts[0]["id"]
            rec = await client.post(
                "/api/downtimes/recurring",
                json={
                    "name": "Nightly Window",
                    "host_id": hid,
                    "day_of_week": -1,
                    "start_hhmm": "00:00",
                    "duration_minutes": 45,
                    "reason": "Automated maintenance",
                },
            )
            assert rec.status_code == 201
            rec_id = rec.json()["id"]
            assert run_recurring_downtimes(datetime(2026, 12, 9, 3, 0)) == 1
            # Same day must not apply twice
            assert run_recurring_downtimes(datetime(2026, 12, 9, 4, 0)) == 0
            assert (await client.delete(f"/api/downtimes/recurring/{rec_id}")).status_code == 200

            # 3. RBAC multi-user enforcement (admin vs operator vs viewer)
            setup = await client.post(
                "/api/auth/setup",
                json={"username": "boss", "password": "AdminPassword123!"},
            )
            assert setup.status_code == 200
            admin_tok = setup.json()["token"]
            admin_hdr = {"Authorization": f"Bearer {admin_tok}"}

            v_res = await client.post(
                "/api/auth/users",
                json={"username": "noc-viewer", "password": "ViewerPassword!", "role": "viewer"},
                headers=admin_hdr,
            )
            assert v_res.status_code == 201

            o_res = await client.post(
                "/api/auth/users",
                json={"username": "noc-op", "password": "OperatorPassword!", "role": "operator"},
                headers=admin_hdr,
            )
            assert o_res.status_code == 201

            v_login = await client.post(
                "/api/auth/login", json={"username": "noc-viewer", "password": "ViewerPassword!"}
            )
            assert v_login.status_code == 200
            assert v_login.json()["role"] == "viewer"
            v_hdr = {"Authorization": f"Bearer {v_login.json()['token']}"}

            # Viewer can GET overview, but cannot POST, cannot download system backup, and cannot open /ws/ssh
            assert (await client.get("/api/overview", headers=v_hdr)).status_code == 200
            assert (await client.get("/api/system/backup.zip", headers=v_hdr)).status_code == 403
            from starlette.testclient import TestClient
            from starlette.websockets import WebSocketDisconnect

            sync_client = TestClient(app)
            with pytest.raises(WebSocketDisconnect) as exc_v_ssh:
                with sync_client.websocket_connect(f"/ws/ssh?token={v_login.json()['token']}"):
                    pass
            assert exc_v_ssh.value.code == 4403

            assert (
                await client.post(
                    "/api/hosts",
                    json={"name": "blocked-host", "address": "10.0.0.99"},
                    headers=v_hdr,
                )
            ).status_code == 403

            # Operator can create downtime but cannot delete hosts
            o_login = await client.post(
                "/api/auth/login", json={"username": "noc-op", "password": "OperatorPassword!"}
            )
            assert o_login.status_code == 200
            o_hdr = {"Authorization": f"Bearer {o_login.json()['token']}"}
            assert (await client.delete(f"/api/hosts/{hid}", headers=o_hdr)).status_code == 403
            dt_ok = await client.post(
                "/api/downtimes",
                json={"host_id": hid, "author": "noc-op", "reason": "Op maintenance", "duration_minutes": 15},
                headers=o_hdr,
            )
            assert dt_ok.status_code == 201

            # 4. Audit logs must be admin-only (401 unauth, 403 viewer, 200 admin)
            assert (await client.get("/api/auth/audit-logs")).status_code == 401
            assert (await client.get("/api/auth/audit-logs", headers=v_hdr)).status_code == 403
            logs = (await client.get("/api/auth/audit-logs", headers=admin_hdr)).json()
            assert len(logs) >= 3
            assert any(l["action"] == "LOGIN_SUCCESS" for l in logs)

            # Cleanup auth
            await client.post(
                "/api/auth/disable", json={"password": "AdminPassword123!"}, headers=admin_hdr
            )

    asyncio.run(_run())


def test_phase3_templates_and_sftp_backup_config(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    _setup_db(tmp_path, monkeypatch)
    from app.main import app
    from app.routers.ssh import render_command_template

    # 1. Command template variable substitution
    rendered = render_command_template(
        [
            "hostname {{ hostname }}",
            "banner motd ^C {{ name }} ({{ ip }}) grp={{ group }} ^C",
            "ntp server {{ ntp_server }}",
            "vlan {{ vlan_id }}",
        ],
        target_name="Router_Core",
        target_ip="10.0.0.1",
        host_group="Backbone",
        port=22,
        custom_vars={"ntp_server": "192.168.1.10", "vlan_id": "100"},
    )
    assert rendered == [
        "hostname Router_Core",
        "banner motd ^C Router_Core (10.0.0.1) grp=Backbone ^C",
        "ntp server 192.168.1.10",
        "vlan 100",
    ]

    async def _run():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            # 2. SFTP 3-2-1 backup config encrypts & masks passwords
            put_res = await client.put(
                "/api/system/backup/sftp-config",
                json={
                    "enabled": True,
                    "host": "192.168.1.250",
                    "port": 22,
                    "username": "backupuser",
                    "password": "SftpSuperSecret!",
                    "remote_dir": "/nas/legion",
                    "include_secrets": True,
                    "encrypt_password": "ArchiveEncPassword!",
                    "frequency": "weekly",
                },
            )
            assert put_res.status_code == 200
            body = put_res.json()
            assert body["has_password"] is True
            assert body["has_encrypt_password"] is True
            assert body["password"] == ""
            assert body["encrypt_password"] == ""
            assert "SftpSuperSecret!" not in str(body)
            assert "ArchiveEncPassword!" not in str(body)

    asyncio.run(_run())
