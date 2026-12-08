"""Oxidized-style Router/Switch Running-Config Backups & Visual Diff router."""

from __future__ import annotations

import asyncio
import difflib
import hashlib
from typing import Any, Optional

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from ..database import db_session
from ..poller import utc_now_str
from .ssh import AutomationTarget, _resolve_target_credential, _run_commands_on_host_sync

router = APIRouter(prefix="/api/backups", tags=["backups"])


class BackupRunRequest(BaseModel):
    host_ids: list[int] = Field(..., min_length=1, max_length=60)
    command: str = Field(default="show running-config", max_length=200)
    use_enable: bool = True
    legacy_cisco: bool = True
    fallback_credential_id: Optional[int] = None
    username: str = Field(default="", max_length=80)
    password: str = Field(default="", max_length=255)
    enable_password: str = Field(default="", max_length=255)


class ManualBackupRequest(BaseModel):
    host_id: Optional[int] = None
    host_name: str = Field(..., min_length=1, max_length=120)
    address: str = Field(default="", max_length=255)
    config_text: str = Field(..., min_length=1, max_length=500000)
    author: str = Field(default="admin", max_length=80)


def _store_backup(
    host_id: Optional[int],
    host_name: str,
    address: str,
    config_text: str,
    author: str = "admin",
) -> dict[str, Any]:
    clean_text = config_text.replace("\r\n", "\n").strip()
    digest = hashlib.sha256(clean_text.encode("utf-8")).hexdigest()
    line_count = len(clean_text.splitlines())
    now_s = utc_now_str()

    with db_session() as conn:
        if host_id is not None:
            prev = conn.execute(
                "SELECT sha256 FROM config_backups WHERE host_id = ? ORDER BY id DESC LIMIT 1",
                (host_id,),
            ).fetchone()
        else:
            prev = conn.execute(
                "SELECT sha256 FROM config_backups WHERE host_name = ? ORDER BY id DESC LIMIT 1",
                (host_name,),
            ).fetchone()

        changed = 1 if (prev is None or prev["sha256"] != digest) else 0
        cur = conn.execute(
            """
            INSERT INTO config_backups (
                host_id, host_name, address, config_text, sha256,
                line_count, changed_from_prev, author, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (host_id, host_name, address, clean_text, digest, line_count, changed, author, now_s),
        )
        row = conn.execute(
            """
            SELECT id, host_id, host_name, address, sha256, line_count,
                   changed_from_prev, author, created_at
            FROM config_backups WHERE id = ?
            """,
            (cur.lastrowid,),
        ).fetchone()
    return dict(row)


class BackupScheduleUpdate(BaseModel):
    enabled: bool = False
    hour: int = Field(default=2, ge=0, le=23)
    minute: int = Field(default=0, ge=0, le=59)
    command: str = Field(default="show running-config", max_length=200)
    alert_on_drift: bool = True


@router.get("/schedule")
async def read_backup_schedule() -> dict:
    from ..scheduler import get_backup_schedule
    return get_backup_schedule()


@router.put("/schedule")
async def update_backup_schedule(payload: BackupScheduleUpdate) -> dict:
    from ..scheduler import save_backup_schedule
    return save_backup_schedule(payload.model_dump())


@router.post("/run-scheduled-now")
async def trigger_scheduled_backup_now() -> dict:
    from ..scheduler import get_backup_schedule, run_scheduled_config_backups, save_backup_schedule
    cfg = get_backup_schedule()
    res = await run_scheduled_config_backups(
        command=str(cfg.get("command") or "show running-config"),
        alert_on_drift=bool(cfg.get("alert_on_drift", True)),
    )
    save_backup_schedule({
        "last_run_at": utc_now_str(),
        "last_status": f"OK ({res['success_count']}/{res['total']} sauvegardés, {res['drift_count']} dérive(s))",
    })
    return res


@router.get("")
async def list_backups(host_id: Optional[int] = None, limit: int = 120) -> list[dict]:
    with db_session() as conn:
        query = """
            SELECT id, host_id, host_name, address, sha256, line_count,
                   changed_from_prev, author, created_at
            FROM config_backups
        """
        params: list[Any] = []
        if host_id is not None:
            query += " WHERE host_id = ?"
            params.append(host_id)
        query += " ORDER BY created_at DESC, id DESC LIMIT ?"
        params.append(min(limit, 300))
        rows = conn.execute(query, params).fetchall()
    return [dict(r) for r in rows]


@router.get("/diff")
async def diff_backups(
    left_id: int = Query(...),
    right_id: int = Query(...),
) -> dict:
    with db_session() as conn:
        left = conn.execute("SELECT * FROM config_backups WHERE id = ?", (left_id,)).fetchone()
        right = conn.execute("SELECT * FROM config_backups WHERE id = ?", (right_id,)).fetchone()
    if not left or not right:
        raise HTTPException(status_code=404, detail="Version de configuration introuvable")

    left_lines = left["config_text"].splitlines()
    right_lines = right["config_text"].splitlines()
    matcher = difflib.SequenceMatcher(None, left_lines, right_lines)

    diff_rows: list[dict[str, Any]] = []
    added = 0
    removed = 0

    for tag, i1, i2, j1, j2 in matcher.get_opcodes():
        if tag == "equal":
            for offset in range(i2 - i1):
                diff_rows.append(
                    {
                        "type": "equal",
                        "left_no": i1 + offset + 1,
                        "right_no": j1 + offset + 1,
                        "text": left_lines[i1 + offset],
                    }
                )
        elif tag in ("delete", "replace"):
            for idx in range(i1, i2):
                removed += 1
                diff_rows.append(
                    {"type": "del", "left_no": idx + 1, "right_no": None, "text": left_lines[idx]}
                )
            if tag == "replace":
                for idx in range(j1, j2):
                    added += 1
                    diff_rows.append(
                        {"type": "add", "left_no": None, "right_no": idx + 1, "text": right_lines[idx]}
                    )
        elif tag == "insert":
            for idx in range(j1, j2):
                added += 1
                diff_rows.append(
                    {"type": "add", "left_no": None, "right_no": idx + 1, "text": right_lines[idx]}
                )

    return {
        "left": {
            "id": left["id"],
            "host_name": left["host_name"],
            "created_at": left["created_at"],
            "sha256": left["sha256"][:10],
        },
        "right": {
            "id": right["id"],
            "host_name": right["host_name"],
            "created_at": right["created_at"],
            "sha256": right["sha256"][:10],
        },
        "added": added,
        "removed": removed,
        "identical": left["sha256"] == right["sha256"],
        "rows": diff_rows[:4000],
    }


@router.get("/{backup_id}")
async def get_backup_detail(backup_id: int) -> dict:
    with db_session() as conn:
        row = conn.execute("SELECT * FROM config_backups WHERE id = ?", (backup_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Backup introuvable")
    return dict(row)


@router.post("/manual", status_code=201)
async def create_manual_backup(payload: ManualBackupRequest) -> dict:
    return _store_backup(
        host_id=payload.host_id,
        host_name=payload.host_name.strip(),
        address=payload.address.strip(),
        config_text=payload.config_text,
        author=payload.author,
    )


@router.post("/run")
async def run_ssh_config_backups(payload: BackupRunRequest) -> dict:
    with db_session() as conn:
        placeholders = ",".join("?" for _ in payload.host_ids)
        host_rows = conn.execute(
            f"SELECT id, name, address, os_type, ssh_credential_id FROM hosts WHERE id IN ({placeholders})",
            payload.host_ids,
        ).fetchall()

    if not host_rows:
        raise HTTPException(status_code=404, detail="Aucun hôte valide sélectionné")

    sem = asyncio.Semaphore(8)

    async def backup_one(hrow: Any) -> dict[str, Any]:
        async with sem:
            t = AutomationTarget(
                host_id=hrow["id"],
                name=hrow["name"],
                address=hrow["address"],
                credential_id=hrow["ssh_credential_id"],
            )
            u, p, en, port, cred_label = _resolve_target_credential(
                t,
                payload.fallback_credential_id,
                payload.username,
                payload.password,
                payload.enable_password,
                22,
            )
            if not u:
                return {
                    "host_id": hrow["id"],
                    "host_name": hrow["name"],
                    "address": hrow["address"],
                    "success": False,
                    "error": "Aucun profil SSH attribué à cet équipement (et aucun profil par défaut).",
                }
            mode = "linux" if "linux" in (hrow["os_type"] or "").lower() else "cisco"
            res = await asyncio.to_thread(
                _run_commands_on_host_sync,
                t,
                [payload.command],
                mode,
                u,
                p,
                en,
                port,
                payload.use_enable,
                payload.legacy_cisco,
                20.0,
            )
            if not res["success"] or not res["output"].strip():
                return {
                    "host_id": hrow["id"],
                    "host_name": hrow["name"],
                    "address": hrow["address"],
                    "success": False,
                    "error": res["error"] or "Sortie vide",
                }
            saved = _store_backup(
                host_id=hrow["id"],
                host_name=hrow["name"],
                address=hrow["address"],
                config_text=res["output"],
                author=f"ssh ({cred_label})",
            )
            return {
                "host_id": hrow["id"],
                "host_name": hrow["name"],
                "address": hrow["address"],
                "success": True,
                "backup_id": saved["id"],
                "changed": bool(saved["changed_from_prev"]),
                "line_count": saved["line_count"],
                "sha256": saved["sha256"][:10],
            }

    results = await asyncio.gather(*[backup_one(h) for h in host_rows])
    return {
        "total": len(results),
        "success_count": sum(1 for r in results if r["success"]),
        "results": results,
    }


@router.delete("/{backup_id}")
async def delete_backup(backup_id: int) -> dict:
    with db_session() as conn:
        cur = conn.execute("DELETE FROM config_backups WHERE id = ?", (backup_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Backup introuvable")
    return {"deleted": True, "id": backup_id}
