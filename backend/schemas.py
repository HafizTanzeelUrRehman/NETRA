import ipaddress
from datetime import datetime, timezone
# These models validate the fields accepted and returned by the API.
from typing import Optional, List, Dict, Any
from pydantic import BaseModel, Field, field_validator, ConfigDict, computed_field


ALLOWED_DEVICE_TYPES = ["Router", "Switch", "Server", "Computer", "Other"]
ALLOWED_SNMP_VERSIONS = ["v2c", "v3"]
ALLOWED_AUTH_PROTOS = ["MD5", "SHA", "SHA224", "SHA256", "SHA384", "SHA512"]
ALLOWED_PRIV_PROTOS = ["DES", "AES", "AES192", "AES256"]
ALLOWED_DISCOVERY_SOURCES = ["LLDP", "CDP", "MANUAL"]
ALLOWED_CABLE_TYPES = [
    "AUTO", "COPPER_STRAIGHT_THROUGH", "COPPER_CROSSOVER", "FIBER",
    "SERIAL_DCE", "SERIAL_DTE", "COAXIAL", "PHONE", "CONSOLE",
]


# Defines shared fields used by Device models.
class DeviceBase(BaseModel):
    name: str = Field(..., min_length=1, max_length=100, description="Name of the device")
    ip_address: str = Field(..., description="Valid IPv4 address")
    device_type: str = Field(..., description="Device category (Router, Switch, Server, Computer, Other)")
    location: Optional[str] = Field(None, max_length=200, description="Physical/logical location")
    description: Optional[str] = Field(None, max_length=1000, description="Optional notes or details")
    monitoring_enabled: bool = Field(True, description="Whether automated ICMP monitoring is enabled")
    project_id: Optional[int] = Field(None, ge=1, description="NETRA project owning this device")

    # Phase 3 SNMP Configuration
    snmp_enabled: bool = Field(True, description="Whether SNMP polling is enabled")
    snmp_version: str = Field("v2c", description="SNMP version ('v2c' or 'v3')")
    snmp_port: int = Field(161, ge=1, le=65535, description="SNMP UDP port (default 161)")
    snmp_community: Optional[str] = Field("public", max_length=100, description="SNMPv2c community string")
    snmp_v3_user: Optional[str] = Field(None, max_length=100, description="SNMPv3 security name / user")
    snmp_v3_auth_key: Optional[str] = Field(None, max_length=100, description="SNMPv3 authentication key")
    snmp_v3_priv_key: Optional[str] = Field(None, max_length=100, description="SNMPv3 privacy / encryption key")
    snmp_v3_auth_proto: str = Field("SHA", description="SNMPv3 auth protocol (MD5, SHA)")
    snmp_v3_priv_proto: str = Field("AES", description="SNMPv3 privacy protocol (DES, AES)")

    # Checks ipv4 before it can be saved.
    @field_validator("ip_address")
    @classmethod
    def validate_ipv4(cls, v: str) -> str:
        v = v.strip()
        try:
            ip = ipaddress.IPv4Address(v)
            return str(ip)
        except ValueError:
            raise ValueError(f"'{v}' is not a valid IPv4 address. Must be in dotted-quad notation (e.g. 192.168.1.1).")

    # Checks name before it can be saved.
    @field_validator("name")
    @classmethod
    def validate_name(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Device name cannot be blank.")
        return v

    # Checks device type before it can be saved.
    @field_validator("device_type")
    @classmethod
    def validate_device_type(cls, v: str) -> str:
        for allowed in ALLOWED_DEVICE_TYPES:
            if allowed.lower() == v.strip().lower():
                return allowed
        raise ValueError(
            f"Invalid device type '{v}'. Allowed types are: {', '.join(ALLOWED_DEVICE_TYPES)}"
        )

    # Checks SNMP version before it can be saved.
    @field_validator("snmp_version")
    @classmethod
    def validate_snmp_version(cls, v: str) -> str:
        v_clean = v.strip().lower()
        if v_clean not in ALLOWED_SNMP_VERSIONS:
            raise ValueError(f"Invalid SNMP version '{v}'. Allowed versions: {', '.join(ALLOWED_SNMP_VERSIONS)}")
        return v_clean


# Checks the fields needed to create Device.
class DeviceCreate(DeviceBase):
    pass


# Checks the fields allowed when changing Device.
class DeviceUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=100)
    ip_address: Optional[str] = Field(None)
    device_type: Optional[str] = Field(None)
    location: Optional[str] = Field(None, max_length=200)
    description: Optional[str] = Field(None, max_length=1000)
    monitoring_enabled: Optional[bool] = None
    project_id: Optional[int] = Field(None, ge=1)

    # SNMP updates
    snmp_enabled: Optional[bool] = None
    snmp_version: Optional[str] = None
    snmp_port: Optional[int] = Field(None, ge=1, le=65535)
    snmp_community: Optional[str] = Field(None, max_length=100)
    snmp_v3_user: Optional[str] = Field(None, max_length=100)
    snmp_v3_auth_key: Optional[str] = Field(None, max_length=100)
    snmp_v3_priv_key: Optional[str] = Field(None, max_length=100)
    snmp_v3_auth_proto: Optional[str] = None
    snmp_v3_priv_proto: Optional[str] = None

    # Checks ipv4 before it can be saved.
    @field_validator("ip_address")
    @classmethod
    def validate_ipv4(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        v = v.strip()
        try:
            ip = ipaddress.IPv4Address(v)
            return str(ip)
        except ValueError:
            raise ValueError(f"'{v}' is not a valid IPv4 address.")

    # Checks name before it can be saved.
    @field_validator("name")
    @classmethod
    def validate_name(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        v = v.strip()
        if not v:
            raise ValueError("Device name cannot be blank.")
        return v

    # Checks device type before it can be saved.
    @field_validator("device_type")
    @classmethod
    def validate_device_type(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        for allowed in ALLOWED_DEVICE_TYPES:
            if allowed.lower() == v.strip().lower():
                return allowed
        raise ValueError(
            f"Invalid device type '{v}'. Allowed types are: {', '.join(ALLOWED_DEVICE_TYPES)}"
        )

    # Checks SNMP version before it can be saved.
    @field_validator("snmp_version")
    @classmethod
    def validate_snmp_version(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        v_clean = v.strip().lower()
        if v_clean not in ALLOWED_SNMP_VERSIONS:
            raise ValueError(f"Invalid SNMP version '{v}'. Allowed versions: {', '.join(ALLOWED_SNMP_VERSIONS)}")
        return v_clean


# Defines the fields returned for Device.
class DeviceResponse(DeviceBase):
    id: int
    status: str
    last_latency_ms: Optional[float] = None
    last_checked_at: Optional[datetime] = None

    # Cached SNMP details & metrics
    sys_name: Optional[str] = None
    sys_descr: Optional[str] = None
    sys_uptime: Optional[int] = None
    cpu_utilization: Optional[float] = None
    memory_utilization: Optional[float] = None
    last_snmp_polled_at: Optional[datetime] = None

    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


# Defines the fields returned for MonitoringLog.
class MonitoringLogResponse(BaseModel):
    id: int
    device_id: int
    status: str
    latency_ms: Optional[float] = None
    checked_at: datetime
    details: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


# Defines the fields returned for DeviceStats.
class DeviceStatsResponse(BaseModel):
    total_devices: int
    monitoring_enabled_count: int
    monitoring_disabled_count: int
    snmp_monitored_count: int
    by_type: Dict[str, int]
    by_status: Dict[str, int]  # Possible states are online unreachable or unknown.


# ==========================================
# Phase 3: SNMP & Resource Schemas
# ==========================================

# Defines the fields returned for DeviceInterface.
class DeviceInterfaceResponse(BaseModel):
    id: int
    device_id: int
    if_index: int
    name: str
    description: Optional[str] = None
    if_type: Optional[str] = None
    speed_bps: Optional[int] = None
    admin_status: str
    oper_status: str
    in_bandwidth_bps: float
    out_bandwidth_bps: float
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


# Defines the fields returned for DeviceResourceMetric.
class DeviceResourceMetricResponse(BaseModel):
    id: int
    device_id: int
    cpu_percent: Optional[float] = None
    memory_percent: Optional[float] = None
    memory_used_bytes: Optional[int] = None
    memory_total_bytes: Optional[int] = None
    uptime_seconds: Optional[int] = None
    system_name: Optional[str] = None
    system_description: Optional[str] = None
    status: str
    error_message: Optional[str] = None
    collected_at: datetime

    model_config = ConfigDict(from_attributes=True)


# Defines the fields returned for InterfaceMetricLog.
class InterfaceMetricLogResponse(BaseModel):
    id: int
    interface_id: int
    device_id: int
    in_octets: Optional[int] = None
    out_octets: Optional[int] = None
    in_bandwidth_bps: float
    out_bandwidth_bps: float
    collected_at: datetime

    model_config = ConfigDict(from_attributes=True)


# Defines the fields returned for DeviceSnmpInfo.
class DeviceSnmpInfoResponse(BaseModel):
    device_id: int
    name: str
    ip_address: str
    snmp_enabled: bool
    snmp_version: str
    sys_name: Optional[str] = None
    sys_descr: Optional[str] = None
    sys_uptime_seconds: Optional[int] = None
    cpu_percent: Optional[float] = None
    memory_percent: Optional[float] = None
    is_cpu_supported: bool
    is_memory_supported: bool
    last_polled_at: Optional[datetime] = None
    status: str
    error_message: Optional[str] = None
    interfaces: List[DeviceInterfaceResponse] = []


# ==========================================
# Phase 4: Topology & Graph Schemas
# ==========================================

# Defines shared fields used by TopologyConnection models.
class TopologyConnectionBase(BaseModel):
    source_device_id: int = Field(..., description="Source device ID")
    target_device_id: int = Field(..., description="Target device ID")
    local_interface: Optional[str] = Field(None, max_length=100)
    remote_interface: Optional[str] = Field(None, max_length=100)
    cable_type: str = Field("AUTO", max_length=40)
    discovery_source: str = Field("MANUAL", description="LLDP, CDP, or MANUAL")
    link_weight: float = Field(1.0, ge=0.01, description="Link cost or weight")

    # Checks discovery source before it can be saved.
    @field_validator("discovery_source")
    @classmethod
    def validate_discovery_source(cls, v: str) -> str:
        for allowed in ALLOWED_DISCOVERY_SOURCES:
            if allowed.lower() == v.strip().lower():
                return allowed
        raise ValueError(f"Invalid discovery source '{v}'. Must be one of: {', '.join(ALLOWED_DISCOVERY_SOURCES)}")

    # Checks cable type before it can be saved.
    @field_validator("cable_type")
    @classmethod
    def validate_cable_type(cls, v: str) -> str:
        value = v.strip().upper()
        if value not in ALLOWED_CABLE_TYPES:
            raise ValueError(f"Invalid cable type '{v}'. Must be one of: {', '.join(ALLOWED_CABLE_TYPES)}")
        return value


# Checks the fields needed to create TopologyConnection.
class TopologyConnectionCreate(TopologyConnectionBase):
    pass


# Defines the fields returned for TopologyConnection.
class TopologyConnectionResponse(TopologyConnectionBase):
    id: int
    status: str
    source_device_name: Optional[str] = None
    target_device_name: Optional[str] = None
    last_detected_at: datetime
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


# Describes the fields and rules for TopologyNode data.
class TopologyNode(BaseModel):
    id: int
    name: str
    ip_address: str
    device_type: str
    status: str
    location: Optional[str] = None
    last_latency_ms: Optional[float] = None
    cpu_utilization: Optional[float] = None
    memory_utilization: Optional[float] = None
    degree: int = 0


# Describes the fields and rules for TopologyEdge data.
class TopologyEdge(BaseModel):
    id: int
    source: int
    target: int
    source_name: str
    target_name: str
    local_interface: Optional[str] = None
    remote_interface: Optional[str] = None
    cable_type: str = "AUTO"
    discovery_source: str
    weight: float = 1.0
    status: str = "ACTIVE"


# Defines the fields returned for TopologyGraph.
class TopologyGraphResponse(BaseModel):
    nodes: List[TopologyNode]
    edges: List[TopologyEdge]
    total_nodes: int
    total_edges: int
    discovered_at: datetime


# Defines the fields returned for TopologyChangeLog.
class TopologyChangeLogResponse(BaseModel):
    id: int
    change_type: str
    description: str
    source_device_id: Optional[int] = None
    target_device_id: Optional[int] = None
    detected_at: datetime

    model_config = ConfigDict(from_attributes=True)


# Defines the fields returned for GraphTraversal.
class GraphTraversalResponse(BaseModel):
    method: str  # BFS or DFS
    start_device_id: int
    visited_nodes: List[int]
    visited_node_names: List[str]
    traversal_edges: List[List[int]]
    layer_depths: Dict[int, int] = {}


# Defines the fields returned for ShortestPath.
class ShortestPathResponse(BaseModel):
    source_id: int
    target_id: int
    source_name: str
    target_name: str
    path: List[int]
    path_names: List[str]
    hop_count: int
    total_weight: float
    reachable: bool
    message: Optional[str] = None


# Defines the fields returned for ConnectedComponents.
class ConnectedComponentsResponse(BaseModel):
    total_components: int
    is_connected: bool
    components: List[List[int]]
    component_details: List[List[Dict[str, Any]]]


# Defines the fields returned for DegreeAnalysis.
class DegreeAnalysisResponse(BaseModel):
    degrees: Dict[int, int]
    degree_centrality: Dict[int, float]
    betweenness_centrality: Dict[int, float]
    hub_nodes: List[int]


# ============================================================================
# Phase 5: Alert Management & Fault/Anomaly Detection Schemas
# ============================================================================

# Defines shared fields used by Alert models.
class AlertBase(BaseModel):
    device_id: Optional[int] = None
    alert_type: str = Field(..., description="Alert category (DEVICE_DOWN, HIGH_LATENCY, PACKET_LOSS, HIGH_CPU, HIGH_MEMORY, INTERFACE_DOWN, TOPOLOGY_MUTATION, BANDWIDTH_SPIKE)")
    severity: str = Field(..., description="Severity level: CRITICAL, WARNING, INFO")
    title: str = Field(..., max_length=150)
    description: str
    state: str = Field("ACTIVE", description="ACTIVE, ACKNOWLEDGED, RESOLVED")
    is_anomaly: bool = False
    confidence: Optional[float] = None
    evidence: Optional[str] = None
    metric_value: Optional[float] = None
    threshold_value: Optional[float] = None


# Checks the fields needed to create Alert.
class AlertCreate(AlertBase):
    pass


# Checks the fields allowed when changing Alert.
class AlertUpdate(BaseModel):
    state: Optional[str] = None  # Alert states are active acknowledged or resolved.
    acknowledged_by: Optional[str] = None


# Defines the fields returned for Alert.
class AlertResponse(BaseModel):
    id: int
    device_id: Optional[int] = None
    device_name: Optional[str] = None
    alert_type: str
    severity: str
    title: str
    description: str
    state: str
    is_anomaly: bool
    confidence: Optional[float] = None
    evidence: Optional[str] = None
    metric_value: Optional[float] = None
    threshold_value: Optional[float] = None
    recurrence_count: int
    silenced_until: Optional[datetime] = None
    silenced_by: Optional[str] = None
    silenced_reason: Optional[str] = None
    acknowledged_by: Optional[str] = None
    acknowledged_at: Optional[datetime] = None
    resolved_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime

    # Returns true while the alert silence time has not expired.
    @computed_field
    @property
    def silence_active(self) -> bool:
        if self.silenced_until is None:
            return False
        until = self.silenced_until.replace(tzinfo=None)
        return until > datetime.now(timezone.utc).replace(tzinfo=None)

    model_config = ConfigDict(from_attributes=True)


# Describes the fields and rules for AlertStats data.
class AlertStats(BaseModel):
    total_alerts: int
    active_count: int
    acknowledged_count: int
    resolved_count: int
    critical_count: int
    warning_count: int
    info_count: int
    anomalies_count: int


# Describes one FaultAnomaly entry in a response.
class FaultAnomalyItem(BaseModel):
    device_id: Optional[int] = None
    device_name: Optional[str] = None
    issue_type: str
    severity: str
    title: str
    description: str
    is_anomaly: bool
    confidence: Optional[float] = None
    evidence: Optional[str] = None
    metric_value: Optional[float] = None
    threshold_value: Optional[float] = None


# Describes the fields and rules for FaultDetectionReport data.
class FaultDetectionReport(BaseModel):
    evaluated_at: datetime
    total_issues: int
    anomalies_count: int
    hard_faults_count: int
    issues: List[FaultAnomalyItem]


# ============================================================================
# Phase 5: Network Analytics Schemas
# ============================================================================

# Describes one AvailabilityTrend entry in a response.
class AvailabilityTrendItem(BaseModel):
    timestamp: str
    availability_percent: float
    total_checks: int
    online_checks: int


# Describes one LatencyTrend entry in a response.
class LatencyTrendItem(BaseModel):
    timestamp: str
    avg_latency_ms: float
    min_latency_ms: float
    max_latency_ms: float


# Describes one PacketLoss entry in a response.
class PacketLossItem(BaseModel):
    device_id: int
    device_name: str
    packet_loss_percent: float
    total_checks: int
    failed_checks: int


# Describes one BandwidthTrend entry in a response.
class BandwidthTrendItem(BaseModel):
    timestamp: str
    in_bandwidth_bps: float
    out_bandwidth_bps: float
    total_bandwidth_bps: float


# Describes one ResourceTrend entry in a response.
class ResourceTrendItem(BaseModel):
    timestamp: str
    avg_cpu_percent: Optional[float] = None
    avg_memory_percent: Optional[float] = None


# Describes the fields and rules for NetworkPerformanceSummary data.
class NetworkPerformanceSummary(BaseModel):
    overall_availability: float
    avg_latency_ms: Optional[float] = None
    total_devices: int
    online_devices: int
    unreachable_devices: int
    unknown_devices: int
    active_alerts_count: int
    critical_alerts_count: int
    top_latency_devices: List[Dict[str, Any]] = []
    top_bandwidth_interfaces: List[Dict[str, Any]] = []
    historical_comparison_24h: Dict[str, Any] = {}


# ============================================================================
# Phase 6: Authentication & User RBAC Schemas
# ============================================================================

# Defines shared fields used by User models.
class UserBase(BaseModel):
    username: str = Field(..., min_length=3, max_length=50)
    full_name: Optional[str] = Field(None, max_length=100)
    email: Optional[str] = Field(None, max_length=100)
    role: str = Field("viewer", description="Role: 'admin' or 'viewer'")


# Checks the fields needed to create User.
class UserCreate(UserBase):
    password: str = Field(..., min_length=6, max_length=100)


# Defines the fields returned for User.
class UserResponse(UserBase):
    id: int
    is_active: bool
    created_at: datetime
    last_login_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


# Describes the fields and rules for UserLogin data.
class UserLogin(BaseModel):
    username: str
    password: str


# Defines the fields returned for Token.
class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in_minutes: int
    user: UserResponse


# ============================================================================
# Phase 6: Reporting & Export Schemas
# ============================================================================

# Describes the fields and rules for ReportMetadata data.
class ReportMetadata(BaseModel):
    report_type: str
    title: str
    generated_at: datetime
    date_range: str
    total_records: int


# Defines the fields returned for Report.
class ReportResponse(BaseModel):
    metadata: ReportMetadata
    records: List[Dict[str, Any]]

