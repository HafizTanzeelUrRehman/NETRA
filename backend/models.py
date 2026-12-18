# These classes describe the records NETRA saves in its database.
from datetime import datetime
from sqlalchemy import (
    Column,
    Integer,
    BigInteger,
    String,
    Boolean,
    Float,
    DateTime,
    Text,
    ForeignKey,
    UniqueConstraint,
)
from sqlalchemy.orm import relationship
from backend.database import Base


# Stores one monitored device with its address and SNMP settings.
class Device(Base):
    __tablename__ = "devices"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    name = Column(String(100), nullable=False, index=True)
    ip_address = Column(String(45), unique=True, index=True, nullable=False)
    device_type = Column(String(50), nullable=False, index=True)  # Device categories include routers switches servers computers and other.
    location = Column(String(200), nullable=True)
    description = Column(Text, nullable=True)
    monitoring_enabled = Column(Boolean, default=True, nullable=False)
    project_id = Column(Integer, ForeignKey("network_projects.id", ondelete="SET NULL"), nullable=True, index=True)

    # Cached ICMP monitoring status fields
    status = Column(String(20), default="UNKNOWN", nullable=False)  # Possible states are online unreachable or unknown.
    last_latency_ms = Column(Float, nullable=True)
    last_checked_at = Column(DateTime, nullable=True)

    # SNMP Configuration & Cached Resource Metrics (Phase 3)
    snmp_enabled = Column(Boolean, default=True, nullable=False)
    snmp_version = Column(String(10), default="v2c", nullable=False)  # v2c or v3
    snmp_port = Column(Integer, default=161, nullable=False)
    snmp_community = Column(String(100), default="public", nullable=False)
    snmp_v3_user = Column(String(100), nullable=True)
    snmp_v3_auth_key = Column(String(100), nullable=True)
    snmp_v3_priv_key = Column(String(100), nullable=True)
    snmp_v3_auth_proto = Column(String(20), default="SHA", nullable=False)  # MD5 or SHA
    snmp_v3_priv_proto = Column(String(20), default="AES", nullable=False)  # DES or AES

    # Cached SNMP Status and Metrics
    sys_name = Column(String(100), nullable=True)
    sys_descr = Column(Text, nullable=True)
    sys_uptime = Column(BigInteger, nullable=True)  # Uptime in seconds
    cpu_utilization = Column(Float, nullable=True)  # Percentage runs from 0 to 100 or stays empty when unsupported.
    memory_utilization = Column(Float, nullable=True)  # Percentage runs from 0 to 100 or stays empty when unsupported.
    last_snmp_polled_at = Column(DateTime, nullable=True)

    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)

    # Relationships
    logs = relationship(
        "MonitoringLog",
        back_populates="device",
        cascade="all, delete-orphan",
        order_by="desc(MonitoringLog.checked_at)"
    )
    interfaces = relationship(
        "DeviceInterface",
        back_populates="device",
        cascade="all, delete-orphan",
        order_by="DeviceInterface.if_index"
    )
    resource_metrics = relationship(
        "DeviceResourceMetric",
        back_populates="device",
        cascade="all, delete-orphan",
        order_by="desc(DeviceResourceMetric.collected_at)"
    )
    outgoing_connections = relationship(
        "TopologyConnection",
        foreign_keys="[TopologyConnection.source_device_id]",
        back_populates="source_device",
        cascade="all, delete-orphan"
    )
    incoming_connections = relationship(
        "TopologyConnection",
        foreign_keys="[TopologyConnection.target_device_id]",
        back_populates="target_device",
        cascade="all, delete-orphan"
    )
    alerts = relationship(
        "Alert",
        back_populates="device",
        cascade="all, delete-orphan",
        order_by="desc(Alert.created_at)"
    )
    project = relationship("NetworkProject", back_populates="devices")
    ssh_backup = relationship("DeviceSshBackup", back_populates="device", uselist=False, cascade="all, delete-orphan")


