# This module handles device config snapshots and SSH backup requests used for recovery .
import hashlib
import re
from datetime import datetime, timedelta
from difflib import unified_diff
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import PlainTextResponse
from sqlalchemy.orm import Session

from backend import feature_schemas, models
from backend.database import get_db
from backend.services.auth_service import User, get_current_user_optional
from backend.services.auth_service import require_admin
from backend.services.secret_crypto import encrypt_secret
from backend.services.ssh_config_backup import test_ssh_device, backup_ssh_device, HostKeyMismatch

router = APIRouter(prefix="/api/config-backups", tags=["device config backups"])


# Builds a short summary for a config snapshot.
def _snapshot_summary(snapshot: models.DeviceConfigSnapshot) -> dict:
    return {
        "id": snapshot.id,
        "device_id": snapshot.device_id,
        "version": snapshot.version,
        "label": snapshot.label,
        "source": snapshot.source,
        "sha256": snapshot.sha256,
        "is_last_known_good": snapshot.is_last_known_good,
        "created_by": snapshot.created_by,
        "created_at": snapshot.created_at,
        "size_bytes": len(snapshot.config_text.encode("utf-8")),
    }


# Loads one device or returns an API not found response.
def _get_device(db: Session, device_id: int) -> models.Device:
    device = db.query(models.Device).filter(models.Device.id == device_id).first()
    if not device:
        raise HTTPException(status_code=404, detail="Device not found in the monitoring inventory.")
    return device


# Loads one snapshot after checking its owning device.
def _get_snapshot(db: Session, device_id: int, snapshot_id: int) -> models.DeviceConfigSnapshot:
    snapshot = db.query(models.DeviceConfigSnapshot).filter(
        models.DeviceConfigSnapshot.id == snapshot_id,
        models.DeviceConfigSnapshot.device_id == device_id,
    ).first()
    if not snapshot:
        raise HTTPException(status_code=404, detail="Configuration snapshot not found for this device.")
    return snapshot


# Returns SSH backup settings without exposing saved secrets.
@router.get('/devices/{device_id}/ssh-settings')
def get_ssh_backup_settings(device_id: int, db: Session = Depends(get_db)):
    _get_device(db, device_id)
    row = db.query(models.DeviceSshBackup).filter(models.DeviceSshBackup.device_id == device_id).first()
    if not row:
        return {'device_id': device_id, 'configured': False, 'username': '', 'port': 22,
                'host_key_fingerprint': '', 'interval_minutes': 1440, 'enabled': False,
                'last_status': None, 'last_error': None, 'last_run_at': None}
    return {
        'device_id': device_id, 'configured': True, 'username': row.username, 'port': row.port,
        'host_key_fingerprint': row.host_key_fingerprint or '', 'interval_minutes': row.interval_minutes,
        'enabled': row.enabled, 'last_status': row.last_status, 'last_error': row.last_error,
        'last_run_at': row.last_run_at,
    }


# Saves SSH settings after the host key is trusted.
@router.put('/devices/{device_id}/ssh-settings')
def put_ssh_backup_settings(
    device_id: int,
    payload: feature_schemas.DeviceSshBackupSettingsUpdate,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
):
    _get_device(db, device_id)
    row = db.query(models.DeviceSshBackup).filter(models.DeviceSshBackup.device_id == device_id).first()
    if row is None:
        row = models.DeviceSshBackup(device_id=device_id, username=payload.username, password_encrypted='')
        db.add(row)
    secret = (payload.password or '').strip()
    if secret:
        try:
            row.password_encrypted = encrypt_secret(secret)
        except RuntimeError as exc:
            db.rollback()
            raise HTTPException(status_code=503, detail=str(exc)) from exc
    if not row.password_encrypted:
        raise HTTPException(status_code=400, detail='Enter the SSH password before saving this device.')
    if payload.enabled and not payload.host_key_fingerprint:
        raise HTTPException(status_code=400, detail='Test SSH first and trust the returned host key before enabling scheduled backups.')
    row.username = payload.username
    row.port = payload.port
    row.host_key_fingerprint = payload.host_key_fingerprint
    row.interval_minutes = payload.interval_minutes
    row.enabled = payload.enabled
    row.next_run_at = datetime.utcnow() + timedelta(minutes=payload.interval_minutes) if payload.enabled else None
    db.commit()
    db.refresh(row)
    return get_ssh_backup_settings(device_id, db)


# Checks SSH access and host key trust for one device.
@router.post('/devices/{device_id}/ssh-test')
async def post_ssh_backup_test(
    device_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
):
    try:
        return await test_ssh_device(db, device_id)
    except HostKeyMismatch as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail='SSH connection or authentication failed. Check address, port, credentials, and device SSH settings.') from exc


# Reads and saves a config snapshot from the selected device.
@router.post('/devices/{device_id}/ssh-backup')
async def post_ssh_backup(
    device_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
):
    try:
        return await backup_ssh_device(db, device_id)
    except HostKeyMismatch as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail='Read-only configuration backup failed. Check the SSH credentials, trusted host key, and IOS show command access.') from exc


