# This module handles topology graphs and Packet Tracer files.

# List and Optional are used to define parameter and return data types.
from typing import List, Optional

# FastAPI tools for creating API routes, handling requests,
# uploading files, injecting dependencies and returning HTTP errors.
from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status

# Response is used to return raw file contents to the client.
from fastapi.responses import Response

# Session is used to communicate with the database.
from sqlalchemy.orm import Session

# Imports the function that provides a database session.
from backend.database import get_db

# CRUD handles database operations, while schemas define data structures.
from backend import crud, schemas

# Imports the graph engine responsible for network graph algorithms.
from backend.services.graph_service import graph_engine

# Imports the function responsible for automatic topology discovery.
from backend.services.topology_service import run_topology_discovery

# Imports Packet Tracer file handling functions and maximum file size.
from backend.services.pkt_service import MAX_PKT_BYTES, export_pkt, import_pkt

# Creates a router for all topology-related API endpoints.
# Every endpoint in this file starts with /api/topology.
# The tag groups these endpoints in the API documentation.
router = APIRouter(prefix="/api/topology", tags=["topology"])


# Reads a Packet Tracer file and converts it to canvas data.
@router.post("/pkt/import")
async def import_packet_tracer_file(file: UploadFile = File(...)):

    # Checks whether the uploaded file has a valid .pkt extension.
    if not (file.filename or "").lower().endswith(".pkt"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Choose a Cisco Packet Tracer .pkt file.")

    # Reads one byte more than the maximum allowed size
    # to detect whether the uploaded file exceeds the limit.
    contents = await file.read(MAX_PKT_BYTES + 1)

    # Rejects files larger than the allowed size of 25 MB.
    if len(contents) > MAX_PKT_BYTES:
        raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="Packet Tracer files must be 25 MB or smaller.")

    try:
        # Converts the Packet Tracer file contents into canvas data
        # that can be used to display the network topology.
        return import_pkt(contents)

    except RuntimeError as exc:
        # Returns HTTP 503 if the required import service is unavailable.
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc

    except Exception as exc:
        # Returns HTTP 422 if the file cannot be processed.
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=f"Could not open this Packet Tracer file: {exc}") from exc


# Turns the current canvas into a Packet Tracer file.
@router.post("/pkt/export")
async def export_packet_tracer_file(project: dict):

    try:
        # Converts the network project dictionary into .pkt file contents.
        contents = export_pkt(project)

    except RuntimeError as exc:
        # Returns HTTP 503 if the required export service is unavailable.
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc

    except Exception as exc:
        # Returns HTTP 422 if the project cannot be converted.
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc

    # Returns the generated Packet Tracer file as a downloadable file.
    # application/octet-stream represents binary file data.
    # Content-Disposition specifies the name of the downloaded file.
    return Response(
        content=contents,
        media_type="application/octet-stream",
        headers={"Content-Disposition": 'attachment; filename="network-topology.pkt"'},
    )


# GET endpoint that retrieves the complete network topology.
# response_model defines the expected structure of the returned data.
@router.get("", response_model=schemas.TopologyGraphResponse)
def get_current_topology(db: Session = Depends(get_db)):
    """
    Retrieves the complete network graph representation (nodes, edges, metrics)
    for interactive canvas visualization.
    """

    # Calls the graph engine to retrieve the current network graph.
    # Nodes represent network devices and edges represent connections.
    # Depends(get_db) automatically provides the database session.
    return graph_engine.get_topology_snapshot(db)


