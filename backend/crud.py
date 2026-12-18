# Database helpers keep shared reads and writes out of API routes.
from datetime import datetime
from typing import Optional, List, Dict, Any
from sqlalchemy.orm import Session
from sqlalchemy import or_, func

from backend import models, schemas
from backend.services.bandwidth import calculate_bandwidth


# Fetches one device row by its database id.
def get_device(db: Session, device_id: int) -> Optional[models.Device]:
    return db.query(models.Device).filter(models.Device.id == device_id).first()


# Yahan hum IP se device dhoondte hain.
def get_device_by_ip(db: Session, ip_address: str) -> Optional[models.Device]:
    return db.query(models.Device).filter(models.Device.ip_address == ip_address).first()


# Returns devices that match the selected filters.
def get_devices(
    db: Session,
    search: Optional[str] = None,
    device_type: Optional[str] = None,
    skip: int = 0,
    limit: int = 200,
    project_id: Optional[int] = None,
    unassigned_only: bool = False,
) -> List[models.Device]:
    query = db.query(models.Device)

    if project_id is not None:
        query = query.filter(models.Device.project_id == project_id)
    elif unassigned_only:
        query = query.filter(models.Device.project_id.is_(None))

    if search:
        search_term = f"%{search.strip()}%"
        query = query.filter(
            or_(
                models.Device.name.ilike(search_term),
                models.Device.ip_address.ilike(search_term),
                models.Device.location.ilike(search_term)
            )
        )

    if device_type and device_type.strip().lower() != "all":
        query = query.filter(models.Device.device_type.ilike(device_type.strip()))

    return query.order_by(models.Device.id.desc()).offset(skip).limit(limit).all()


# Saves a new device with its initial details.
def create_device(db: Session, device_in: schemas.DeviceCreate) -> models.Device:
    db_device = models.Device(
        name=device_in.name,
        ip_address=device_in.ip_address,
        device_type=device_in.device_type,
        location=device_in.location,
        description=device_in.description,
        monitoring_enabled=device_in.monitoring_enabled,
        project_id=device_in.project_id,
        status="UNKNOWN",
        snmp_enabled=device_in.snmp_enabled,
        snmp_version=device_in.snmp_version,
        snmp_port=device_in.snmp_port,
        snmp_community=device_in.snmp_community or "public",
        snmp_v3_user=device_in.snmp_v3_user,
        snmp_v3_auth_key=device_in.snmp_v3_auth_key,
        snmp_v3_priv_key=device_in.snmp_v3_priv_key,
        snmp_v3_auth_proto=device_in.snmp_v3_auth_proto,
        snmp_v3_priv_proto=device_in.snmp_v3_priv_proto,
    )
    db.add(db_device)
    db.commit()
    db.refresh(db_device)
    return db_device


# Applies the supplied changes to one saved device.
def update_device(
    db: Session,
    db_device: models.Device,
    device_in: schemas.DeviceUpdate
) -> models.Device:
    update_data = device_in.model_dump(exclude_unset=True)
    for field, val in update_data.items():
        setattr(db_device, field, val)

    db_device.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(db_device)
    return db_device


# Removes one device and reports if it was found.
def delete_device(db: Session, device_id: int) -> bool:
    db_device = get_device(db, device_id)
    if not db_device:
        return False
    db.delete(db_device)
    db.commit()
    return True