# Stores one ping result for the device history.
class MonitoringLog(Base):
    __tablename__ = "monitoring_logs"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    device_id = Column(Integer, ForeignKey("devices.id", ondelete="CASCADE"), nullable=False, index=True)
    status = Column(String(20), nullable=False)  # Possible states are online unreachable or unknown.
    latency_ms = Column(Float, nullable=True)
    checked_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)
    details = Column(String(255), nullable=True)

    device = relationship("Device", back_populates="logs")


class DeviceInterface(Base):
    """Network interfaces discovered via SNMP ifTable / ifXTable (Phase 3)."""
    __tablename__ = "device_interfaces"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    device_id = Column(Integer, ForeignKey("devices.id", ondelete="CASCADE"), nullable=False, index=True)
    if_index = Column(Integer, nullable=False, index=True)
    name = Column(String(100), nullable=False)  # Examples include eth0 and GigabitEthernet0/1.
    description = Column(String(255), nullable=True)
    if_type = Column(String(50), nullable=True)  # Examples include ethernetCsmacd and softwareLoopback.
    speed_bps = Column(BigInteger, nullable=True)  # Bandwidth capacity in bps
    admin_status = Column(String(20), default="UP", nullable=False)  # Possible states are up down or testing.
    oper_status = Column(String(20), default="UNKNOWN", nullable=False)  # Possible states are up down testing or unknown.

    # Counter baselines for bandwidth derivation
    last_in_octets = Column(BigInteger, nullable=True)
    last_out_octets = Column(BigInteger, nullable=True)
    last_counter_time = Column(DateTime, nullable=True)

    # Calculated bandwidth rates
    in_bandwidth_bps = Column(Float, default=0.0, nullable=False)
    out_bandwidth_bps = Column(Float, default=0.0, nullable=False)

    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)

    device = relationship("Device", back_populates="interfaces")
    metric_logs = relationship(
        "InterfaceMetricLog",
        back_populates="interface",
        cascade="all, delete-orphan",
        order_by="desc(InterfaceMetricLog.collected_at)"
    )


class DeviceResourceMetric(Base):
    """Historical record of CPU, Memory, and Uptime metrics (Phase 3)."""
    __tablename__ = "device_resource_metrics"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    device_id = Column(Integer, ForeignKey("devices.id", ondelete="CASCADE"), nullable=False, index=True)
    cpu_percent = Column(Float, nullable=True)  # None if unsupported
    memory_percent = Column(Float, nullable=True)  # None if unsupported
    memory_used_bytes = Column(BigInteger, nullable=True)
    memory_total_bytes = Column(BigInteger, nullable=True)
    uptime_seconds = Column(BigInteger, nullable=True)
    system_name = Column(String(100), nullable=True)
    system_description = Column(Text, nullable=True)

    status = Column(String(20), default="SUCCESS", nullable=False)  # Results can be success timeout unsupported or an auth error.
    error_message = Column(String(255), nullable=True)
    collected_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)

    device = relationship("Device", back_populates="resource_metrics")


class InterfaceMetricLog(Base):
    """Historical interface throughput counter & calculated bandwidth log (Phase 3)."""
    __tablename__ = "interface_metric_logs"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    interface_id = Column(Integer, ForeignKey("device_interfaces.id", ondelete="CASCADE"), nullable=False, index=True)
    device_id = Column(Integer, ForeignKey("devices.id", ondelete="CASCADE"), nullable=False, index=True)

    in_octets = Column(BigInteger, nullable=True)
    out_octets = Column(BigInteger, nullable=True)
    in_bandwidth_bps = Column(Float, default=0.0, nullable=False)
    out_bandwidth_bps = Column(Float, default=0.0, nullable=False)
    collected_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)

    interface = relationship("DeviceInterface", back_populates="metric_logs")


