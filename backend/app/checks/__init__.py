"""Monitoring check plugins (Ping, TCP, HTTP/HTTPS, SNMP)."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Optional


@dataclass
class CheckOutcome:
    status: str  # OK, WARNING, CRITICAL, UNKNOWN
    output: str
    metric_value: Optional[float] = None
    unit: str = "ms"
    duration_ms: float = 0.0
    perfdata: dict[str, Any] = field(default_factory=dict)


def evaluate_thresholds(
    value: Optional[float],
    warning: Optional[float],
    critical: Optional[float],
    invert: bool = False,
) -> str:
    """Evaluate a numeric metric against warning and critical thresholds."""
    if value is None:
        return "OK"
    if not invert:
        if critical is not None and value >= critical:
            return "CRITICAL"
        if warning is not None and value >= warning:
            return "WARNING"
    else:
        if critical is not None and value <= critical:
            return "CRITICAL"
        if warning is not None and value <= warning:
            return "WARNING"
    return "OK"