# Counts devices by type and by current state.
def get_device_stats(db: Session) -> Dict:
    total_devices = db.query(func.count(models.Device.id)).scalar() or 0
    monitoring_enabled = (
        db.query(func.count(models.Device.id))
        .filter(models.Device.monitoring_enabled.is_(True))
        .scalar() or 0
    )
    monitoring_disabled = total_devices - monitoring_enabled

    snmp_monitored_count = (
        db.query(func.count(models.Device.id))
        .filter(models.Device.snmp_enabled.is_(True))
        .scalar() or 0
    )

    # Count by device type
    type_counts = (
        db.query(models.Device.device_type, func.count(models.Device.id))
        .group_by(models.Device.device_type)
        .all()
    )
    by_type = {t: 0 for t in schemas.ALLOWED_DEVICE_TYPES}
    for d_type, count in type_counts:
        by_type[d_type] = count

    # Count by status
    status_counts = (
        db.query(models.Device.status, func.count(models.Device.id))
        .group_by(models.Device.status)
        .all()
    )
    by_status = {"ONLINE": 0, "UNREACHABLE": 0, "UNKNOWN": 0}
    for stat, count in status_counts:
        if stat in by_status:
            by_status[stat] = count
        else:
            by_status["UNKNOWN"] += count

    return {
        "total_devices": total_devices,
        "monitoring_enabled_count": monitoring_enabled,
        "monitoring_disabled_count": monitoring_disabled,
        "snmp_monitored_count": snmp_monitored_count,
        "by_type": by_type,
        "by_status": by_status,
    }


# Stores one ping result and updates the cached device state.
def add_monitoring_log(
    db: Session,
    device_id: int,
    status: str,
    latency_ms: Optional[float],
    details: Optional[str] = None
) -> models.MonitoringLog:
    log_entry = models.MonitoringLog(
        device_id=device_id,
        status=status,
        latency_ms=latency_ms,
        checked_at=datetime.utcnow(),
        details=details
    )
    db.add(log_entry)

    # Also update device's current cached status
    device = get_device(db, device_id)
    if device:
        device.status = status
        device.last_latency_ms = latency_ms
        device.last_checked_at = log_entry.checked_at

    db.commit()
    db.refresh(log_entry)
    return log_entry


# Returns recent ping history for one device.
def get_device_logs(db: Session, device_id: int, limit: int = 50) -> List[models.MonitoringLog]:
    return (
        db.query(models.MonitoringLog)
        .filter(models.MonitoringLog.device_id == device_id)
        .order_by(models.MonitoringLog.checked_at.desc())
        .limit(limit)
        .all()
    )


# ==========================================
# Phase 3 CRUD: SNMP & Resource Metrics
# ==========================================

# Stores a device reading and updates its cached values.
def add_device_resource_metric(
    db: Session,
    device_id: int,
    metrics: Dict[str, Any]
) -> models.DeviceResourceMetric:
    now = datetime.utcnow()
    metric_record = models.DeviceResourceMetric(
        device_id=device_id,
        cpu_percent=metrics.get("cpu_percent"),
        memory_percent=metrics.get("memory_percent"),
        memory_used_bytes=metrics.get("memory_used_bytes"),
        memory_total_bytes=metrics.get("memory_total_bytes"),
        uptime_seconds=metrics.get("uptime_seconds"),
        system_name=metrics.get("system_name"),
        system_description=metrics.get("system_description"),
        status=metrics.get("status", "SUCCESS"),
        error_message=metrics.get("error_message"),
        collected_at=now
    )
    db.add(metric_record)

    # Update cached metrics on Device model
    device = get_device(db, device_id)
    if device:
        if metrics.get("system_name"):
            device.sys_name = metrics["system_name"]
        if metrics.get("system_description"):
            device.sys_descr = metrics["system_description"]
        if metrics.get("uptime_seconds") is not None:
            device.sys_uptime = metrics["uptime_seconds"]
        if metrics.get("cpu_percent") is not None:
            device.cpu_utilization = metrics["cpu_percent"]
        if metrics.get("memory_percent") is not None:
            device.memory_utilization = metrics["memory_percent"]
        device.last_snmp_polled_at = now

    db.commit()
    db.refresh(metric_record)
    return metric_record


