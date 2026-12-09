"""Notification dispatcher for Discord, Slack, Teams, generic Webhooks, and SMTP Email."""

from __future__ import annotations

import asyncio
import html
import json
import smtplib
from datetime import datetime
from email.message import EmailMessage
from typing import Any

import httpx

from .database import db_session
from .vault import decrypt_field

SEVERITY_COLORS = {
    "OK": 0x10B981,
    "RECOVERY": 0x10B981,
    "WARNING": 0xF59E0B,
    "CRITICAL": 0xEF4444,
    "UNKNOWN": 0x8B5CF6,
    "INFO": 0x3B82F6,
}


async def send_channel_message(
    channel: dict[str, Any],
    host_name: str,
    service_name: str,
    severity: str,
    message: str,
) -> tuple[bool, str]:
    """Send one notification through a configured channel and log the delivery attempt."""
    ch_type = channel["channel_type"]
    config = channel.get("config") or channel.get("config_json") or {}
    if isinstance(config, str):
        try:
            config = json.loads(config)
        except Exception:
            config = {}

    title = f"[Legion_Network {severity}] {host_name}" + (f" / {service_name}" if service_name else "")
    success = False
    error_detail = ""

    try:
        if ch_type == "email":
            host_meta = _lookup_host_meta(host_name)
            await asyncio.to_thread(
                _send_email_sync,
                config,
                severity,
                host_name,
                service_name,
                message,
                host_meta,
            )
            success = True
        elif ch_type == "telegram":
            bot_token = decrypt_field(str(config.get("bot_token") or "")).strip()
            chat_id = str(config.get("chat_id") or "").strip()
            if not bot_token or not chat_id:
                raise ValueError("Le Bot Token Telegram et le Chat ID sont obligatoires.")
            host_meta = _lookup_host_meta(host_name)
            ip_str = host_meta.get("address") or "-"
            sev_up = (severity or "INFO").upper()
            emoji = (
                "🔴" if sev_up in ("CRITICAL", "DOWN")
                else "🟠" if sev_up == "WARNING"
                else "🟢" if sev_up in ("OK", "RECOVERY")
                else "🔵"
            )
            tg_text = (
                f"{emoji} <b>[Legion_Network — {html.escape(sev_up)}]</b>\n"
                f"<b>Équipement :</b> {html.escape(host_name)} (<code>{html.escape(ip_str)}</code>)\n"
                f"<b>Service :</b> {html.escape(service_name or '-')}\n"
                f"<b>Détail :</b> <code>{html.escape(message)}</code>"
            )
            url = f"https://api.telegram.org/bot{bot_token}/sendMessage"
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.post(
                    url,
                    json={
                        "chat_id": chat_id,
                        "text": tg_text,
                        "parse_mode": "HTML",
                        "disable_web_page_preview": True,
                    },
                )
                if 200 <= resp.status_code < 300:
                    success = True
                else:
                    error_detail = f"Telegram HTTP {resp.status_code}: {resp.text[:200]}"
        else:
            url = str(config.get("webhook_url") or config.get("url") or "").strip()
            if not url:
                raise ValueError("Webhook URL is empty (configure webhook_url in channel settings)")
            payload = _build_webhook_payload(ch_type, title, severity, host_name, service_name, message)
            async with httpx.AsyncClient(timeout=8.0) as client:
                resp = await client.post(url, json=payload)
                if 200 <= resp.status_code < 300:
                    success = True
                else:
                    error_detail = f"HTTP {resp.status_code}: {resp.text[:200]}"
    except Exception as exc:
        error_detail = str(exc)[:300]
        success = False

    with db_session() as conn:
        conn.execute(
            """
            INSERT INTO notification_logs (
                channel_id, channel_name, channel_type,
                host_name, service_name, severity, message, success, error_detail
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                channel.get("id"),
                channel.get("name", "unknown"),
                ch_type,
                host_name,
                service_name,
                severity,
                message,
                1 if success else 0,
                error_detail,
            ),
        )
    return success, error_detail


def _build_webhook_payload(
    ch_type: str,
    title: str,
    severity: str,
    host_name: str,
    service_name: str,
    message: str,
) -> dict[str, Any]:
    color = SEVERITY_COLORS.get(severity.upper(), 0x3B82F6)
    if ch_type == "discord":
        return {
            "username": "Legion_Network Monitor",
            "embeds": [
                {
                    "title": title,
                    "description": message,
                    "color": color,
                    "fields": [
                        {"name": "Host", "value": host_name or "-", "inline": True},
                        {"name": "Service", "value": service_name or "-", "inline": True},
                        {"name": "Severity", "value": severity, "inline": True},
                    ],
                }
            ],
        }
    if ch_type == "slack":
        return {
            "text": f"*{title}*\n{message}",
            "attachments": [
                {
                    "color": f"#{color:06x}",
                    "fields": [
                        {"title": "Host", "value": host_name or "-", "short": True},
                        {"title": "Service", "value": service_name or "-", "short": True},
                    ],
                }
            ],
        }
    if ch_type == "teams":
        return {
            "@type": "MessageCard",
            "@context": "http://schema.org/extensions",
            "themeColor": f"{color:06x}",
            "summary": title,
            "sections": [
                {
                    "activityTitle": title,
                    "text": message,
                    "facts": [
                        {"name": "Host", "value": host_name or "-"},
                        {"name": "Service", "value": service_name or "-"},
                        {"name": "Severity", "value": severity},
                    ],
                }
            ],
        }
    return {
        "source": "Legion_Network",
        "title": title,
        "host": host_name,
        "service": service_name,
        "severity": severity,
        "message": message,
    }


def _lookup_host_meta(host_name: str) -> dict[str, str]:
    """Fetch IP address, host group, and OS for richer alert emails."""
    if not host_name:
        return {}
    try:
        with db_session() as conn:
            row = conn.execute(
                "SELECT address, host_group, os_type FROM hosts WHERE name = ? LIMIT 1",
                (host_name,),
            ).fetchone()
            if row:
                return {
                    "address": str(row["address"] or ""),
                    "host_group": str(row["host_group"] or ""),
                    "os_type": str(row["os_type"] or ""),
                }
    except Exception:
        pass
    return {}


def _build_noc_email(
    severity: str,
    host_name: str,
    service_name: str,
    message: str,
    host_meta: dict[str, str],
) -> tuple[str, str, str]:
    """Return (subject, plain_text_body, html_body) in clean NOC / Centreon style."""
    sev = (severity or "INFO").upper()
    now_local = datetime.now().strftime("%d/%m/%Y à %H:%M:%S")
    ip_addr = host_meta.get("address") or "-"
    host_group = host_meta.get("host_group") or "-"
    target_label = f"{host_name} / {service_name}" if service_name else host_name

    if sev in ("CRITICAL", "DOWN"):
        emoji, label, accent, badge_bg, badge_fg = "🔴", "ALERTE CRITIQUE", "#dc2626", "#fee2e2", "#b91c1c"
        summary = (
            f"Incident confirmé (HARD) : l'équipement {host_name}"
            + (f" ({ip_addr})" if ip_addr != "-" else "")
            + " ne répond plus ou présente une défaillance critique. Vérifiez la connectivité réseau, le câblage ou l'alimentation."
        )
    elif sev == "WARNING":
        emoji, label, accent, badge_bg, badge_fg = "🟠", "AVERTISSEMENT", "#d97706", "#fef3c7", "#b45309"
        summary = (
            f"Seuil d'avertissement dépassé sur {host_name}"
            + (f" ({ip_addr})" if ip_addr != "-" else "")
            + ". Une dégradation de performance ou de disponibilité est détectée."
        )
    elif sev in ("OK", "RECOVERY"):
        emoji, label, accent, badge_bg, badge_fg = "🟢", "RÉTABLI", "#059669", "#dcfce7", "#15803d"
        summary = (
            f"Rétablissement confirmé : l'équipement {host_name}"
            + (f" ({ip_addr})" if ip_addr != "-" else "")
            + " est de nouveau opérationnel."
        )
    else:
        emoji, label, accent, badge_bg, badge_fg = "🔵", "NOTIFICATION", "#0284c7", "#e0f2fe", "#0369a1"
        summary = (
            "Notification de test déclenchée depuis la console Legion_Network. "
            "Votre canal e-mail SMTP est opérationnel."
        )

    subject = f"{emoji} [Legion_Network] {label} — {target_label}"

    plain_body = (
        f"{label} — Legion_Network\n"
        f"{'=' * 48}\n\n"
        f"{summary}\n\n"
        f"Équipement : {host_name}\n"
        f"Adresse IP : {ip_addr}\n"
        f"Groupe     : {host_group}\n"
        f"Service    : {service_name or '-'}\n"
        f"Statut     : {sev}\n"
        f"Date/Heure : {now_local}\n\n"
        f"Détail technique :\n{message}\n\n"
        f"— Alerte automatique envoyée par Legion_Network\n"
    )

    e_host = html.escape(host_name or "-")
    e_ip = html.escape(ip_addr)
    e_group = html.escape(host_group)
    e_svc = html.escape(service_name or "-")
    e_sev = html.escape(sev)
    e_msg = html.escape(message or "-")
    e_sum = html.escape(summary)
    e_now = html.escape(now_local)

    html_body = f"""<!DOCTYPE html>
<html lang="fr">
<head><meta charset="utf-8" /></head>
<body style="margin:0;padding:24px;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:620px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #cbd5e1;box-shadow:0 4px 18px rgba(15,23,42,0.08);">
    <tr>
      <td style="background-color:#0f172a;padding:18px 24px;border-bottom:4px solid {accent};">
        <div style="font-size:12px;font-weight:700;letter-spacing:1.2px;color:#38bdf8;text-transform:uppercase;">LEGION_NETWORK • SUPERVISION RÉSEAU</div>
        <div style="margin-top:6px;font-size:20px;font-weight:800;color:#ffffff;">{emoji} {label}</div>
      </td>
    </tr>
    <tr>
      <td style="padding:22px 24px 12px 24px;font-size:14px;line-height:1.55;color:#334155;">
        {e_sum}
      </td>
    </tr>
    <tr>
      <td style="padding:8px 24px 16px 24px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;font-size:13px;">
          <tr style="background:#f8fafc;">
            <td style="padding:10px 14px;color:#64748b;width:36%;border-bottom:1px solid #e2e8f0;">Équipement</td>
            <td style="padding:10px 14px;font-weight:700;color:#0f172a;border-bottom:1px solid #e2e8f0;">{e_host}</td>
          </tr>
          <tr>
            <td style="padding:10px 14px;color:#64748b;border-bottom:1px solid #e2e8f0;">Adresse IP</td>
            <td style="padding:10px 14px;font-family:Consolas,monospace;color:#0369a1;border-bottom:1px solid #e2e8f0;">{e_ip}</td>
          </tr>
          <tr style="background:#f8fafc;">
            <td style="padding:10px 14px;color:#64748b;border-bottom:1px solid #e2e8f0;">Groupe</td>
            <td style="padding:10px 14px;color:#334155;border-bottom:1px solid #e2e8f0;">{e_group}</td>
          </tr>
          <tr>
            <td style="padding:10px 14px;color:#64748b;border-bottom:1px solid #e2e8f0;">Service / Sonde</td>
            <td style="padding:10px 14px;font-family:Consolas,monospace;color:#0f172a;border-bottom:1px solid #e2e8f0;">{e_svc}</td>
          </tr>
          <tr style="background:#f8fafc;">
            <td style="padding:10px 14px;color:#64748b;border-bottom:1px solid #e2e8f0;">Statut</td>
            <td style="padding:10px 14px;border-bottom:1px solid #e2e8f0;">
              <span style="display:inline-block;padding:3px 10px;border-radius:999px;background:{badge_bg};color:{badge_fg};font-weight:700;font-size:12px;">{e_sev}</span>
            </td>
          </tr>
          <tr>
            <td style="padding:10px 14px;color:#64748b;">Date &amp; heure</td>
            <td style="padding:10px 14px;color:#334155;">{e_now}</td>
          </tr>
        </table>
      </td>
    </tr>
    <tr>
      <td style="padding:4px 24px 22px 24px;">
        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;color:#64748b;margin-bottom:6px;">Détail technique</div>
        <div style="background:#0f172a;color:#e2e8f0;padding:12px 14px;border-radius:8px;font-family:Consolas,'Courier New',monospace;font-size:12.5px;line-height:1.45;border-left:4px solid {accent};">
          {e_msg}
        </div>
      </td>
    </tr>
    <tr>
      <td style="background:#f8fafc;padding:12px 24px;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;text-align:center;">
        Alerte automatique générée par <strong>Legion_Network</strong> — Plateforme de Supervision IT &amp; Réseau
      </td>
    </tr>
  </table>
</body>
</html>"""

    return subject, plain_body, html_body


def _send_email_sync(
    config: dict[str, Any],
    severity: str,
    host_name: str,
    service_name: str,
    body: str,
    host_meta: dict[str, str],
) -> None:
    smtp_host = str(config.get("smtp_host") or "").strip()
    smtp_port = int(config.get("smtp_port") or 587)
    username = str(config.get("username") or "").strip()
    password = decrypt_field(str(config.get("password") or "")).strip()
    # Gmail App Passwords are often pasted with spaces (e.g. "abcd efgh ijkl mnop")
    if "gmail.com" in smtp_host.lower() and len(password.replace(" ", "")) == 16:
        password = password.replace(" ", "")
    from_addr = str(config.get("from_email") or username or "legion-network@localhost").strip()
    to_addr = str(config.get("to_email") or "").strip()
    use_tls = bool(config.get("use_tls", True))

    if not smtp_host or not to_addr:
        raise ValueError("Le serveur SMTP et l'adresse destinataire (To) sont obligatoires.")

    if "gmail.com" in smtp_host.lower() and (not username or not password):
        raise ValueError(
            "Gmail exige ton adresse Gmail en 'Utilisateur SMTP' et un Mot de passe d'application Google (16 caractères)."
        )

    subject, plain_body, html_body = _build_noc_email(
        severity, host_name, service_name, body, host_meta
    )

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = f"Legion_Network <{from_addr}>" if "@" in from_addr else from_addr
    msg["To"] = to_addr
    msg.set_content(plain_body)
    msg.add_alternative(html_body, subtype="html")

    if smtp_port == 465:
        with smtplib.SMTP_SSL(smtp_host, smtp_port, timeout=12) as server:
            server.ehlo()
            if username:
                server.login(username, password)
            server.send_message(msg)
    else:
        with smtplib.SMTP(smtp_host, smtp_port, timeout=12) as server:
            server.ehlo()
            if use_tls:
                server.starttls()
                server.ehlo()
            if username:
                server.login(username, password)
            server.send_message(msg)


def send_email_with_attachment_sync(
    config: dict[str, Any],
    subject: str,
    plain_body: str,
    html_body: str,
    attachment_bytes: bytes,
    attachment_filename: str,
    maintype: str = "application",
    subtype: str = "pdf",
) -> None:
    """Send a formatted HTML email with a binary attachment (e.g. SLA PDF report)."""
    smtp_host = str(config.get("smtp_host") or "").strip()
    smtp_port = int(config.get("smtp_port") or 587)
    username = str(config.get("username") or "").strip()
    password = decrypt_field(str(config.get("password") or "")).strip()
    if "gmail.com" in smtp_host.lower() and len(password.replace(" ", "")) == 16:
        password = password.replace(" ", "")
    from_addr = str(config.get("from_email") or username or "legion-network@localhost").strip()
    to_addr = str(config.get("to_email") or "").strip()
    use_tls = bool(config.get("use_tls", True))

    if not smtp_host or not to_addr:
        raise ValueError("Le serveur SMTP et l'adresse destinataire (To) sont obligatoires.")
    if "gmail.com" in smtp_host.lower() and (not username or not password):
        raise ValueError("Gmail exige Utilisateur SMTP et Mot de passe d'application (16 car.).")

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = f"Legion_Network <{from_addr}>" if "@" in from_addr else from_addr
    msg["To"] = to_addr
    msg.set_content(plain_body)
    msg.add_alternative(html_body, subtype="html")
    msg.add_attachment(
        attachment_bytes,
        maintype=maintype,
        subtype=subtype,
        filename=attachment_filename,
    )

    if smtp_port == 465:
        with smtplib.SMTP_SSL(smtp_host, smtp_port, timeout=15) as server:
            server.ehlo()
            if username:
                server.login(username, password)
            server.send_message(msg)
    else:
        with smtplib.SMTP(smtp_host, smtp_port, timeout=15) as server:
            server.ehlo()
            if use_tls:
                server.starttls()
                server.ehlo()
            if username:
                server.login(username, password)
            server.send_message(msg)


async def dispatch_alert(
    host_name: str,
    service_name: str,
    severity: str,
    message: str,
    service_id: int | None = None,
) -> None:
    """Dispatch an alert to all matching enabled notification channels."""
    sev = severity.upper()
    with db_session() as conn:
        rows = conn.execute(
            "SELECT * FROM notification_channels WHERE enabled = 1"
        ).fetchall()

    channels = []
    for r in rows:
        ch = dict(r)
        if sev == "WARNING" and not ch["notify_on_warning"]:
            continue
        if sev in ("CRITICAL", "DOWN") and not ch["notify_on_critical"]:
            continue
        if sev in ("OK", "RECOVERY") and not ch["notify_on_recovery"]:
            continue

        # Optional per-channel service filter stored in config_json["service_ids"]
        if service_id is not None:
            try:
                cfg = json.loads(ch.get("config_json") or "{}")
            except Exception:
                cfg = {}
            allowed = cfg.get("service_ids")
            if isinstance(allowed, list) and len(allowed) > 0:
                allowed_set = {int(x) for x in allowed if str(x).isdigit()}
                if int(service_id) not in allowed_set:
                    continue

        channels.append(ch)

    if not channels:
        return

    await asyncio.gather(
        *[
            send_channel_message(ch, host_name, service_name, sev, message)
            for ch in channels
        ],
        return_exceptions=True,
    )
