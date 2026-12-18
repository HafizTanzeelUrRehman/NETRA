# This module serves network health and trend summaries.
from typing import Optional, List
from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from backend.database import get_db
from backend import schemas
from backend.services import analytics_service

router = APIRouter(prefix="/api/analytics", tags=["analytics"])


@router.get("/summary", response_model=schemas.NetworkPerformanceSummary)
def get_performance_summary(
    device_ids: Optional[List[int]] = Query(None, max_length=500),
    db: Session = Depends(get_db),
):
    """Returns an executive network performance summary with 24-hour historical comparisons."""
    return analytics_service.get_network_performance_summary(db, device_ids=device_ids)


@router.get("/availability", response_model=List[schemas.AvailabilityTrendItem])
def get_availability_trends(
    hours: int = Query(24, ge=1, le=720, description="Time window in hours"),
    device_id: Optional[int] = Query(None, description="Optional device ID filter"),
    device_ids: Optional[List[int]] = Query(None, max_length=500),
    db: Session = Depends(get_db)
):
    """Computes hourly availability trends based on historical ICMP logs."""
    return analytics_service.get_availability_trends(db, hours=hours, device_id=device_id, device_ids=device_ids)


@router.get("/latency", response_model=List[schemas.LatencyTrendItem])
def get_latency_trends(
    hours: int = Query(24, ge=1, le=720, description="Time window in hours"),
    device_id: Optional[int] = Query(None, description="Optional device ID filter"),
    device_ids: Optional[List[int]] = Query(None, max_length=500),
    db: Session = Depends(get_db)
):
    """Computes hourly min, avg, and max round-trip latency trends."""
    return analytics_service.get_latency_trends(db, hours=hours, device_id=device_id, device_ids=device_ids)


@router.get("/packet-loss", response_model=List[schemas.PacketLossItem])
def get_packet_loss_statistics(
    hours: int = Query(24, ge=1, le=720, description="Time window in hours"),
    device_ids: Optional[List[int]] = Query(None, max_length=500),
    db: Session = Depends(get_db)
):
    """Calculates packet loss percentage for each registered device."""
    return analytics_service.get_packet_loss_statistics(db, hours=hours, device_ids=device_ids)


@router.get("/bandwidth", response_model=List[schemas.BandwidthTrendItem])
def get_bandwidth_trends(
    hours: int = Query(24, ge=1, le=720, description="Time window in hours"),
    device_id: Optional[int] = Query(None, description="Optional device ID filter"),
    device_ids: Optional[List[int]] = Query(None, max_length=500),
    db: Session = Depends(get_db)
):
    """Returns aggregated inbound and outbound interface bandwidth utilization trends."""
    return analytics_service.get_bandwidth_trends(db, hours=hours, device_id=device_id, device_ids=device_ids)


@router.get("/resources", response_model=List[schemas.ResourceTrendItem])
def get_resource_trends(
    hours: int = Query(24, ge=1, le=720, description="Time window in hours"),
    device_id: Optional[int] = Query(None, description="Optional device ID filter"),
    device_ids: Optional[List[int]] = Query(None, max_length=500),
    db: Session = Depends(get_db)
):
    """Returns CPU and Memory utilization trends where supported by device MIBs."""
    return analytics_service.get_resource_trends(db, hours=hours, device_id=device_id, device_ids=device_ids)
