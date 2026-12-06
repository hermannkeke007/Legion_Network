"""Hosts CRUD and host actions router."""

from __future__ import annotations

import asyncio
import json
import sqlite3
from typing import Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from ..database import db_session
from ..models import AcknowledgeRequest, HostCreate, HostUpdate
from ..poller import poller, utc_now_str
from ..templates import TEMPLATE_BY_ID, apply_template_to_host
from ..vault import encrypt_secret

router = APIRouter(prefix="/api/hosts", tags=["hosts"])


@router.get("")
async def list_hosts(group: Optional[str] = None, status: Optional[str] = None, search: Optional[str] = None) -> list[dict]:
    with db_session() as conn:
        query = """
            SELECT h.*,
                c.name AS ssh_credential_name,
                (SELECT COUNT(*) FROM services s WHERE s.host_id = h.id) AS service_count,
                (SELECT COUNT(*) FROM services s WHERE s.host_id = h.id AND s.status = 'OK') AS ok_count,
                (SELECT COUNT(*) FROM services s WHERE s.host_id = h.id AND s.status = 'WARNING') AS warn_count,
                (SELECT COUNT(*) FROM services s WHERE s.host_id = h.id AND s.status = 'CRITICAL') AS crit_count
            FROM hosts h
            LEFT JOIN ssh_credentials c ON c.id = h.ssh_credential_id
            WHERE 1=1
        """
        params: list = []
        if group:
            query += " AND h.host_group = ?"
            params.append(group)
        if status:
            query += " AND h.status = ?"
            params.append(status.upper())
        if search:
            query += " AND (LOWER(h.name) LIKE ? OR LOWER(h.address) LIKE ? OR LOWER(h.alias) LIKE ?)"
            pat = f"%{search.lower()}%"
            params.extend([pat, pat, pat])
        query += " ORDER BY h.host_group, h.name"
        rows = conn.execute(query, params).fetchall()
    return [dict(r) for r in rows]


@router.get("/{host_id}")
async def get_host(host_id: int) -> dict:
    with db_session() as conn:
        host = conn.execute("SELECT * FROM hosts WHERE id = ?", (host_id,)).fetchone()
        if not host:
            raise HTTPException(status_code=404, detail="Host not found")
        services = conn.execute(
            "SELECT * FROM services WHERE host_id = ? ORDER BY name",
            (host_id,),
        ).fetchall()
        comments = conn.execute(
            "SELECT * FROM comments WHERE host_id = ? ORDER BY created_at DESC LIMIT 20",
            (host_id,),
        ).fetchall()
    res = dict(host)
    res["services"] = [
        {**dict(s), "config": json.loads(s["config_json"] or "{}")}
        for s in services
    ]
    res["comments"] = [dict(c) for c in comments]
    return res


