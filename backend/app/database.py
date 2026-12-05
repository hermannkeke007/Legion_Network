"""SQLite database management and schema initialization for NetPulse."""

from __future__ import annotations

import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

DEFAULT_DB_PATH = Path(__file__).resolve().parent.parent / "data" / "netpulse.db"


def get_db_path() -> Path:
    custom = os.environ.get("NETPULSE_DB_PATH")
    if custom:
        return Path(custom)
    return DEFAULT_DB_PATH


def get_connection() -> sqlite3.Connection:
    db_path = get_db_path()
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path), timeout=30.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


@contextmanager
def db_session() -> Iterator[sqlite3.Connection]:
    conn = get_connection()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS hosts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    alias TEXT NOT NULL DEFAULT '',
    address TEXT NOT NULL,
    host_group TEXT NOT NULL DEFAULT 'Default',
    os_type TEXT NOT NULL DEFAULT 'Linux',
    snmp_community TEXT NOT NULL DEFAULT 'public',
    snmp_version TEXT NOT NULL DEFAULT '2c',
    snmp_port INTEGER NOT NULL DEFAULT 161,
    ssh_credential_id INTEGER,
    is_simulated INTEGER NOT NULL DEFAULT 0,
    enabled INTEGER NOT NULL DEFAULT 1,
    check_interval INTEGER NOT NULL DEFAULT 30,
    status TEXT NOT NULL DEFAULT 'PENDING',
    output TEXT NOT NULL DEFAULT 'Waiting for initial check...',
    latency_ms REAL,
    last_check TEXT,
    last_state_change TEXT,
    acknowledged INTEGER NOT NULL DEFAULT 0,
    in_downtime INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS services (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    host_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    check_type TEXT NOT NULL, -- ping, tcp, http, snmp
    config_json TEXT NOT NULL DEFAULT '{}',
    check_interval INTEGER NOT NULL DEFAULT 30,
    retry_interval INTEGER NOT NULL DEFAULT 10,
    max_check_attempts INTEGER NOT NULL DEFAULT 3,
    current_attempt INTEGER NOT NULL DEFAULT 1,
    state_type TEXT NOT NULL DEFAULT 'HARD', -- SOFT | HARD
    warning_threshold REAL,
    critical_threshold REAL,
    unit TEXT NOT NULL DEFAULT 'ms',
    enabled INTEGER NOT NULL DEFAULT 1,
    is_simulated INTEGER NOT NULL DEFAULT 0,
    sim_profile TEXT NOT NULL DEFAULT 'healthy', -- healthy, warning, critical, flapping
    status TEXT NOT NULL DEFAULT 'PENDING', -- OK, WARNING, CRITICAL, UNKNOWN, PENDING
    output TEXT NOT NULL DEFAULT 'Pending first execution...',
    metric_value REAL,
    perfdata_json TEXT NOT NULL DEFAULT '{}',
    last_check TEXT,
    next_check TEXT,
    last_state_change TEXT,
    acknowledged INTEGER NOT NULL DEFAULT 0,
    in_downtime INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (host_id) REFERENCES hosts(id) ON DELETE CASCADE,
    UNIQUE(host_id, name)
);

CREATE TABLE IF NOT EXISTS check_results (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    service_id INTEGER NOT NULL,
    host_id INTEGER NOT NULL,
    status TEXT NOT NULL,
    state_type TEXT NOT NULL DEFAULT 'HARD',
    metric_value REAL,
    unit TEXT NOT NULL DEFAULT 'ms',
    output TEXT NOT NULL DEFAULT '',
    duration_ms REAL,
    checked_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE CASCADE,
    FOREIGN KEY (host_id) REFERENCES hosts(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_check_results_service_time
    ON check_results(service_id, checked_at DESC);

CREATE INDEX IF NOT EXISTS idx_check_results_time
    ON check_results(checked_at DESC);

CREATE TABLE IF NOT EXISTS incidents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    host_id INTEGER NOT NULL,
    service_id INTEGER,
    severity TEXT NOT NULL, -- WARNING, CRITICAL, UNKNOWN, DOWN
    status TEXT NOT NULL DEFAULT 'OPEN', -- OPEN, ACKNOWLEDGED, RESOLVED
    summary TEXT NOT NULL,
    output TEXT NOT NULL DEFAULT '',
    started_at TEXT NOT NULL DEFAULT (datetime('now')),
    resolved_at TEXT,
    acknowledged_at TEXT,
    acknowledged_by TEXT,
    ack_comment TEXT,
    FOREIGN KEY (host_id) REFERENCES hosts(id) ON DELETE CASCADE,
    FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_incidents_status_time
    ON incidents(status, started_at DESC);

CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    host_id INTEGER NOT NULL,
    service_id INTEGER,
    author TEXT NOT NULL DEFAULT 'admin',
    content TEXT NOT NULL,
    is_ack INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (host_id) REFERENCES hosts(id) ON DELETE CASCADE,
    FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS downtimes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    host_id INTEGER NOT NULL,
    service_id INTEGER,
    author TEXT NOT NULL DEFAULT 'admin',
    reason TEXT NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    cancelled INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (host_id) REFERENCES hosts(id) ON DELETE CASCADE,
    FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS notification_channels (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    channel_type TEXT NOT NULL, -- discord, slack, teams, webhook, email
    enabled INTEGER NOT NULL DEFAULT 1,
    config_json TEXT NOT NULL DEFAULT '{}',
    notify_on_warning INTEGER NOT NULL DEFAULT 1,
    notify_on_critical INTEGER NOT NULL DEFAULT 1,
    notify_on_recovery INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS notification_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    channel_id INTEGER,
    channel_name TEXT NOT NULL,
    channel_type TEXT NOT NULL,
    host_name TEXT NOT NULL DEFAULT '',
    service_name TEXT NOT NULL DEFAULT '',
    severity TEXT NOT NULL DEFAULT 'INFO',
    message TEXT NOT NULL,
    success INTEGER NOT NULL DEFAULT 0,
    error_detail TEXT NOT NULL DEFAULT '',
    sent_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (channel_id) REFERENCES notification_channels(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS ssh_credentials (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    username TEXT NOT NULL,
    password_enc TEXT NOT NULL DEFAULT '',
    enable_password_enc TEXT NOT NULL DEFAULT '',
    port INTEGER NOT NULL DEFAULT 22,
    device_mode TEXT NOT NULL DEFAULT 'cisco', -- cisco | linux
    description TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS automation_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL DEFAULT 'Exécution groupée SSH',
    device_mode TEXT NOT NULL DEFAULT 'cisco',
    commands TEXT NOT NULL,
    total_targets INTEGER NOT NULL DEFAULT 0,
    success_count INTEGER NOT NULL DEFAULT 0,
    failed_count INTEGER NOT NULL DEFAULT 0,
    duration_ms REAL NOT NULL DEFAULT 0,
    results_json TEXT NOT NULL DEFAULT '[]',
    executed_at TEXT NOT NULL DEFAULT (datetime('now'))
);
"""


def init_db() -> None:
    with db_session() as conn:
        conn.executescript(SCHEMA_SQL)
        # Safe migration for existing databases created before ssh_credential_id
        cols = {row[1] for row in conn.execute("PRAGMA table_info(hosts)").fetchall()}
        if "ssh_credential_id" not in cols:
            conn.execute("ALTER TABLE hosts ADD COLUMN ssh_credential_id INTEGER")