# Returns devices that can be selected for backup.
@router.get("/devices")
def list_inventory_devices(
    device_ids: list[int] = Query(default=[], max_length=500),
    db: Session = Depends(get_db),
):
    # Config backup selection is scoped to devices on the active canvas.
    # The saved fleet inventory can contain devices from older canvases.
    if not device_ids:
        return []
    devices = db.query(models.Device).filter(
        models.Device.id.in_(set(device_ids))
    ).order_by(models.Device.name.asc()).all()
    return [{"id": item.id, "name": item.name, "ip_address": item.ip_address, "device_type": item.device_type} for item in devices]


# Returns config versions saved for one device.
@router.get("/devices/{device_id}")
def list_device_snapshots(device_id: int, db: Session = Depends(get_db)):
    _get_device(db, device_id)
    snapshots = db.query(models.DeviceConfigSnapshot).filter(
        models.DeviceConfigSnapshot.device_id == device_id
    ).order_by(models.DeviceConfigSnapshot.version.desc()).all()
    return [_snapshot_summary(item) for item in snapshots]


# Creates a config version from the submitted text.
@router.post("/devices/{device_id}", status_code=201)
def create_config_snapshot(
    device_id: int,
    payload: feature_schemas.DeviceConfigSnapshotCreate,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_current_user_optional),
):
    _get_device(db, device_id)
    version = (db.query(models.DeviceConfigSnapshot.version)
               .filter(models.DeviceConfigSnapshot.device_id == device_id)
               .order_by(models.DeviceConfigSnapshot.version.desc())
               .limit(1).scalar() or 0) + 1
    snapshot = models.DeviceConfigSnapshot(
        device_id=device_id,
        version=version,
        label=payload.label.strip() if payload.label and payload.label.strip() else None,
        source=payload.source,
        config_text=payload.config_text,
        sha256=hashlib.sha256(payload.config_text.encode("utf-8")).hexdigest(),
        created_by=current_user.username if current_user else None,
    )
    db.add(snapshot)
    db.commit()
    db.refresh(snapshot)
    return _snapshot_summary(snapshot)


# Returns one saved config version.
@router.get("/devices/{device_id}/snapshots/{snapshot_id}")
def get_config_snapshot(device_id: int, snapshot_id: int, db: Session = Depends(get_db)):
    snapshot = _get_snapshot(db, device_id, snapshot_id)
    return {**_snapshot_summary(snapshot), "config_text": snapshot.config_text}


# Shows the text changes between two device versions.
@router.get("/devices/{device_id}/compare")
def compare_config_snapshots(
    device_id: int,
    left_id: int = Query(..., ge=1),
    right_id: int = Query(..., ge=1),
    db: Session = Depends(get_db),
):
    _get_device(db, device_id)
    left = _get_snapshot(db, device_id, left_id)
    right = _get_snapshot(db, device_id, right_id)
    diff = "".join(unified_diff(
        left.config_text.splitlines(keepends=True),
        right.config_text.splitlines(keepends=True),
        fromfile=f"v{left.version} {left.label or ''}".strip(),
        tofile=f"v{right.version} {right.label or ''}".strip(),
    ))
    return {"device_id": device_id, "left": _snapshot_summary(left), "right": _snapshot_summary(right), "identical": left.sha256 == right.sha256, "diff": diff[:300_000]}


# Marks a saved config as the last known good version.
@router.post("/devices/{device_id}/{snapshot_id}/mark-last-known-good")
def mark_last_known_good(device_id: int, snapshot_id: int, db: Session = Depends(get_db)):
    _get_device(db, device_id)
    selected = _get_snapshot(db, device_id, snapshot_id)
    db.query(models.DeviceConfigSnapshot).filter(
        models.DeviceConfigSnapshot.device_id == device_id
    ).update({models.DeviceConfigSnapshot.is_last_known_good: False}, synchronize_session=False)
    selected.is_last_known_good = True
    db.commit()
    db.refresh(selected)
    return _snapshot_summary(selected)


# Downloads the last known good config as text.
@router.get("/devices/{device_id}/restore-candidate")
def download_last_known_good(device_id: int, db: Session = Depends(get_db)):
    device = _get_device(db, device_id)
    snapshot = db.query(models.DeviceConfigSnapshot).filter(
        models.DeviceConfigSnapshot.device_id == device_id,
        models.DeviceConfigSnapshot.is_last_known_good.is_(True),
    ).first()
    if not snapshot:
        raise HTTPException(status_code=404, detail="No last-known-good snapshot is marked for this device.")
    safe_name = re.sub(r"[^A-Za-z0-9_.-]+", "_", device.name).strip("._") or f"device-{device.id}"
    return PlainTextResponse(
        snapshot.config_text,
        media_type="text/plain; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}-v{snapshot.version}-restore.txt"'},
    )
