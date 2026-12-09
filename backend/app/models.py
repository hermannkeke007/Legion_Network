"""Pydantic models for NetPulse API requests and responses."""

from __future__ import annotations

from typing import Any, Literal, Optional
from pydantic import BaseModel, Field


class HostCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    alias: str = Field(default="", max_length=200)
    address: str = Field(..., min_length=1, max_length=255)
    host_group: str = Field(default="Default", max_length=80)
    os_type: str = Field(default="Linux", max_length=60)
    snmp_community: str = Field(default="public", max_length=100)
    snmp_version: Literal["1", "2c"] = "2c"
    snmp_port: int = Field(default=161, ge=1, le=65535)
    ssh_credential_id: Optional[int] = None
    is_simulated: bool = False
    enabled: bool = True
    check_interval: int = Field(default=30, ge=5, le=3600)
    template_id: str = Field(default="generic_ping", max_length=60)


class HostUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=100)
    alias: Optional[str] = Field(default=None, max_length=200)
    address: Optional[str] = Field(default=None, min_length=1, max_length=255)
    host_group: Optional[str] = Field(default=None, max_length=80)
    os_type: Optional[str] = Field(default=None, max_length=60)
    snmp_community: Optional[str] = Field(default=None, max_length=100)
    snmp_version: Optional[Literal["1", "2c"]] = None
    snmp_port: Optional[int] = Field(default=None, ge=1, le=65535)
    ssh_credential_id: Optional[int] = None
    is_simulated: Optional[bool] = None
    enabled: Optional[bool] = None
    check_interval: Optional[int] = Field(default=None, ge=5, le=3600)


class ServiceCreate(BaseModel):
    host_id: int
    name: str = Field(..., min_length=1, max_length=120)
    check_type: Literal["ping", "tcp", "http", "snmp", "ssl", "dns"]
    config: dict[str, Any] = Field(default_factory=dict)
    check_interval: int = Field(default=30, ge=5, le=3600)
    retry_interval: int = Field(default=10, ge=5, le=600)
    max_check_attempts: int = Field(default=3, ge=1, le=10)
    warning_threshold: Optional[float] = None
    critical_threshold: Optional[float] = None
    unit: str = Field(default="ms", max_length=24)
    enabled: bool = True
    is_simulated: bool = False
    sim_profile: Literal["healthy", "warning", "critical", "flapping"] = "healthy"


class ServiceUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    check_type: Optional[Literal["ping", "tcp", "http", "snmp", "ssl", "dns"]] = None
    config: Optional[dict[str, Any]] = None
    check_interval: Optional[int] = Field(default=None, ge=5, le=3600)
    retry_interval: Optional[int] = Field(default=None, ge=5, le=600)
    max_check_attempts: Optional[int] = Field(default=None, ge=1, le=10)
    warning_threshold: Optional[float] = None
    critical_threshold: Optional[float] = None
    unit: Optional[str] = Field(default=None, max_length=24)
    enabled: Optional[bool] = None
    is_simulated: Optional[bool] = None
    sim_profile: Optional[Literal["healthy", "warning", "critical", "flapping"]] = None


class AcknowledgeRequest(BaseModel):
    author: str = Field(default="admin", min_length=1, max_length=80)
    comment: str = Field(..., min_length=1, max_length=500)


class CommentCreate(BaseModel):
    host_id: int
    service_id: Optional[int] = None
    author: str = Field(default="admin", min_length=1, max_length=80)
    content: str = Field(..., min_length=1, max_length=1000)


class DowntimeCreate(BaseModel):
    host_id: int
    service_id: Optional[int] = None
    author: str = Field(default="admin", min_length=1, max_length=80)
    reason: str = Field(..., min_length=1, max_length=500)
    duration_minutes: int = Field(default=60, ge=1, le=43200)
    start_time: Optional[str] = None


class NotificationChannelCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    channel_type: Literal["discord", "slack", "teams", "webhook", "email", "telegram"]
    enabled: bool = True
    config: dict[str, Any] = Field(default_factory=dict)
    notify_on_warning: bool = True
    notify_on_critical: bool = True
    notify_on_recovery: bool = True


class NotificationChannelUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=100)
    channel_type: Optional[Literal["discord", "slack", "teams", "webhook", "email", "telegram"]] = None
    enabled: Optional[bool] = None
    config: Optional[dict[str, Any]] = None
    notify_on_warning: Optional[bool] = None
    notify_on_critical: Optional[bool] = None
    notify_on_recovery: Optional[bool] = None


class SnmpQueryRequest(BaseModel):
    host: str = Field(..., min_length=1, max_length=255)
    port: int = Field(default=161, ge=1, le=65535)
    community: str = Field(default="public", max_length=100)
    version: Literal["1", "2c"] = "2c"
    oid: str = Field(default="1.3.6.1.2.1.1.1.0", min_length=3, max_length=200)
    mode: Literal["get", "walk"] = "get"
    max_rows: int = Field(default=25, ge=1, le=100)
    timeout: float = Field(default=2.5, ge=0.5, le=10.0)
    simulated: bool = False
