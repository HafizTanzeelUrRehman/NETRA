# This service finds network faults and creates alert records.
import math
import os
from datetime import datetime
from typing import List, Dict, Any, Optional
from sqlalchemy.orm import Session

from backend import models, schemas, crud


def _float_setting(name: str, default: float) -> float:
    try:
        value = float(os.getenv(name, str(default)))
    except ValueError:
        return default
    return value if math.isfinite(value) and value >= 0 else default


def _int_setting(name: str, default: int) -> int:
    try:
        value = int(os.getenv(name, str(default)))
    except ValueError:
        return default
    return value if value >= 1 else default


# Environment values tune thresholds; the defaults preserve the standard behavior.
DEFAULT_THRESHOLDS = {
    "latency_warning_ms": _float_setting("NETRA_LATENCY_WARNING_MS", 75.0),
    "latency_critical_ms": _float_setting("NETRA_LATENCY_CRITICAL_MS", 150.0),
    "packet_loss_warning_percent": _float_setting("NETRA_PACKET_LOSS_WARNING_PCT", 15.0),
    "packet_loss_critical_percent": _float_setting("NETRA_PACKET_LOSS_CRITICAL_PCT", 30.0),
    "cpu_warning_percent": _float_setting("NETRA_CPU_WARNING_PCT", 80.0),
    "cpu_critical_percent": _float_setting("NETRA_CPU_CRITICAL_PCT", 92.0),
    "memory_warning_percent": _float_setting("NETRA_MEMORY_WARNING_PCT", 85.0),
    "memory_critical_percent": _float_setting("NETRA_MEMORY_CRITICAL_PCT", 95.0),
    "consecutive_failures_critical": _int_setting("NETRA_CONSECUTIVE_FAILURES_CRITICAL", 3),
    "bandwidth_high_percent": 85.0,
    "z_score_anomaly_threshold": _float_setting("NETRA_Z_SCORE_ANOMALY_THRESHOLD", 2.5),
    "min_samples_for_statistics": 5
}


def calculate_z_score(val: float, history: List[float]) -> Optional[Dict[str, Any]]:
    """
    Computes the sample mean, standard deviation, and Z-score for a metric against its historical series.
    Returns None if fewer than min_samples_for_statistics are available.
    Never fabricates baseline numbers.
    """
    if len(history) < DEFAULT_THRESHOLDS["min_samples_for_statistics"]:
        return None

    n = len(history)
    mean = sum(history) / n
    variance = sum((x - mean) ** 2 for x in history) / (n - 1 if n > 1 else 1)
    std_dev = math.sqrt(variance)

    if std_dev < 1e-4:
        # Zero variance: values are virtually identical
        z = 0.0
    else:
        z = (val - mean) / std_dev

    confidence = min(0.98, max(0.50, 0.50 + 0.12 * abs(z))) if abs(z) >= DEFAULT_THRESHOLDS["z_score_anomaly_threshold"] else 0.0

    return {
        "z_score": round(z, 2),
        "mean": round(mean, 2),
        "std_dev": round(std_dev, 2),
        "sample_count": n,
        "confidence": round(confidence, 2)
    }


