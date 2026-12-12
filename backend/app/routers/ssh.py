"""Interactive SSH WebSocket terminal, PuTTY launcher, Encrypted SSH Vault, and Multi-Router Automation."""

from __future__ import annotations

import asyncio
import json
import os
import re
import shutil
import sqlite3
import subprocess
import time
from pathlib import Path
from typing import Any, Literal, Optional

import paramiko
from fastapi import APIRouter, HTTPException, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field

from ..database import db_session
from ..vault import decrypt_secret, encrypt_secret

router = APIRouter(tags=["ssh", "automation"])

SAFE_HOST_RE = re.compile(r"^[a-zA-Z0-9:][a-zA-Z0-9._:-]{0,254}$")
SAFE_USER_RE = re.compile(r"^[a-zA-Z0-9._@][a-zA-Z0-9._@\\-]{0,79}$")

AUTOMATION_PLAYBOOKS: list[dict[str, Any]] = [
    {
        "id": "cisco_audit_interfaces",
        "name": "Audit Interfaces & Voisins (Cisco IOS)",
        "device_mode": "cisco",
        "use_enable": False,
        "description": "Liste l'état de toutes les interfaces IP et les voisins CDP sur chaque routeur/switch.",
        "commands": "show ip interface brief\nshow cdp neighbors",
    },
    {
        "id": "cisco_backup_config",
        "name": "Sauvegarde Running-Config (Cisco IOS)",
        "device_mode": "cisco",
        "use_enable": True,
        "description": "Récupère la configuration complète (show running-config) de tous les équipements sélectionnés.",
        "commands": "show running-config",
    },
    {
        "id": "cisco_audit_routing",
        "name": "Audit Routage & Version (Cisco IOS)",
        "device_mode": "cisco",
        "use_enable": False,
        "description": "Vérifie la table de routage, l'uptime et la version IOS.",
        "commands": "show version | include IOS|uptime\nshow ip route summary\nshow ip route",
    },
    {
        "id": "cisco_push_ntp_snmp",
        "name": "Configurer NTP & Sauvegarder (Cisco IOS)",
        "device_mode": "cisco",
        "use_enable": True,
        "description": "Modèle de poussée de configuration globale (adapte l'IP du serveur NTP avant d'exécuter).",
        "commands": "configure terminal\nntp server 192.168.1.10\nend\nwrite memory",
    },
    {
        "id": "linux_audit_system",
        "name": "Audit Système & Ressources (Linux)",
        "device_mode": "linux",
        "use_enable": False,
        "description": "Collecte hostname, uptime, charge CPU, RAM et espace disque sur tous les serveurs Linux.",
        "commands": "hostname && uptime\nfree -h\ndf -hT /",
    },
    {
        "id": "linux_audit_network",
        "name": "Audit Réseau & Ports ouverts (Linux)",
        "device_mode": "linux",
        "use_enable": False,
        "description": "Vérifie les adresses IP, routes et ports TCP/UDP en écoute.",
        "commands": "ip -br a\nip route\nss -tulpn",
    },
    {
        "id": "cisco_template_banner_ntp",
        "name": "Template Variables : Banner & NTP (Cisco IOS)",
        "device_mode": "cisco",
        "use_enable": True,
        "description": "Exemple de template dynamique avec {{ hostname }}, {{ ip }} et {{ ntp_server }}.",
        "commands": "configure terminal\nhostname {{ hostname }}\nbanner motd ^C Acces autorise - {{ hostname }} ({{ ip }}) ^C\nntp server {{ ntp_server }}\nend\nwrite memory",
    },
]


class ExternalSshRequest(BaseModel):
    host: str = Field(..., min_length=1, max_length=255)
    port: int = Field(default=22, ge=1, le=65535)
    username: str = Field(default="", max_length=80)
    client: Literal["putty", "openssh"] = "putty"


class SshCredentialCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    username: str = Field(..., min_length=1, max_length=80)
    password: str = Field(default="", max_length=255)
    enable_password: str = Field(default="", max_length=255)
    port: int = Field(default=22, ge=1, le=65535)
    device_mode: Literal["cisco", "linux"] = "cisco"
    description: str = Field(default="", max_length=200)


