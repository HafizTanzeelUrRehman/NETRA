# This module handles device inventory requests.
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from backend.database import get_db
from backend import crud, schemas, models

router = APIRouter(prefix="/api/devices", tags=["devices"])


@router.get("/stats", response_model=schemas.DeviceStatsResponse)
def get_device_statistics(db: Session = Depends(get_db)):
    """Retrieve aggregate statistics for dashboard display."""
    return crud.get_device_stats(db)


@router.get("", response_model=List[schemas.DeviceResponse])
def list_devices(
    search: Optional[str] = Query(None, description="Search by name, IP or location"),
    device_type: Optional[str] = Query(None, description="Filter by device type (Router, Switch, etc.)"),
    project_id: Optional[int] = Query(None, ge=1),
    unassigned_only: bool = Query(False),
    skip: int = Query(0, ge=0),
    limit: int = Query(200, ge=1, le=500),
    db: Session = Depends(get_db)
):
    """Retrieve list of registered devices with optional search and type filtering."""
    return crud.get_devices(
        db, search=search, device_type=device_type, skip=skip, limit=limit,
        project_id=project_id, unassigned_only=unassigned_only,
    )


@router.get("/{device_id}", response_model=schemas.DeviceResponse)
def get_device_by_id(device_id: int, db: Session = Depends(get_db)):
    """Retrieve a single registered device by ID."""
    device = crud.get_device(db, device_id)
    if not device:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Device with ID {device_id} not found."
        )
    return device


@router.post("", response_model=schemas.DeviceResponse, status_code=status.HTTP_201_CREATED)
def register_device(device_in: schemas.DeviceCreate, db: Session = Depends(get_db)):
    """
    Register an authorized network device.
    Validates IPv4 format and prevents duplicate IP registrations.
    """
    if device_in.project_id and not db.query(models.NetworkProject.id).filter(
        models.NetworkProject.id == device_in.project_id
    ).first():
        raise HTTPException(status_code=404, detail="NETRA project not found.")
    # Check for existing device with the same IP
    existing = crud.get_device_by_ip(db, device_in.ip_address)
    if existing:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"A device with IP address '{device_in.ip_address}' is already registered (Name: '{existing.name}'). Duplicate IP addresses are not permitted."
        )

    return crud.create_device(db, device_in)


@router.put("/{device_id}", response_model=schemas.DeviceResponse)
def update_device_by_id(
    device_id: int,
    device_in: schemas.DeviceUpdate,
    db: Session = Depends(get_db)
):
    """
    Update an existing device.
    Validates IP address uniqueness if the IP is being modified.
    """
    db_device = crud.get_device(db, device_id)
    if not db_device:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Device with ID {device_id} not found."
        )
    if device_in.project_id and not db.query(models.NetworkProject.id).filter(
        models.NetworkProject.id == device_in.project_id
    ).first():
        raise HTTPException(status_code=404, detail="NETRA project not found.")

    # Check for duplicate IP if changing IP
    if device_in.ip_address and device_in.ip_address != db_device.ip_address:
        conflict = crud.get_device_by_ip(db, device_in.ip_address)
        if conflict and conflict.id != device_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot update: IP address '{device_in.ip_address}' is already in use by '{conflict.name}'."
            )

    return crud.update_device(db, db_device, device_in)


@router.delete("/{device_id}", status_code=status.HTTP_200_OK)
def delete_device_by_id(device_id: int, db: Session = Depends(get_db)):
    """Delete a registered device and its associated monitoring logs."""
    deleted = crud.delete_device(db, device_id)
    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Device with ID {device_id} not found."
        )
    return {"message": f"Device {device_id} successfully deleted.", "id": device_id}
