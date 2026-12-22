# This module connects API requests to GNS3 services (API integrations).
from fastapi import APIRouter, HTTPException
from urllib.parse import quote

from backend.services.gns3 import Gns3Unavailable, gns3_base_url, gns3_get, normalize_gns3_topology

router = APIRouter(prefix="/api/integrations/gns3", tags=["GNS3 integration"])


# Turns controller errors into clear API responses.
def _translate_error(exc: Gns3Unavailable):
    code = 503 if not gns3_base_url() else 502
    raise HTTPException(status_code=code, detail=str(exc)) from exc


# Returns whether the GNS3 controller can be reached.
@router.get("/status")
async def gns3_status():
    if not gns3_base_url():
        return {
            "configured": False,
            "connected": False,
            "base_url": None,
            "message": "Set NETRA_GNS3_URL in the backend environment, then restart NETRA.",
        }
    try:
        version = await gns3_get("/version")
    except Gns3Unavailable as exc:
        return {"configured": True, "connected": False, "base_url": gns3_base_url(), "message": str(exc)}
    return {
        "configured": True,
        "connected": True,
        "base_url": gns3_base_url(),
        "version": version.get("version") if isinstance(version, dict) else str(version),
        "message": "Connected to GNS3 controller.",
    }


# Returns project names from the connected controller.
@router.get("/projects")
async def list_gns3_projects():
    try:
        projects = await gns3_get("/projects")
    except Gns3Unavailable as exc:
        _translate_error(exc)
    if not isinstance(projects, list):
        raise HTTPException(status_code=502, detail="GNS3 returned an invalid project list.")
    return [{
        "project_id": project.get("project_id") or project.get("id"),
        "name": project.get("name") or project.get("project_id") or "Unnamed GNS3 project",
        "status": project.get("status"),
        "filename": project.get("filename"),
    } for project in projects if isinstance(project, dict)]


# Reads the selected GNS3 project topology for import.
@router.get("/projects/{project_id}/topology")
async def get_gns3_topology(project_id: str):
    safe_id = quote(project_id, safe="")
    try:
        all_projects = await gns3_get("/projects")
        project = next((item for item in all_projects if str(item.get("project_id") or item.get("id")) == project_id), None)
        if not project:
            raise HTTPException(status_code=404, detail="GNS3 project not found.")
        nodes = await gns3_get(f"/projects/{safe_id}/nodes")
        links = await gns3_get(f"/projects/{safe_id}/links")
    except Gns3Unavailable as exc:
        _translate_error(exc)
    if not isinstance(nodes, list) or not isinstance(links, list):
        raise HTTPException(status_code=502, detail="GNS3 returned an invalid node or link list.")
    return normalize_gns3_topology(project, nodes, links)