class TopologyConnection(Base):
    """Network link between two registered devices (Phase 4)."""
    __tablename__ = "topology_connections"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    source_device_id = Column(Integer, ForeignKey("devices.id", ondelete="CASCADE"), nullable=False, index=True)
    target_device_id = Column(Integer, ForeignKey("devices.id", ondelete="CASCADE"), nullable=False, index=True)

    local_interface = Column(String(100), nullable=True)
    remote_interface = Column(String(100), nullable=True)
    cable_type = Column(String(40), default="AUTO", nullable=False)
    discovery_source = Column(String(20), default="MANUAL", nullable=False)  # Discovery sources include LLDP CDP and manual entry.
    link_weight = Column(Float, default=1.0, nullable=False)
    status = Column(String(20), default="ACTIVE", nullable=False)  # Connection states include active stale and down.

    last_detected_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    source_device = relationship("Device", foreign_keys=[source_device_id], back_populates="outgoing_connections")
    target_device = relationship("Device", foreign_keys=[target_device_id], back_populates="incoming_connections")


class TopologyChangeLog(Base):
    """Audit log of topology graph mutations & neighbor shifts (Phase 4)."""
    __tablename__ = "topology_change_logs"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    change_type = Column(String(50), nullable=False)  # Events include device changes and connection changes.
    description = Column(String(255), nullable=False)
    source_device_id = Column(Integer, nullable=True)
    target_device_id = Column(Integer, nullable=True)
    detected_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)


class Alert(Base):
    """Centralized Fault & Anomaly Alert Record (Phase 5)."""
    __tablename__ = "alerts"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    device_id = Column(Integer, ForeignKey("devices.id", ondelete="CASCADE"), nullable=True, index=True)
    alert_type = Column(String(50), nullable=False, index=True)  # Alerts cover device status latency loss resources topology and bandwidth.
    severity = Column(String(20), nullable=False, index=True)    # Alert levels are critical warning and info.
    title = Column(String(150), nullable=False)
    description = Column(Text, nullable=False)
    state = Column(String(20), default="ACTIVE", nullable=False, index=True)  # Alert states are active acknowledged or resolved.

    # Anomaly & Prediction Telemetry
    is_anomaly = Column(Boolean, default=False, nullable=False)
    confidence = Column(Float, nullable=True)        # 0.0 to 1.0 confidence score
    evidence = Column(Text, nullable=True)            # Statistical or threshold evidence
    metric_value = Column(Float, nullable=True)
    threshold_value = Column(Float, nullable=True)
    recurrence_count = Column(Integer, default=1, nullable=False)
    silenced_until = Column(DateTime, nullable=True, index=True)
    silenced_by = Column(String(100), nullable=True)
    silenced_reason = Column(String(255), nullable=True)

    acknowledged_by = Column(String(100), nullable=True)
    acknowledged_at = Column(DateTime, nullable=True)
    resolved_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)

    device = relationship("Device", back_populates="alerts")
    deliveries = relationship("AlertDelivery", back_populates="alert", cascade="all, delete-orphan")


class AlertDelivery(Base):
    """Durable email/webhook delivery queue for newly-created alerts."""
    __tablename__ = "alert_deliveries"

    id = Column(Integer, primary_key=True, autoincrement=True)
    alert_id = Column(Integer, ForeignKey("alerts.id", ondelete="CASCADE"), nullable=False, index=True)
    channel = Column(String(20), nullable=False, index=True)
    target = Column(String(500), nullable=False)
    state = Column(String(20), default="PENDING", nullable=False, index=True)
    attempts = Column(Integer, default=0, nullable=False)
    last_error = Column(Text, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)

    alert = relationship("Alert", back_populates="deliveries")


class AlertDeliverySettings(Base):
    """Singleton app-managed delivery configuration; secret values are encrypted."""
    __tablename__ = "alert_delivery_settings"

    id = Column(Integer, primary_key=True, default=1)
    webhook_url = Column(String(1000), nullable=True)
    webhook_token_encrypted = Column(Text, nullable=True)
    smtp_host = Column(String(255), nullable=True)
    smtp_port = Column(Integer, default=587, nullable=False)
    smtp_username = Column(String(255), nullable=True)
    smtp_password_encrypted = Column(Text, nullable=True)
    smtp_from = Column(String(255), nullable=True)
    email_to = Column(String(255), nullable=True)
    smtp_starttls = Column(Boolean, default=True, nullable=False)
    smtp_ssl = Column(Boolean, default=False, nullable=False)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)