class AutomationTarget(BaseModel):
    host_id: Optional[int] = None
    name: str = Field(default="", max_length=120)
    address: str = Field(..., min_length=1, max_length=255)
    port: Optional[int] = Field(default=None, ge=1, le=65535)
    credential_id: Optional[int] = None
    username: Optional[str] = Field(default=None, max_length=80)
    password: Optional[str] = Field(default=None, max_length=255)
    enable_password: Optional[str] = Field(default=None, max_length=255)


class AutomationExecuteRequest(BaseModel):
    title: str = Field(default="Exécution groupée SSH", max_length=120)
    targets: list[AutomationTarget] = Field(..., min_length=1, max_length=100)
    commands: str = Field(..., min_length=1, max_length=10000)
    device_mode: Literal["cisco", "linux"] = "cisco"
    credential_id: Optional[int] = None
    username: str = Field(default="", max_length=80)
    password: str = Field(default="", max_length=255)
    enable_password: str = Field(default="", max_length=255)
    port: int = Field(default=22, ge=1, le=65535)
    use_enable: bool = False
    legacy_cisco: bool = True
    timeout: float = Field(default=45.0, ge=5.0, le=120.0)
    variables: dict[str, str] = Field(default_factory=dict)


def _find_putty() -> str | None:
    found = shutil.which("putty")
    if found:
        return found
    for candidate in (
        Path(r"C:\Program Files\PuTTY\putty.exe"),
        Path(r"C:\Program Files (x86)\PuTTY\putty.exe"),
    ):
        if candidate.is_file():
            return str(candidate)
    return None


def _resolve_credential(
    credential_id: Optional[int],
    username: str,
    password: str,
    enable_password: str,
    port: int,
) -> tuple[str, str, str, int]:
    """Resolve SSH credentials either from the encrypted vault or from manual fields."""
    if credential_id:
        with db_session() as conn:
            row = conn.execute(
                "SELECT * FROM ssh_credentials WHERE id = ?", (credential_id,)
            ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Profil d'identifiants SSH introuvable")
        return (
            row["username"],
            decrypt_secret(row["password_enc"]),
            decrypt_secret(row["enable_password_enc"]),
            int(row["port"] or 22),
        )
    return username.strip(), password, enable_password, port


# ---------- SSH Credentials Vault (Encrypted) ----------


@router.get("/api/ssh/credentials")
async def list_ssh_credentials() -> list[dict]:
    """List saved SSH profiles (passwords are NEVER returned in plaintext)."""
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT id, name, username, port, device_mode, description,
                   CASE WHEN password_enc != '' THEN 1 ELSE 0 END AS has_password,
                   CASE WHEN enable_password_enc != '' THEN 1 ELSE 0 END AS has_enable_password,
                   created_at
            FROM ssh_credentials
            ORDER BY name ASC
            """
        ).fetchall()
    return [dict(r) for r in rows]


@router.post("/api/ssh/credentials", status_code=201)
async def create_ssh_credential(payload: SshCredentialCreate) -> dict:
    pw_enc = encrypt_secret(payload.password)
    en_enc = encrypt_secret(payload.enable_password)
    try:
        with db_session() as conn:
            cur = conn.execute(
                """
                INSERT INTO ssh_credentials (
                    name, username, password_enc, enable_password_enc,
                    port, device_mode, description
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    payload.name.strip(),
                    payload.username.strip(),
                    pw_enc,
                    en_enc,
                    payload.port,
                    payload.device_mode,
                    payload.description.strip(),
                ),
            )
            row = conn.execute(
                """
                SELECT id, name, username, port, device_mode, description,
                       CASE WHEN password_enc != '' THEN 1 ELSE 0 END AS has_password,
                       CASE WHEN enable_password_enc != '' THEN 1 ELSE 0 END AS has_enable_password,
                       created_at
                FROM ssh_credentials WHERE id = ?
                """,
                (cur.lastrowid,),
            ).fetchone()
    except sqlite3.IntegrityError:
        raise HTTPException(status_code=409, detail=f"Le profil '{payload.name}' existe déjà.")
    return dict(row)


