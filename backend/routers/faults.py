# This module serves network fault and anomaly reports and finds the problems in the network.
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from backend.database import get_db
from backend import schemas, crud
from backend.services import fault_service

router = APIRouter(prefix="/api/faults", tags=["faults"])


@router.get("/evaluate", response_model=schemas.FaultDetectionReport)
def evaluate_network_faults(
    auto_generate_alerts: bool = Query(True, description="Whether to persist detected faults into the Alert table"),
    db: Session = Depends(get_db)
):
    """
    Evaluates all registered network devices for hard faults, threshold breaches,
    and statistical Z-score anomalies.
    """
    report = fault_service.evaluate_all_network_faults(db, auto_generate_alerts=auto_generate_alerts)
    return report


@router.get("/device/{device_id}", response_model=schemas.FaultDetectionReport)
def evaluate_device_faults(
    device_id: int,
    auto_generate_alerts: bool = Query(False, description="Whether to persist detected faults into the Alert table"),
    db: Session = Depends(get_db)
):
    """Evaluates faults and anomalies for a single device."""
    device = crud.get_device(db, device_id)
    if not device:
        raise HTTPException(status_code=404, detail=f"Device with ID {device_id} not found.")

    issues = fault_service.evaluate_device_faults(db, device, auto_generate_alerts=auto_generate_alerts)
    anomalies_count = sum(1 for i in issues if i.is_anomaly)
    hard_faults_count = len(issues) - anomalies_count

    return schemas.FaultDetectionReport(
        evaluated_at=schemas.datetime.utcnow(),
        total_issues=len(issues),
        anomalies_count=anomalies_count,
        hard_faults_count=hard_faults_count,
        issues=issues
    )


@router.get("/thresholds")
def get_fault_detection_thresholds():
    """Returns the active operational thresholds and statistical criteria used by the fault engine."""
    return {
        "thresholds": fault_service.DEFAULT_THRESHOLDS,
        "description": "Configurable operational bounds and statistical anomaly criteria."
    }
