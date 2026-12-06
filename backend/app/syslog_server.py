"""Built-in async UDP Syslog receiver (RFC 3164 / 5424) for Cisco, FortiGate, and Linux logs."""

from __future__ import annotations

import asyncio
import re
from typing import Any, Callable, Coroutine, Optional

from .database import db_session
from .poller import utc_now_str

SYSLOG_SEVERITIES = {
    0: "EMERG",
    1: "ALERT",
    2: "CRIT",
    3: "ERR",
    4: "WARNING",
    5: "NOTICE",
    6: "INFO",
    7: "DEBUG",
}

PRI_RE = re.compile(r"^<(\d{1,3})>(.*)$", re.DOTALL)


def parse_syslog_datagram(raw_text: str) -> tuple[int, int, str, str]:
    """Parse RFC 3164/5424 <PRI> prefix into (facility, severity, severity_label, message)."""
    text = raw_text.strip()
    m = PRI_RE.match(text)
    if m:
        pri = int(m.group(1))
        facility = pri >> 3
        severity = pri & 0x07
        body = m.group(2).strip()
    else:
        facility = 1
        severity = 6
        body = text
    return facility, severity, SYSLOG_SEVERITIES.get(severity, "INFO"), body[:2000]


class _SyslogProtocol(asyncio.DatagramProtocol):
    def __init__(self, on_packet: Callable[[str, str], None]) -> None:
        self._on_packet = on_packet

    def datagram_received(self, data: bytes, addr: tuple[str, int]) -> None:
        source_ip = addr[0]
        text = data.decode("utf-8", errors="replace")
        self._on_packet(source_ip, text)


class SyslogServerManager:
    def __init__(self) -> None:
        self.transport: Optional[asyncio.DatagramTransport] = None
        self.port: int = 1514
        self.running: bool = False
        self.received_count: int = 0
        self._broadcaster: Optional[Callable[[dict[str, Any]], Coroutine[Any, Any, None]]] = None

    def set_broadcaster(
        self, cb: Callable[[dict[str, Any]], Coroutine[Any, Any, None]]
    ) -> None:
        self._broadcaster = cb

    async def start(self, port: int = 1514) -> dict[str, Any]:
        if self.running and self.port == port:
            return self.status()
        await self.stop()
        loop = asyncio.get_running_loop()
        transport, _ = await loop.create_datagram_endpoint(
            lambda: _SyslogProtocol(self._handle_packet),
            local_addr=("0.0.0.0", port),
        )
        self.transport = transport
        self.port = port
        self.running = True
        return self.status()

    async def stop(self) -> dict[str, Any]:
        if self.transport is not None:
            try:
                self.transport.close()
            except Exception:
                pass
            self.transport = None
        self.running = False
        return self.status()

    def status(self) -> dict[str, Any]:
        return {
            "running": self.running,
            "port": self.port,
            "received_count": self.received_count,
        }

    def _handle_packet(self, source_ip: str, raw_text: str) -> None:
        facility, severity, sev_label, body = parse_syslog_datagram(raw_text)
        now_s = utc_now_str()
        host_name = ""
        try:
            with db_session() as conn:
                hrow = conn.execute(
                    "SELECT name FROM hosts WHERE address = ? LIMIT 1", (source_ip,)
                ).fetchone()
                if hrow:
                    host_name = hrow["name"]
                conn.execute(
                    """
                    INSERT INTO syslog_messages (
                        source_ip, host_name, facility, severity, severity_label, message, received_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (source_ip, host_name, facility, severity, sev_label, body, now_s),
                )
                # Keep table bounded to 2000 most recent messages
                conn.execute(
                    """
                    DELETE FROM syslog_messages
                    WHERE id NOT IN (SELECT id FROM syslog_messages ORDER BY id DESC LIMIT 2000)
                    """
                )
            self.received_count += 1
        except Exception:
            pass

        if self._broadcaster:
            try:
                asyncio.get_running_loop().create_task(
                    self._broadcaster(
                        {
                            "type": "syslog",
                            "source_ip": source_ip,
                            "host_name": host_name,
                            "severity": sev_label,
                            "timestamp": now_s,
                        }
                    )
                )
            except Exception:
                pass


syslog_server = SyslogServerManager()
