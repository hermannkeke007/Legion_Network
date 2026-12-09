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

CREATE TABLE IF NOT EXISTS topology_nodes (
    host_id INTEGER PRIMARY KEY,
    x REAL NOT NULL DEFAULT 120,
    y REAL NOT NULL DEFAULT 120,
    icon TEXT NOT NULL DEFAULT 'auto',
    ports_json TEXT NOT NULL DEFAULT '[]',
    FOREIGN KEY (host_id) REFERENCES hosts(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS topology_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_host_id INTEGER NOT NULL,
    target_host_id INTEGER NOT NULL,
    label TEXT NOT NULL DEFAULT '',
    bandwidth TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (source_host_id) REFERENCES hosts(id) ON DELETE CASCADE,
    FOREIGN KEY (target_host_id) REFERENCES hosts(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS topology_custom_nodes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    subtitle TEXT NOT NULL DEFAULT 'Switch L2 non supervisé',
    icon TEXT NOT NULL DEFAULT 'switch',
    ports_json TEXT NOT NULL DEFAULT '["Gig0/0","Gig0/1","Gig0/2","Gig0/3","Gig1/0","Gig2/0"]',
    x REAL NOT NULL DEFAULT 560,
    y REAL NOT NULL DEFAULT 300,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS topology_edges (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_key TEXT NOT NULL,
    target_key TEXT NOT NULL,
    source_port TEXT NOT NULL DEFAULT '',
    target_port TEXT NOT NULL DEFAULT '',
    label TEXT NOT NULL DEFAULT '',
    bandwidth TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS topology_zones (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    label TEXT NOT NULL DEFAULT 'Zone Réseau',
    color TEXT NOT NULL DEFAULT 'sky',
    x REAL NOT NULL DEFAULT 120,
    y REAL NOT NULL DEFAULT 80,
    width REAL NOT NULL DEFAULT 300,
    height REAL NOT NULL DEFAULT 200,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS host_inventory (
    host_id INTEGER PRIMARY KEY,
    vendor TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    os_version TEXT NOT NULL DEFAULT '',
    serial_number TEXT NOT NULL DEFAULT '',
    sys_name TEXT NOT NULL DEFAULT '',
    sys_descr TEXT NOT NULL DEFAULT '',
    sys_location TEXT NOT NULL DEFAULT '',
    uptime_seconds INTEGER,
    uptime_human TEXT NOT NULL DEFAULT '',
    cpu_pct REAL,
    mem_pct REAL,
    interface_count INTEGER,
    snmp_ok INTEGER NOT NULL DEFAULT 0,
    error_detail TEXT NOT NULL DEFAULT '',
    scanned_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (host_id) REFERENCES hosts(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS config_backups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    host_id INTEGER,
    host_name TEXT NOT NULL,
    address TEXT NOT NULL,
    config_text TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    line_count INTEGER NOT NULL DEFAULT 0,
    changed_from_prev INTEGER NOT NULL DEFAULT 1,
    author TEXT NOT NULL DEFAULT 'admin',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (host_id) REFERENCES hosts(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_config_backups_host_time
    ON config_backups(host_id, created_at DESC);

CREATE TABLE IF NOT EXISTS syslog_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_ip TEXT NOT NULL,
    host_name TEXT NOT NULL DEFAULT '',
    facility INTEGER NOT NULL DEFAULT 1,
    severity INTEGER NOT NULL DEFAULT 6,
    severity_label TEXT NOT NULL DEFAULT 'INFO',
    message TEXT NOT NULL,
    received_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_syslog_time
    ON syslog_messages(received_at DESC);

CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'admin', -- admin | operator | viewer
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL DEFAULT 'system',
    role TEXT NOT NULL DEFAULT 'admin',
    action TEXT NOT NULL,
    target TEXT NOT NULL DEFAULT '',
    ip_address TEXT NOT NULL DEFAULT '',
    status_code INTEGER NOT NULL DEFAULT 200,
    details TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_time
    ON audit_logs(created_at DESC);

CREATE TABLE IF NOT EXISTS recurring_downtimes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    host_id INTEGER NOT NULL,
    service_id INTEGER,
    day_of_week INTEGER NOT NULL DEFAULT -1, -- -1 = daily, 0 = Mon .. 6 = Sun
    start_hhmm TEXT NOT NULL DEFAULT '02:00',
    duration_minutes INTEGER NOT NULL DEFAULT 60,
    reason TEXT NOT NULL DEFAULT 'Maintenance planifiée',
    enabled INTEGER NOT NULL DEFAULT 1,
    last_applied_date TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (host_id) REFERENCES hosts(id) ON DELETE CASCADE,
    FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE CASCADE
);
"""


def init_db() -> None:
    with db_session() as conn:
        conn.executescript(SCHEMA_SQL)
        # Safe migration for existing databases created before ssh_credential_id / ports_json
        cols = {row[1] for row in conn.execute("PRAGMA table_info(hosts)").fetchall()}
        if "ssh_credential_id" not in cols:
            conn.execute("ALTER TABLE hosts ADD COLUMN ssh_credential_id INTEGER")
        cn_cols = {row[1] for row in conn.execute("PRAGMA table_info(topology_custom_nodes)").fetchall()}
        if "ports_json" not in cn_cols:
            conn.execute(
                "ALTER TABLE topology_custom_nodes ADD COLUMN ports_json TEXT NOT NULL DEFAULT '[\"Gig0/0\",\"Gig0/1\",\"Gig0/2\",\"Gig0/3\",\"Gig1/0\",\"Gig2/0\"]'"
            )
        tn_cols = {row[1] for row in conn.execute("PRAGMA table_info(topology_nodes)").fetchall()}
        if "ports_json" not in tn_cols:
            conn.execute("ALTER TABLE topology_nodes ADD COLUMN ports_json TEXT NOT NULL DEFAULT '[]'")
        te_cols = {row[1] for row in conn.execute("PRAGMA table_info(topology_edges)").fetchall()}
        if "source_port" not in te_cols:
            conn.execute("ALTER TABLE topology_edges ADD COLUMN source_port TEXT NOT NULL DEFAULT ''")
        if "target_port" not in te_cols:
            conn.execute("ALTER TABLE topology_edges ADD COLUMN target_port TEXT NOT NULL DEFAULT ''")
        inc_cols = {row[1] for row in conn.execute("PRAGMA table_info(incidents)").fetchall()}
        if "escalated" not in inc_cols:
            conn.execute("ALTER TABLE incidents ADD COLUMN escalated INTEGER NOT NULL DEFAULT 0")
        if "escalated_at" not in inc_cols:
            conn.execute("ALTER TABLE incidents ADD COLUMN escalated_at TEXT")
        # Migrate legacy topology_links into unified topology_edges (if empty)
        edge_count = conn.execute("SELECT COUNT(*) FROM topology_edges").fetchone()[0]
        if edge_count == 0:
            legacy_links = conn.execute("SELECT * FROM topology_links").fetchall()
            for l in legacy_links:
                conn.execute(
                    "INSERT INTO topology_edges (source_key, target_key, label, bandwidth, created_at) VALUES (?, ?, ?, ?, ?)",
                    (f"host:{l['source_host_id']}", f"host:{l['target_host_id']}", l["label"], l["bandwidth"], l["created_at"]),
                )
