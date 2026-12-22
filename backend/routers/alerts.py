# This module handles network nertwor alert requests and delivery settings.
from datetime import datetime, timedelta
from typing import Optional, List
from urllib.parse import urlparse
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from backend.database import get_db
from backend import schemas, crud
from backend.services.auth_service import get_current_user_optional, require_admin, User
from backend import feature_schemas, models
from backend.services.alert_delivery import delivery_configuration, send_delivery_test
from backend.services.secret_crypto import encrypt_secret

router = APIRouter(prefix="/api/alerts", tags=["alerts"])


@router.get("", response_model=List[schemas.AlertResponse])
def list_alerts(
    state: Optional[str] = Query(None, description="Filter by state (ACTIVE, ACKNOWLEDGED, RESOLVED, ALL)"),
    severity: Optional[str] = Query(None, description="Filter by severity (CRITICAL, WARNING, INFO, ALL)"),
    device_id: Optional[int] = Query(None, description="Filter by device ID"),
    alert_type: Optional[str] = Query(None, description="Filter by alert type"),
    is_anomaly: Optional[bool] = Query(None, description="Filter by anomaly status"),
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
    db: Session = Depends(get_db)
):
    """Retrieves all generated network alerts and anomaly events."""
    alerts = crud.get_alerts(
        db,
        state=state,
        severity=severity,
        device_id=device_id,
        alert_type=alert_type,
        is_anomaly=is_anomaly,
        skip=skip,
        limit=limit
    )

    # Attach device_name for convenience
    results = []
    for a in alerts:
        res = schemas.AlertResponse.model_validate(a)
        res.device_name = a.device.name if a.device else None
        results.append(res)
    return results


@router.get("/stats", response_model=schemas.AlertStats)
def get_alert_statistics(db: Session = Depends(get_db)):
    """Returns aggregated alert counts by state, severity, and anomaly classification."""
    stats = crud.get_alert_stats(db)
    return schemas.AlertStats(**stats)


# Returns the delivery status from saved data.
@router.get("/delivery-status")
def get_delivery_status(db: Session = Depends(get_db)):
    counts = {}
    for state, count in db.query(models.AlertDelivery.state, func.count(models.AlertDelivery.id)).group_by(models.AlertDelivery.state).all():
        counts[state.lower()] = count
    return {**delivery_configuration(db), "queue": counts}


# Returns the delivery settings from saved data.
@router.get("/delivery-settings")
def get_delivery_settings(db: Session = Depends(get_db)):
    return delivery_configuration(db)


# Updates delivery settings with the submitted values.
@router.put("/delivery-settings")
def update_delivery_settings(
    payload: feature_schemas.AlertDeliverySettingsUpdate,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
):
    row = db.get(models.AlertDeliverySettings, 1)
    if row is None:
        row = models.AlertDeliverySettings(id=1)
        db.add(row)
    values = payload.model_dump(exclude_unset=True)
    for field in ('webhook_url', 'smtp_host', 'smtp_port', 'smtp_username', 'smtp_from', 'email_to', 'smtp_starttls', 'smtp_ssl'):
        if field in values:
            value = values[field]
            setattr(row, field, value.strip() if isinstance(value, str) and value.strip() else None if isinstance(value, str) else value)
    try:
        if (values.get('webhook_token') or '').strip():
            row.webhook_token_encrypted = encrypt_secret(values['webhook_token'])
        if (values.get('smtp_password') or '').strip():
            row.smtp_password_encrypted = encrypt_secret(values['smtp_password'])
    except RuntimeError as exc:
        db.rollback()
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    db.commit()
    return delivery_configuration(db)


# Sends a test message through the selected alert channel.
@router.post("/delivery-settings/test")
async def test_delivery_channel(
    payload: feature_schemas.AlertDeliveryTest,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
):
    try:
        await send_delivery_test(db, payload.channel)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"{payload.channel.title()} delivery test failed. Check the saved connection details.") from exc
    return {"channel": payload.channel, "sent": True}


# Lists alert deliveries that match the requested filters.
@router.get("/deliveries")
def list_alert_deliveries(limit: int = Query(25, ge=1, le=100), db: Session = Depends(get_db)):
    rows = (db.query(models.AlertDelivery)
            .order_by(models.AlertDelivery.created_at.desc())
            .limit(limit).all())
    results = []
    for row in rows:
        target = row.target
        if row.channel == "WEBHOOK":
            target = urlparse(target).hostname or "configured webhook"
        elif "@" in target:
            local, domain = target.rsplit("@", 1)
            target = f"{local[:1]}***@{domain}"
        safe_error = (row.last_error or "").replace(row.target, "[configured target]")[:500]
        results.append({
            "id": row.id,
            "alert_id": row.alert_id,
            "alert_title": row.alert.title if row.alert else None,
            "channel": row.channel,
            "target": target,
            "state": row.state,
            "attempts": row.attempts,
            "last_error": safe_error or None,
            "created_at": row.created_at,
            "updated_at": row.updated_at,
        })
    return results


