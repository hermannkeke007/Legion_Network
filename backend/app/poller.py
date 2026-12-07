"""Centreon-inspired asynchronous polling engine with SOFT/HARD state machine, downtimes & WS broadcast."""

from __future__ import annotations

import asyncio
import json
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Coroutine, Optional

from .checks import CheckOutcome
from .checks.dns_check import run_dns_check
from .checks.http_check import run_http_check
from .checks.ping_check import run_ping_check
from .checks.snmp_check import run_snmp_check
from .checks.ssl_check import run_ssl_check
from .checks.tcp_check import run_tcp_check
from .database import db_session
from .notifier import dispatch_alert


def utc_now_str() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")


class PollerEngine:
    def __init__(self) -> None:
        self._task: Optional[asyncio.Task] = None
        self._running = False
        self._broadcast_cb: Optional[Callable[[dict[str, Any]], Coroutine[Any, Any, None]]] = None
        self.started_at: str = utc_now_str()
        self.total_checks_executed: int = 0
        self.last_cycle_at: Optional[str] = None
        self._semaphore = asyncio.Semaphore(16)

    def set_broadcaster(
        self, cb: Callable[[dict[str, Any]], Coroutine[Any, Any, None]]
    ) -> None:
        self._broadcast_cb = cb

    @property
    def is_running(self) -> bool:
        return self._running

    def start(self) -> None:
        if self._running:
            return
        self._running = True
        self.started_at = utc_now_str()
        self._task = asyncio.create_task(self._loop(), name="netpulse-poller")

    async def stop(self) -> None:
        self._running = False
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None

    async def _broadcast(self, event: dict[str, Any]) -> None:
        if self._broadcast_cb:
            try:
                await self._broadcast_cb(event)
            except Exception:
                pass

    async def _loop(self) -> None:
        # Short initial delay so uvicorn binds port 8000 before localhost HTTP/TCP check runs
        await asyncio.sleep(1.5)
        while self._running:
            try:
                await self._sync_downtimes()
                due_ids = self._get_due_service_ids()
                if due_ids:
                    await asyncio.gather(
                        *[self.execute_service_check(sid) for sid in due_ids],
                        return_exceptions=True,
                    )
                    self._recompute_all_host_statuses()
                    self.last_cycle_at = utc_now_str()
                    await self._broadcast({"type": "state_update", "timestamp": self.last_cycle_at})
            except asyncio.CancelledError:
                break
            except Exception:
                pass
            await asyncio.sleep(1.0)

    async def _sync_downtimes(self) -> None:
        now_s = utc_now_str()
        with db_session() as conn:
            conn.execute("UPDATE hosts SET in_downtime = 0")
            conn.execute("UPDATE services SET in_downtime = 0")

            active = conn.execute(
                """
                SELECT host_id, service_id
                FROM downtimes
                WHERE cancelled = 0 AND start_time <= ? AND end_time >= ?
                """,
                (now_s, now_s),
            ).fetchall()

            for dt in active:
                if dt["service_id"] is None:
                    conn.execute("UPDATE hosts SET in_downtime = 1 WHERE id = ?", (dt["host_id"],))
                    conn.execute("UPDATE services SET in_downtime = 1 WHERE host_id = ?", (dt["host_id"],))
                else:
                    conn.execute("UPDATE services SET in_downtime = 1 WHERE id = ?", (dt["service_id"],))

    def _get_due_service_ids(self) -> list[int]:
        now_s = utc_now_str()
        with db_session() as conn:
            rows = conn.execute(
                """
                SELECT s.id
                FROM services s
                JOIN hosts h ON h.id = s.host_id
                WHERE s.enabled = 1 AND h.enabled = 1
                  AND (s.next_check IS NULL OR s.next_check <= ?)
                ORDER BY s.next_check ASC
                LIMIT 30
                """,
                (now_s,),
            ).fetchall()
        return [r["id"] for r in rows]

    async def execute_service_check(self, service_id: int, forced: bool = False) -> Optional[dict[str, Any]]:
        async with self._semaphore:
            with db_session() as conn:
                row = conn.execute(
                    """
                    SELECT s.*, h.name AS host_name, h.address AS host_address,
                           h.snmp_community, h.snmp_version, h.snmp_port,
                           h.is_simulated AS host_simulated
                    FROM services s
                    JOIN hosts h ON h.id = s.host_id
                    WHERE s.id = ?
                    """,
                    (service_id,),
                ).fetchone()
                if not row:
                    return None
                svc = dict(row)

            try:
                config = json.loads(svc["config_json"] or "{}")
            except Exception:
                config = {}

            is_sim = bool(svc["is_simulated"] or svc["host_simulated"])
            sim_profile = svc["sim_profile"] or "healthy"
            ctype = svc["check_type"]

            if ctype == "ping":
                outcome = await run_ping_check(
                    svc["host_address"],
                    config,
                    warning_threshold=svc["warning_threshold"],
                    critical_threshold=svc["critical_threshold"],
                    is_simulated=is_sim,
                    sim_profile=sim_profile,
                )
            elif ctype == "tcp":
                outcome = await run_tcp_check(
                    svc["host_address"],
                    config,
                    warning_threshold=svc["warning_threshold"],
                    critical_threshold=svc["critical_threshold"],
                    is_simulated=is_sim,
                    sim_profile=sim_profile,
                )
            elif ctype == "http":
                outcome = await run_http_check(
                    svc["host_address"],
                    config,
                    warning_threshold=svc["warning_threshold"],
                    critical_threshold=svc["critical_threshold"],
                    is_simulated=is_sim,
                    sim_profile=sim_profile,
                )
            elif ctype == "snmp":
                snmp_cfg = {
                    "community": svc["snmp_community"],
                    "version": svc["snmp_version"],
                    "port": svc["snmp_port"],
                    **config,
                }
                outcome = await run_snmp_check(
                    svc["host_address"],
                    snmp_cfg,
                    warning_threshold=svc["warning_threshold"],
                    critical_threshold=svc["critical_threshold"],
                    unit=svc["unit"] or "",
                    is_simulated=is_sim,
                    sim_profile=sim_profile,
                )
            elif ctype == "ssl":
                outcome = await run_ssl_check(
                    svc["host_address"],
                    config,
                    warning_threshold=svc["warning_threshold"],
                    critical_threshold=svc["critical_threshold"],
                    is_simulated=is_sim,
                )
            elif ctype == "dns":
                outcome = await run_dns_check(
                    svc["host_address"],
                    config,
                    warning_threshold=svc["warning_threshold"],
                    critical_threshold=svc["critical_threshold"],
                    is_simulated=is_sim,
                )
            else:
                outcome = CheckOutcome(status="UNKNOWN", output=f"Unsupported check type: {ctype}")

            self.total_checks_executed += 1
            result = await self._apply_check_outcome(svc, outcome, forced=forced)
            if forced:
                self._recompute_host_status(svc["host_id"])
                await self._broadcast(
                    {
                        "type": "check_completed",
                        "service_id": service_id,
                        "host_id": svc["host_id"],
                        "status": outcome.status,
                        "timestamp": utc_now_str(),
                    }
                )
            return result

    async def _apply_check_outcome(
        self, svc: dict[str, Any], outcome: CheckOutcome, forced: bool = False
    ) -> dict[str, Any]:
        now = datetime.now(timezone.utc)
        now_s = now.strftime("%Y-%m-%d %H:%M:%S")

        prev_status = svc["status"]
        prev_state_type = svc["state_type"]
        max_attempts = max(1, int(svc["max_check_attempts"] or 3))
        curr_attempt = int(svc["current_attempt"] or 1)
        new_status = outcome.status

        state_changed = new_status != prev_status
        trigger_alert: Optional[tuple[str, str]] = None

        if new_status == "OK":
            next_attempt = 1
            new_state_type = "HARD"
            next_delay = int(svc["check_interval"] or 30)
            acknowledged = 0
            if prev_status in ("WARNING", "CRITICAL", "UNKNOWN") and prev_state_type == "HARD":
                trigger_alert = ("RECOVERY", f"Service recovered to OK: {outcome.output}")
        else:
            acknowledged = int(svc["acknowledged"] or 0)
            if forced:
                next_attempt = max_attempts
                new_state_type = "HARD"
                next_delay = int(svc["check_interval"] or 30)
            elif prev_status == "OK" or prev_status == "PENDING":
                next_attempt = 1
                new_state_type = "HARD" if max_attempts <= 1 else "SOFT"
                next_delay = int(svc["retry_interval"] or 10) if new_state_type == "SOFT" else int(svc["check_interval"] or 30)
            elif prev_state_type == "SOFT":
                next_attempt = min(max_attempts, curr_attempt + 1)
                if next_attempt >= max_attempts:
                    new_state_type = "HARD"
                    next_delay = int(svc["check_interval"] or 30)
                else:
                    new_state_type = "SOFT"
                    next_delay = int(svc["retry_interval"] or 10)
            else:
                next_attempt = max_attempts
                new_state_type = "HARD"
                next_delay = int(svc["check_interval"] or 30)

            # Trigger alert on transition into HARD non-OK state or severity escalation
            became_hard = new_state_type == "HARD" and (
                prev_state_type != "HARD" or prev_status != new_status
            )
            if became_hard:
                trigger_alert = (new_status, outcome.output)

        next_check_s = (now + timedelta(seconds=next_delay)).strftime("%Y-%m-%d %H:%M:%S")
        last_state_change = now_s if state_changed or not svc["last_state_change"] else svc["last_state_change"]

        with db_session() as conn:
            conn.execute(
                """
                UPDATE services
                SET status = ?, state_type = ?, current_attempt = ?,
                    output = ?, metric_value = ?, perfdata_json = ?,
                    last_check = ?, next_check = ?, last_state_change = ?,
                    acknowledged = ?
                WHERE id = ?
                """,
                (
                    new_status,
                    new_state_type,
                    next_attempt,
                    outcome.output,
                    outcome.metric_value,
                    json.dumps(outcome.perfdata),
                    now_s,
                    next_check_s,
                    last_state_change,
                    acknowledged,
                    svc["id"],
                ),
            )

            conn.execute(
                """
                INSERT INTO check_results (
                    service_id, host_id, status, state_type,
                    metric_value, unit, output, duration_ms, checked_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    svc["id"],
                    svc["host_id"],
                    new_status,
                    new_state_type,
                    outcome.metric_value,
                    outcome.unit or svc["unit"] or "",
                    outcome.output,
                    outcome.duration_ms,
                    now_s,
                ),
            )

            # Prune old results to keep SQLite lean (> 7 days)
            cutoff = (now - timedelta(days=7)).strftime("%Y-%m-%d %H:%M:%S")
            conn.execute(
                "DELETE FROM check_results WHERE service_id = ? AND checked_at < ?",
                (svc["id"], cutoff),
            )

            # Manage incident lifecycle for HARD state changes
            if new_status == "OK":
                conn.execute(
                    """
                    UPDATE incidents
                    SET status = 'RESOLVED', resolved_at = ?
                    WHERE service_id = ? AND status != 'RESOLVED'
                    """,
                    (now_s, svc["id"]),
                )
            elif new_state_type == "HARD":
                open_inc = conn.execute(
                    "SELECT id, severity FROM incidents WHERE service_id = ? AND status != 'RESOLVED' ORDER BY id DESC LIMIT 1",
                    (svc["id"],),
                ).fetchone()
                if open_inc is None:
                    conn.execute(
                        """
                        INSERT INTO incidents (host_id, service_id, severity, status, summary, output, started_at)
                        VALUES (?, ?, ?, 'OPEN', ?, ?, ?)
                        """,
                        (
                            svc["host_id"],
                            svc["id"],
                            new_status,
                            f"{svc['host_name']} / {svc['name']} is {new_status}",
                            outcome.output,
                            now_s,
                        ),
                    )
                elif open_inc["severity"] != new_status:
                    conn.execute(
                        """
                        UPDATE incidents
                        SET severity = ?, output = ?, summary = ?
                        WHERE id = ?
                        """,
                        (
                            new_status,
                            outcome.output,
                            f"{svc['host_name']} / {svc['name']} is {new_status}",
                            open_inc["id"],
                        ),
                    )

        # Dispatch external notifications unless suppressed by downtime or acknowledgement
        if trigger_alert and not svc["in_downtime"] and not svc["acknowledged"]:
            sev, msg = trigger_alert
            await dispatch_alert(svc["host_name"], svc["name"], sev, msg, service_id=svc["id"])

        return {
            "service_id": svc["id"],
            "status": new_status,
            "state_type": new_state_type,
            "attempt": f"{next_attempt}/{max_attempts}",
            "metric_value": outcome.metric_value,
            "unit": outcome.unit or svc["unit"],
            "output": outcome.output,
            "checked_at": now_s,
        }

    def _recompute_host_status(self, host_id: int) -> None:
        now_s = utc_now_str()
        with db_session() as conn:
            host = conn.execute("SELECT status, last_state_change FROM hosts WHERE id = ?", (host_id,)).fetchone()
            if not host:
                return
            svcs = conn.execute(
                "SELECT check_type, status, metric_value, output FROM services WHERE host_id = ? AND enabled = 1",
                (host_id,),
            ).fetchall()
            if not svcs:
                return

            ping_svc = next((s for s in svcs if s["check_type"] == "ping"), None)
            statuses = [s["status"] for s in svcs]

            # A host is only DOWN if Ping actually failed (100% loss / timeout / no RTA),
            # NOT when it replies with 0% packet loss at elevated VPN/WAN latency!
            ping_out_low = (ping_svc["output"] or "").lower() if ping_svc else ""
            ping_unreachable = (
                ping_svc is not None
                and ping_svc["status"] == "CRITICAL"
                and (
                    ping_svc["metric_value"] is None
                    or "100%" in ping_out_low
                    or "unreachable" in ping_out_low
                    or "timed out" in ping_out_low
                )
            )

            if ping_unreachable:
                new_status = "DOWN"
                output = ping_svc["output"]
                latency = None
            elif ping_svc is None and all(st == "CRITICAL" for st in statuses):
                new_status = "DOWN"
                output = svcs[0]["output"]
                latency = None
            elif all(st == "PENDING" for st in statuses):
                new_status = "PENDING"
                output = "Pending checks..."
                latency = None
            else:
                new_status = "UP"
                latency = ping_svc["metric_value"] if ping_svc else None
                crit_n = sum(1 for st in statuses if st == "CRITICAL")
                warn_n = sum(1 for st in statuses if st == "WARNING")
                if crit_n or warn_n:
                    output = f"HOST UP ({crit_n} critical, {warn_n} warning services)"
                else:
                    output = (
                        f"HOST UP - RTA {latency:.1f} ms"
                        if latency is not None
                        else "HOST UP - All services nominal"
                    )

            lsc = now_s if new_status != host["status"] or not host["last_state_change"] else host["last_state_change"]
            conn.execute(
                """
                UPDATE hosts
                SET status = ?, output = ?, latency_ms = ?, last_check = ?, last_state_change = ?
                WHERE id = ?
                """,
                (new_status, output, latency, now_s, lsc, host_id),
            )

    def _recompute_all_host_statuses(self) -> None:
        with db_session() as conn:
            ids = [r["id"] for r in conn.execute("SELECT id FROM hosts WHERE enabled = 1").fetchall()]
        for hid in ids:
            self._recompute_host_status(hid)


poller = PollerEngine()