class DeviceSshBackup(Base):
    """Read-only SSH backup settings for one device; credentials are encrypted."""
    __tablename__ = "device_ssh_backups"

    id = Column(Integer, primary_key=True, autoincrement=True)
    device_id = Column(Integer, ForeignKey("devices.id", ondelete="CASCADE"), unique=True, nullable=False, index=True)
    username = Column(String(120), nullable=False)
    password_encrypted = Column(Text, nullable=False)
    port = Column(Integer, default=22, nullable=False)
    host_key_fingerprint = Column(String(100), nullable=True)
    interval_minutes = Column(Integer, default=1440, nullable=False)
    enabled = Column(Boolean, default=False, nullable=False)
    next_run_at = Column(DateTime, nullable=True, index=True)
    last_run_at = Column(DateTime, nullable=True)
    last_status = Column(String(20), nullable=True)
    last_error = Column(String(500), nullable=True)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)

    device = relationship("Device", back_populates="ssh_backup")


class TelemetryEvent(Base):
    """Normalized syslog and SNMP trap events received from network devices."""
    __tablename__ = "telemetry_events"

    id = Column(Integer, primary_key=True, autoincrement=True)
    source_ip = Column(String(45), nullable=False, index=True)
    device_id = Column(Integer, ForeignKey("devices.id", ondelete="SET NULL"), nullable=True, index=True)
    source = Column(String(20), nullable=False, index=True)  # SYSLOG or SNMP_TRAP
    severity = Column(String(20), nullable=False, default="INFO", index=True)
    facility = Column(Integer, nullable=True)
    message = Column(Text, nullable=False)
    event_data = Column(Text, nullable=True)
    received_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)

    device = relationship("Device")


class FlowRecord(Base):
    """Normalized NetFlow v5 flow export record."""
    __tablename__ = "flow_records"

    id = Column(Integer, primary_key=True, autoincrement=True)
    exporter_ip = Column(String(45), nullable=False, index=True)
    source_device_id = Column(Integer, ForeignKey("devices.id", ondelete="SET NULL"), nullable=True, index=True)
    src_ip = Column(String(45), nullable=False, index=True)
    dst_ip = Column(String(45), nullable=False, index=True)
    src_port = Column(Integer, nullable=False)
    dst_port = Column(Integer, nullable=False)
    protocol = Column(Integer, nullable=False)
    packets = Column(BigInteger, nullable=False)
    bytes = Column(BigInteger, nullable=False)
    input_interface = Column(Integer, nullable=True)
    output_interface = Column(Integer, nullable=True)
    started_at = Column(DateTime, nullable=True)
    ended_at = Column(DateTime, nullable=True)
    received_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)

    source_device = relationship("Device")


class DeviceConfigSnapshot(Base):
    """Versioned, read-only device configuration snapshots and restore candidates."""
    __tablename__ = "device_config_snapshots"
    __table_args__ = (UniqueConstraint("device_id", "version", name="uq_config_snapshot_version"),)

    id = Column(Integer, primary_key=True, autoincrement=True)
    device_id = Column(Integer, ForeignKey("devices.id", ondelete="CASCADE"), nullable=False, index=True)
    version = Column(Integer, nullable=False)
    label = Column(String(120), nullable=True)
    source = Column(String(20), nullable=False, default="PASTED")
    config_text = Column(Text, nullable=False)
    sha256 = Column(String(64), nullable=False, index=True)
    is_last_known_good = Column(Boolean, default=False, nullable=False, index=True)
    created_by = Column(String(100), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)

    device = relationship("Device")