# Pauses notifications until the alert silence expires.
@router.post("/{alert_id}/silence", response_model=schemas.AlertResponse)
def silence_alert(
    alert_id: int,
    payload: feature_schemas.AlertSilenceCreate,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_current_user_optional),
):
    alert = crud.get_alert(db, alert_id)
    if not alert:
        raise HTTPException(status_code=404, detail=f"Alert with ID {alert_id} not found.")
    alert.silenced_until = datetime.utcnow() + timedelta(minutes=payload.duration_minutes)
    alert.silenced_by = current_user.username if current_user else "Administrator"
    alert.silenced_reason = payload.reason.strip() if payload.reason and payload.reason.strip() else None
    db.commit()
    db.refresh(alert)
    result = schemas.AlertResponse.model_validate(alert)
    result.device_name = alert.device.name if alert.device else None
    return result


# Removes a temporary silence from an alert.
@router.delete("/{alert_id}/silence", response_model=schemas.AlertResponse)
def unsilence_alert(
    alert_id: int,
    db: Session = Depends(get_db),
):
    alert = crud.get_alert(db, alert_id)
    if not alert:
        raise HTTPException(status_code=404, detail=f"Alert with ID {alert_id} not found.")
    alert.silenced_until = None
    alert.silenced_by = None
    alert.silenced_reason = None
    db.commit()
    db.refresh(alert)
    result = schemas.AlertResponse.model_validate(alert)
    result.device_name = alert.device.name if alert.device else None
    return result


# Returns one alert with its current delivery details.
@router.get("/{alert_id}", response_model=schemas.AlertResponse)
def get_alert_details(alert_id: int, db: Session = Depends(get_db)):
    alert = crud.get_alert(db, alert_id)
    if not alert:
        raise HTTPException(status_code=404, detail=f"Alert with ID {alert_id} not found.")
    res = schemas.AlertResponse.model_validate(alert)
    res.device_name = alert.device.name if alert.device else None
    return res


@router.post("", response_model=schemas.AlertResponse, status_code=status.HTTP_201_CREATED)
def create_custom_alert(
    alert_in: schemas.AlertCreate,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_current_user_optional)
):
    """Manually creates or updates a network alert (with duplicate suppression)."""
    alert = crud.create_or_update_alert(db, alert_in)
    res = schemas.AlertResponse.model_validate(alert)
    res.device_name = alert.device.name if alert.device else None
    return res


@router.post("/{alert_id}/acknowledge", response_model=schemas.AlertResponse)
def acknowledge_alert(
    alert_id: int,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_current_user_optional)
):
    """Transitions an alert from ACTIVE to ACKNOWLEDGED state."""
    username = current_user.username if current_user else "Administrator"
    updated = crud.update_alert_state(db, alert_id, "ACKNOWLEDGED", username)
    if not updated:
        raise HTTPException(status_code=404, detail=f"Alert with ID {alert_id} not found.")
    res = schemas.AlertResponse.model_validate(updated)
    res.device_name = updated.device.name if updated.device else None
    return res


@router.post("/{alert_id}/resolve", response_model=schemas.AlertResponse)
def resolve_alert(
    alert_id: int,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_current_user_optional)
):
    """Transitions an alert to RESOLVED state."""
    username = current_user.username if current_user else "Administrator"
    updated = crud.update_alert_state(db, alert_id, "RESOLVED", username)
    if not updated:
        raise HTTPException(status_code=404, detail=f"Alert with ID {alert_id} not found.")
    res = schemas.AlertResponse.model_validate(updated)
    res.device_name = updated.device.name if updated.device else None
    return res


@router.delete("/{alert_id}")
def delete_alert(
    alert_id: int,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_current_user_optional)
):
    """Permanently purges an alert record."""
    alert = crud.get_alert(db, alert_id)
    if not alert:
        raise HTTPException(status_code=404, detail=f"Alert with ID {alert_id} not found.")
    db.delete(alert)
    db.commit()
    return {"message": f"Alert {alert_id} successfully deleted.", "id": alert_id}
