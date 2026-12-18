# This module handles topology graphs and Packet Tracer files.
from typing import List, Optional
from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status
from fastapi.responses import Response
from sqlalchemy.orm import Session

from backend.database import get_db
from backend import crud, schemas
from backend.services.graph_service import graph_engine
from backend.services.topology_service import run_topology_discovery
from backend.services.pkt_service import MAX_PKT_BYTES, export_pkt, import_pkt

router = APIRouter(prefix="/api/topology", tags=["topology"])


# Reads a Packet Tracer file and converts it to canvas data.
@router.post("/pkt/import")
async def import_packet_tracer_file(file: UploadFile = File(...)):
    if not (file.filename or "").lower().endswith(".pkt"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Choose a Cisco Packet Tracer .pkt file.")
    contents = await file.read(MAX_PKT_BYTES + 1)
    if len(contents) > MAX_PKT_BYTES:
        raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="Packet Tracer files must be 25 MB or smaller.")
    try:
        return import_pkt(contents)
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=f"Could not open this Packet Tracer file: {exc}") from exc


# Turns the current canvas into a Packet Tracer file.
@router.post("/pkt/export")
async def export_packet_tracer_file(project: dict):
    try:
        contents = export_pkt(project)
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    return Response(
        content=contents,
        media_type="application/octet-stream",
        headers={"Content-Disposition": 'attachment; filename="network-topology.pkt"'},
    )


@router.get("", response_model=schemas.TopologyGraphResponse)
def get_current_topology(db: Session = Depends(get_db)):
    """
    Retrieves the complete network graph representation (nodes, edges, metrics)
    for interactive canvas visualization.
    """
    return graph_engine.get_topology_snapshot(db)


@router.get("/connections", response_model=List[schemas.TopologyConnectionResponse])
def list_connections(db: Session = Depends(get_db)):
    """
    Lists all active physical or logical links between registered devices.
    """
    connections = crud.get_topology_connections(db)
    results = []
    for c in connections:
        src = crud.get_device(db, c.source_device_id)
        dst = crud.get_device(db, c.target_device_id)
        results.append(schemas.TopologyConnectionResponse(
            id=c.id,
            source_device_id=c.source_device_id,
            target_device_id=c.target_device_id,
            source_device_name=src.name if src else str(c.source_device_id),
            target_device_name=dst.name if dst else str(c.target_device_id),
            local_interface=c.local_interface,
            remote_interface=c.remote_interface,
            cable_type=c.cable_type,
            discovery_source=c.discovery_source,
            link_weight=c.link_weight,
            status=c.status,
            last_detected_at=c.last_detected_at,
            created_at=c.created_at
        ))
    return results


@router.post("/connections", response_model=schemas.TopologyConnectionResponse, status_code=status.HTTP_201_CREATED)
def create_connection(conn_in: schemas.TopologyConnectionCreate, db: Session = Depends(get_db)):
    """
    Manually configures a link between two authorized devices when auto-discovery is unavailable.
    """
    if conn_in.source_device_id == conn_in.target_device_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Source and target device cannot be the same device."
        )

    src = crud.get_device(db, conn_in.source_device_id)
    if not src:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Source device with ID {conn_in.source_device_id} not found."
        )

    dst = crud.get_device(db, conn_in.target_device_id)
    if not dst:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Target device with ID {conn_in.target_device_id} not found."
        )

    new_conn = crud.create_topology_connection(db, conn_in)
    return schemas.TopologyConnectionResponse(
        id=new_conn.id,
        source_device_id=new_conn.source_device_id,
        target_device_id=new_conn.target_device_id,
        source_device_name=src.name,
        target_device_name=dst.name,
        local_interface=new_conn.local_interface,
        remote_interface=new_conn.remote_interface,
        cable_type=new_conn.cable_type,
        discovery_source=new_conn.discovery_source,
        link_weight=new_conn.link_weight,
        status=new_conn.status,
        last_detected_at=new_conn.last_detected_at,
        created_at=new_conn.created_at
    )


@router.delete("/connections/{connection_id}")
def delete_connection(connection_id: int, db: Session = Depends(get_db)):
    """Removes a network connection link."""
    deleted = crud.delete_topology_connection(db, connection_id)
    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Connection {connection_id} not found."
        )
    return {"message": f"Connection {connection_id} deleted successfully.", "id": connection_id}


@router.get("/neighbors/{device_id}")
def get_neighbors(device_id: int, db: Session = Depends(get_db)):
    """Retrieves direct connected neighbors for a specific device."""
    device = crud.get_device(db, device_id)
    if not device:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Device with ID {device_id} not found."
        )

    return crud.get_device_neighbors(db, device_id)


@router.get("/traverse", response_model=schemas.GraphTraversalResponse)
def traverse_network(
    start_id: int = Query(..., description="Root device ID for traversal"),
    method: str = Query("bfs", description="Traversal algorithm: 'bfs' or 'dfs'"),
    db: Session = Depends(get_db)
):
    """
    Executes NetworkX graph traversal (BFS or DFS) starting from a specific device.
    """
    device = crud.get_device(db, start_id)
    if not device:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Start device with ID {start_id} not found."
        )

    method_clean = method.strip().lower()
    try:
        if method_clean == "dfs":
            return graph_engine.run_dfs(db, start_id)
        else:
            return graph_engine.run_bfs(db, start_id)
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


@router.get("/path", response_model=schemas.ShortestPathResponse)
def find_path(
    source_id: int = Query(..., description="Origin device ID"),
    target_id: int = Query(..., description="Destination device ID"),
    use_weight: bool = Query(False, description="Consider link costs/weights"),
    db: Session = Depends(get_db)
):
    """
    Calculates the shortest network path between two devices using NetworkX Dijkstra / BFS.
    """
    return graph_engine.find_shortest_path(db, source_id, target_id, use_weight=use_weight)


@router.get("/components", response_model=schemas.ConnectedComponentsResponse)
def get_components(db: Session = Depends(get_db)):
    """
    Identifies connected clusters and isolated sub-networks using NetworkX.
    """
    return graph_engine.analyze_connected_components(db)


@router.get("/analysis", response_model=schemas.DegreeAnalysisResponse)
def get_degree_analysis(db: Session = Depends(get_db)):
    """
    Computes degree centrality, betweenness centrality, and identifies key network hubs.
    """
    return graph_engine.analyze_degrees(db)


@router.get("/changes", response_model=List[schemas.TopologyChangeLogResponse])
def get_change_history(
    limit: int = Query(100, ge=1, le=500),
    db: Session = Depends(get_db)
):
    """
    Retrieves chronological audit events of topology mutations (added/removed links, status shifts).
    """
    return crud.get_topology_change_logs(db, limit=limit)


@router.post("/discover")
async def trigger_topology_discovery(
    project_id: Optional[int] = Query(None, ge=1),
    db: Session = Depends(get_db),
):
    """
    Triggers an automated topology discovery sweep via SNMP LLDP and CDP.
    """
    return await run_topology_discovery(db, project_id=project_id)
