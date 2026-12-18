# This service turns monitoring history into network trend summaries.
from datetime import datetime, timedelta
from typing import List, Dict, Optional
from sqlalchemy.orm import Session

from backend import models, schemas


def get_availability_trends(
    db: Session,
    hours: int = 24,
    device_id: Optional[int] = None,
    device_ids: Optional[List[int]] = None,
) -> List[schemas.AvailabilityTrendItem]:
    """
    Computes time-bucketed network availability trends over the requested window.
    Groups monitoring logs into hourly intervals and calculates online %.
    """
    since = datetime.utcnow() - timedelta(hours=hours)
    query = db.query(models.MonitoringLog).filter(models.MonitoringLog.checked_at >= since)

    if device_id:
        query = query.filter(models.MonitoringLog.device_id == device_id)
    if device_ids is not None:
        query = query.filter(models.MonitoringLog.device_id.in_(device_ids))

    logs = query.order_by(models.MonitoringLog.checked_at.asc()).all()

    if not logs:
        return []

    # Group readings into hourly windows.
    buckets: Dict[str, Dict[str, int]] = {}
    for log in logs:
        hour_key = log.checked_at.strftime("%Y-%m-%d %H:00")
        if hour_key not in buckets:
            buckets[hour_key] = {"total": 0, "online": 0}
        buckets[hour_key]["total"] += 1
        if log.status == "ONLINE":
            buckets[hour_key]["online"] += 1

    trend_items = []
    for hour_key, counts in sorted(buckets.items()):
        total = counts["total"]
        online = counts["online"]
        avail = round((online / total) * 100.0, 2) if total > 0 else 0.0
        trend_items.append(
            schemas.AvailabilityTrendItem(
                timestamp=hour_key,
                availability_percent=avail,
                total_checks=total,
                online_checks=online
            )
        )

    return trend_items


def get_latency_trends(
    db: Session,
    hours: int = 24,
    device_id: Optional[int] = None,
    device_ids: Optional[List[int]] = None,
) -> List[schemas.LatencyTrendItem]:
    """
    Computes time-bucketed average, min, and max round-trip ping latencies.
    """
    since = datetime.utcnow() - timedelta(hours=hours)
    query = (
        db.query(models.MonitoringLog)
        .filter(
            models.MonitoringLog.checked_at >= since,
            models.MonitoringLog.status == "ONLINE",
            models.MonitoringLog.latency_ms.isnot(None)
        )
    )

    if device_id:
        query = query.filter(models.MonitoringLog.device_id == device_id)
    if device_ids is not None:
        query = query.filter(models.MonitoringLog.device_id.in_(device_ids))

    logs = query.order_by(models.MonitoringLog.checked_at.asc()).all()
    if not logs:
        return []

    buckets: Dict[str, List[float]] = {}
    for log in logs:
        hour_key = log.checked_at.strftime("%Y-%m-%d %H:00")
        if hour_key not in buckets:
            buckets[hour_key] = []
        buckets[hour_key].append(log.latency_ms)

    trend_items = []
    for hour_key, latencies in sorted(buckets.items()):
        avg_lat = round(sum(latencies) / len(latencies), 2)
        min_lat = round(min(latencies), 2)
        max_lat = round(max(latencies), 2)
        trend_items.append(
            schemas.LatencyTrendItem(
                timestamp=hour_key,
                avg_latency_ms=avg_lat,
                min_latency_ms=min_lat,
                max_latency_ms=max_lat
            )
        )

    return trend_items


def get_packet_loss_statistics(
    db: Session,
    hours: int = 24,
    device_ids: Optional[List[int]] = None,
) -> List[schemas.PacketLossItem]:
    """
    Calculates packet loss percentage for each registered device over the selected time window.
    """
    since = datetime.utcnow() - timedelta(hours=hours)
    devices = db.query(models.Device).all()
    if device_ids is not None:
        devices = [device for device in devices if device.id in set(device_ids)]
    results = []

    for d in devices:
        logs = (
            db.query(models.MonitoringLog)
            .filter(
                models.MonitoringLog.device_id == d.id,
                models.MonitoringLog.checked_at >= since
            )
            .all()
        )
        total = len(logs)
        if total == 0:
            loss_pct = 0.0
            failed = 0
        else:
            failed = sum(1 for l in logs if l.status == "UNREACHABLE")
            loss_pct = round((failed / total) * 100.0, 2)

        results.append(
            schemas.PacketLossItem(
                device_id=d.id,
                device_name=d.name,
                packet_loss_percent=loss_pct,
                total_checks=total,
                failed_checks=failed
            )
        )

    return sorted(results, key=lambda x: x.packet_loss_percent, reverse=True)