def sync_device_interfaces(
    db: Session,
    device_id: int,
    interfaces_data: List[Dict[str, Any]]
) -> List[models.DeviceInterface]:
    """
    Synchronizes discovered interfaces, calculates bandwidth deltas,
    and records throughput metrics.
    """
    now = datetime.utcnow()
    existing_interfaces = {
        iface.if_index: iface
        for iface in db.query(models.DeviceInterface).filter(models.DeviceInterface.device_id == device_id).all()
    }

    synced_interfaces = []
    for if_data in interfaces_data:
        idx = if_data["if_index"]
        cur_in = if_data.get("in_octets", 0)
        cur_out = if_data.get("out_octets", 0)

        if idx in existing_interfaces:
            iface = existing_interfaces[idx]
            # Calculate bandwidth from previous baseline
            in_bps = calculate_bandwidth(
                last_octets=iface.last_in_octets,
                current_octets=cur_in,
                last_time=iface.last_counter_time,
                current_time=now
            )
            out_bps = calculate_bandwidth(
                last_octets=iface.last_out_octets,
                current_octets=cur_out,
                last_time=iface.last_counter_time,
                current_time=now
            )

            iface.name = if_data.get("name", iface.name)
            iface.description = if_data.get("description", iface.description)
            iface.if_type = if_data.get("if_type", iface.if_type)
            iface.speed_bps = if_data.get("speed_bps", iface.speed_bps)
            iface.admin_status = if_data.get("admin_status", iface.admin_status)
            iface.oper_status = if_data.get("oper_status", iface.oper_status)
            iface.last_in_octets = cur_in
            iface.last_out_octets = cur_out
            iface.last_counter_time = now
            iface.in_bandwidth_bps = in_bps
            iface.out_bandwidth_bps = out_bps
            iface.updated_at = now
        else:
            # Initial discovery saves the first set of interface values.
            iface = models.DeviceInterface(
                device_id=device_id,
                if_index=idx,
                name=if_data.get("name", f"if{idx}"),
                description=if_data.get("description"),
                if_type=if_data.get("if_type"),
                speed_bps=if_data.get("speed_bps"),
                admin_status=if_data.get("admin_status", "UP"),
                oper_status=if_data.get("oper_status", "UNKNOWN"),
                last_in_octets=cur_in,
                last_out_octets=cur_out,
                last_counter_time=now,
                in_bandwidth_bps=0.0,
                out_bandwidth_bps=0.0,
                updated_at=now
            )
            db.add(iface)
            db.flush()

        # Log historical interface metric entry
        log_entry = models.InterfaceMetricLog(
            interface_id=iface.id,
            device_id=device_id,
            in_octets=cur_in,
            out_octets=cur_out,
            in_bandwidth_bps=iface.in_bandwidth_bps,
            out_bandwidth_bps=iface.out_bandwidth_bps,
            collected_at=now
        )
        db.add(log_entry)
        synced_interfaces.append(iface)

    db.commit()
    return synced_interfaces


# Returns the saved interfaces for one device.
def get_device_interfaces(db: Session, device_id: int) -> List[models.DeviceInterface]:
    return (
        db.query(models.DeviceInterface)
        .filter(models.DeviceInterface.device_id == device_id)
        .order_by(models.DeviceInterface.if_index)
        .all()
    )


# Returns older CPU and memory readings for one device.
def get_device_resource_history(
    db: Session,
    device_id: int,
    limit: int = 50
) -> List[models.DeviceResourceMetric]:
    return (
        db.query(models.DeviceResourceMetric)
        .filter(models.DeviceResourceMetric.device_id == device_id)
        .order_by(models.DeviceResourceMetric.collected_at.desc())
        .limit(limit)
        .all()
    )


# Returns rate history for one interface.
def get_interface_metric_history(
    db: Session,
    interface_id: int,
    limit: int = 50
) -> List[models.InterfaceMetricLog]:
    return (
        db.query(models.InterfaceMetricLog)
        .filter(models.InterfaceMetricLog.interface_id == interface_id)
        .order_by(models.InterfaceMetricLog.collected_at.desc())
        .limit(limit)
        .all()
    )


