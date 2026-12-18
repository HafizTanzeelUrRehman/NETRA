# This module handles device ping checks and history.
import asyncio
import ipaddress
from typing import List
from fastapi import APIRouter, Body, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from backend.database import get_db
from backend import crud, schemas, models
from backend.services.ping import execute_ping

router = APIRouter(prefix="/api/monitoring", tags=["monitoring"])


@router.post("/check-ips")
async def check_ip_addresses(ip_addresses: List[str] = Body(...)):
    """Ping canvas-only devices without creating inventory records or history rows."""
    if len(ip_addresses) > 500:
        raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="A canvas ping sweep is limited to 500 addresses.")
    normalized = []
    for value in ip_addresses:
        try:
            address = str(ipaddress.IPv4Address(value))
        except (ipaddress.AddressValueError, TypeError):
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=f"Invalid IPv4 address: {value!r}.") from None
        if address not in normalized:
            normalized.append(address)

    checks = await asyncio.gather(*(execute_ping(address) for address in normalized))
    return [
        {"ip_address": address, "status": result[0], "latency_ms": result[1], "details": result[2]}
        for address, result in zip(normalized, checks)
    ]


@router.post("/check/{device_id}")
async def check_device_now(device_id: int, db: Session = Depends(get_db)):
    """
    Manually triggers an immediate ICMP ping check for a registered device.
    Updates the device status and persists a record in the monitoring history.
    """
    device = crud.get_device(db, device_id)
    if not device:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Device with ID {device_id} not found."
        )

    # Execute safe async ping
    ping_status, latency_ms, details = await execute_ping(device.ip_address)

    # Persist log entry and update device cached status
    log_entry = crud.add_monitoring_log(
        db=db,
        device_id=device.id,
        status=ping_status,
        latency_ms=latency_ms,
        details=details
    )

    return {
        "device_id": device.id,
        "name": device.name,
        "ip_address": device.ip_address,
        "status": ping_status,
        "latency_ms": latency_ms,
        "details": details,
        "checked_at": log_entry.checked_at
    }


@router.post("/check-all")
async def check_all_monitored_devices(db: Session = Depends(get_db)):
    """
    Manually triggers an immediate check across all devices with monitoring enabled.
    """
    devices = (
        db.query(models.Device)
        .filter(models.Device.monitoring_enabled.is_(True))
        .all()
    )

    results = []
    for d in devices:
        ping_status, latency_ms, details = await execute_ping(d.ip_address)
        log_entry = crud.add_monitoring_log(
            db=db,
            device_id=d.id,
            status=ping_status,
            latency_ms=latency_ms,
            details=details
        )
        results.append({
            "device_id": d.id,
            "name": d.name,
            "ip_address": d.ip_address,
            "status": ping_status,
            "latency_ms": latency_ms
        })

    return {
        "total_checked": len(results),
        "results": results
    }


@router.get("/history/{device_id}", response_model=List[schemas.MonitoringLogResponse])
def get_device_monitoring_history(
    device_id: int,
    limit: int = Query(30, ge=1, le=200),
    db: Session = Depends(get_db)
):
    """
    Retrieves chronological monitoring history logs for a specific device.
    """
    device = crud.get_device(db, device_id)
    if not device:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Device with ID {device_id} not found."
        )

    return crud.get_device_logs(db, device_id=device_id, limit=limit)