# GET endpoint that retrieves all stored network connections.
@router.get("/connections", response_model=List[schemas.TopologyConnectionResponse])
def list_connections(db: Session = Depends(get_db)):
    """
    Lists all active physical or logical links between registered devices.
    """

    # Retrieves network connections from the database.
    connections = crud.get_topology_connections(db)

    # Creates an empty list to store the formatted connection details.
    results = []

    # Iterates through every network connection.
    for c in connections:

        # Retrieves the source and destination device information
        # using their unique database IDs.
        src = crud.get_device(db, c.source_device_id)
        dst = crud.get_device(db, c.target_device_id)

        # Converts the database connection into the required response format.
        results.append(schemas.TopologyConnectionResponse(

            # Unique identification number of the connection.
            id=c.id,

            # IDs of the devices connected by this link.
            source_device_id=c.source_device_id,
            target_device_id=c.target_device_id,

            # Uses the device name if available.
            # Otherwise, displays the device ID as a string.
            source_device_name=src.name if src else str(c.source_device_id),
            target_device_name=dst.name if dst else str(c.target_device_id),

            # Network interfaces used to establish the connection.
            local_interface=c.local_interface,
            remote_interface=c.remote_interface,

            # Type of cable or connection between the devices.
            cable_type=c.cable_type,

            # Indicates how the connection was discovered,
            # such as manual configuration, LLDP or CDP.
            discovery_source=c.discovery_source,

            # Cost of the connection used in weighted graph algorithms.
            link_weight=c.link_weight,

            # Current status of the network connection.
            status=c.status,

            # Time when the connection was last detected.
            last_detected_at=c.last_detected_at,

            # Time when the connection was created in the database.
            created_at=c.created_at
        ))

    # Returns the complete list of formatted connections.
    return results


# POST endpoint used to manually create a network connection.
# HTTP 201 indicates that a new resource was successfully created.
@router.post("/connections", response_model=schemas.TopologyConnectionResponse, status_code=status.HTTP_201_CREATED)
def create_connection(conn_in: schemas.TopologyConnectionCreate, db: Session = Depends(get_db)):
    """
    Manually configures a link between two authorized devices when auto-discovery is unavailable.
    """

    # Prevents a device from being connected to itself.
    # In graph terminology, this prevents a self-loop.
    if conn_in.source_device_id == conn_in.target_device_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Source and target device cannot be the same device."
        )

    # Retrieves the source device from the database.
    src = crud.get_device(db, conn_in.source_device_id)

    # Returns HTTP 404 if the source device does not exist.
    if not src:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Source device with ID {conn_in.source_device_id} not found."
        )

    # Retrieves the destination device from the database.
    dst = crud.get_device(db, conn_in.target_device_id)

    # Returns HTTP 404 if the destination device does not exist.
    if not dst:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Target device with ID {conn_in.target_device_id} not found."
        )

    # Creates and stores the new connection in the database
    # after both devices have been successfully validated.
    new_conn = crud.create_topology_connection(db, conn_in)

    # Returns the newly created connection and its complete information.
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


# DELETE endpoint used to remove an existing network connection.
# connection_id is received as a parameter in the URL.
@router.delete("/connections/{connection_id}")
def delete_connection(connection_id: int, db: Session = Depends(get_db)):
    """Removes a network connection link."""

    # Attempts to delete the specified connection from the database.
    deleted = crud.delete_topology_connection(db, connection_id)

    # Returns HTTP 404 if the specified connection could not be found.
    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Connection {connection_id} not found."
        )

    # Returns a confirmation message after successful deletion.
    return {"message": f"Connection {connection_id} deleted successfully.", "id": connection_id}


# GET endpoint used to retrieve the neighbors of a network device.
@router.get("/neighbors/{device_id}")
def get_neighbors(device_id: int, db: Session = Depends(get_db)):
    """Retrieves direct connected neighbors for a specific device."""

    # Retrieves the specified device from the database.
    device = crud.get_device(db, device_id)

    # Checks whether the requested device exists.
    if not device:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Device with ID {device_id} not found."
        )

    # Returns devices that are directly connected to the specified device.
    # A neighbor is a device reachable through a direct network link.
    return crud.get_device_neighbors(db, device_id)


# GET endpoint used to perform BFS or DFS traversal on the network graph.
@router.get("/traverse", response_model=schemas.GraphTraversalResponse)
def traverse_network(

    # Required query parameter representing the starting device.
    start_id: int = Query(..., description="Root device ID for traversal"),

    # Specifies which traversal algorithm should be used.
    # BFS is selected by default if no method is provided.
    method: str = Query("bfs", description="Traversal algorithm: 'bfs' or 'dfs'"),

    # Automatically obtains a database session.
    db: Session = Depends(get_db)
):
    """
    Executes NetworkX graph traversal (BFS or DFS) starting from a specific device.
    """

    # Retrieves the starting device from the database.
    device = crud.get_device(db, start_id)

    # Prevents traversal from starting at a nonexistent device.
    if not device:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Start device with ID {start_id} not found."
        )

    # Removes unnecessary spaces and converts the method to lowercase.
    # For example, " DFS " becomes "dfs".
    method_clean = method.strip().lower()

    try:
        if method_clean == "dfs":

            # DFS (Depth-First Search) explores one branch of the graph
            # as deeply as possible before returning to other branches.
            # It can be implemented using a stack or recursion.
            return graph_engine.run_dfs(db, start_id)

        else:

            # BFS (Breadth-First Search) explores devices level by level.
            # It uses a queue and visits direct neighbors first.
            # Any method other than "dfs" uses BFS in this implementation.
            return graph_engine.run_bfs(db, start_id)

    except ValueError as e:

        # Returns HTTP 400 if an invalid graph operation occurs.
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


