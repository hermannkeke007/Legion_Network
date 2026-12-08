"""Lightweight key-value JSON settings store backed by SQLite app_settings table."""

from __future__ import annotations

import json
from typing import Any

from .database import db_session
from .poller import utc_now_str


def get_setting(key: str, default: dict[str, Any] | None = None) -> dict[str, Any]:
    with db_session() as conn:
        row = conn.execute("SELECT value_json FROM app_settings WHERE key = ?", (key,)).fetchone()
    if not row:
        return dict(default or {})
    try:
        parsed = json.loads(row["value_json"] or "{}")
        if isinstance(parsed, dict):
            return {**(default or {}), **parsed}
    except Exception:
        pass
    return dict(default or {})


def set_setting(key: str, value: dict[str, Any]) -> dict[str, Any]:
    now_s = utc_now_str()
    payload = json.dumps(value)
    with db_session() as conn:
        conn.execute(
            """
            INSERT INTO app_settings (key, value_json, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
            """,
            (key, payload, now_s),
        )
    return value