def get_bandwidth_trends(
    db: Session,
    hours: int = 24,
    device_id: Optional[int] = None,
    device_ids: Optional[List[int]] = None,
) -> List[schemas.BandwidthTrendItem]:
    """
    Aggregates interface throughput data points from InterfaceMetricLog.
    """
    since = datetime.utcnow() - timedelta(hours=hours)
    query = db.query(models.InterfaceMetricLog).filter(models.InterfaceMetricLog.collected_at >= since)

    if device_id:
        query = query.filter(models.InterfaceMetricLog.device_id == device_id)
    if device_ids is not None:
        query = query.filter(models.InterfaceMetricLog.device_id.in_(device_ids))

    logs = query.order_by(models.InterfaceMetricLog.collected_at.asc()).all()
    if not logs:
        # Fallback to current device interfaces if no logs exist yet
        return []

    buckets: Dict[str, Dict[str, List[float]]] = {}
    for l in logs:
        bucket_key = l.collected_at.strftime("%Y-%m-%d %H:%M")
        if bucket_key not in buckets:
            buckets[bucket_key] = {"in": [], "out": []}
        buckets[bucket_key]["in"].append(l.in_bandwidth_bps)
        buckets[bucket_key]["out"].append(l.out_bandwidth_bps)

    trend_items = []
    for bucket_key, data in sorted(buckets.items()):
        total_in = sum(data["in"])
        total_out = sum(data["out"])
        trend_items.append(
            schemas.BandwidthTrendItem(
                timestamp=bucket_key,
                in_bandwidth_bps=round(total_in, 2),
                out_bandwidth_bps=round(total_out, 2),
                total_bandwidth_bps=round(total_in + total_out, 2)
            )
        )

    return trend_items


def get_resource_trends(
    db: Session,
    hours: int = 24,
    device_id: Optional[int] = None,
    device_ids: Optional[List[int]] = None,
) -> List[schemas.ResourceTrendItem]:
    """
    Computes CPU and Memory usage trends from DeviceResourceMetric records.
    """
    since = datetime.utcnow() - timedelta(hours=hours)
    query = (
        db.query(models.DeviceResourceMetric)
        .filter(models.DeviceResourceMetric.collected_at >= since)
    )

    if device_id:
        query = query.filter(models.DeviceResourceMetric.device_id == device_id)
    if device_ids is not None:
        query = query.filter(models.DeviceResourceMetric.device_id.in_(device_ids))

    metrics = query.order_by(models.DeviceResourceMetric.collected_at.asc()).all()
    if not metrics:
        return []

    buckets: Dict[str, Dict[str, List[float]]] = {}
    for m in metrics:
        hour_key = m.collected_at.strftime("%Y-%m-%d %H:00")
        if hour_key not in buckets:
            buckets[hour_key] = {"cpu": [], "mem": []}
        if m.cpu_percent is not None:
            buckets[hour_key]["cpu"].append(m.cpu_percent)
        if m.memory_percent is not None:
            buckets[hour_key]["mem"].append(m.memory_percent)

    trend_items = []
    for hour_key, vals in sorted(buckets.items()):
        avg_cpu = round(sum(vals["cpu"]) / len(vals["cpu"]), 2) if vals["cpu"] else None
        avg_mem = round(sum(vals["mem"]) / len(vals["mem"]), 2) if vals["mem"] else None
        trend_items.append(
            schemas.ResourceTrendItem(
                timestamp=hour_key,
                avg_cpu_percent=avg_cpu,
                avg_memory_percent=avg_mem
            )
        )

    return trend_items


