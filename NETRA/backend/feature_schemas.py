# These models check project and IPAM values before storage.
import ipaddress
from datetime import datetime
from typing import Any, Optional

from pydantic import BaseModel, Field, field_validator


# Checks the project name and canvas before saving a new workspace.
class ProjectCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: Optional[str] = Field(None, max_length=1000)
    canvas: dict[str, Any]
    device_ids: list[int] = Field(default_factory=list, max_length=5000)

    # Cleans name before validation runs.
    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Project name cannot be blank.")
        return value


# Checks the new display name before the project is renamed.
class ProjectRename(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: Optional[str] = Field(None, max_length=1000)

    # Cleans name before validation runs.
    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Project name cannot be blank.")
        return value


# Checks the label and canvas for a saved project version.
class ProjectSnapshotCreate(BaseModel):
    label: Optional[str] = Field(None, max_length=120)
    canvas: dict[str, Any]
    device_ids: list[int] = Field(default_factory=list, max_length=5000)


# Lists which inventory devices should belong to the project.
class ProjectDeviceBinding(BaseModel):
    device_ids: list[int] = Field(default_factory=list, max_length=5000)


# Checks the VLAN number and label before saving a VLAN.
class VlanCreate(BaseModel):
    vlan_id: int = Field(ge=1, le=4094)
    name: str = Field(min_length=1, max_length=80)
    description: Optional[str] = Field(None, max_length=255)

    # Cleans name before validation runs.
    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("VLAN name cannot be blank.")
        return value.strip()


# Checks CIDR gateway and VLAN values for a new subnet.
class SubnetCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    cidr: str
    gateway: Optional[str] = None
    vlan_id: Optional[int] = None
    dhcp_enabled: bool = False

    # Yahan subnet value ko save karne se pehle check karte hain.
    @field_validator("cidr")
    @classmethod
    def validate_cidr(cls, value: str) -> str:
        try:
            network = ipaddress.ip_network(value.strip(), strict=True)
        except ValueError as exc:
            raise ValueError("Enter a valid network address with prefix, for example 192.168.10.0/24.") from exc
        if network.version != 4:
            raise ValueError("Only IPv4 subnets are supported.")
        if network.prefixlen < 16 or network.prefixlen > 30:
            raise ValueError("Address planning supports IPv4 host subnets from /16 through /30.")
        return str(network)

    # Cleans name before validation runs.
    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Subnet name cannot be blank.")
        return value.strip()

    # Checks gateway before it can be saved.
    @field_validator("gateway")
    @classmethod
    def validate_gateway(cls, value: Optional[str]) -> Optional[str]:
        if value is None or not value.strip():
            return None
        try:
            return str(ipaddress.IPv4Address(value.strip()))
        except ValueError as exc:
            raise ValueError("Gateway must be a valid IPv4 address.") from exc


# Checks the address and owner for an IP reservation.
class LeaseCreate(BaseModel):
    address: Optional[str] = None
    hostname: Optional[str] = Field(None, max_length=100)
    mac_address: Optional[str] = Field(None, max_length=17)
    device_id: Optional[int] = None
    assignment_type: str = "STATIC"
    state: str = "RESERVED"
    expires_at: Optional[datetime] = None

    # Checks address before it can be saved.
    @field_validator("address")
    @classmethod
    def validate_address(cls, value: Optional[str]) -> Optional[str]:
        if value is None or not value.strip():
            return None
        try:
            return str(ipaddress.IPv4Address(value.strip()))
        except ValueError as exc:
            raise ValueError("Address must be a valid IPv4 address.") from exc

    # Checks assignment type before it can be saved.
    @field_validator("assignment_type")
    @classmethod
    def validate_assignment_type(cls, value: str) -> str:
        value = value.strip().upper()
        if value not in {"STATIC", "DHCP"}:
            raise ValueError("Assignment type must be STATIC or DHCP.")
        return value

    # Checks state before it can be saved.
    @field_validator("state")
    @classmethod
    def validate_state(cls, value: str) -> str:
        value = value.strip().upper()
        if value not in {"RESERVED", "LEASED"}:
            raise ValueError("Address state must be RESERVED or LEASED.")
        return value


# Checks the VLAN mode and interface for a switch port.
class PortVlanConfig(BaseModel):
    device_id: int
    interface_name: str = Field(min_length=1, max_length=100)
    mode: str = "ACCESS"
    access_vlan_id: Optional[int] = None
    native_vlan_id: Optional[int] = None
    allowed_vlan_ids: list[int] = Field(default_factory=list, max_length=256)

    # Checks mode before it can be saved.
    @field_validator("mode")
    @classmethod
    def validate_mode(cls, value: str) -> str:
        value = value.strip().upper()
        if value not in {"ACCESS", "TRUNK"}:
            raise ValueError("Port mode must be ACCESS or TRUNK.")
        return value

    # Cleans interface before validation runs.
    @field_validator("interface_name")
    @classmethod
    def clean_interface(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Interface name cannot be blank.")
        return value


# Checks how long an alert should stay silenced and why.
class AlertSilenceCreate(BaseModel):
    duration_minutes: int = Field(ge=1, le=10080)
    reason: Optional[str] = Field(None, max_length=255)


# Checks webhook and email settings before they are saved.
class AlertDeliverySettingsUpdate(BaseModel):
    webhook_url: Optional[str] = Field(None, max_length=1000)
    webhook_token: Optional[str] = Field(None, max_length=2000)
    smtp_host: Optional[str] = Field(None, max_length=255)
    smtp_port: Optional[int] = Field(None, ge=1, le=65535)
    smtp_username: Optional[str] = Field(None, max_length=255)
    smtp_password: Optional[str] = Field(None, max_length=2000)
    smtp_from: Optional[str] = Field(None, max_length=255)
    email_to: Optional[str] = Field(None, max_length=255)
    smtp_starttls: Optional[bool] = None
    smtp_ssl: Optional[bool] = None

    # Checks webhook url before it can be saved.
    @field_validator('webhook_url')
    @classmethod
    def validate_webhook_url(cls, value: Optional[str]) -> Optional[str]:
        if value is None or not value.strip():
            return None
        from urllib.parse import urlparse
        parsed = urlparse(value.strip())
        if parsed.scheme not in {'http', 'https'} or not parsed.hostname or parsed.username or parsed.password:
            raise ValueError('Webhook URL must be an HTTP(S) URL without embedded credentials.')
        return value.strip()


# Selects the channel that should receive a test message.
class AlertDeliveryTest(BaseModel):
    channel: str

    # Checks channel before it can be saved.
    @field_validator('channel')
    @classmethod
    def validate_channel(cls, value: str) -> str:
        channel = value.strip().upper()
        if channel not in {'WEBHOOK', 'EMAIL'}:
            raise ValueError('Channel must be WEBHOOK or EMAIL.')
        return channel


# Checks the config text and label before saving a device version.
class DeviceConfigSnapshotCreate(BaseModel):
    label: Optional[str] = Field(None, max_length=120)
    config_text: str = Field(min_length=1, max_length=2_000_000)
    source: str = "PASTED"

    # Checks config before it can be saved.
    @field_validator("config_text")
    @classmethod
    def validate_config(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Configuration content cannot be blank.")
        if "\x00" in value:
            raise ValueError("Configuration content must be text, not a binary file.")
        if len(value.encode("utf-8")) > 2_000_000:
            raise ValueError("Configuration text must be 2 MB or smaller.")
        return value

    # Checks source before it can be saved.
    @field_validator("source")
    @classmethod
    def validate_source(cls, value: str) -> str:
        value = value.strip().upper()
        if value not in {"PASTED", "UPLOAD", "SSH"}:
            raise ValueError("Snapshot source must be PASTED, UPLOAD, or SSH.")
        return value


# Checks SSH access and backup schedule values for a device.
class DeviceSshBackupSettingsUpdate(BaseModel):
    username: str = Field(min_length=1, max_length=120)
    password: Optional[str] = Field(None, max_length=2000)
    port: int = Field(22, ge=1, le=65535)
    host_key_fingerprint: Optional[str] = Field(None, max_length=100)
    interval_minutes: int = Field(1440, ge=15, le=10080)
    enabled: bool = False

    # Cleans username before validation runs.
    @field_validator('username')
    @classmethod
    def clean_username(cls, value: str) -> str:
        return value.strip()

    # Cleans fingerprint before validation runs.
    @field_validator('host_key_fingerprint')
    @classmethod
    def clean_fingerprint(cls, value: Optional[str]) -> Optional[str]:
        if value is None or not value.strip():
            return None
        value = value.strip()
        if not value.startswith('SHA256:') or len(value) < 20:
            raise ValueError('Use the SHA256 fingerprint returned by the SSH test.')
        return value