def evaluate_device_faults(
    db: Session,
    device: models.Device,
    auto_generate_alerts: bool = False
) -> List[schemas.FaultAnomalyItem]:
    """
    Evaluates a specific device for both hard threshold faults and statistical anomalies.
    Optionally records or updates persistent Alert entities in the database.
    """
    issues: List[schemas.FaultAnomalyItem] = []

    # 1. Device Reachability & Repeated Failures Check
    recent_logs = (
        db.query(models.MonitoringLog)
        .filter(models.MonitoringLog.device_id == device.id)
        .order_by(models.MonitoringLog.checked_at.desc())
        .limit(10)
        .all()
    )

    if recent_logs:
        # Check consecutive unreachables
        consecutive_failures = 0
        for log in recent_logs:
            if log.status == "UNREACHABLE":
                consecutive_failures += 1
            else:
                break

        if consecutive_failures >= DEFAULT_THRESHOLDS["consecutive_failures_critical"]:
            issue = schemas.FaultAnomalyItem(
                device_id=device.id,
                device_name=device.name,
                issue_type="DEVICE_DOWN",
                severity="CRITICAL",
                title=f"Device {device.name} Unreachable ({consecutive_failures} Consecutive Failures)",
                description=f"Device {device.name} ({device.ip_address}) has failed {consecutive_failures} consecutive reachability checks.",
                is_anomaly=False,
                metric_value=float(consecutive_failures),
                threshold_value=float(DEFAULT_THRESHOLDS["consecutive_failures_critical"]),
                evidence=f"Last {consecutive_failures} ping attempts returned UNREACHABLE."
            )
            issues.append(issue)

        # Check rolling packet loss % over last 10 pings
        unreachable_count = sum(1 for log in recent_logs if log.status == "UNREACHABLE")
        loss_pct = (unreachable_count / len(recent_logs)) * 100.0

        if loss_pct >= DEFAULT_THRESHOLDS["packet_loss_critical_percent"]:
            severity = "CRITICAL" if loss_pct >= 50.0 else "WARNING"
            issues.append(schemas.FaultAnomalyItem(
                device_id=device.id,
                device_name=device.name,
                issue_type="PACKET_LOSS",
                severity=severity,
                title=f"Severe Packet Loss on {device.name} ({loss_pct:.1f}%)",
                description=f"Observed {unreachable_count} unreachable probes out of the last {len(recent_logs)} checks.",
                is_anomaly=False,
                metric_value=round(loss_pct, 1),
                threshold_value=float(DEFAULT_THRESHOLDS["packet_loss_critical_percent"]),
                evidence=f"{unreachable_count}/{len(recent_logs)} probes dropped."
            )
        )

    # 2. Latency Threshold & Statistical Anomaly Check
    if device.status == "ONLINE" and device.last_latency_ms is not None:
        curr_lat = device.last_latency_ms

        # Hard threshold checks
        if curr_lat >= DEFAULT_THRESHOLDS["latency_critical_ms"]:
            issues.append(schemas.FaultAnomalyItem(
                device_id=device.id,
                device_name=device.name,
                issue_type="HIGH_LATENCY",
                severity="CRITICAL",
                title=f"Critical Latency Spike on {device.name} ({curr_lat:.1f}ms)",
                description=f"Round-trip latency {curr_lat:.1f}ms exceeds critical threshold of {DEFAULT_THRESHOLDS['latency_critical_ms']}ms.",
                is_anomaly=False,
                metric_value=curr_lat,
                threshold_value=DEFAULT_THRESHOLDS["latency_critical_ms"],
                evidence=f"Measured round-trip ping time is {curr_lat:.1f}ms."
            ))
        elif curr_lat >= DEFAULT_THRESHOLDS["latency_warning_ms"]:
            issues.append(schemas.FaultAnomalyItem(
                device_id=device.id,
                device_name=device.name,
                issue_type="HIGH_LATENCY",
                severity="WARNING",
                title=f"Elevated Latency on {device.name} ({curr_lat:.1f}ms)",
                description=f"Round-trip latency {curr_lat:.1f}ms exceeds warning threshold of {DEFAULT_THRESHOLDS['latency_warning_ms']}ms.",
                is_anomaly=False,
                metric_value=curr_lat,
                threshold_value=DEFAULT_THRESHOLDS["latency_warning_ms"],
                evidence=f"Measured round-trip ping time is {curr_lat:.1f}ms."
            ))

        # Compare current latency with its older average and spread.
        history_latencies = [
            log.latency_ms for log in recent_logs
            if log.status == "ONLINE" and log.latency_ms is not None
        ]

        if len(history_latencies) >= DEFAULT_THRESHOLDS["min_samples_for_statistics"]:
            z_res = calculate_z_score(curr_lat, history_latencies)
            if z_res and z_res["z_score"] >= DEFAULT_THRESHOLDS["z_score_anomaly_threshold"]:
                # Only raise as statistical anomaly if it wasn't already caught as a hard critical fault
                if curr_lat < DEFAULT_THRESHOLDS["latency_critical_ms"]:
                    issues.append(schemas.FaultAnomalyItem(
                        device_id=device.id,
                        device_name=device.name,
                        issue_type="LATENCY_ANOMALY",
                        severity="WARNING",
                        title=f"Statistical Latency Anomaly Detected on {device.name}",
                        description=f"Latency {curr_lat:.1f}ms deviates significantly from rolling baseline (Z={z_res['z_score']}).",
                        is_anomaly=True,
                        confidence=z_res["confidence"],
                        metric_value=curr_lat,
                        threshold_value=round(z_res["mean"] + 2.0 * z_res["std_dev"], 2),
                        evidence=f"Current {curr_lat:.1f}ms is {z_res['z_score']}σ above rolling mean (μ={z_res['mean']}ms, σ={z_res['std_dev']}ms, N={z_res['sample_count']})."
                    ))

    # 3. CPU Utilization Check (where supported)
    if device.cpu_utilization is not None:
        cpu = device.cpu_utilization
        if cpu >= DEFAULT_THRESHOLDS["cpu_critical_percent"]:
            issues.append(schemas.FaultAnomalyItem(
                device_id=device.id,
                device_name=device.name,
                issue_type="HIGH_CPU",
                severity="CRITICAL",
                title=f"Critical CPU Utilization on {device.name} ({cpu:.1f}%)",
                description=f"Processor load reached {cpu:.1f}%, exceeding critical threshold of {DEFAULT_THRESHOLDS['cpu_critical_percent']}%.",
                is_anomaly=False,
                metric_value=cpu,
                threshold_value=DEFAULT_THRESHOLDS["cpu_critical_percent"],
                evidence="Queried via Host Resources / Cisco Process MIB."
            ))
        elif cpu >= DEFAULT_THRESHOLDS["cpu_warning_percent"]:
            issues.append(schemas.FaultAnomalyItem(
                device_id=device.id,
                device_name=device.name,
                issue_type="HIGH_CPU",
                severity="WARNING",
                title=f"High CPU Utilization on {device.name} ({cpu:.1f}%)",
                description=f"Processor load is {cpu:.1f}%, exceeding warning threshold of {DEFAULT_THRESHOLDS['cpu_warning_percent']}%.",
                is_anomaly=False,
                metric_value=cpu,
                threshold_value=DEFAULT_THRESHOLDS["cpu_warning_percent"],
                evidence="Queried via Host Resources / Cisco Process MIB."
            ))

    # 4. Memory Utilization Check (where supported)
    if device.memory_utilization is not None:
        mem = device.memory_utilization
        if mem >= DEFAULT_THRESHOLDS["memory_critical_percent"]:
            issues.append(schemas.FaultAnomalyItem(
                device_id=device.id,
                device_name=device.name,
                issue_type="HIGH_MEMORY",
                severity="CRITICAL",
                title=f"Critical Memory Exhaustion on {device.name} ({mem:.1f}%)",
                description=f"RAM consumption reached {mem:.1f}%, exceeding critical limit of {DEFAULT_THRESHOLDS['memory_critical_percent']}%.",
                is_anomaly=False,
                metric_value=mem,
                threshold_value=DEFAULT_THRESHOLDS["memory_critical_percent"],
                evidence="Queried via Host Resources hrStorageTable / Cisco Memory Pool MIB."
            ))
        elif mem >= DEFAULT_THRESHOLDS["memory_warning_percent"]:
            issues.append(schemas.FaultAnomalyItem(
                device_id=device.id,
                device_name=device.name,
                issue_type="HIGH_MEMORY",
                severity="WARNING",
                title=f"High Memory Usage on {device.name} ({mem:.1f}%)",
                description=f"RAM consumption is {mem:.1f}%, exceeding warning limit of {DEFAULT_THRESHOLDS['memory_warning_percent']}%.",
                is_anomaly=False,
                metric_value=mem,
                threshold_value=DEFAULT_THRESHOLDS["memory_warning_percent"],
                evidence="Queried via Host Resources hrStorageTable / Cisco Memory Pool MIB."
            ))

    # 5. Interface Operational Status & Bandwidth Check
    interfaces = db.query(models.DeviceInterface).filter(models.DeviceInterface.device_id == device.id).all()
    for iface in interfaces:
        # Check if admin is UP but operational status is DOWN
        if iface.admin_status == "UP" and iface.oper_status == "DOWN":
            issues.append(schemas.FaultAnomalyItem(
                device_id=device.id,
                device_name=device.name,
                issue_type="INTERFACE_DOWN",
                severity="CRITICAL",
                title=f"Interface {iface.name} Down on {device.name}",
                description=f"Interface {iface.name} ({iface.description or 'No desc'}) is administratively enabled but link operational status is DOWN.",
                is_anomaly=False,
                evidence=f"admin_status=UP, oper_status=DOWN on ifIndex {iface.if_index}."
            ))

        # Check high interface bandwidth utilization if speed is known
        if iface.speed_bps and iface.speed_bps > 0:
            max_bandwidth = max(iface.in_bandwidth_bps, iface.out_bandwidth_bps)
            utilization_pct = (max_bandwidth / float(iface.speed_bps)) * 100.0
            if utilization_pct >= DEFAULT_THRESHOLDS["bandwidth_high_percent"]:
                issues.append(schemas.FaultAnomalyItem(
                    device_id=device.id,
                    device_name=device.name,
                    issue_type="BANDWIDTH_SPIKE",
                    severity="WARNING",
                    title=f"Interface Capacity Near Limit on {device.name} ({iface.name}: {utilization_pct:.1f}%)",
                    description=f"Throughput {max_bandwidth / 1e6:.1f} Mbps is consuming {utilization_pct:.1f}% of port capacity ({iface.speed_bps / 1e6:.0f} Mbps).",
                    is_anomaly=False,
                    metric_value=round(utilization_pct, 1),
                    threshold_value=DEFAULT_THRESHOLDS["bandwidth_high_percent"],
                    evidence=f"in_bps={iface.in_bandwidth_bps:.0f}, out_bps={iface.out_bandwidth_bps:.0f}, port_capacity={iface.speed_bps} bps."
                ))

    # Automatically generate / update persistent alerts if requested
    if auto_generate_alerts:
        for issue in issues:
            crud.create_or_update_alert(
                db,
                schemas.AlertCreate(
                    device_id=issue.device_id,
                    alert_type=issue.issue_type,
                    severity=issue.severity,
                    title=issue.title,
                    description=issue.description,
                    is_anomaly=issue.is_anomaly,
                    confidence=issue.confidence,
                    evidence=issue.evidence,
                    metric_value=issue.metric_value,
                    threshold_value=issue.threshold_value,
                    state="ACTIVE"
                )
            )

    return issues


def evaluate_all_network_faults(
    db: Session,
    auto_generate_alerts: bool = True
) -> schemas.FaultDetectionReport:
    """
    Evaluates all registered network devices for faults, threshold breaches, and anomalies.
    Returns a consolidated network fault report.
    """
    devices = db.query(models.Device).all()
    all_issues: List[schemas.FaultAnomalyItem] = []

    for device in devices:
        dev_issues = evaluate_device_faults(db, device, auto_generate_alerts=auto_generate_alerts)
        all_issues.extend(dev_issues)

    anomalies_count = sum(1 for i in all_issues if i.is_anomaly)
    hard_faults_count = len(all_issues) - anomalies_count

    return schemas.FaultDetectionReport(
        evaluated_at=datetime.utcnow(),
        total_issues=len(all_issues),
        anomalies_count=anomalies_count,
        hard_faults_count=hard_faults_count,
        issues=all_issues
    )
