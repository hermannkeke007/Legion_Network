"""Async HTTP/HTTPS check plugin with status code, latency & keyword verification."""

from __future__ import annotations

import random
import time
from typing import Any, Optional

import httpx

from . import CheckOutcome, evaluate_thresholds


async def run_http_check(
    address: str,
    config: dict[str, Any],
    warning_threshold: Optional[float] = 500.0,
    critical_threshold: Optional[float] = 1500.0,
    is_simulated: bool = False,
    sim_profile: str = "healthy",
) -> CheckOutcome:
    url = str(config.get("url") or "").strip()
    if not url:
        scheme = "https" if config.get("ssl", False) else "http"
        port = config.get("port")
        path = config.get("path", "/")
        port_part = f":{port}" if port else ""
        url = f"{scheme}://{address}{port_part}{path}"

    expected_status = int(config.get("expected_status", 200))
    keyword = str(config.get("keyword") or "").strip()
    timeout_sec = float(config.get("timeout", 5.0))
    verify_ssl = bool(config.get("verify_ssl", True))

    if is_simulated:
        return _simulate_http(url, expected_status, warning_threshold, critical_threshold, sim_profile)

    t0 = time.perf_counter()
    try:
        async with httpx.AsyncClient(
            timeout=timeout_sec,
            follow_redirects=True,
            verify=verify_ssl,
            headers={"User-Agent": "NetPulse-Monitor/1.0"},
        ) as client:
            resp = await client.get(url)
        elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)
        size_bytes = len(resp.content)

        if resp.status_code != expected_status:
            return CheckOutcome(
                status="CRITICAL",
                output=(
                    f"HTTP CRITICAL - HTTP/{resp.http_version} {resp.status_code} "
                    f"(expected {expected_status}) in {elapsed_ms:.0f} ms | {url}"
                ),
                metric_value=elapsed_ms,
                unit="ms",
                duration_ms=elapsed_ms,
                perfdata={
                    "http_status": resp.status_code,
                    "response_ms": elapsed_ms,
                    "size_bytes": size_bytes,
                },
            )

        if keyword and keyword not in resp.text:
            return CheckOutcome(
                status="CRITICAL",
                output=f"HTTP CRITICAL - Keyword '{keyword}' not found in response ({elapsed_ms:.0f} ms)",
                metric_value=elapsed_ms,
                unit="ms",
                duration_ms=elapsed_ms,
                perfdata={
                    "http_status": resp.status_code,
                    "response_ms": elapsed_ms,
                    "size_bytes": size_bytes,
                },
            )

        status = evaluate_thresholds(elapsed_ms, warning_threshold, critical_threshold)
        return CheckOutcome(
            status=status,
            output=(
                f"HTTP {status} - HTTP {resp.status_code} - "
                f"{size_bytes} bytes in {elapsed_ms:.1f} ms"
            ),
            metric_value=elapsed_ms,
            unit="ms",
            duration_ms=elapsed_ms,
            perfdata={
                "http_status": resp.status_code,
                "response_ms": elapsed_ms,
                "size_bytes": size_bytes,
            },
        )
    except httpx.TimeoutException:
        elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)
        return CheckOutcome(
            status="CRITICAL",
            output=f"HTTP CRITICAL - Socket timeout after {timeout_sec}s on {url}",
            metric_value=None,
            unit="ms",
            duration_ms=elapsed_ms,
        )
    except httpx.HTTPError as exc:
        elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)
        return CheckOutcome(
            status="CRITICAL",
            output=f"HTTP CRITICAL - Connection error on {url}: {exc}",
            metric_value=None,
            unit="ms",
            duration_ms=elapsed_ms,
        )
    except Exception as exc:
        return CheckOutcome(
            status="UNKNOWN",
            output=f"HTTP UNKNOWN - {exc}",
            metric_value=None,
            unit="ms",
        )


def _simulate_http(
    url: str,
    expected_status: int,
    warning_threshold: Optional[float],
    critical_threshold: Optional[float],
    sim_profile: str,
) -> CheckOutcome:
    warn = warning_threshold if warning_threshold is not None else 400.0
    crit = critical_threshold if critical_threshold is not None else 1200.0

    if sim_profile == "critical":
        return CheckOutcome(
            status="CRITICAL",
            output=f"HTTP CRITICAL - HTTP 503 Service Unavailable (expected {expected_status}) [SIM]",
            metric_value=round(random.uniform(crit, crit + 400), 1),
            unit="ms",
            duration_ms=420.0,
            perfdata={"http_status": 503},
        )
    if sim_profile == "warning":
        ms = round(random.uniform(warn * 1.1, min(crit * 0.9, warn * 1.8)), 1)
        return CheckOutcome(
            status="WARNING",
            output=f"HTTP WARNING - HTTP {expected_status} slow response in {ms:.1f} ms [SIM]",
            metric_value=ms,
            unit="ms",
            duration_ms=ms,
            perfdata={"http_status": expected_status, "response_ms": ms},
        )
    ms = round(random.uniform(22.0, 95.0), 1)
    status = evaluate_thresholds(ms, warn, crit)
    return CheckOutcome(
        status=status,
        output=f"HTTP {status} - HTTP {expected_status} - 14820 bytes in {ms:.1f} ms [SIM]",
        metric_value=ms,
        unit="ms",
        duration_ms=ms,
        perfdata={"http_status": expected_status, "response_ms": ms, "size_bytes": 14820},
    )
