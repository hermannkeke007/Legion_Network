"""Background scheduler for recurring SLA PDF email reports and nightly Config Drift backups."""

from __future__ import annotations

import asyncio
import difflib
import json
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from .database import db_session
from .notifier import dispatch_alert, send_channel_message, send_email_with_attachment_sync
from .pdf_report import build_sla_pdf
from .poller import utc_now_str
from .routers.backups import _store_backup
from .routers.ssh import AutomationTarget, _resolve_target_credential, _run_commands_on_host_sync
from .settings_store import get_setting, set_setting
from .sla import compute_sla_report

DEFAULT_SLA_SCHEDULE: dict[str, Any] = {
    "enabled": False,
    "frequency": "weekly",  # daily | weekly
    "day_of_week": 0,       # 0 = Monday .. 6 = Sunday
    "hour": 8,
    "minute": 0,
    "period_hours": 168,    # 24 | 168 | 720
    "sla_target": 99.5,
    "channel_id": None,
    "last_run_date": "",
    "last_run_at": "",
    "last_status": "",
}

DEFAULT_BACKUP_SCHEDULE: dict[str, Any] = {
    "enabled": False,
    "hour": 2,
    "minute": 0,
    "command": "show running-config",
    "alert_on_drift": True,
    "last_run_date": "",
    "last_run_at": "",
    "last_status": "",
}


def get_sla_schedule() -> dict[str, Any]:
    return get_setting("sla_schedule", DEFAULT_SLA_SCHEDULE)


def save_sla_schedule(updates: dict[str, Any]) -> dict[str, Any]:
    cur = get_sla_schedule()
    cur.update(updates)
    return set_setting("sla_schedule", cur)


def get_backup_schedule() -> dict[str, Any]:
    return get_setting("backup_schedule", DEFAULT_BACKUP_SCHEDULE)


def save_backup_schedule(updates: dict[str, Any]) -> dict[str, Any]:
    cur = get_backup_schedule()
    cur.update(updates)
    return set_setting("backup_schedule", cur)


def run_db_retention_purge(
    retention_days: int = 30,
    max_syslog_rows: int = 10000,
    max_notification_logs: int = 2000,
) -> dict[str, int]:
    """Prune old check_results, syslog_messages, and notification_logs to keep SQLite fast."""
    days = max(1, int(retention_days))
    with db_session() as conn:
        c1 = conn.execute(
            "DELETE FROM check_results WHERE checked_at < datetime('now', ?)",
            (f"-{days} days",),
        )
        c2 = conn.execute(
            """
            DELETE FROM syslog_messages
            WHERE id NOT IN (SELECT id FROM syslog_messages ORDER BY id DESC LIMIT ?)
            """,
            (max(100, int(max_syslog_rows)),),
        )
        c3 = conn.execute(
            """
            DELETE FROM notification_logs
            WHERE id NOT IN (SELECT id FROM notification_logs ORDER BY id DESC LIMIT ?)
            """,
            (max(100, int(max_notification_logs)),),
        )
        conn.execute("PRAGMA optimize")
    return {
        "check_results_deleted": c1.rowcount or 0,
        "syslog_deleted": c2.rowcount or 0,
        "notification_logs_deleted": c3.rowcount or 0,
    }