# GET endpoint used to calculate the shortest path between two devices.
@router.get("/path", response_model=schemas.ShortestPathResponse)
def find_path(

    # ID of the device from which the path starts.
    source_id: int = Query(..., description="Origin device ID"),

    # ID of the device where the path ends.
    target_id: int = Query(..., description="Destination device ID"),

    # Determines whether connection weights should be considered.
    # False means the shortest path is based on the number of hops.
    # True means the shortest path considers connection costs.
    use_weight: bool = Query(False, description="Consider link costs/weights"),

    # Automatically obtains a database session.
    db: Session = Depends(get_db)
):
    """
    Calculates the shortest network path between two devices using NetworkX Dijkstra / BFS.
    """

    # Delegates shortest path calculation to the graph engine.
    # BFS finds the shortest path in an unweighted graph.
    # Dijkstra finds the minimum-cost path in a graph with
    # non-negative connection weights.
    return graph_engine.find_shortest_path(db, source_id, target_id, use_weight=use_weight)


# GET endpoint used to identify connected groups within the network.
@router.get("/components", response_model=schemas.ConnectedComponentsResponse)
def get_components(db: Session = Depends(get_db)):
    """
    Identifies connected clusters and isolated sub-networks using NetworkX.
    """

    # A connected component is a group of devices in an undirected graph
    # where every device can reach every other device through some path.
    # This analysis helps identify disconnected groups and isolated devices.
    return graph_engine.analyze_connected_components(db)


# GET endpoint used to analyze the importance of network devices.
@router.get("/analysis", response_model=schemas.DegreeAnalysisResponse)
def get_degree_analysis(db: Session = Depends(get_db)):
    """
    Computes degree centrality, betweenness centrality, and identifies key network hubs.
    """

    # Degree centrality measures how directly connected a device is
    # compared to other devices in the network.
    #
    # Betweenness centrality measures how frequently a device lies
    # on shortest paths between other pairs of devices.
    #
    # These measurements help identify important network devices
    # whose failure may significantly affect network connectivity.
    return graph_engine.analyze_degrees(db)


# GET endpoint used to retrieve the history of network topology changes.
@router.get("/changes", response_model=List[schemas.TopologyChangeLogResponse])
def get_change_history(

    # Specifies the maximum number of records to retrieve.
    # Default value is 100, minimum is 1 and maximum is 500.
    limit: int = Query(100, ge=1, le=500),

    # Automatically obtains a database session.
    db: Session = Depends(get_db)
):
    """
    Retrieves chronological audit events of topology mutations (added/removed links, status shifts).
    """

    # Retrieves topology change records from the database.
    # These records help administrators track network modifications
    # and investigate connectivity problems.
    return crud.get_topology_change_logs(db, limit=limit)


# POST endpoint used to start automatic network topology discovery.
@router.post("/discover")
async def trigger_topology_discovery(

    # Optional project ID used to specify the project for discovery.
    # None means that no specific project ID has been provided.
    # If provided, the project ID must be greater than or equal to 1.
    project_id: Optional[int] = Query(None, ge=1),

    # Automatically obtains a database session.
    db: Session = Depends(get_db),
):

    # Simple Network Management Protocol is used to retrieve management information from network devices.
    #
    # Link Layer Discovery Protocol is a vendor-neutral protocol used by network devices to advertise information to their neighbors.
    #
    # Cisco Discovery Protocol is a Cisco protocol used to discover directly connected compatible network devices.
    #
    # The discovery service uses available neighbor information to identify connections and construct the network topology.
    #
    # await allows the asynchronous discovery operation to complete without unnecessarily blocking the asynchronous event loop.
    return await run_topology_discovery(db, project_id = project_id)