class User(Base):
    """Administrator and Viewer Accounts with Role-Based Access Control (Phase 6)."""
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    username = Column(String(50), unique=True, index=True, nullable=False)
    hashed_password = Column(String(255), nullable=False)
    salt = Column(String(64), nullable=False)
    full_name = Column(String(100), nullable=True)
    email = Column(String(100), nullable=True)
    role = Column(String(20), default="viewer", nullable=False)  # admin or viewer
    is_active = Column(Boolean, default=True, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    last_login_at = Column(DateTime, nullable=True)


class NetworkProject(Base):
    """Named NETRA workspace; snapshots preserve independent canvas versions."""
    __tablename__ = "network_projects"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    name = Column(String(120), nullable=False, index=True)
    description = Column(Text, nullable=True)
    gns3_project_id = Column(String(64), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)

    snapshots = relationship("NetworkProjectSnapshot", back_populates="project", cascade="all, delete-orphan", order_by="desc(NetworkProjectSnapshot.version)")
    devices = relationship("Device", back_populates="project")


# Stores an earlier canvas version that can be restored.
class NetworkProjectSnapshot(Base):
    __tablename__ = "network_project_snapshots"
    __table_args__ = (UniqueConstraint("project_id", "version", name="uq_project_snapshot_version"),)

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    project_id = Column(Integer, ForeignKey("network_projects.id", ondelete="CASCADE"), nullable=False, index=True)
    version = Column(Integer, nullable=False)
    label = Column(String(120), nullable=True)
    canvas_json = Column(Text, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    project = relationship("NetworkProject", back_populates="snapshots")


# Stores one VLAN entry used by the IPAM plan.
class Vlan(Base):
    __tablename__ = "vlans"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    vlan_id = Column(Integer, unique=True, nullable=False, index=True)
    name = Column(String(80), nullable=False)
    description = Column(String(255), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    subnets = relationship("IpSubnet", back_populates="vlan")
    port_configs = relationship("SwitchPortConfig", back_populates="access_vlan", foreign_keys="SwitchPortConfig.access_vlan_id")


# Stores a network range and its gateway settings.
class IpSubnet(Base):
    __tablename__ = "ip_subnets"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    name = Column(String(100), nullable=False)
    cidr = Column(String(43), unique=True, nullable=False, index=True)
    gateway = Column(String(45), nullable=True)
    vlan_id = Column(Integer, ForeignKey("vlans.id", ondelete="SET NULL"), nullable=True, index=True)
    dhcp_enabled = Column(Boolean, default=False, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    vlan = relationship("Vlan", back_populates="subnets")
    leases = relationship("IpAddressLease", back_populates="subnet", cascade="all, delete-orphan")


# Stores an address reserved for a device or a person.
class IpAddressLease(Base):
    __tablename__ = "ip_address_leases"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    subnet_id = Column(Integer, ForeignKey("ip_subnets.id", ondelete="CASCADE"), nullable=False, index=True)
    address = Column(String(45), unique=True, nullable=False, index=True)
    hostname = Column(String(100), nullable=True)
    mac_address = Column(String(17), nullable=True)
    device_id = Column(Integer, ForeignKey("devices.id", ondelete="SET NULL"), nullable=True, index=True)
    assignment_type = Column(String(10), default="STATIC", nullable=False)  # STATIC or DHCP
    state = Column(String(12), default="RESERVED", nullable=False)  # RESERVED or LEASED
    expires_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    subnet = relationship("IpSubnet", back_populates="leases")
    device = relationship("Device")


class SwitchPortConfig(Base):
    """NETRA-side VLAN intent; does not push configuration to a live switch."""
    __tablename__ = "switch_port_configs"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    device_id = Column(Integer, ForeignKey("devices.id", ondelete="CASCADE"), nullable=False, index=True)
    interface_name = Column(String(100), nullable=False)
    mode = Column(String(10), default="ACCESS", nullable=False)
    access_vlan_id = Column(Integer, ForeignKey("vlans.id", ondelete="SET NULL"), nullable=True)
    native_vlan_id = Column(Integer, ForeignKey("vlans.id", ondelete="SET NULL"), nullable=True)
    allowed_vlans_json = Column(Text, default="[]", nullable=False)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)

    device = relationship("Device")
    access_vlan = relationship("Vlan", back_populates="port_configs", foreign_keys=[access_vlan_id])
    native_vlan = relationship("Vlan", foreign_keys=[native_vlan_id])

