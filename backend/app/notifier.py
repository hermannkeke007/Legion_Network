"""Notification dispatcher for Discord, Slack, Teams, generic Webhooks, and SMTP Email."""

from __future__ import annotations

import asyncio
import json
import smtplib
from email.message import EmailMessage
from typing import Any

import httpx

from .database import db_session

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
    config = channel.get("config") or {}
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
            await asyncio.to_thread(_send_email_sync, config, title, message)
            success = True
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


def _send_email_sync(config: dict[str, Any], subject: str, body: str) -> None:
    smtp_host = str(config.get("smtp_host") or "").strip()
    smtp_port = int(config.get("smtp_port") or 587)
    username = str(config.get("username") or "").strip()
    password = str(config.get("password") or "")
    from_addr = str(config.get("from_email") or username or "netpulse@localhost").strip()
    to_addr = str(config.get("to_email") or "").strip()
    use_tls = bool(config.get("use_tls", True))

    if not smtp_host or not to_addr:
        raise ValueError("SMTP host and recipient email (to_email) are required")

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = from_addr
    msg["To"] = to_addr
    msg.set_content(body)

    with smtplib.SMTP(smtp_host, smtp_port, timeout=10) as server:
        if use_tls:
            server.starttls()
        if username:
            server.login(username, password)
        server.send_message(msg)


async def dispatch_alert(
    host_name: str,
    service_name: str,
    severity: str,
    message: str,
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