def get_network_performance_summary(db: Session, device_ids: Optional[List[int]] = None) -> schemas.NetworkPerformanceSummary:
    """
    Generates an executive network performance summary with 24-hour historical comparison.
    """
    device_query = db.query(models.Device)
    if device_ids is not None:
        device_query = device_query.filter(models.Device.id.in_(device_ids))
    devices = device_query.all()
    scoped_device_ids = [device.id for device in devices]
    total_devices = len(devices)
    online_count = sum(1 for d in devices if d.status == "ONLINE")
    unreachable_count = sum(1 for d in devices if d.status == "UNREACHABLE")
    unknown_count = sum(1 for d in devices if d.status == "UNKNOWN")

    # Overall availability in last 24 hours
    now = datetime.utcnow()
    last_24h = now - timedelta(hours=24)
    prev_24h = last_24h - timedelta(hours=24)

    current_query = db.query(models.MonitoringLog).filter(models.MonitoringLog.checked_at >= last_24h)
    previous_query = db.query(models.MonitoringLog).filter(
        models.MonitoringLog.checked_at >= prev_24h,
        models.MonitoringLog.checked_at < last_24h,
    )
    if device_ids is not None:
        current_query = current_query.filter(models.MonitoringLog.device_id.in_(scoped_device_ids))
        previous_query = previous_query.filter(models.MonitoringLog.device_id.in_(scoped_device_ids))
    logs_current = current_query.all()
    if logs_current:
        online_current = sum(1 for l in logs_current if l.status == "ONLINE")
        current_avail = round((online_current / len(logs_current)) * 100.0, 2)
        valid_lats = [l.latency_ms for l in logs_current if l.status == "ONLINE" and l.latency_ms is not None]
        avg_lat = round(sum(valid_lats) / len(valid_lats), 2) if valid_lats else None
    else:
        current_avail = 100.0 if online_count > 0 else 0.0
        avg_lat = None

    # Historical 24h comparison
    logs_prev = previous_query.all()
    if logs_prev:
        online_prev = sum(1 for l in logs_prev if l.status == "ONLINE")
        prev_avail = round((online_prev / len(logs_prev)) * 100.0, 2)
        avail_delta = round(current_avail - prev_avail, 2)
    else:
        prev_avail = current_avail
        avail_delta = 0.0

    # Active alerts
    active_alert_query = db.query(models.Alert).filter(models.Alert.state == "ACTIVE")
    critical_alert_query = db.query(models.Alert).filter(
        models.Alert.state == "ACTIVE", models.Alert.severity == "CRITICAL"
    )
    if device_ids is not None:
        active_alert_query = active_alert_query.filter(models.Alert.device_id.in_(scoped_device_ids))
        critical_alert_query = critical_alert_query.filter(models.Alert.device_id.in_(scoped_device_ids))
    active_alerts = active_alert_query.count()
    critical_alerts = critical_alert_query.count()

    # Top latency devices
    online_devices_lat = [
        {"id": d.id, "name": d.name, "ip": d.ip_address, "latency_ms": d.last_latency_ms}
        for d in devices if d.status == "ONLINE" and d.last_latency_ms is not None
    ]
    online_devices_lat.sort(key=lambda x: x["latency_ms"], reverse=True)
    top_latency = online_devices_lat[:5]

    # Top bandwidth interfaces
    iface_query = db.query(models.DeviceInterface)
    if device_ids is not None:
        iface_query = iface_query.filter(models.DeviceInterface.device_id.in_(scoped_device_ids))
    top_ifaces = (
        iface_query
        .order_by((models.DeviceInterface.in_bandwidth_bps + models.DeviceInterface.out_bandwidth_bps).desc())
        .limit(5)
        .all()
    )
    top_bandwidth = [
        {
            "id": iface.id,
            "device_id": iface.device_id,
            "name": iface.name,
            "in_bps": round(iface.in_bandwidth_bps, 2),
            "out_bps": round(iface.out_bandwidth_bps, 2),
            "total_bps": round(iface.in_bandwidth_bps + iface.out_bandwidth_bps, 2)
        }
        for iface in top_ifaces
    ]

    return schemas.NetworkPerformanceSummary(
        overall_availability=current_avail,
        avg_latency_ms=avg_lat,
        total_devices=total_devices,
        online_devices=online_count,
        unreachable_devices=unreachable_count,
        unknown_devices=unknown_count,
        active_alerts_count=active_alerts,
        critical_alerts_count=critical_alerts,
        top_latency_devices=top_latency,
        top_bandwidth_interfaces=top_bandwidth,
        historical_comparison_24h={
            "current_availability_percent": current_avail,
            "previous_availability_percent": prev_avail,
            "availability_delta_percent": avail_delta
        }
    )
