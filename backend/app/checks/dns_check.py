"""Async DNS resolution check plugin."""

from __future__ import annotations

import asyncio
import socket
import time
from typing import Any, Optional

from . import CheckOutcome, evaluate_thresholds


def _resolve_sync(domain: str) -> list[str]:
    infos = socket.getaddrinfo(domain, None, proto=socket.IPPROTO_TCP)
    ips = sorted({info[4][0] for info in infos})
    return ips


async def run_dns_check(
    address: str,
    config: dict[str, Any],
    warning_threshold: Optional[float] = 150.0,
    critical_threshold: Optional[float] = 500.0,
    is_simulated: bool = False,
) -> CheckOutcome:
    domain = str(config.get("domain") or address).strip()
    expected_ip = str(config.get("expected_ip") or "").strip()

    if is_simulated:
        return CheckOutcome(
            status="OK",
            output=f"DNS OK - {domain} -> 93.184.216.34 (8.4 ms) [SIM]",
            metric_value=8.4,
            unit="ms",
            duration_ms=8.4,
        )

    t0 = time.perf_counter()
    try:
        ips = await asyncio.wait_for(asyncio.to_thread(_resolve_sync, domain), timeout=4.0)
        elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)
        if not ips:
            return CheckOutcome(
                status="CRITICAL",
                output=f"DNS CRITICAL - Aucune adresse résolue pour {domain}",
                metric_value=None,
                unit="ms",
                duration_ms=elapsed_ms,
            )
        if expected_ip and expected_ip not in ips:
            return CheckOutcome(
                status="CRITICAL",
                output=f"DNS CRITICAL - {domain} résolu vers {', '.join(ips)} (attendu: {expected_ip})",
                metric_value=elapsed_ms,
                unit="ms",
                duration_ms=elapsed_ms,
                perfdata={"domain": domain, "ips": ips},
            )
        status = evaluate_thresholds(elapsed_ms, warning_threshold, critical_threshold)
        return CheckOutcome(
            status=status,
            output=f"DNS {status} - {domain} -> {', '.join(ips[:4])} ({elapsed_ms:.1f} ms)",
            metric_value=elapsed_ms,
            unit="ms",
            duration_ms=elapsed_ms,
            perfdata={"domain": domain, "ips": ips},
        )
    except Exception as exc:
        return CheckOutcome(
            status="CRITICAL",
            output=f"DNS CRITICAL - Échec de résolution pour {domain} ({exc})",
            metric_value=None,
            unit="ms",
            duration_ms=round((time.perf_counter() - t0) * 1000, 2),
        )
