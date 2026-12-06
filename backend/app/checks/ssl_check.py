"""SSL/TLS certificate expiration check plugin."""

from __future__ import annotations

import asyncio
import socket
import ssl
import time
from datetime import datetime, timezone
from typing import Any, Optional

from . import CheckOutcome, evaluate_thresholds


def _inspect_tls_sync(hostname: str, port: int, timeout: float) -> dict[str, Any]:
    ctx = ssl.create_default_context()
    # Allow inspecting self-signed / internal certs as well by falling back if verify fails
    verified = True
    try:
        with socket.create_connection((hostname, port), timeout=timeout) as sock:
            with ctx.wrap_socket(sock, server_hostname=hostname) as ssock:
                cert = ssock.getpeercert()
                cipher = ssock.cipher()
                tls_ver = ssock.version()
    except ssl.SSLCertVerificationError:
        verified = False
        unverified_ctx = ssl.create_default_context()
        unverified_ctx.check_hostname = False
        unverified_ctx.verify_mode = ssl.CERT_NONE
        with socket.create_connection((hostname, port), timeout=timeout) as sock:
            with unverified_ctx.wrap_socket(sock, server_hostname=hostname) as ssock:
                der = ssock.getpeercert(binary_form=True)
                cipher = ssock.cipher()
                tls_ver = ssock.version()
                cert = _parse_der_with_cryptography(der)

    if not cert:
        raise ValueError("Aucun certificat X.509 présenté par le serveur")

    not_after_raw = cert.get("notAfter")
    if isinstance(not_after_raw, datetime):
        expires_dt = not_after_raw
    else:
        expires_dt = datetime.strptime(str(not_after_raw), "%b %d %H:%M:%S %Y %Z").replace(
            tzinfo=timezone.utc
        )

    days_left = round((expires_dt - datetime.now(timezone.utc)).total_seconds() / 86400.0, 1)

    def _flatten(rdns: Any) -> str:
        if isinstance(rdns, str):
            return rdns
        parts = []
        for rdn in rdns or []:
            for k, v in rdn:
                if k in ("commonName", "organizationName"):
                    parts.append(f"{v}")
        return ", ".join(parts)

    subject = _flatten(cert.get("subject"))
    issuer = _flatten(cert.get("issuer"))
    sans = [v for _, v in cert.get("subjectAltName", [])][:8]

    return {
        "hostname": hostname,
        "port": port,
        "subject": subject or hostname,
        "issuer": issuer or "Unknown CA",
        "expires_at": expires_dt.strftime("%Y-%m-%d %H:%M:%S UTC"),
        "days_left": days_left,
        "tls_version": tls_ver or "",
        "cipher": cipher[0] if cipher else "",
        "verified": verified,
        "sans": sans,
    }


def _parse_der_with_cryptography(der_bytes: Optional[bytes]) -> dict[str, Any]:
    if not der_bytes:
        return {}
    from cryptography import x509

    cert = x509.load_der_x509_certificate(der_bytes)
    expires = getattr(cert, "not_valid_after_utc", None) or cert.not_valid_after.replace(
        tzinfo=timezone.utc
    )
    cn_attrs = cert.subject.get_attributes_for_oid(x509.oid.NameOID.COMMON_NAME)
    iss_attrs = cert.issuer.get_attributes_for_oid(x509.oid.NameOID.COMMON_NAME)
    return {
        "subject": cn_attrs[0].value if cn_attrs else cert.subject.rfc4514_string(),
        "issuer": iss_attrs[0].value if iss_attrs else cert.issuer.rfc4514_string(),
        "notAfter": expires,
        "subjectAltName": [],
    }


async def inspect_ssl_certificate(
    hostname: str, port: int = 443, timeout: float = 5.0
) -> dict[str, Any]:
    return await asyncio.to_thread(_inspect_tls_sync, hostname, port, timeout)


async def run_ssl_check(
    address: str,
    config: dict[str, Any],
    warning_threshold: Optional[float] = 30.0,
    critical_threshold: Optional[float] = 7.0,
    is_simulated: bool = False,
) -> CheckOutcome:
    hostname = str(config.get("hostname") or address).strip()
    port = int(config.get("port") or 443)
    timeout = float(config.get("timeout") or 5.0)
    warn = warning_threshold if warning_threshold is not None else 30.0
    crit = critical_threshold if critical_threshold is not None else 7.0

    if is_simulated:
        return CheckOutcome(
            status="OK",
            output=f"SSL OK - Certificat {hostname} valide encore 72.5 jours [SIM]",
            metric_value=72.5,
            unit="days",
            duration_ms=14.0,
        )

    t0 = time.perf_counter()
    try:
        info = await inspect_ssl_certificate(hostname, port=port, timeout=timeout)
        elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)
        days = info["days_left"]
        # Invert thresholds: fewer days left = worse!
        status = evaluate_thresholds(days, warn, crit, invert=True)
        if days <= 0:
            status = "CRITICAL"
            msg = f"SSL CRITICAL - Certificat EXPIRÉ ({days} j) sur {hostname}:{port} ({info['subject']})"
        else:
            ver_tag = "" if info["verified"] else " [auto-signé]"
            msg = (
                f"SSL {status} - {info['subject']} expire dans {days} jours "
                f"({info['expires_at']}){ver_tag}"
            )
        return CheckOutcome(
            status=status,
            output=msg,
            metric_value=days,
            unit="days",
            duration_ms=elapsed_ms,
            perfdata=info,
        )
    except Exception as exc:
        return CheckOutcome(
            status="CRITICAL",
            output=f"SSL CRITICAL - Impossible d'inspecter {hostname}:{port} ({exc})",
            metric_value=None,
            unit="days",
            duration_ms=round((time.perf_counter() - t0) * 1000, 2),
        )
