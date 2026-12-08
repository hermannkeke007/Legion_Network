"""ICMP Ping check plugin (Windows & Linux compatible) + realistic simulator."""

from __future__ import annotations

import asyncio
import platform
import random
import re
import time
from typing import Any, Optional

from . import CheckOutcome, evaluate_thresholds

HOST_SAFE_RE = re.compile(r"^[a-zA-Z0-9:][a-zA-Z0-9._:-]{0,254}$")


async def run_ping_check(
    address: str,
    config: dict[str, Any],
    warning_threshold: Optional[float] = 100.0,
    critical_threshold: Optional[float] = 250.0,
    is_simulated: bool = False,
    sim_profile: str = "healthy",
) -> CheckOutcome:
    t0 = time.perf_counter()

    if is_simulated:
        return _simulate_ping(address, warning_threshold, critical_threshold, sim_profile)

    if not HOST_SAFE_RE.match(address):
        return CheckOutcome(
            status="UNKNOWN",
            output=f"PING UNKNOWN - Invalid host address: {address}",
            unit="ms",
            duration_ms=0.0,
        )

    count = int(config.get("count", 2))
    count = max(1, min(count, 4))
    timeout_sec = float(config.get("timeout", 2.0))
    is_windows = platform.system().lower().startswith("win")

    if is_windows:
        cmd = ["ping", "-n", str(count), "-w", str(int(timeout_sec * 1000)), address]
    else:
        cmd = ["ping", "-c", str(count), "-W", str(max(1, int(timeout_sec))), address]

    try:
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        stdout_b, _ = await asyncio.wait_for(
            proc.communicate(), timeout=timeout_sec * count + 3.0
        )
        elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)
        text = stdout_b.decode("utf-8", errors="ignore")
        if not text:
            text = stdout_b.decode("cp850", errors="ignore")

        # Parse packet loss (%)
        loss_match = re.search(r"(\d+)\s*%", text)
        loss_pct = float(loss_match.group(1)) if loss_match else (0.0 if proc.returncode == 0 else 100.0)

        # Parse average latency (supports French & English Windows and Linux outputs)
        rta_ms: Optional[float] = None
        if is_windows:
            # Windows EN: Average = 12ms | Windows FR: Moyenne = 12ms
            avg_match = re.search(r"(?:Average|Moyenne)\s*=\s*(\d+(?:[.,]\d+)?)\s*ms", text, re.IGNORECASE)
            if avg_match:
                rta_ms = float(avg_match.group(1).replace(",", "."))
            else:
                # Fallback: individual replies like time=12ms, temps=12ms, temps<1ms, time<1ms
                times = re.findall(r"(?:time|temps)\s*[=<]\s*(\d+(?:[.,]\d+)?)\s*ms", text, re.IGNORECASE)
                if times:
                    vals = [float(v.replace(",", ".")) for v in times]
                    rta_ms = round(sum(vals) / len(vals), 2)
        else:
            # Linux: rtt min/avg/max/mdev = 1.123/2.345/3.456/0.567 ms
            linux_match = re.search(r"=\s*[\d.]+/([\d.]+)/[\d.]+", text)
            if linux_match:
                rta_ms = round(float(linux_match.group(1)), 2)

        if proc.returncode != 0 or loss_pct >= 100.0:
            return CheckOutcome(
                status="CRITICAL",
                output=f"PING CRITICAL - Packet loss = {loss_pct:.0f}% ({address} unreachable)",
                metric_value=None,
                unit="ms",
                duration_ms=elapsed_ms,
                perfdata={"packet_loss_pct": loss_pct},
            )

        # Parse TTL for OS fingerprinting (e.g. TTL=128 or ttl=64)
        ttl_match = re.search(r"ttl\s*=\s*(\d+)", text, re.IGNORECASE)
        ttl_val = int(ttl_match.group(1)) if ttl_match else None

        if rta_ms is None:
            rta_ms = 0.5

        status = evaluate_thresholds(rta_ms, warning_threshold, critical_threshold)
        if loss_pct > 0 and status == "OK":
            status = "WARNING"

        perf: dict[str, Any] = {"rta_ms": round(rta_ms, 2), "packet_loss_pct": loss_pct}
        if ttl_val is not None:
            perf["ttl"] = ttl_val

        return CheckOutcome(
            status=status,
            output=f"PING {status} - Packet loss = {loss_pct:.0f}%, RTA = {rta_ms:.2f} ms"
            + (f", TTL = {ttl_val}" if ttl_val is not None else ""),
            metric_value=round(rta_ms, 2),
            unit="ms",
            duration_ms=elapsed_ms,
            perfdata=perf,
        )
    except asyncio.TimeoutError:
        return CheckOutcome(
            status="CRITICAL",
            output=f"PING CRITICAL - Request timed out after {timeout_sec}s ({address})",
            metric_value=None,
            unit="ms",
            duration_ms=round((time.perf_counter() - t0) * 1000, 2),
            perfdata={"packet_loss_pct": 100.0},
        )
    except Exception as exc:
        return CheckOutcome(
            status="UNKNOWN",
            output=f"PING UNKNOWN - {exc}",
            metric_value=None,
            unit="ms",
            duration_ms=round((time.perf_counter() - t0) * 1000, 2),
        )


def _simulate_ping(
    address: str,
    warning_threshold: Optional[float],
    critical_threshold: Optional[float],
    sim_profile: str,
) -> CheckOutcome:
    warn = warning_threshold if warning_threshold is not None else 80.0
    crit = critical_threshold if critical_threshold is not None else 200.0

    if sim_profile == "critical":
        return CheckOutcome(
            status="CRITICAL",
            output=f"PING CRITICAL - Packet loss = 100% ({address} unreachable) [SIM]",
            metric_value=None,
            unit="ms",
            duration_ms=18.5,
            perfdata={"packet_loss_pct": 100.0},
        )
    if sim_profile == "warning":
        rta = round(random.uniform(warn * 1.1, min(crit * 0.92, warn * 1.8)), 2)
        return CheckOutcome(
            status="WARNING",
            output=f"PING WARNING - Packet loss = 0%, RTA = {rta:.2f} ms [SIM]",
            metric_value=rta,
            unit="ms",
            duration_ms=rta,
            perfdata={"rta_ms": rta, "packet_loss_pct": 0.0},
        )
    if sim_profile == "flapping":
        rta = round(random.choice([random.uniform(8, 22), random.uniform(warn + 15, crit + 40)]), 2)
    else:
        rta = round(random.uniform(1.4, 9.8), 2)

    status = evaluate_thresholds(rta, warn, crit)
    return CheckOutcome(
        status=status,
        output=f"PING {status} - Packet loss = 0%, RTA = {rta:.2f} ms [SIM]",
        metric_value=rta,
        unit="ms",
        duration_ms=rta,
        perfdata={"rta_ms": rta, "packet_loss_pct": 0.0},
    )
