"""Optional zero-dependency Login/Password authentication (PBKDF2 + HMAC-SHA256 bearer tokens)."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import time
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from ..settings_store import get_setting, set_setting

router = APIRouter(prefix="/api/auth", tags=["auth"])

AUTH_SETTING_KEY = "auth_config"
TOKEN_TTL_SEC = 7 * 86400  # 7 days
LOGIN_MAX_FAILURES = 5
LOGIN_WINDOW_SEC = 60.0
_LOGIN_FAILURES: dict[str, list[float]] = {}


def _client_ip(request: Request) -> str:
    return (request.client.host if request.client else "unknown") or "unknown"


def _check_login_rate_limit(ip: str) -> None:
    now = time.monotonic()
    recent = [ts for ts in _LOGIN_FAILURES.get(ip, []) if now - ts < LOGIN_WINDOW_SEC]
    if recent:
        _LOGIN_FAILURES[ip] = recent
    else:
        _LOGIN_FAILURES.pop(ip, None)
    if len(recent) >= LOGIN_MAX_FAILURES:
        raise HTTPException(
            status_code=429,
            detail="Trop de tentatives de connexion échouées. Réessaie dans 60 secondes.",
        )


def _record_login_failure(ip: str) -> None:
    now = time.monotonic()
    recent = [ts for ts in _LOGIN_FAILURES.get(ip, []) if now - ts < LOGIN_WINDOW_SEC]
    recent.append(now)
    _LOGIN_FAILURES[ip] = recent


def _clear_login_failures(ip: str) -> None:
    _LOGIN_FAILURES.pop(ip, None)


def _get_auth_cfg() -> dict[str, Any]:
    return get_setting(
        AUTH_SETTING_KEY,
        {
            "enabled": False,
            "username": "admin",
            "password_hash": "",
            "salt": "",
            "signing_secret": "",
        },
    )


def _hash_password(password: str, salt_hex: str) -> str:
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt_hex), 120_000)
    return dk.hex()


def _sign_token(username: str, secret_hex: str) -> str:
    exp = int(time.time()) + TOKEN_TTL_SEC
    payload = base64.urlsafe_b64encode(
        json.dumps({"u": username, "exp": exp}, separators=(",", ":")).encode("utf-8")
    ).decode("ascii")
    sig = hmac.new(bytes.fromhex(secret_hex), payload.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{payload}.{sig}"


def verify_auth_token(token: str) -> tuple[bool, str]:
    cfg = _get_auth_cfg()
    if not cfg.get("enabled"):
        return True, cfg.get("username") or "admin"
    secret_hex = str(cfg.get("signing_secret") or "")
    if not token or "." not in token or not secret_hex:
        return False, ""
    payload, sig = token.rsplit(".", 1)
    expected = hmac.new(bytes.fromhex(secret_hex), payload.encode("ascii"), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(sig, expected):
        return False, ""
    try:
        data = json.loads(base64.urlsafe_b64decode(payload.encode("ascii")).decode("utf-8"))
        if int(data.get("exp", 0)) < int(time.time()):
            return False, ""
        return True, str(data.get("u") or "")
    except Exception:
        return False, ""


def is_auth_enabled() -> bool:
    return bool(_get_auth_cfg().get("enabled"))


class AuthSetupRequest(BaseModel):
    username: str = Field(..., min_length=2, max_length=60)
    password: str = Field(..., min_length=4, max_length=128)


class AuthLoginRequest(BaseModel):
    username: str = Field(..., min_length=1, max_length=60)
    password: str = Field(..., min_length=1, max_length=128)


class AuthDisableRequest(BaseModel):
    password: str = Field(..., min_length=1, max_length=128)


@router.get("/status")
async def auth_status(request: Request) -> dict[str, Any]:
    cfg = _get_auth_cfg()
    enabled = bool(cfg.get("enabled"))
    if not enabled:
        return {"enabled": False, "authenticated": True, "username": cfg.get("username") or "admin"}
    auth_hdr = request.headers.get("Authorization", "")
    token = auth_hdr[7:].strip() if auth_hdr.startswith("Bearer ") else ""
    ok, user = verify_auth_token(token)
    return {"enabled": True, "authenticated": ok, "username": user if ok else ""}


@router.post("/setup")
async def setup_auth(payload: AuthSetupRequest, request: Request) -> dict[str, Any]:
    cfg = _get_auth_cfg()
    # If auth is already enabled, require valid bearer token before changing credentials
    if cfg.get("enabled"):
        auth_hdr = request.headers.get("Authorization", "")
        token = auth_hdr[7:].strip() if auth_hdr.startswith("Bearer ") else ""
        ok, _ = verify_auth_token(token)
        if not ok:
            raise HTTPException(status_code=401, detail="Authentification requise")

    salt = secrets.token_hex(16)
    signing_secret = secrets.token_hex(32)
    pw_hash = _hash_password(payload.password, salt)
    user = payload.username.strip()
    set_setting(
        AUTH_SETTING_KEY,
        {
            "enabled": True,
            "username": user,
            "password_hash": pw_hash,
            "salt": salt,
            "signing_secret": signing_secret,
        },
    )
    token = _sign_token(user, signing_secret)
    return {"enabled": True, "authenticated": True, "username": user, "token": token}


@router.post("/login")
async def login_auth(payload: AuthLoginRequest, request: Request) -> dict[str, Any]:
    cfg = _get_auth_cfg()
    if not cfg.get("enabled"):
        return {"enabled": False, "authenticated": True, "username": cfg.get("username") or "admin", "token": ""}

    ip = _client_ip(request)
    _check_login_rate_limit(ip)

    expected_user = str(cfg.get("username") or "")
    expected_hash = str(cfg.get("password_hash") or "")
    salt = str(cfg.get("salt") or "")
    user_ok = hmac.compare_digest(payload.username.strip(), expected_user)
    pw_ok = bool(salt) and hmac.compare_digest(_hash_password(payload.password, salt), expected_hash)
    if not (user_ok and pw_ok):
        _record_login_failure(ip)
        raise HTTPException(status_code=401, detail="Identifiant ou mot de passe incorrect")

    _clear_login_failures(ip)
    token = _sign_token(str(cfg["username"]), str(cfg["signing_secret"]))
    return {"enabled": True, "authenticated": True, "username": cfg["username"], "token": token}


@router.post("/disable")
async def disable_auth(payload: AuthDisableRequest, request: Request) -> dict[str, Any]:
    cfg = _get_auth_cfg()
    if not cfg.get("enabled"):
        return {"enabled": False, "authenticated": True}
    auth_hdr = request.headers.get("Authorization", "")
    token = auth_hdr[7:].strip() if auth_hdr.startswith("Bearer ") else ""
    ok, _ = verify_auth_token(token)
    if not ok:
        raise HTTPException(status_code=401, detail="Authentification requise")
    if not hmac.compare_digest(_hash_password(payload.password, str(cfg.get("salt") or "")), str(cfg.get("password_hash") or "")):
        raise HTTPException(status_code=401, detail="Mot de passe incorrect")
    set_setting(AUTH_SETTING_KEY, {**cfg, "enabled": False})
    return {"enabled": False, "authenticated": True}
