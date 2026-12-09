"""1-click full Legion_Network Backup (.zip / encrypted .legionbak) and Restore router."""

from __future__ import annotations

import asyncio
import base64
import hashlib
import io
import json
import os
import posixpath
import secrets
import shutil
import sqlite3
import tempfile
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import paramiko
from cryptography.fernet import Fernet, InvalidToken
from fastapi import APIRouter, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel, Field

from ..database import get_db_path, init_db
from ..settings_store import get_setting, set_setting
from ..vault import decrypt_field, encrypt_field

router = APIRouter(prefix="/api/system", tags=["system"])

ENC_MAGIC = b"LEGIONENC1"


def _get_vault_key_path(db_path: Path) -> Path:
    return db_path.parent / ".vault.key"


def _derive_fernet(password: str, salt: bytes) -> Fernet:
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 200_000, dklen=32)
    return Fernet(base64.urlsafe_b64encode(dk))


def _encrypt_payload(raw_bytes: bytes, password: str) -> bytes:
    salt = secrets.token_bytes(16)
    token = _derive_fernet(password, salt).encrypt(raw_bytes)
    return ENC_MAGIC + salt + token


def _decrypt_payload(enc_bytes: bytes, password: str) -> bytes:
    if not enc_bytes.startswith(ENC_MAGIC) or len(enc_bytes) <= len(ENC_MAGIC) + 16:
        raise ValueError("Format de sauvegarde chiffrée invalide")
    if not password:
        raise ValueError("Archive chiffrée : saisis le mot de passe de déchiffrement.")
    salt = enc_bytes[len(ENC_MAGIC) : len(ENC_MAGIC) + 16]
    token = enc_bytes[len(ENC_MAGIC) + 16 :]
    try:
        return _derive_fernet(password, salt).decrypt(token)
    except InvalidToken:
        raise ValueError("Mot de passe de déchiffrement incorrect.")


def _db_stats(db_file: Path) -> dict[str, int]:
    conn = sqlite3.connect(str(db_file), timeout=15.0)
    try:
        def _cnt(tbl: str) -> int:
            try:
                return int(conn.execute(f"SELECT COUNT(*) FROM {tbl}").fetchone()[0])
            except Exception:
                return 0

        return {
            "hosts_count": _cnt("hosts"),
            "services_count": _cnt("services"),
            "links_count": _cnt("topology_edges"),
            "zones_count": _cnt("topology_zones"),
            "channels_count": _cnt("notification_channels"),
            "credentials_count": _cnt("ssh_credentials"),
        }
    finally:
        conn.close()


def _strip_secrets_from_snapshot(snap_path: Path) -> None:
    """Remove SSH passwords, SMTP passwords, and auth hashes from an exported snapshot DB."""
    conn = sqlite3.connect(str(snap_path), timeout=15.0)
    try:
        try:
            conn.execute("UPDATE ssh_credentials SET password_enc = '', enable_password_enc = ''")
        except Exception:
            pass
        try:
            rows = conn.execute("SELECT id, config_json FROM notification_channels").fetchall()
            for row_id, cfg_raw in rows:
                try:
                    cfg = json.loads(cfg_raw or "{}")
                    if isinstance(cfg, dict) and "password" in cfg:
                        cfg["password"] = ""
                        conn.execute(
                            "UPDATE notification_channels SET config_json = ? WHERE id = ?",
                            (json.dumps(cfg), row_id),
                        )
                except Exception:
                    pass
        except Exception:
            pass
        try:
            conn.execute("DELETE FROM app_settings WHERE key = 'auth_config'")
        except Exception:
            pass
        conn.commit()
    finally:
        conn.close()


