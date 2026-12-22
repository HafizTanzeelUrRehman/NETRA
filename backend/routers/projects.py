# This module handles network project(s) and saved canvas versions .
import json
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from backend import models
from backend.database import get_db
from backend.feature_schemas import ProjectCreate, ProjectRename, ProjectSnapshotCreate, ProjectDeviceBinding

router = APIRouter(prefix="/api/projects", tags=["projects"])


# Builds the API view for one saved snapshot.
def _snapshot_payload(snapshot: models.NetworkProjectSnapshot) -> dict[str, Any]:
    return {
        "id": snapshot.id,
        "project_id": snapshot.project_id,
        "version": snapshot.version,
        "label": snapshot.label,
        "created_at": snapshot.created_at,
    }


# Builds the API view for one project.
def _project_payload(project: models.NetworkProject) -> dict[str, Any]:
    latest = project.snapshots[0] if project.snapshots else None
    return {
        "id": project.id,
        "name": project.name,
        "description": project.description,
        "gns3_project_id": project.gns3_project_id,
        "created_at": project.created_at,
        "updated_at": project.updated_at,
        "snapshot_count": len(project.snapshots),
        "latest_version": latest.version if latest else None,
    }


# Stores one project canvas version for later restore.
def _save_snapshot(db: Session, project: models.NetworkProject, canvas: dict[str, Any], label: str | None):
    nodes, edges = _validate_canvas(canvas)
    snapshot_json = json.dumps(canvas, separators=(",", ":"), ensure_ascii=False)
    if len(snapshot_json.encode("utf-8")) > 25 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Project snapshot must be 25 MB or smaller.")
    latest_version = db.query(models.NetworkProjectSnapshot.version).filter(
        models.NetworkProjectSnapshot.project_id == project.id
    ).order_by(models.NetworkProjectSnapshot.version.desc()).first()
    version = (latest_version[0] if latest_version else 0) + 1
    snapshot = models.NetworkProjectSnapshot(
        project_id=project.id,
        version=version,
        label=(label.strip()[:120] if label and label.strip() else None),
        canvas_json=snapshot_json,
        created_at=datetime.utcnow(),
    )
    project.updated_at = datetime.utcnow()
    db.add(snapshot)
    db.commit()
    db.refresh(snapshot)
    return snapshot


# Links selected devices to a project after checking them.
def _bind_project_devices(db: Session, project_id: int, device_ids: list[int], strict: bool = True) -> list[str]:
    clean_ids = sorted({int(value) for value in device_ids if int(value) > 0})
    if not clean_ids:
        return []
    devices = db.query(models.Device).filter(models.Device.id.in_(clean_ids)).all()
    missing_ids = set(clean_ids) - {device.id for device in devices}
    if missing_ids and strict:
        raise HTTPException(status_code=400, detail="Some canvas devices are not saved in the device inventory.")
    conflict = next((device for device in devices if device.project_id not in (None, project_id)), None)
    if conflict and strict:
        raise HTTPException(status_code=409, detail=f"{conflict.name} already belongs to another project.")
    for device in devices:
        if device.project_id is None or device.project_id == project_id:
            device.project_id = project_id
    return ([device.name for device in devices if device.project_id not in (None, project_id)]
            + [f"device {device_id} (not in inventory)" for device_id in sorted(missing_ids)])


# These checks makes sure the canvas can be restored safely.
def _validate_canvas(canvas: dict[str, Any]):
    nodes = canvas.get("nodes", [])
    edges = canvas.get("edges", [])
    if not isinstance(nodes, list) or not isinstance(edges, list):
        raise HTTPException(status_code=400, detail="Project canvas must contain nodes and edges lists.")
    if len(nodes) > 5000 or len(edges) > 10000:
        raise HTTPException(status_code=413, detail="Project snapshot exceeds the supported topology size.")
    try:
        json.dumps(canvas, allow_nan=False)
    except (TypeError, ValueError) as exc:
        raise HTTPException(status_code=400, detail="Project canvas contains unsupported values.") from exc
    return nodes, edges


# Returns project summaries for the workspace.
@router.get("")
def list_projects(db: Session = Depends(get_db)):
    projects = db.query(models.NetworkProject).order_by(models.NetworkProject.updated_at.desc()).all()
    return [_project_payload(project) for project in projects]