async def run_incident_escalations() -> int:
    """Escalate unacknowledged CRITICAL/DOWN incidents open longer than delay_minutes to N2 channels."""
    policy = get_setting(
        "escalation_policy",
        {"enabled": False, "delay_minutes": 15, "channel_ids": []},
    )
    if not policy.get("enabled"):
        return 0
    channel_ids = [int(c) for c in (policy.get("channel_ids") or []) if str(c).isdigit()]
    if not channel_ids:
        return 0
    delay_min = max(1, int(policy.get("delay_minutes") or 15))

    with db_session() as conn:
        placeholders = ",".join("?" for _ in channel_ids)
        channels = [
            dict(r)
            for r in conn.execute(
                f"SELECT * FROM notification_channels WHERE enabled = 1 AND id IN ({placeholders})",
                channel_ids,
            ).fetchall()
        ]
        if not channels:
            return 0

        due_incidents = [
            dict(r)
            for r in conn.execute(
                """
                SELECT i.id, h.name AS host_name, COALESCE(s.name, 'HOST') AS service_name,
                       i.severity, i.summary, i.output, i.started_at
                FROM incidents i
                JOIN hosts h ON h.id = i.host_id
                LEFT JOIN services s ON s.id = i.service_id
                WHERE i.status = 'OPEN'
                  AND i.severity IN ('CRITICAL', 'DOWN')
                  AND COALESCE(i.escalated, 0) = 0
                  AND COALESCE(s.acknowledged, 0) = 0
                  AND COALESCE(s.in_downtime, 0) = 0
                  AND i.started_at <= datetime('now', ?)
                """,
                (f"-{delay_min} minutes",),
            ).fetchall()
        ]
        if not due_incidents:
            return 0

        now_s = utc_now_str()
        for inc in due_incidents:
            conn.execute(
                "UPDATE incidents SET escalated = 1, escalated_at = ? WHERE id = ?",
                (now_s, inc["id"]),
            )

    escalated_count = 0
    for inc in due_incidents:
        msg = (
            f"[ESCALADE N2 après {delay_min} min sans acquittement] "
            f"Incident #{inc['id']} ouvert depuis {inc['started_at']} — {inc.get('output') or ''}"
        )
        await asyncio.gather(
            *[
                send_channel_message(
                    ch,
                    inc["host_name"],
                    inc.get("service_name") or "HOST",
                    "CRITICAL",
                    msg,
                )
                for ch in channels
            ],
            return_exceptions=True,
        )
        escalated_count += 1
    return escalated_count


def run_recurring_downtimes(now_local: Optional[datetime] = None) -> int:
    """Apply matching recurring maintenance windows once per day."""
    now = now_local or datetime.now()
    today = now.strftime("%Y-%m-%d")
    weekday = now.weekday()
    created = 0

    with db_session() as conn:
        rules = [
            dict(r)
            for r in conn.execute(
                "SELECT * FROM recurring_downtimes WHERE enabled = 1 AND last_applied_date != ?",
                (today,),
            ).fetchall()
        ]
        for rule in rules:
            dow = int(rule["day_of_week"])
            if dow != -1 and dow != weekday:
                continue
            try:
                hh, mm = [int(x) for x in str(rule["start_hhmm"]).split(":", 1)]
            except Exception:
                continue
            if (now.hour > hh) or (now.hour == hh and now.minute >= mm):
                start_utc = datetime.now(timezone.utc)
                end_utc = start_utc + timedelta(minutes=int(rule["duration_minutes"] or 60))
                conn.execute(
                    """
                    INSERT INTO downtimes (host_id, service_id, author, reason, start_time, end_time)
                    VALUES (?, ?, 'auto-maintenance', ?, ?, ?)
                    """,
                    (
                        rule["host_id"],
                        rule["service_id"],
                        f"[Récurrent] {rule['name']} — {rule['reason']}",
                        start_utc.strftime("%Y-%m-%d %H:%M:%S"),
                        end_utc.strftime("%Y-%m-%d %H:%M:%S"),
                    ),
                )
                conn.execute(
                    "UPDATE recurring_downtimes SET last_applied_date = ? WHERE id = ?",
                    (today, rule["id"]),
                )
                created += 1
    return created