# ==========================================
# Phase 4 CRUD: Topology Connections & Changes
# ==========================================

# Returns the saved connections for the current topology.
def get_topology_connections(db: Session) -> List[models.TopologyConnection]:
    return db.query(models.TopologyConnection).all()


# Fetches one saved connection by its id.
def get_topology_connection(db: Session, conn_id: int) -> Optional[models.TopologyConnection]:
    return db.query(models.TopologyConnection).filter(models.TopologyConnection.id == conn_id).first()


# Saves a link after checking the device endpoints.
def create_topology_connection(
    db: Session,
    conn_in: schemas.TopologyConnectionCreate
) -> models.TopologyConnection:
    now = datetime.utcnow()
    # Check if duplicate connection exists
    existing = (
        db.query(models.TopologyConnection)
        .filter(
            ((models.TopologyConnection.source_device_id == conn_in.source_device_id) & (models.TopologyConnection.target_device_id == conn_in.target_device_id)) |
            ((models.TopologyConnection.source_device_id == conn_in.target_device_id) & (models.TopologyConnection.target_device_id == conn_in.source_device_id))
        )
        .first()
    )
    if existing:
        existing.local_interface = conn_in.local_interface or existing.local_interface
        existing.remote_interface = conn_in.remote_interface or existing.remote_interface
        existing.cable_type = conn_in.cable_type
        existing.link_weight = conn_in.link_weight
        existing.discovery_source = conn_in.discovery_source
        existing.last_detected_at = now
        db.commit()
        db.refresh(existing)
        return existing

    new_conn = models.TopologyConnection(
        source_device_id=conn_in.source_device_id,
        target_device_id=conn_in.target_device_id,
        local_interface=conn_in.local_interface,
        remote_interface=conn_in.remote_interface,
        cable_type=conn_in.cable_type,
        discovery_source=conn_in.discovery_source,
        link_weight=conn_in.link_weight,
        status="ACTIVE",
        last_detected_at=now,
        created_at=now
    )
    db.add(new_conn)
    db.commit()
    db.refresh(new_conn)

    # Log topology change
    src = get_device(db, conn_in.source_device_id)
    dst = get_device(db, conn_in.target_device_id)
    src_name = src.name if src else str(conn_in.source_device_id)
    dst_name = dst.name if dst else str(conn_in.target_device_id)
    change = models.TopologyChangeLog(
        change_type="CONNECTION_ADDED",
        description=f"Link created between {src_name} and {dst_name} ({conn_in.discovery_source})",
        source_device_id=conn_in.source_device_id,
        target_device_id=conn_in.target_device_id,
        detected_at=now
    )
    db.add(change)
    db.commit()

    return new_conn


# Removes one saved topology link.
def delete_topology_connection(db: Session, conn_id: int) -> bool:
    conn = get_topology_connection(db, conn_id)
    if not conn:
        return False

    src = get_device(db, conn.source_device_id)
    dst = get_device(db, conn.target_device_id)
    src_name = src.name if src else str(conn.source_device_id)
    dst_name = dst.name if dst else str(conn.target_device_id)

    change = models.TopologyChangeLog(
        change_type="CONNECTION_REMOVED",
        description=f"Link removed between {src_name} and {dst_name}",
        source_device_id=conn.source_device_id,
        target_device_id=conn.target_device_id,
        detected_at=datetime.utcnow()
    )
    db.add(change)
    db.delete(conn)
    db.commit()
    return True


