"""Local Fernet (AES-128-CBC + HMAC-SHA256) secret vault for SSH credentials."""

from __future__ import annotations

import os
from pathlib import Path

from cryptography.fernet import Fernet, InvalidToken

from .database import get_db_path


def _get_key_path() -> Path:
    custom = os.environ.get("NETPULSE_VAULT_KEY_PATH")
    if custom:
        return Path(custom)
    return get_db_path().parent / ".vault.key"


def _get_fernet() -> Fernet:
    key_path = _get_key_path()
    key_path.parent.mkdir(parents=True, exist_ok=True)
    if key_path.exists():
        key = key_path.read_bytes().strip()
    else:
        key = Fernet.generate_key()
        key_path.write_bytes(key)
        if os.name != "nt":
            try:
                os.chmod(key_path, 0o600)
            except OSError:
                pass
    return Fernet(key)


def encrypt_secret(plaintext: str) -> str:
    if not plaintext:
        return ""
    return _get_fernet().encrypt(plaintext.encode("utf-8")).decode("ascii")


def decrypt_secret(token: str) -> str:
    if not token:
        return ""
    try:
        return _get_fernet().decrypt(token.encode("ascii")).decode("utf-8")
    except (InvalidToken, Exception):
        return ""


ENC_PREFIX = "enc:"


def encrypt_field(plaintext: str) -> str:
    """Encrypt a secret field with an explicit 'enc:' prefix (idempotent)."""
    if not plaintext:
        return ""
    if plaintext.startswith(ENC_PREFIX):
        return plaintext
    return f"{ENC_PREFIX}{encrypt_secret(plaintext)}"


def decrypt_field(value: str) -> str:
    """Decrypt an 'enc:'-prefixed field, or return legacy plaintext as-is."""
    if not value:
        return ""
    if value.startswith(ENC_PREFIX):
        return decrypt_secret(value[len(ENC_PREFIX):])
    return value