async def send_sla_pdf_by_email(
    period_hours: int = 168,
    sla_target: float = 99.5,
    channel_id: Optional[int] = None,
) -> dict[str, Any]:
    """Generate the SLA PDF report and send it as an email attachment via an SMTP channel."""
    with db_session() as conn:
        if channel_id:
            ch_row = conn.execute(
                "SELECT * FROM notification_channels WHERE id = ? AND channel_type = 'email'",
                (channel_id,),
            ).fetchone()
        else:
            ch_row = conn.execute(
                "SELECT * FROM notification_channels WHERE channel_type = 'email' AND enabled = 1 ORDER BY id DESC LIMIT 1"
            ).fetchone()

    if not ch_row:
        raise ValueError("Aucun canal E-mail (SMTP) actif trouvé. Configure d'abord un canal E-mail dans Notifications.")

    ch = dict(ch_row)
    try:
        cfg = json.loads(ch.get("config_json") or "{}")
    except Exception:
        cfg = {}

    report = compute_sla_report(period_hours=period_hours, sla_target=sla_target)
    pdf_bytes = build_sla_pdf(report)
    summary = report["summary"]
    period_lbl = "24 heures" if period_hours == 24 else "7 jours" if period_hours == 168 else "30 jours"
    filename = f"legion_network-sla-{period_hours}h-{datetime.now().strftime('%Y%m%d')}.pdf"
    subject = f"📊 [Legion_Network] Rapport SLA ({period_lbl}) — Dispo {summary['global_availability_pct']:.2f}%"
    plain = (
        f"Rapport SLA Legion_Network ({period_lbl})\n"
        f"- Disponibilité globale : {summary['global_availability_pct']:.2f}% (objectif {sla_target}%)\n"
        f"- Services conformes : {summary['compliant_services']}/{summary['total_services']}\n"
        f"- Incidents (HARD) : {summary['total_incidents']} | MTTR moyen : {summary['avg_mttr_minutes']} min\n\n"
        f"Le rapport complet est joint en PDF ({filename}).\n"
    )
    html_body = f"""<!DOCTYPE html><html lang="fr"><body style="margin:0;padding:24px;background:#f1f5f9;font-family:Segoe UI,Arial,sans-serif;color:#0f172a;">
<div style="max-width:600px;margin:0 auto;background:#fff;border-radius:12px;overflow:hidden;border:1px solid #cbd5e1;">
  <div style="background:#0f172a;padding:18px 24px;border-bottom:4px solid #0284c7;">
    <div style="font-size:11px;font-weight:700;color:#38bdf8;letter-spacing:1px;">LEGION_NETWORK • RAPPORT AUTOMATIQUE</div>
    <div style="margin-top:6px;font-size:19px;font-weight:800;color:#fff;">📊 Rapport de Disponibilité &amp; SLA ({period_lbl})</div>
  </div>
  <div style="padding:20px 24px;font-size:14px;color:#334155;line-height:1.6;">
    <p style="margin-top:0;">Voici la synthèse de disponibilité sur les <strong>{period_lbl}</strong> :</p>
    <ul>
      <li><strong>Disponibilité globale :</strong> {summary['global_availability_pct']:.2f}% (objectif ≥ {sla_target}%)</li>
      <li><strong>Conformité services :</strong> {summary['compliant_services']} / {summary['total_services']}</li>
      <li><strong>Incidents confirmés (HARD) :</strong> {summary['total_incidents']}</li>
      <li><strong>MTTR moyen :</strong> {summary['avg_mttr_minutes']} min</li>
    </ul>
    <p style="margin-bottom:0;">Le rapport détaillé complet est joint en <strong>PDF ({filename})</strong>.</p>
  </div>
</div></body></html>"""

    await asyncio.to_thread(
        send_email_with_attachment_sync,
        cfg,
        subject,
        plain,
        html_body,
        pdf_bytes,
        filename,
    )
    return {
        "sent": True,
        "channel_name": ch["name"],
        "to_email": cfg.get("to_email", ""),
        "filename": filename,
        "availability_pct": summary["global_availability_pct"],
    }