def _build_backup_bytes(include_secrets: bool, encrypt_password: str) -> tuple[bytes, str, str]:
    db_path = get_db_path()
    if not db_path.exists():
        raise HTTPException(status_code=404, detail="Base de données introuvable")

    vault_path = _get_vault_key_path(db_path)
    now_tag = datetime.now().strftime("%Y%m%d-%H%M")
    pw = (encrypt_password or "").strip()

    with tempfile.TemporaryDirectory() as tmpdir:
        snap_path = Path(tmpdir) / "netpulse.db"
        src_conn = sqlite3.connect(str(db_path), timeout=20.0)
        dst_conn = sqlite3.connect(str(snap_path), timeout=20.0)
        try:
            src_conn.backup(dst_conn)
        finally:
            dst_conn.close()
            src_conn.close()

        if not include_secrets:
            _strip_secrets_from_snapshot(snap_path)

        stats = _db_stats(snap_path)
        manifest = {
            "app": "Legion_Network",
            "version": "1.0",
            "exported_at": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC"),
            "include_secrets": include_secrets,
            "encrypted": bool(pw),
            "has_vault_key": bool(include_secrets and vault_path.exists()),
            **stats,
        }

        buf = io.BytesIO()
        with zipfile.ZipFile(buf, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.write(snap_path, arcname="netpulse.db")
            if include_secrets and vault_path.exists():
                zf.write(vault_path, arcname=".vault.key")
            zf.writestr("manifest.json", json.dumps(manifest, indent=2, ensure_ascii=False))

    raw_zip = buf.getvalue()
    if pw:
        enc = _encrypt_payload(raw_zip, pw)
        return enc, f"legion_network-backup-{now_tag}.legionbak", "application/octet-stream"
    suffix = "" if include_secrets else "-sans-secrets"
    return raw_zip, f"legion_network-backup-{now_tag}{suffix}.zip", "application/zip"


class BackupCreateRequest(BaseModel):
    include_secrets: bool = True
    encrypt_password: str = Field(default="", max_length=128)


@router.get("/backup.zip")
async def export_system_backup_zip() -> Response:
    payload, filename, media_type = _build_backup_bytes(include_secrets=True, encrypt_password="")
    return Response(
        content=payload,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.post("/backup")
async def export_system_backup_custom(req: BackupCreateRequest) -> Response:
    payload, filename, media_type = _build_backup_bytes(
        include_secrets=req.include_secrets,
        encrypt_password=req.encrypt_password,
    )
    return Response(
        content=payload,
        media_type=media_type,
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-Backup-Filename": filename,
        },
    )


class RestoreRequest(BaseModel):
    filename: str = Field(default="backup.zip", max_length=200)
    zip_base64: str = Field(..., min_length=16)
    decrypt_password: str = Field(default="", max_length=128)


@router.post("/restore")
async def restore_system_backup_zip(payload: RestoreRequest) -> dict[str, Any]:
    try:
        raw_bytes = base64.b64decode(payload.zip_base64)
    except Exception:
        raise HTTPException(status_code=400, detail="Fichier invalide (base64 corrompu)")

    if len(raw_bytes) > 100 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Archive trop volumineuse (max 100 Mo)")

    was_encrypted = raw_bytes.startswith(ENC_MAGIC)
    if was_encrypted:
        try:
            raw_zip = _decrypt_payload(raw_bytes, payload.decrypt_password.strip())
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
    else:
        raw_zip = raw_bytes

    try:
        zf = zipfile.ZipFile(io.BytesIO(raw_zip), mode="r")
    except zipfile.BadZipFile:
        raise HTTPException(
            status_code=400,
            detail="Le fichier sélectionné n'est pas une archive .zip ou .legionbak valide",
        )

    with zf:
        names = set(zf.namelist())
        if "netpulse.db" not in names:
            raise HTTPException(
                status_code=400,
                detail="Archive invalide : le fichier 'netpulse.db' est absent",
            )
        if zf.getinfo("netpulse.db").file_size > 250 * 1024 * 1024:
            raise HTTPException(status_code=413, detail="Base de données trop volumineuse (max 250 Mo)")
        db_bytes = zf.read("netpulse.db")
        if not db_bytes.startswith(b"SQLite format 3\x00"):
            raise HTTPException(status_code=400, detail="Le fichier 'netpulse.db' n'est pas une base SQLite valide")
        vault_bytes = None
        if ".vault.key" in names:
            if zf.getinfo(".vault.key").file_size > 4096:
                raise HTTPException(status_code=400, detail="Fichier '.vault.key' invalide")
            vault_bytes = zf.read(".vault.key")

    db_path = get_db_path()
    db_path.parent.mkdir(parents=True, exist_ok=True)
    vault_path = _get_vault_key_path(db_path)

    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_db = Path(tmpdir) / "incoming.db"
        tmp_db.write_bytes(db_bytes)

        check_conn = sqlite3.connect(str(tmp_db), timeout=15.0)
        try:
            tables = {
                r[0]
                for r in check_conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
            }
            if "hosts" not in tables or "services" not in tables:
                raise HTTPException(
                    status_code=400,
                    detail="Base SQLite incompatible : tables 'hosts' / 'services' introuvables",
                )
        finally:
            check_conn.close()

        if db_path.exists():
            try:
                safety_path = db_path.with_suffix(".db.before-restore")
                shutil.copy2(db_path, safety_path)
            except Exception:
                pass

        src_conn = sqlite3.connect(str(tmp_db), timeout=20.0)
        dst_conn = sqlite3.connect(str(db_path), timeout=20.0)
        try:
            src_conn.backup(dst_conn)
        finally:
            dst_conn.close()
            src_conn.close()

    if vault_bytes:
        vault_path.write_bytes(vault_bytes)
        if os.name != "nt":
            try:
                os.chmod(vault_path, 0o600)
            except OSError:
                pass

    init_db()
    stats = _db_stats(db_path)
    return {
        "restored": True,
        "was_encrypted": was_encrypted,
        "has_vault_key": bool(vault_bytes),
        **stats,
    }


# ---------- Off-Site 3-2-1 Backup Export via SFTP / NAS ----------

SFTP_SETTING_KEY = "sftp_backup_config"

DEFAULT_SFTP_CONFIG: dict[str, Any] = {
    "enabled": False,
    "host": "",
    "port": 22,
    "username": "",
    "password": "",
    "remote_dir": "/backups/legion_network",
    "include_secrets": True,
    "encrypt_password": "",
    "frequency": "weekly",  # daily | weekly
    "last_push_date": "",
    "last_push_at": "",
    "last_status": "",
}


class SftpBackupConfigUpdate(BaseModel):
    enabled: bool = False
    host: str = Field(default="", max_length=255)
    port: int = Field(default=22, ge=1, le=65535)
    username: str = Field(default="", max_length=100)
    password: str = Field(default="", max_length=255)
    remote_dir: str = Field(default="/backups/legion_network", max_length=255)
    include_secrets: bool = True
    encrypt_password: str = Field(default="", max_length=128)
    frequency: str = Field(default="weekly")


def _serialize_sftp_cfg(cfg: dict[str, Any]) -> dict[str, Any]:
    out = dict(cfg)
    out["has_password"] = bool(str(out.get("password") or "").strip())
    out["has_encrypt_password"] = bool(str(out.get("encrypt_password") or "").strip())
    out["password"] = ""
    out["encrypt_password"] = ""
    return out


def _sftp_upload_sync(cfg: dict[str, Any]) -> dict[str, Any]:
    host = str(cfg.get("host") or "").strip()
    port = int(cfg.get("port") or 22)
    user = str(cfg.get("username") or "").strip()
    pw = decrypt_field(str(cfg.get("password") or "")).strip()
    remote_dir = str(cfg.get("remote_dir") or "/").strip() or "/"
    include_secrets = bool(cfg.get("include_secrets", True))
    enc_pw = decrypt_field(str(cfg.get("encrypt_password") or "")).strip()

    if not host or not user:
        raise ValueError("Serveur SFTP et nom d'utilisateur obligatoires.")

    payload, filename, _media = _build_backup_bytes(include_secrets=include_secrets, encrypt_password=enc_pw)

    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    try:
        client.connect(
            hostname=host,
            port=port,
            username=user,
            password=pw,
            timeout=12.0,
            look_for_keys=False,
            allow_agent=False,
        )
        sftp = client.open_sftp()
        try:
            # Ensure remote directory exists (best-effort)
            parts = [p for p in remote_dir.split("/") if p]
            cur = "/" if remote_dir.startswith("/") else ""
            for part in parts:
                cur = posixpath.join(cur, part)
                try:
                    sftp.stat(cur)
                except OSError:
                    try:
                        sftp.mkdir(cur)
                    except OSError:
                        pass
            remote_path = posixpath.join(remote_dir, filename)
            with sftp.open(remote_path, "wb") as fh:
                fh.write(payload)
        finally:
            sftp.close()
    finally:
        client.close()

    return {
        "uploaded": True,
        "host": host,
        "remote_path": posixpath.join(remote_dir, filename),
        "filename": filename,
        "size_bytes": len(payload),
    }


async def push_backup_to_sftp() -> dict[str, Any]:
    cfg = get_setting(SFTP_SETTING_KEY, DEFAULT_SFTP_CONFIG)
    res = await asyncio.to_thread(_sftp_upload_sync, cfg)
    now_str = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
    cfg.update(
        {
            "last_push_date": datetime.now().strftime("%Y-%m-%d"),
            "last_push_at": now_str,
            "last_status": f"OK ({res['filename']})",
        }
    )
    set_setting(SFTP_SETTING_KEY, cfg)
    return res


@router.get("/backup/sftp-config")
async def get_sftp_backup_config() -> dict[str, Any]:
    cfg = get_setting(SFTP_SETTING_KEY, DEFAULT_SFTP_CONFIG)
    return _serialize_sftp_cfg(cfg)


@router.put("/backup/sftp-config")
async def update_sftp_backup_config(payload: SftpBackupConfigUpdate) -> dict[str, Any]:
    existing = get_setting(SFTP_SETTING_KEY, DEFAULT_SFTP_CONFIG)
    updated = dict(existing)
    updated.update(
        {
            "enabled": bool(payload.enabled),
            "host": payload.host.strip(),
            "port": int(payload.port),
            "username": payload.username.strip(),
            "remote_dir": payload.remote_dir.strip() or "/backups/legion_network",
            "include_secrets": bool(payload.include_secrets),
            "frequency": "daily" if payload.frequency == "daily" else "weekly",
        }
    )
    if payload.password.strip():
        updated["password"] = encrypt_field(payload.password.strip())
    if payload.encrypt_password.strip():
        updated["encrypt_password"] = encrypt_field(payload.encrypt_password.strip())
    set_setting(SFTP_SETTING_KEY, updated)
    return _serialize_sftp_cfg(updated)


@router.post("/backup/sftp-push")
async def trigger_sftp_backup_push() -> dict[str, Any]:
    try:
        return await push_backup_to_sftp()
    except Exception as exc:
        cfg = get_setting(SFTP_SETTING_KEY, DEFAULT_SFTP_CONFIG)
        cfg["last_status"] = f"Erreur : {str(exc)[:140]}"
        set_setting(SFTP_SETTING_KEY, cfg)
        raise HTTPException(status_code=502, detail=f"Échec envoi SFTP : {exc}")