@router.delete("/api/ssh/credentials/{cred_id}")
async def delete_ssh_credential(cred_id: int) -> dict:
    with db_session() as conn:
        conn.execute("UPDATE hosts SET ssh_credential_id = NULL WHERE ssh_credential_id = ?", (cred_id,))
        cur = conn.execute("DELETE FROM ssh_credentials WHERE id = ?", (cred_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Profil SSH introuvable")
    return {"deleted": True, "id": cred_id}


# ---------- External PuTTY / OpenSSH Launcher ----------


@router.get("/api/ssh/clients")
async def list_ssh_clients() -> dict:
    return {
        "putty_available": bool(_find_putty()),
        "openssh_available": bool(shutil.which("ssh")),
    }


@router.post("/api/ssh/launch-external")
async def launch_external_ssh(payload: ExternalSshRequest) -> dict:
    host = payload.host.strip()
    user = payload.username.strip()
    if not SAFE_HOST_RE.match(host):
        raise HTTPException(status_code=400, detail="Adresse d'hôte invalide")
    if user and not SAFE_USER_RE.match(user):
        raise HTTPException(status_code=400, detail="Nom d'utilisateur SSH invalide")

    putty_exe = _find_putty()
    if payload.client == "putty" and putty_exe:
        args = [putty_exe, "-ssh"]
        if user:
            args.extend(["-l", user])
        args.extend(["-P", str(payload.port), host])
        subprocess.Popen(args, close_fds=True)
        return {"launched": True, "client": "putty", "target": host, "port": payload.port}

    ssh_exe = shutil.which("ssh")
    if not ssh_exe:
        raise HTTPException(
            status_code=404,
            detail="Ni PuTTY ni OpenSSH n'ont été trouvés sur cette machine.",
        )

    target_spec = f"{user}@{host}" if user else host
    ssh_args = [ssh_exe, "-p", str(payload.port), "--", target_spec]
    if os.name == "nt":
        subprocess.Popen(ssh_args, creationflags=subprocess.CREATE_NEW_CONSOLE, close_fds=True)
    else:
        subprocess.Popen(ssh_args, close_fds=True)

    return {"launched": True, "client": "openssh", "target": host, "port": payload.port}


# ---------- Multi-Router Bulk SSH Automation ----------


@router.get("/api/automation/playbooks")
async def list_automation_playbooks() -> list[dict]:
    return AUTOMATION_PLAYBOOKS


@router.get("/api/automation/history")
async def list_automation_history(limit: int = 30) -> list[dict]:
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT id, title, device_mode, commands, total_targets,
                   success_count, failed_count, duration_ms, results_json, executed_at
            FROM automation_runs
            ORDER BY executed_at DESC, id DESC
            LIMIT ?
            """,
            (min(limit, 100),),
        ).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        try:
            d["results"] = json.loads(d.pop("results_json", "[]") or "[]")
        except Exception:
            d["results"] = []
        out.append(d)
    return out


_PROMPT_TAIL_RE = re.compile(r"[^\r\n]*[>#$\]]\s*$")


def _looks_like_prompt(text: str, sent_cmd: str = "") -> bool:
    """Return True if the buffer ends with a router/shell prompt AFTER the echoed command."""
    if not text:
        return False
    cleaned = text.replace("\r\n", "\n").replace("\r", "\n")
    lines = [ln for ln in cleaned.split("\n") if ln.strip()]
    if not lines:
        return False
    # If the router only echoed the command we just sent, we haven't received the response yet!
    if sent_cmd:
        last_clean = lines[-1].strip()
        if last_clean == sent_cmd.strip() or last_clean.endswith(sent_cmd.strip()):
            return False
        if len(lines) == 1 and sent_cmd.strip() in last_clean:
            return False
    return bool(_PROMPT_TAIL_RE.match(lines[-1]))


def _drain_channel(
    chan: paramiko.Channel,
    idle_wait: float = 0.45,
    max_wait: float = 10.0,
    sent_cmd: str = "",
    expect_prompt: bool = False,
    max_bytes: int = 2 * 1024 * 1024,
) -> str:
    """Read bytes from an interactive router shell until the next CLI prompt, timeout, or max_bytes."""
    buf: list[str] = []
    total_bytes = 0
    deadline = time.time() + max_wait
    last_data = time.time()
    while time.time() < deadline:
        if chan.recv_ready():
            chunk = chan.recv(8192)
            if not chunk:
                break
            total_bytes += len(chunk)
            text_chunk = chunk.decode("utf-8", errors="replace")
            buf.append(text_chunk)
            last_data = time.time()
            if total_bytes >= max_bytes:
                buf.append("\n... [Sortie tronquée à 2 Mo par sécurité]")
                break
            # Auto-advance pager if device ignored 'terminal length 0'
            if "--more--" in text_chunk.lower():
                try:
                    chan.send(b" ")
                except Exception:
                    pass
        else:
            now = time.time()
            quiet_for = now - last_data
            if buf:
                joined = "".join(buf)
                if expect_prompt:
                    if _looks_like_prompt(joined, sent_cmd=sent_cmd) and quiet_for >= min(idle_wait, 0.25):
                        break
                    # Slow commands (e.g. 'show running-config' on Cisco/IOS-XE/GNS3) can take 10-25s under load!
                    # Exits immediately (0.25s) as soon as the CLI prompt reappears.
                    if quiet_for >= min(25.0, max_wait):
                        break
                elif quiet_for >= idle_wait:
                    break
            elif quiet_for >= min(6.0, max_wait):
                break
            time.sleep(0.05)
    return "".join(buf)


def _run_commands_on_host_sync(
    target: AutomationTarget,
    commands: list[str],
    device_mode: str,
    username: str,
    password: str,
    enable_password: str,
    default_port: int,
    use_enable: bool,
    legacy_cisco: bool,
    timeout: float,
) -> dict[str, Any]:
    t0 = time.perf_counter()
    addr = target.address.strip()
    port = target.port or default_port
    label = target.name.strip() or addr

    if not SAFE_HOST_RE.match(addr):
        return {
            "name": label,
            "address": addr,
            "port": port,
            "success": False,
            "duration_ms": 0.0,
            "output": "",
            "error": "Adresse IP/hôte invalide",
        }

    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    connect_kwargs: dict[str, Any] = {
        "hostname": addr,
        "port": port,
        "username": username,
        "password": password,
        "timeout": min(timeout, 12.0),
        "banner_timeout": min(timeout, 12.0),
        "auth_timeout": min(timeout, 12.0),
        "look_for_keys": False,
        "allow_agent": False,
    }
    if legacy_cisco:
        connect_kwargs["disabled_algorithms"] = {}

    try:
        client.connect(**connect_kwargs)

        if device_mode == "linux":
            script = "\n".join(commands)
            _stdin, stdout, stderr = client.exec_command(script, timeout=timeout)
            max_out = 2 * 1024 * 1024
            out_raw = stdout.read(max_out + 1)
            out_txt = out_raw[:max_out].decode("utf-8", errors="replace")
            if len(out_raw) > max_out:
                out_txt += "\n... [Sortie tronquée à 2 Mo par sécurité]"
            err_txt = stderr.read(256 * 1024).decode("utf-8", errors="replace")
            exit_code = stdout.channel.recv_exit_status()
            combined = out_txt
            if err_txt.strip():
                combined += ("\n--- STDERR ---\n" + err_txt)
            elapsed = round((time.perf_counter() - t0) * 1000, 1)
            return {
                "name": label,
                "address": addr,
                "port": port,
                "success": exit_code == 0,
                "exit_code": exit_code,
                "duration_ms": elapsed,
                "output": combined.strip(),
                "error": "" if exit_code == 0 else f"Code de sortie {exit_code}",
            }

        # Cisco IOS / Network device interactive shell mode
        chan = client.invoke_shell(term="vt100", width=200, height=50)
        chan.setblocking(False)
        outputs: list[str] = []

        # Read initial MOTD / prompt
        _drain_channel(chan, idle_wait=0.5, max_wait=4.0, expect_prompt=True)

        if use_enable:
            chan.send(b"enable\n")
            en_out = _drain_channel(chan, idle_wait=0.5, max_wait=3.0, sent_cmd="enable")
            if "password" in en_out.lower() and enable_password:
                chan.send((enable_password + "\n").encode("utf-8"))
                _drain_channel(chan, idle_wait=0.5, max_wait=3.0, expect_prompt=True)

        # Disable paging so long outputs (show running-config) don't block on --More--
        chan.send(b"terminal length 0\n")
        _drain_channel(chan, idle_wait=0.45, max_wait=3.5, sent_cmd="terminal length 0", expect_prompt=True)

        per_cmd_timeout = max(15.0, min(timeout, 60.0))
        for cmd in commands:
            chan.send((cmd + "\n").encode("utf-8"))
            chunk = _drain_channel(
                chan,
                idle_wait=0.45,
                max_wait=per_cmd_timeout,
                sent_cmd=cmd,
                expect_prompt=True,
            )
            outputs.append(f"### {cmd}\n{chunk.strip()}")

        chan.close()
        elapsed = round((time.perf_counter() - t0) * 1000, 1)
        return {
            "name": label,
            "address": addr,
            "port": port,
            "success": True,
            "duration_ms": elapsed,
            "output": "\n\n".join(outputs).strip(),
            "error": "",
        }

    except paramiko.AuthenticationException:
        return {
            "name": label,
            "address": addr,
            "port": port,
            "success": False,
            "duration_ms": round((time.perf_counter() - t0) * 1000, 1),
            "output": "",
            "error": "Authentification SSH refusée (utilisateur/mot de passe)",
        }
    except Exception as exc:
        return {
            "name": label,
            "address": addr,
            "port": port,
            "success": False,
            "duration_ms": round((time.perf_counter() - t0) * 1000, 1),
            "output": "",
            "error": str(exc)[:240],
        }
    finally:
        try:
            client.close()
        except Exception:
            pass


def _resolve_target_credential(
    target: AutomationTarget,
    fallback_credential_id: Optional[int],
    manual_username: str,
    manual_password: str,
    manual_enable: str,
    manual_port: int,
) -> tuple[str, str, str, int, str]:
    """Resolve per-router SSH credentials:
    1. Direct inline username/password entered for this specific router
    2. Explicit target credential_id
    3. Host's assigned ssh_credential_id
    4. Global default credential_id or global manual fields
    """
    if target.username and target.username.strip():
        return (
            target.username.strip(),
            target.password or "",
            target.enable_password or "",
            target.port or manual_port,
            f"Individuel ({target.username.strip()})",
        )

    effective_cred_id = target.credential_id
    if not effective_cred_id and target.host_id:
        with db_session() as conn:
            hrow = conn.execute(
                "SELECT ssh_credential_id FROM hosts WHERE id = ?", (target.host_id,)
            ).fetchone()
            if hrow and hrow["ssh_credential_id"]:
                effective_cred_id = int(hrow["ssh_credential_id"])
    if not effective_cred_id:
        effective_cred_id = fallback_credential_id

    if effective_cred_id:
        with db_session() as conn:
            crow = conn.execute(
                "SELECT * FROM ssh_credentials WHERE id = ?", (effective_cred_id,)
            ).fetchone()
        if crow:
            return (
                crow["username"],
                decrypt_secret(crow["password_enc"]),
                decrypt_secret(crow["enable_password_enc"]),
                target.port or int(crow["port"] or 22),
                crow["name"],
            )

    return (
        manual_username.strip(),
        manual_password,
        manual_enable,
        target.port or manual_port,
        "Par défaut",
    )


_VAR_RE = re.compile(r"\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}")


def render_command_template(
    cmd_lines: list[str],
    target_name: str,
    target_ip: str,
    host_group: str = "",
    port: int = 22,
    custom_vars: Optional[dict[str, str]] = None,
) -> list[str]:
    """Substitute {{ hostname }}, {{ ip }}, {{ mgmt_ip }}, {{ group }}, {{ port }} and custom variables."""
    ctx: dict[str, str] = {
        "hostname": target_name or target_ip,
        "name": target_name or target_ip,
        "ip": target_ip,
        "mgmt_ip": target_ip,
        "group": host_group or "Default",
        "port": str(port),
    }
    if custom_vars:
        for k, v in custom_vars.items():
            clean_k = str(k).strip()
            if clean_k:
                ctx[clean_k] = str(v)

    def _repl(match: re.Match[str]) -> str:
        key = match.group(1)
        return ctx.get(key, match.group(0))

    return [_VAR_RE.sub(_repl, line) for line in cmd_lines]


@router.post("/api/automation/execute")
async def execute_bulk_ssh(payload: AutomationExecuteRequest) -> dict:
    cmd_lines = [line.strip() for line in payload.commands.splitlines() if line.strip()]
    if not cmd_lines:
        raise HTTPException(status_code=400, detail="Aucune commande à exécuter.")

    host_groups: dict[int, str] = {}
    with db_session() as conn:
        for hr in conn.execute("SELECT id, host_group FROM hosts").fetchall():
            host_groups[int(hr["id"])] = str(hr["host_group"] or "Default")

    t0 = time.perf_counter()
    sem = asyncio.Semaphore(12)

    async def run_one(t: AutomationTarget) -> dict[str, Any]:
        async with sem:
            u, p, en, port, cred_label = _resolve_target_credential(
                t,
                payload.credential_id,
                payload.username,
                payload.password,
                payload.enable_password,
                payload.port,
            )
            if not u:
                return {
                    "name": t.name or t.address,
                    "address": t.address,
                    "port": port,
                    "credential_used": cred_label,
                    "success": False,
                    "duration_ms": 0.0,
                    "output": "",
                    "error": "Aucun profil SSH ni utilisateur configuré pour cet équipement.",
                }
            rendered_cmds = render_command_template(
                cmd_lines,
                target_name=t.name or t.address,
                target_ip=t.address,
                host_group=host_groups.get(t.host_id or 0, "Default"),
                port=port,
                custom_vars=payload.variables,
            )
            res = await asyncio.to_thread(
                _run_commands_on_host_sync,
                t,
                rendered_cmds,
                payload.device_mode,
                u,
                p,
                en,
                port,
                payload.use_enable,
                payload.legacy_cisco,
                payload.timeout,
            )
            res["credential_used"] = cred_label
            return res

    results = await asyncio.gather(*[run_one(t) for t in payload.targets])
    total_ms = round((time.perf_counter() - t0) * 1000, 1)
    ok_count = sum(1 for r in results if r["success"])
    fail_count = len(results) - ok_count

    compact_results = [
        {
            "name": r["name"],
            "address": r["address"],
            "credential_used": r.get("credential_used", ""),
            "success": r["success"],
            "duration_ms": r["duration_ms"],
            "error": r["error"],
            "output": r["output"][:8000],
        }
        for r in results
    ]

    with db_session() as conn:
        cur = conn.execute(
            """
            INSERT INTO automation_runs (
                title, device_mode, commands, total_targets,
                success_count, failed_count, duration_ms, results_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                payload.title.strip() or "Exécution groupée SSH",
                payload.device_mode,
                "\n".join(cmd_lines),
                len(results),
                ok_count,
                fail_count,
                total_ms,
                json.dumps(compact_results),
            ),
        )
        run_id = cur.lastrowid

    return {
        "run_id": run_id,
        "title": payload.title,
        "device_mode": payload.device_mode,
        "total_targets": len(results),
        "success_count": ok_count,
        "failed_count": fail_count,
        "duration_ms": total_ms,
        "results": results,
    }


# ---------- Interactive WebSocket SSH Terminal ----------


def _open_paramiko_shell(
    host: str,
    port: int,
    username: str,
    password: str,
    legacy_cisco: bool,
    cols: int,
    rows: int,
) -> tuple[paramiko.SSHClient, paramiko.Channel]:
    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    connect_kwargs: dict[str, Any] = {
        "hostname": host,
        "port": port,
        "username": username,
        "password": password,
        "timeout": 10.0,
        "banner_timeout": 10.0,
        "auth_timeout": 10.0,
        "look_for_keys": False,
        "allow_agent": False,
    }
    if legacy_cisco:
        connect_kwargs["disabled_algorithms"] = {}

    client.connect(**connect_kwargs)
    channel = client.invoke_shell(term="xterm-256color", width=max(40, cols), height=max(12, rows))
    channel.setblocking(False)
    return client, channel


@router.websocket("/ws/ssh")
async def ssh_websocket(ws: WebSocket) -> None:
    from . import auth as auth_router

    if auth_router.is_auth_enabled():
        token = ws.query_params.get("token", "")
        ok, _user, role = auth_router.verify_auth_token_with_role(token)
        if not ok:
            await ws.close(code=4401)
            return
        if role != "admin":
            await ws.close(code=4403)
            return

    await ws.accept()
    client: paramiko.SSHClient | None = None
    channel: paramiko.Channel | None = None
    reader_task: asyncio.Task | None = None

    try:
        raw_init = await asyncio.wait_for(ws.receive_text(), timeout=20.0)
        init_msg = json.loads(raw_init)
        if init_msg.get("type") != "connect":
            await ws.send_json({"type": "error", "message": "Message de connexion SSH attendu."})
            await ws.close()
            return

        host = str(init_msg.get("host") or "").strip()
        cred_id = init_msg.get("credential_id")
        port = int(init_msg.get("port") or 22)
        username = str(init_msg.get("username") or "").strip()
        password = str(init_msg.get("password") or "")
        legacy_cisco = bool(init_msg.get("legacy_cisco", True))
        cols = int(init_msg.get("cols") or 110)
        rows = int(init_msg.get("rows") or 32)

        if cred_id:
            try:
                username, password, _en, cred_port = _resolve_credential(
                    int(cred_id), username, password, "", port
                )
                if not init_msg.get("port"):
                    port = cred_port
            except HTTPException as exc:
                await ws.send_json({"type": "error", "message": exc.detail})
                await ws.close()
                return

        if not host or not SAFE_HOST_RE.match(host):
            await ws.send_json({"type": "error", "message": "Adresse IP ou nom d'hôte invalide."})
            await ws.close()
            return
        if not username:
            await ws.send_json({"type": "error", "message": "Nom d'utilisateur SSH requis."})
            await ws.close()
            return

        await ws.send_json(
            {"type": "status", "status": "connecting", "message": f"Connexion SSH à {username}@{host}:{port}..."}
        )

        try:
            client, channel = await asyncio.to_thread(
                _open_paramiko_shell, host, port, username, password, legacy_cisco, cols, rows
            )
        except paramiko.AuthenticationException:
            await ws.send_json(
                {"type": "error", "message": "Authentification SSH refusée (utilisateur ou mot de passe incorrect)."}
            )
            await ws.close()
            return
        except Exception as exc:
            await ws.send_json(
                {"type": "error", "message": f"Impossible de se connecter à {host}:{port} — {exc}"}
            )
            await ws.close()
            return

        await ws.send_json({"type": "connected", "host": host, "port": port, "username": username})

        async def pump_ssh_output() -> None:
            assert channel is not None
            try:
                while not channel.closed and not channel.exit_status_ready():
                    if channel.recv_ready():
                        chunk = channel.recv(4096)
                        if not chunk:
                            break
                        await ws.send_json({"type": "output", "data": chunk.decode("utf-8", errors="replace")})
                    elif channel.recv_stderr_ready():
                        chunk = channel.recv_stderr(4096)
                        if chunk:
                            await ws.send_json({"type": "output", "data": chunk.decode("utf-8", errors="replace")})
                    else:
                        await asyncio.sleep(0.02)
                while channel.recv_ready():
                    chunk = channel.recv(4096)
                    if not chunk:
                        break
                    await ws.send_json({"type": "output", "data": chunk.decode("utf-8", errors="replace")})
                await ws.send_json({"type": "disconnected", "message": "Session SSH fermée par l'équipement distant."})
            except Exception:
                pass

        reader_task = asyncio.create_task(pump_ssh_output())

        while True:
            raw = await ws.receive_text()
            msg = json.loads(raw)
            mtype = msg.get("type")
            if mtype == "input" and channel and not channel.closed:
                data = str(msg.get("data") or "")
                if data:
                    await asyncio.to_thread(channel.send, data.encode("utf-8"))
            elif mtype == "resize" and channel and not channel.closed:
                c = max(40, int(msg.get("cols") or 110))
                r = max(12, int(msg.get("rows") or 32))
                try:
                    await asyncio.to_thread(channel.resize_pty, width=c, height=r)
                except Exception:
                    pass
            elif mtype == "disconnect":
                break

    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        if reader_task:
            reader_task.cancel()
        if channel:
            try:
                channel.close()
            except Exception:
                pass
        if client:
            try:
                client.close()
            except Exception:
                pass