async def run_scheduled_config_backups(
    command: str = "show running-config",
    alert_on_drift: bool = True,
) -> dict[str, Any]:
    """Backup all hosts with saved SSH credentials and alert on Config Drift."""
    with db_session() as conn:
        hosts = conn.execute(
            "SELECT id, name, address, ssh_credential_id FROM hosts WHERE enabled = 1 AND ssh_credential_id IS NOT NULL"
        ).fetchall()

    if not hosts:
        return {"total": 0, "success_count": 0, "drift_count": 0, "results": []}

    results: list[dict[str, Any]] = []
    drift_count = 0
    success_count = 0

    for h in hosts:
        hd = dict(h)
        target = AutomationTarget(
            host_id=hd["id"],
            name=hd["name"],
            address=hd["address"],
            credential_id=hd["ssh_credential_id"],
        )
        user, pwd, en_pwd, port = _resolve_target_credential(target, None, "", "", "")
        if not user:
            results.append({"host_name": hd["name"], "success": False, "error": "Identifiant SSH manquant"})
            continue

        # Read previous backup text before storing new one (to compute exact +/- lines on drift)
        with db_session() as conn:
            prev_row = conn.execute(
                "SELECT config_text FROM config_backups WHERE host_id = ? ORDER BY id DESC LIMIT 1",
                (hd["id"],),
            ).fetchone()
        prev_text = prev_row["config_text"] if prev_row else None

        cmd_to_run = "/export terse" if "mikrotik" in hd["name"].lower() else command
        try:
            res = await asyncio.to_thread(
                _run_commands_on_host_sync,
                hd["address"],
                port,
                user,
                pwd,
                en_pwd,
                [cmd_to_run],
                "mikrotik" if "mikrotik" in hd["name"].lower() else "cisco",
                True,
                15.0,
            )
            if not res.get("success"):
                results.append({"host_name": hd["name"], "success": False, "error": res.get("error", "Erreur SSH")})
                continue
            cfg_text = str(res.get("output") or "").strip()
            if not cfg_text:
                results.append({"host_name": hd["name"], "success": False, "error": "Sortie vide"})
                continue

            stored = _store_backup(hd["id"], hd["name"], hd["address"], cfg_text, author="auto-scheduler")
            success_count += 1
            drifted = bool(stored.get("changed_from_prev") and prev_text is not None)
            if drifted:
                drift_count += 1
                diff_lines = list(
                    difflib.unified_diff(
                        prev_text.splitlines(),
                        cfg_text.replace("\r\n", "\n").strip().splitlines(),
                        lineterm="",
                    )
                )
                added = sum(1 for l in diff_lines if l.startswith("+") and not l.startswith("+++"))
                removed = sum(1 for l in diff_lines if l.startswith("-") and not l.startswith("---"))
                if alert_on_drift:
                    await dispatch_alert(
                        hd["name"],
                        "Config-Drift",
                        "WARNING",
                        f"Dérive de configuration détectée sur {hd['name']} ({hd['address']}) : +{added} / -{removed} lignes modifiées. Consultez Configs & Backups pour voir le Diff.",
                    )
            results.append({
                "host_name": hd["name"],
                "success": True,
                "changed": drifted,
                "backup_id": stored["id"],
            })
        except Exception as exc:
            results.append({"host_name": hd["name"], "success": False, "error": str(exc)[:180]})

    return {
        "total": len(hosts),
        "success_count": success_count,
        "drift_count": drift_count,
        "results": results,
    }


