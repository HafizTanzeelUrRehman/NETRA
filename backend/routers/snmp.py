# This module handles device polling and SNMP history requests.
from typing import List
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from backend.database import get_db
from backend import crud, schemas, models
from backend.services.snmp import snmp_poller

router = APIRouter(prefix="/api/snmp", tags=["snmp"])


@router.get("/device/{device_id}", response_model=schemas.DeviceSnmpInfoResponse)
def get_device_snmp_details(device_id: int, db: Session = Depends(get_db)):
    """
    Retrieves current SNMP system information, interfaces, and resource support status.
    """
    device = crud.get_device(db, device_id)
    if not device:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Device with ID {device_id} not found."
        )

    interfaces = crud.get_device_interfaces(db, device_id)

    return schemas.DeviceSnmpInfoResponse(
        device_id=device.id,
        name=device.name,
        ip_address=device.ip_address,
        snmp_enabled=device.snmp_enabled,
        snmp_version=device.snmp_version,
        sys_name=device.sys_name,
        sys_descr=device.sys_descr,
        sys_uptime_seconds=device.sys_uptime,
        cpu_percent=device.cpu_utilization,
        memory_percent=device.memory_utilization,
        is_cpu_supported=device.cpu_utilization is not None,
        is_memory_supported=device.memory_utilization is not None,
        last_polled_at=device.last_snmp_polled_at,
        status="ONLINE" if device.last_snmp_polled_at else "UNKNOWN",
        interfaces=interfaces
    )


@router.post("/poll/{device_id}", response_model=schemas.DeviceSnmpInfoResponse)
async def poll_device_snmp(device_id: int, db: Session = Depends(get_db)):
    """
    Triggers an on-demand SNMP poll for a registered device.
    Collects sysInfo, interfaces, CPU, and memory; calculates bandwidth differences;
    and saves audit logs in the database.
    """
    device = crud.get_device(db, device_id)
    if not device:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Device with ID {device_id} not found."
        )

    if not device.snmp_enabled:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"SNMP monitoring is currently disabled for device '{device.name}'."
        )

    # Perform async SNMP collection
    poll_results = await snmp_poller.collect_metrics(device)

    # Save resource metrics in DB
    crud.add_device_resource_metric(db, device.id, poll_results)

    # Sync interfaces and compute bandwidth deltas
    synced_interfaces = []
    if poll_results.get("interfaces"):
        synced_interfaces = crud.sync_device_interfaces(
            db=db,
            device_id=device.id,
            interfaces_data=poll_results["interfaces"]
        )
    else:
        synced_interfaces = crud.get_device_interfaces(db, device.id)

    db.refresh(device)

    return schemas.DeviceSnmpInfoResponse(
        device_id=device.id,
        name=device.name,
        ip_address=device.ip_address,
        snmp_enabled=device.snmp_enabled,
        snmp_version=device.snmp_version,
        sys_name=device.sys_name,
        sys_descr=device.sys_descr,
        sys_uptime_seconds=device.sys_uptime,
        cpu_percent=device.cpu_utilization,
        memory_percent=device.memory_utilization,
        is_cpu_supported=poll_results.get("is_cpu_supported", False),
        is_memory_supported=poll_results.get("is_memory_supported", False),
        last_polled_at=device.last_snmp_polled_at,
        status=poll_results.get("status", "SUCCESS"),
        error_message=poll_results.get("error_message"),
        interfaces=synced_interfaces
    )


@router.post("/poll-all")
async def poll_all_snmp_devices(db: Session = Depends(get_db)):
    """
    Executes an SNMP polling sweep across all authorized devices with SNMP enabled.
    """
    devices = (
        db.query(models.Device)
        .filter(models.Device.snmp_enabled.is_(True))
        .filter(models.Device.monitoring_enabled.is_(True))
        .all()
    )

    results = []
    for dev in devices:
        poll_res = await snmp_poller.collect_metrics(dev)
        crud.add_device_resource_metric(db, dev.id, poll_res)
        if poll_res.get("interfaces"):
            crud.sync_device_interfaces(db, dev.id, poll_res["interfaces"])

        results.append({
            "device_id": dev.id,
            "name": dev.name,
            "ip_address": dev.ip_address,
            "status": poll_res.get("status", "SUCCESS"),
            "cpu_percent": poll_res.get("cpu_percent"),
            "memory_percent": poll_res.get("memory_percent"),
            "interfaces_count": len(poll_res.get("interfaces", []))
        })

    return {
        "total_polled": len(results),
        "devices": results
    }


@router.get("/interfaces/{device_id}", response_model=List[schemas.DeviceInterfaceResponse])
def get_interfaces(device_id: int, db: Session = Depends(get_db)):
    """
    Retrieves all discovered interfaces and latest calculated bandwidth for a device.
    """
    device = crud.get_device(db, device_id)
    if not device:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Device with ID {device_id} not found."
        )

    return crud.get_device_interfaces(db, device_id)


@router.get("/metrics/{device_id}", response_model=List[schemas.DeviceResourceMetricResponse])
def get_resource_metrics_history(
    device_id: int,
    limit: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db)
):
    """
    Retrieves historical CPU, memory, and uptime metrics for time-series charts.
    """
    device = crud.get_device(db, device_id)
    if not device:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Device with ID {device_id} not found."
        )

    return crud.get_device_resource_history(db, device_id=device_id, limit=limit)


@router.get("/interfaces/{interface_id}/metrics", response_model=List[schemas.InterfaceMetricLogResponse])
def get_interface_throughput_history(
    interface_id: int,
    limit: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db)
):
    """
    Retrieves historical throughput / bandwidth logs for a specific interface.
    """
    return crud.get_interface_metric_history(db, interface_id=interface_id, limit=limit)
