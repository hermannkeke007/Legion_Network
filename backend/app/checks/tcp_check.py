"""Async TCP port check plugin + realistic simulator."""

from __future__ import annotations

import asyncio
import random
import time
from typing import Any, Optional

from . import CheckOutcome, evaluate_thresholds


async def run_tcp_check(
    address: str,
    config: dict[str, Any],
    warning_threshold: Optional[float] = 200.0,
    critical_threshold: Optional[float] = 1000.0,
    is_simulated: bool = False,
    sim_profile: str = "healthy",
) -> CheckOutcome:
    port = int(config.get("port", 80))
    timeout_sec = float(config.get("timeout", 3.0))

    if is_simulated:
        return _simulate_tcp(address, port, warning_threshold, critical_threshold, sim_profile)

    t0 = time.perf_counter()
    try:
        reader, writer = await asyncio.wait_for(
            asyncio.open_connection(address, port),
            timeout=timeout_sec,
        )
        elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)
        writer.close()
        try:
            await writer.wait_closed()
        except Exception:
            pass

        status = evaluate_thresholds(elapsed_ms, warning_threshold, critical_threshold)
        return CheckOutcome(
            status=status,
            output=f"TCP {status} - Port {port}/tcp open on {address} ({elapsed_ms:.2f} ms)",
            metric_value=elapsed_ms,
            unit="ms",
            duration_ms=elapsed_ms,
            perfdata={"port": port, "connect_ms": elapsed_ms},
        )
    except asyncio.TimeoutError:
        elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)
        return CheckOutcome(
            status="CRITICAL",
            output=f"TCP CRITICAL - Connection to {address}:{port} timed out ({timeout_sec}s)",
            metric_value=None,
            unit="ms",
            duration_ms=elapsed_ms,
            perfdata={"port": port},
        )
    except OSError as exc:
        elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)
        return CheckOutcome(
            status="CRITICAL",
            output=f"TCP CRITICAL - Port {port}/tcp refused or unreachable on {address} ({exc.strerror or exc})",
            metric_value=None,
            unit="ms",
            duration_ms=elapsed_ms,
            perfdata={"port": port},
        )
    except Exception as exc:
        return CheckOutcome(
            status="UNKNOWN",
            output=f"TCP UNKNOWN - {exc}",
            metric_value=None,
            unit="ms",
        )


def _simulate_tcp(
    address: str,
    port: int,
    warning_threshold: Optional[float],
    critical_threshold: Optional[float],
    sim_profile: str,
) -> CheckOutcome:
    warn = warning_threshold if warning_threshold is not None else 150.0
    crit = critical_threshold if critical_threshold is not None else 500.0

    if sim_profile == "critical":
        return CheckOutcome(
            status="CRITICAL",
            output=f"TCP CRITICAL - Connection refused on {address}:{port} [SIM]",
            metric_value=None,
            unit="ms",
            duration_ms=14.2,
            perfdata={"port": port},
        )
    if sim_profile == "warning":
        ms = round(random.uniform(warn * 1.15, min(crit * 0.9, warn * 2.0)), 2)
        return CheckOutcome(
            status="WARNING",
            output=f"TCP WARNING - Port {port}/tcp slow response on {address} ({ms:.2f} ms) [SIM]",
            metric_value=ms,
            unit="ms",
            duration_ms=ms,
            perfdata={"port": port, "connect_ms": ms},
        )

    ms = round(random.uniform(2.5, 18.0), 2)
    status = evaluate_thresholds(ms, warn, crit)
    return CheckOutcome(
        status=status,
        output=f"TCP {status} - Port {port}/tcp open on {address} ({ms:.2f} ms) [SIM]",
        metric_value=ms,
        unit="ms",
        duration_ms=ms,
        perfdata={"port": port, "connect_ms": ms},
    )