class BackgroundScheduler:
    def __init__(self) -> None:
        self._task: Optional[asyncio.Task] = None
        self._running = False

    def start(self) -> None:
        if self._running:
            return
        self._running = True
        self._task = asyncio.create_task(self._loop(), name="legion-scheduler")

    async def stop(self) -> None:
        self._running = False
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None

    async def _loop(self) -> None:
        await asyncio.sleep(10.0)
        while self._running:
            try:
                now = datetime.now()
                today = now.strftime("%Y-%m-%d")

                # 1. Check SLA PDF Email schedule
                sla_cfg = get_sla_schedule()
                if sla_cfg.get("enabled") and sla_cfg.get("last_run_date") != today:
                    freq = sla_cfg.get("frequency", "weekly")
                    day_ok = freq == "daily" or now.weekday() == int(sla_cfg.get("day_of_week", 0))
                    time_ok = (now.hour > int(sla_cfg.get("hour", 8))) or (
                        now.hour == int(sla_cfg.get("hour", 8)) and now.minute >= int(sla_cfg.get("minute", 0))
                    )
                    if day_ok and time_ok:
                        try:
                            r = await send_sla_pdf_by_email(
                                period_hours=int(sla_cfg.get("period_hours", 168)),
                                sla_target=float(sla_cfg.get("sla_target", 99.5)),
                                channel_id=sla_cfg.get("channel_id"),
                            )
                            save_sla_schedule({
                                "last_run_date": today,
                                "last_run_at": utc_now_str(),
                                "last_status": f"OK ({r['to_email']})",
                            })
                        except Exception as exc:
                            save_sla_schedule({
                                "last_run_date": today,
                                "last_run_at": utc_now_str(),
                                "last_status": f"Erreur : {str(exc)[:120]}",
                            })

                # 2. Check Nightly Config Backup & Drift schedule
                bk_cfg = get_backup_schedule()
                if bk_cfg.get("enabled") and bk_cfg.get("last_run_date") != today:
                    time_ok = (now.hour > int(bk_cfg.get("hour", 2))) or (
                        now.hour == int(bk_cfg.get("hour", 2)) and now.minute >= int(bk_cfg.get("minute", 0))
                    )
                    if time_ok:
                        try:
                            r = await run_scheduled_config_backups(
                                command=str(bk_cfg.get("command") or "show running-config"),
                                alert_on_drift=bool(bk_cfg.get("alert_on_drift", True)),
                            )
                            save_backup_schedule({
                                "last_run_date": today,
                                "last_run_at": utc_now_str(),
                                "last_status": f"OK ({r['success_count']}/{r['total']} sauvegardés, {r['drift_count']} dérive(s))",
                            })
                        except Exception as exc:
                            save_backup_schedule({
                                "last_run_date": today,
                                "last_run_at": utc_now_str(),
                                "last_status": f"Erreur : {str(exc)[:120]}",
                            })
                # 3. Daily DB retention purge (keep 30 days of check_results + cap logs)
                ret_state = get_setting("db_retention_state", {"last_purge_date": ""})
                if ret_state.get("last_purge_date") != today:
                    try:
                        stats = await asyncio.to_thread(run_db_retention_purge)
                        set_setting(
                            "db_retention_state",
                            {
                                "last_purge_date": today,
                                "last_purge_at": utc_now_str(),
                                **stats,
                            },
                        )
                    except Exception:
                        pass

                # 4. N1 -> N2 Incident Escalation check
                try:
                    await run_incident_escalations()
                except Exception:
                    pass

                # 5. Recurring Maintenance Windows (Downtimes)
                try:
                    await asyncio.to_thread(run_recurring_downtimes, now)
                except Exception:
                    pass

                # 6. Off-Site 3-2-1 SFTP / NAS Backup push (daily or weekly on Sunday 03:00)
                sftp_cfg = get_setting("sftp_backup_config", {"enabled": False, "last_push_date": ""})
                if sftp_cfg.get("enabled") and sftp_cfg.get("last_push_date") != today:
                    freq = sftp_cfg.get("frequency", "weekly")
                    if (freq == "daily" or now.weekday() == 6) and now.hour >= 3:
                        try:
                            from .routers.system_backup import push_backup_to_sftp

                            await push_backup_to_sftp()
                        except Exception:
                            pass
            except asyncio.CancelledError:
                break
            except Exception:
                pass
            await asyncio.sleep(30.0)


scheduler = BackgroundScheduler()
