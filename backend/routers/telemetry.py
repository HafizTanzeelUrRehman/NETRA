# This module serves received events and flow summaries.
from datetime import datetime, timedelta
from typing import Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func
from sqlalchemy.orm import Session

from backend import models
from backend.database import get_db
from backend.services.telemetry import telemetry_collectors

router = APIRouter(prefix="/api/telemetry", tags=["telemetry ingestion"])


# Returns the current state of the telemetry listeners.
@router.get("/status")
def get_telemetry_status(db: Session = Depends(get_db)):
    status = telemetry_collectors.status()
    status["stored_events"] = db.query(models.TelemetryEvent).count()
    status["stored_flows"] = db.query(models.FlowRecord).count()
    return status


# Returns stored events that match the selected filters.
@router.get("/events")
def list_telemetry_events(
    source: Optional[str] = Query(None),
    severity: Optional[str] = Query(None),
    search: Optional[str] = Query(None, max_length=120),
    hours: int = Query(24, ge=1, le=720),
    limit: int = Query(200, ge=1, le=1000),
    db: Session = Depends(get_db),
):
    query = db.query(models.TelemetryEvent).filter(models.TelemetryEvent.received_at >= datetime.utcnow() - timedelta(hours=hours))
    if source and source.upper() != "ALL":
        query = query.filter(models.TelemetryEvent.source == source.upper())
    if severity and severity.upper() != "ALL":
        query = query.filter(models.TelemetryEvent.severity == severity.upper())
    if search:
        query = query.filter(models.TelemetryEvent.message.ilike(f"%{search.strip()}%"))
    items = query.order_by(models.TelemetryEvent.received_at.desc()).limit(limit).all()
    return [{
        "id": item.id,
        "source_ip": item.source_ip,
        "device_id": item.device_id,
        "device_name": item.device.name if item.device else None,
        "source": item.source,
        "severity": item.severity,
        "facility": item.facility,
        "message": item.message,
        "event_data": item.event_data,
        "received_at": item.received_at,
    } for item in items]


# Groups recent flow records by source and destination.
@router.get("/flows/summary")
def get_flow_summary(
    hours: int = Query(24, ge=1, le=720),
    limit: int = Query(20, ge=1, le=100),
    db: Session = Depends(get_db),
):
    since = datetime.utcnow() - timedelta(hours=hours)
    base = db.query(models.FlowRecord).filter(models.FlowRecord.received_at >= since)
    totals = base.with_entities(
        func.count(models.FlowRecord.id),
        func.coalesce(func.sum(models.FlowRecord.packets), 0),
        func.coalesce(func.sum(models.FlowRecord.bytes), 0),
    ).one()
    talkers = (
        base.with_entities(models.FlowRecord.src_ip, func.sum(models.FlowRecord.bytes).label("bytes"), func.sum(models.FlowRecord.packets).label("packets"))
        .group_by(models.FlowRecord.src_ip)
        .order_by(func.sum(models.FlowRecord.bytes).desc())
        .limit(limit)
        .all()
    )
    recent = base.order_by(models.FlowRecord.received_at.desc()).limit(limit).all()
    return {
        "hours": hours,
        "flows": totals[0],
        "packets": int(totals[1] or 0),
        "bytes": int(totals[2] or 0),
        "top_talkers": [{"ip_address": row[0], "bytes": int(row[1] or 0), "packets": int(row[2] or 0)} for row in talkers],
        "recent_flows": [{
            "exporter_ip": row.exporter_ip,
            "src_ip": row.src_ip,
            "dst_ip": row.dst_ip,
            "src_port": row.src_port,
            "dst_port": row.dst_port,
            "protocol": row.protocol,
            "packets": row.packets,
            "bytes": row.bytes,
            "received_at": row.received_at,
        } for row in recent],
    }