def get_device_neighbors(db: Session, device_id: int) -> List[Dict[str, Any]]:
    """Returns direct neighbor devices connected to the specified device."""
    conns = (
        db.query(models.TopologyConnection)
        .filter(
            (models.TopologyConnection.source_device_id == device_id) |
            (models.TopologyConnection.target_device_id == device_id)
        )
        .all()
    )

    neighbors = []
    for c in conns:
        neighbor_id = c.target_device_id if c.source_device_id == device_id else c.source_device_id
        neighbor_dev = get_device(db, neighbor_id)
        if neighbor_dev:
            neighbors.append({
                "connection_id": c.id,
                "neighbor_id": neighbor_dev.id,
                "neighbor_name": neighbor_dev.name,
                "neighbor_ip": neighbor_dev.ip_address,
                "neighbor_type": neighbor_dev.device_type,
                "neighbor_status": neighbor_dev.status,
                "local_interface": c.local_interface if c.source_device_id == device_id else c.remote_interface,
                "remote_interface": c.remote_interface if c.source_device_id == device_id else c.local_interface,
                "discovery_source": c.discovery_source,
                "weight": c.link_weight,
                "status": c.status
            })

    return neighbors


# Returns recent topology change records.
def get_topology_change_logs(db: Session, limit: int = 100) -> List[models.TopologyChangeLog]:
    return (
        db.query(models.TopologyChangeLog)
        .order_by(models.TopologyChangeLog.detected_at.desc())
        .limit(limit)
        .all()
    )


# ============================================================================
# Phase 5: Alert Management CRUD
# ============================================================================

def create_or_update_alert(
    db: Session,
    alert_in: schemas.AlertCreate
) -> models.Alert:
    """
    Creates an alert or updates an existing unresolved alert to prevent duplicate alert spam.
    If an active or acknowledged alert with the same device_id and alert_type already exists,
    its recurrence count, metric value, evidence, and timestamp are updated.
    """
    existing = (
        db.query(models.Alert)
        .filter(
            models.Alert.device_id == alert_in.device_id,
            models.Alert.alert_type == alert_in.alert_type,
            models.Alert.state.in_(["ACTIVE", "ACKNOWLEDGED"])
        )
        .first()
    )

    if existing:
        existing.recurrence_count += 1
        existing.metric_value = alert_in.metric_value
        existing.evidence = alert_in.evidence or existing.evidence
        existing.updated_at = datetime.utcnow()
        # Escalate severity if incoming alert is more severe
        if alert_in.severity == "CRITICAL" and existing.severity != "CRITICAL":
            existing.severity = "CRITICAL"
        db.commit()
        db.refresh(existing)
        return existing

    new_alert = models.Alert(
        device_id=alert_in.device_id,
        alert_type=alert_in.alert_type,
        severity=alert_in.severity,
        title=alert_in.title,
        description=alert_in.description,
        state=alert_in.state or "ACTIVE",
        is_anomaly=alert_in.is_anomaly,
        confidence=alert_in.confidence,
        evidence=alert_in.evidence,
        metric_value=alert_in.metric_value,
        threshold_value=alert_in.threshold_value,
        recurrence_count=1,
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow()
    )
    db.add(new_alert)
    db.flush()
    from backend.services.alert_delivery import enqueue_alert_deliveries
    enqueue_alert_deliveries(db, new_alert)
    db.commit()
    db.refresh(new_alert)
    return new_alert


# Returns alerts that match the requested filters.
def get_alerts(
    db: Session,
    state: Optional[str] = None,
    severity: Optional[str] = None,
    device_id: Optional[int] = None,
    alert_type: Optional[str] = None,
    is_anomaly: Optional[bool] = None,
    skip: int = 0,
    limit: int = 100
) -> List[models.Alert]:
    query = db.query(models.Alert)

    if state and state.strip().lower() != "all":
        query = query.filter(models.Alert.state == state.strip().upper())
    if severity and severity.strip().lower() != "all":
        query = query.filter(models.Alert.severity == severity.strip().upper())
    if device_id is not None:
        query = query.filter(models.Alert.device_id == device_id)
    if alert_type and alert_type.strip().lower() != "all":
        query = query.filter(models.Alert.alert_type == alert_type.strip().upper())
    if is_anomaly is not None:
        query = query.filter(models.Alert.is_anomaly == is_anomaly)

    return query.order_by(models.Alert.created_at.desc()).offset(skip).limit(limit).all()