# Creates a project and saves its first canvas version.
@router.post("", status_code=status.HTTP_201_CREATED)
def create_project(payload: ProjectCreate, db: Session = Depends(get_db)):
    _validate_canvas(payload.canvas)
    project = models.NetworkProject(name=payload.name, description=payload.description)
    db.add(project)
    db.flush()
    _bind_project_devices(db, project.id, payload.device_ids)
    snapshot = _save_snapshot(db, project, payload.canvas, "Initial version")
    return {**_project_payload(project), "snapshot": _snapshot_payload(snapshot)}


# Returns one project and its current canvas.
@router.get("/{project_id}")
def get_project(project_id: int, db: Session = Depends(get_db)):
    project = db.query(models.NetworkProject).filter(models.NetworkProject.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found.")
    latest = project.snapshots[0] if project.snapshots else None
    return {
        **_project_payload(project),
        "canvas": json.loads(latest.canvas_json) if latest else {"nodes": [], "edges": []},
    }


# Links selected inventory devices to the project.
@router.put("/{project_id}/devices")
def bind_project_devices(
    project_id: int,
    payload: ProjectDeviceBinding,
    db: Session = Depends(get_db),
):
    project = db.query(models.NetworkProject).filter(models.NetworkProject.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found.")
    conflicts = _bind_project_devices(db, project_id, payload.device_ids, strict=False)
    db.commit()
    return {"project_id": project_id, "bound": max(0, len(payload.device_ids) - len(conflicts)), "conflicts": conflicts}


# Changes the project display name.
@router.put("/{project_id}")
def rename_project(project_id: int, payload: ProjectRename, db: Session = Depends(get_db)):
    project = db.query(models.NetworkProject).filter(models.NetworkProject.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found.")
    project.name = payload.name
    project.description = payload.description
    project.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(project)
    return _project_payload(project)


# Removes a project and its saved canvas versions.
@router.delete("/{project_id}")
def delete_project(project_id: int, db: Session = Depends(get_db)):
    project = db.query(models.NetworkProject).filter(models.NetworkProject.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found.")
    db.query(models.Device).filter(models.Device.project_id == project_id).update(
        {models.Device.project_id: None}, synchronize_session=False
    )
    db.delete(project)
    db.commit()
    return {"id": project_id, "deleted": True}


# Returns saved canvas versions for the project.
@router.get("/{project_id}/snapshots")
def list_snapshots(project_id: int, db: Session = Depends(get_db)):
    project = db.query(models.NetworkProject).filter(models.NetworkProject.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found.")
    return [_snapshot_payload(snapshot) for snapshot in project.snapshots]


# Saves the current canvas as a new project version.
@router.post("/{project_id}/snapshots", status_code=status.HTTP_201_CREATED)
def create_snapshot(project_id: int, payload: ProjectSnapshotCreate, db: Session = Depends(get_db)):
    project = db.query(models.NetworkProject).filter(models.NetworkProject.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found.")
    _bind_project_devices(db, project.id, payload.device_ids)
    snapshot = _save_snapshot(db, project, payload.canvas, payload.label)
    return _snapshot_payload(snapshot)


# Returns one saved canvas version.
@router.get("/{project_id}/snapshots/{snapshot_id}")
def get_snapshot(project_id: int, snapshot_id: int, db: Session = Depends(get_db)):
    snapshot = db.query(models.NetworkProjectSnapshot).filter(
        models.NetworkProjectSnapshot.id == snapshot_id,
        models.NetworkProjectSnapshot.project_id == project_id,
    ).first()
    if not snapshot:
        raise HTTPException(status_code=404, detail="Project version not found.")
    return {**_snapshot_payload(snapshot), "canvas": json.loads(snapshot.canvas_json)}


# Saves the link to an external GNS3 project.
@router.put("/{project_id}/gns3")
def link_gns3_project(project_id: int, payload: dict[str, str | None], db: Session = Depends(get_db)):
    project = db.query(models.NetworkProject).filter(models.NetworkProject.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found.")
    remote_id = payload.get("gns3_project_id")
    project.gns3_project_id = remote_id.strip() if remote_id and remote_id.strip() else None
    project.updated_at = datetime.utcnow()
    db.commit()
    return _project_payload(project)