@router.post("", status_code=201)
async def create_host(payload: HostCreate) -> dict:
    now_s = utc_now_str()
    try:
        with db_session() as conn:
            cur = conn.execute(
                """
                INSERT INTO hosts (
                    name, alias, address, host_group, os_type,
                    snmp_community, snmp_version, snmp_port, ssh_credential_id,
                    is_simulated, enabled, check_interval, last_state_change
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    payload.name.strip(),
                    payload.alias.strip() or payload.name.strip(),
                    payload.address.strip(),
                    payload.host_group.strip() or "Default",
                    payload.os_type.strip() or "Linux",
                    payload.snmp_community,
                    payload.snmp_version,
                    payload.snmp_port,
                    payload.ssh_credential_id,
                    1 if payload.is_simulated else 0,
                    1 if payload.enabled else 0,
                    payload.check_interval,
                    now_s,
                ),
            )
            host_id = cur.lastrowid
    except sqlite3.IntegrityError:
        raise HTTPException(status_code=409, detail=f"Host '{payload.name}' already exists")

    tpl_id = payload.template_id if payload.template_id in TEMPLATE_BY_ID else "generic_ping"
    apply_template_to_host(host_id, tpl_id)

    with db_session() as conn:
        row = conn.execute("SELECT * FROM hosts WHERE id = ?", (host_id,)).fetchone()
    return dict(row)


@router.put("/{host_id}")
async def update_host(host_id: int, payload: HostUpdate) -> dict:
    data = payload.model_dump(exclude_unset=True)
    if not data:
        raise HTTPException(status_code=400, detail="No fields provided")
    with db_session() as conn:
        existing = conn.execute("SELECT id FROM hosts WHERE id = ?", (host_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Host not found")

        cols = []
        vals = []
        for k, v in data.items():
            if k in ("is_simulated", "enabled"):
                v = 1 if v else 0
            cols.append(f"{k} = ?")
            vals.append(v)
        vals.append(host_id)
        conn.execute(f"UPDATE hosts SET {', '.join(cols)} WHERE id = ?", vals)
        row = conn.execute("SELECT * FROM hosts WHERE id = ?", (host_id,)).fetchone()
    return dict(row)


@router.delete("/{host_id}")
async def delete_host(host_id: int) -> dict:
    key = f"host:{host_id}"
    with db_session() as conn:
        conn.execute("DELETE FROM topology_edges WHERE source_key = ? OR target_key = ?", (key, key))
        cur = conn.execute("DELETE FROM hosts WHERE id = ?", (host_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Host not found")
    return {"deleted": True, "host_id": host_id}


@router.post("/{host_id}/check")
async def force_host_check(host_id: int) -> dict:
    with db_session() as conn:
        host = conn.execute("SELECT id FROM hosts WHERE id = ?", (host_id,)).fetchone()
        if not host:
            raise HTTPException(status_code=404, detail="Host not found")
        svc_ids = [
            r["id"]
            for r in conn.execute(
                "SELECT id FROM services WHERE host_id = ? AND enabled = 1", (host_id,)
            ).fetchall()
        ]
    results = await asyncio.gather(
        *[poller.execute_service_check(sid, forced=True) for sid in svc_ids],
        return_exceptions=False,
    )
    return {"host_id": host_id, "checked_services": len(results), "results": results}


@router.post("/{host_id}/acknowledge")
async def acknowledge_host(host_id: int, payload: AcknowledgeRequest) -> dict:
    now_s = utc_now_str()
    with db_session() as conn:
        host = conn.execute("SELECT id FROM hosts WHERE id = ?", (host_id,)).fetchone()
        if not host:
            raise HTTPException(status_code=404, detail="Host not found")
        conn.execute("UPDATE hosts SET acknowledged = 1 WHERE id = ?", (host_id,))
        conn.execute(
            "UPDATE services SET acknowledged = 1 WHERE host_id = ? AND status != 'OK'",
            (host_id,),
        )
        conn.execute(
            """
            UPDATE incidents
            SET status = 'ACKNOWLEDGED', acknowledged_at = ?, acknowledged_by = ?, ack_comment = ?
            WHERE host_id = ? AND status = 'OPEN'
            """,
            (now_s, payload.author, payload.comment, host_id),
        )
        conn.execute(
            "INSERT INTO comments (host_id, service_id, author, content, is_ack) VALUES (?, NULL, ?, ?, 1)",
            (host_id, payload.author, payload.comment),
        )
    return {"acknowledged": True, "host_id": host_id}


class HostSshCredentialsSave(BaseModel):
    username: str = Field(..., min_length=1, max_length=80)
    password: str = Field(default="", max_length=255)
    enable_password: str = Field(default="", max_length=255)
    port: int = Field(default=22, ge=1, le=65535)


@router.post("/{host_id}/ssh-credentials")
async def save_host_ssh_credentials(host_id: int, payload: HostSshCredentialsSave) -> dict:
    """Create or update a dedicated encrypted SSH profile for a specific host."""
    pw_enc = encrypt_secret(payload.password)
    en_enc = encrypt_secret(payload.enable_password)

    with db_session() as conn:
        host = conn.execute(
            "SELECT id, name, os_type, ssh_credential_id FROM hosts WHERE id = ?",
            (host_id,),
        ).fetchone()
        if not host:
            raise HTTPException(status_code=404, detail="Hôte introuvable")

        profile_name = f"SSH-{host['name']}"
        dev_mode = "linux" if "linux" in (host["os_type"] or "").lower() else "cisco"

        existing = conn.execute(
            "SELECT id FROM ssh_credentials WHERE name = ?", (profile_name,)
        ).fetchone()

        if existing:
            cred_id = existing["id"]
            conn.execute(
                """
                UPDATE ssh_credentials
                SET username = ?, password_enc = ?, enable_password_enc = ?, port = ?, device_mode = ?
                WHERE id = ?
                """,
                (payload.username.strip(), pw_enc, en_enc, payload.port, dev_mode, cred_id),
            )
        else:
            cur = conn.execute(
                """
                INSERT INTO ssh_credentials (
                    name, username, password_enc, enable_password_enc, port, device_mode, description
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    profile_name,
                    payload.username.strip(),
                    pw_enc,
                    en_enc,
                    payload.port,
                    dev_mode,
                    f"Identifiants SSH dédiés à {host['name']}",
                ),
            )
            cred_id = cur.lastrowid

        conn.execute(
            "UPDATE hosts SET ssh_credential_id = ? WHERE id = ?", (cred_id, host_id)
        )

    return {
        "saved": True,
        "host_id": host_id,
        "ssh_credential_id": cred_id,
        "ssh_credential_name": profile_name,
    }


@router.delete("/{host_id}/ssh-credentials")
async def delete_host_ssh_credentials(host_id: int) -> dict:
    """Remove the SSH password/profile from a host and erase its dedicated vault entry if unshared."""
    with db_session() as conn:
        host = conn.execute(
            "SELECT id, name, ssh_credential_id FROM hosts WHERE id = ?", (host_id,)
        ).fetchone()
        if not host:
            raise HTTPException(status_code=404, detail="Hôte introuvable")

        cred_id = host["ssh_credential_id"]
        conn.execute("UPDATE hosts SET ssh_credential_id = NULL WHERE id = ?", (host_id,))

        erased_vault_profile = False
        if cred_id:
            others = conn.execute(
                "SELECT COUNT(*) FROM hosts WHERE ssh_credential_id = ?", (cred_id,)
            ).fetchone()[0]
            cred = conn.execute(
                "SELECT name FROM ssh_credentials WHERE id = ?", (cred_id,)
            ).fetchone()
            if others == 0 and cred and cred["name"] == f"SSH-{host['name']}":
                conn.execute("DELETE FROM ssh_credentials WHERE id = ?", (cred_id,))
                erased_vault_profile = True

    return {
        "deleted": True,
        "host_id": host_id,
        "erased_vault_profile": erased_vault_profile,
    }