# Fetches one alert by its id.
def get_alert(db: Session, alert_id: int) -> Optional[models.Alert]:
    return db.query(models.Alert).filter(models.Alert.id == alert_id).first()


# Changes an alert state and records who changed it.
def update_alert_state(
    db: Session,
    alert_id: int,
    new_state: str,
    user_name: Optional[str] = None
) -> Optional[models.Alert]:
    alert = get_alert(db, alert_id)
    if not alert:
        return None

    state_clean = new_state.strip().upper()
    now = datetime.utcnow()

    if state_clean == "ACKNOWLEDGED":
        alert.state = "ACKNOWLEDGED"
        alert.acknowledged_by = user_name or "Administrator"
        alert.acknowledged_at = now
    elif state_clean == "RESOLVED":
        alert.state = "RESOLVED"
        alert.resolved_at = now
    elif state_clean == "ACTIVE":
        alert.state = "ACTIVE"
        alert.resolved_at = None

    alert.updated_at = now
    db.commit()
    db.refresh(alert)
    return alert


# Counts alerts by state and severity.
def get_alert_stats(db: Session) -> Dict[str, int]:
    total = db.query(models.Alert).count()
    active = db.query(models.Alert).filter(models.Alert.state == "ACTIVE").count()
    ack = db.query(models.Alert).filter(models.Alert.state == "ACKNOWLEDGED").count()
    resolved = db.query(models.Alert).filter(models.Alert.state == "RESOLVED").count()

    critical = db.query(models.Alert).filter(
        models.Alert.severity == "CRITICAL",
        models.Alert.state != "RESOLVED"
    ).count()
    warning = db.query(models.Alert).filter(
        models.Alert.severity == "WARNING",
        models.Alert.state != "RESOLVED"
    ).count()
    info = db.query(models.Alert).filter(
        models.Alert.severity == "INFO",
        models.Alert.state != "RESOLVED"
    ).count()
    anomalies = db.query(models.Alert).filter(
        models.Alert.is_anomaly == True,
        models.Alert.state != "RESOLVED"
    ).count()

    return {
        "total_alerts": total,
        "active_count": active,
        "acknowledged_count": ack,
        "resolved_count": resolved,
        "critical_count": critical,
        "warning_count": warning,
        "info_count": info,
        "anomalies_count": anomalies
    }


# ============================================================================
# Phase 6: User Authentication & RBAC CRUD
# ============================================================================

# Finds one account by its username.
def get_user_by_username(db: Session, username: str) -> Optional[models.User]:
    return db.query(models.User).filter(models.User.username == username.strip()).first()


# Fetches one account by its database id.
def get_user_by_id(db: Session, user_id: int) -> Optional[models.User]:
    return db.query(models.User).filter(models.User.id == user_id).first()


# Returns the saved user accounts.
def get_users(db: Session) -> List[models.User]:
    return db.query(models.User).order_by(models.User.id.asc()).all()


# Creates a user account from the validated fields.
def create_user(db: Session, user_in: schemas.UserCreate) -> models.User:
    from backend.services.auth_service import hash_password
    hashed_pw, salt = hash_password(user_in.password)

    new_user = models.User(
        username=user_in.username.strip(),
        hashed_password=hashed_pw,
        salt=salt,
        full_name=user_in.full_name,
        email=user_in.email,
        role=user_in.role.strip().lower(),
        is_active=True,
        created_at=datetime.utcnow()
    )
    db.add(new_user)
    db.commit()
    db.refresh(new_user)
    return new_user


# Records the time this user signed in.
def update_user_last_login(db: Session, user_id: int):
    user = get_user_by_id(db, user_id)
    if user:
        user.last_login_at = datetime.utcnow()
        db.commit()

