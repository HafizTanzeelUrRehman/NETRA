import pytest
from unittest.mock import patch, AsyncMock
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.database import Base, get_db
from backend.main import app

# In-memory SQLite database
SQLALCHEMY_DATABASE_URL = "sqlite:///:memory:"

engine = create_engine(
    SQLALCHEMY_DATABASE_URL,
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


def override_get_db():
    try:
        db = TestingSessionLocal()
        yield db
    finally:
        db.close()


@pytest.fixture(autouse=True)
def setup_database():
    Base.metadata.create_all(bind=engine)
    app.dependency_overrides[get_db] = override_get_db
    yield
    Base.metadata.drop_all(bind=engine)
    app.dependency_overrides.clear()


@pytest.fixture
def client():
    return TestClient(app)


def test_topology_manual_connection_crud(client):
    # Register 2 devices
    d1 = client.post("/api/devices", json={"name": "Router-A", "ip_address": "10.0.1.1", "device_type": "Router"}).json()
    d2 = client.post("/api/devices", json={"name": "Switch-B", "ip_address": "10.0.1.2", "device_type": "Switch"}).json()

    # Create connection
    conn_payload = {
        "source_device_id": d1["id"],
        "target_device_id": d2["id"],
        "local_interface": "Gi0/1",
        "remote_interface": "eth0",
        "discovery_source": "MANUAL",
        "link_weight": 1.0
    }
    create_res = client.post("/api/topology/connections", json=conn_payload)
    assert create_res.status_code == 201
    conn_data = create_res.json()
    assert conn_data["id"] is not None
    assert conn_data["source_device_name"] == "Router-A"
    assert conn_data["target_device_name"] == "Switch-B"

    # Event Logs uses these topology audit entries for current-canvas devices.
    changes = client.get("/api/topology/changes?limit=20")
    assert changes.status_code == 200
    assert any(change["change_type"] == "CONNECTION_ADDED" for change in changes.json())

    # List connections
    list_res = client.get("/api/topology/connections")
    assert list_res.status_code == 200
    assert len(list_res.json()) == 1

    # Get neighbors
    neigh_res = client.get(f"/api/topology/neighbors/{d1['id']}")
    assert neigh_res.status_code == 200
    assert len(neigh_res.json()) == 1
    assert neigh_res.json()[0]["neighbor_name"] == "Switch-B"

    # Delete connection
    del_res = client.delete(f"/api/topology/connections/{conn_data['id']}")
    assert del_res.status_code == 200

    changes_after_delete = client.get("/api/topology/changes?limit=20")
    assert any(change["change_type"] == "CONNECTION_REMOVED" for change in changes_after_delete.json())

    # Verify deleted
    list_res2 = client.get("/api/topology/connections")
    assert len(list_res2.json()) == 0


def test_graph_algorithms_bfs_dfs_shortest_path(client):
    """
    Construct a sample network:
    Router-1 <--> Switch-1 <--> Server-1
    Switch-1 <--> Server-2
    Isolated-PC (disconnected)
    """
    r1 = client.post("/api/devices", json={"name": "Router-1", "ip_address": "10.0.0.1", "device_type": "Router"}).json()
    s1 = client.post("/api/devices", json={"name": "Switch-1", "ip_address": "10.0.0.2", "device_type": "Switch"}).json()
    srv1 = client.post("/api/devices", json={"name": "Server-1", "ip_address": "10.0.0.10", "device_type": "Server"}).json()
    srv2 = client.post("/api/devices", json={"name": "Server-2", "ip_address": "10.0.0.20", "device_type": "Server"}).json()
    iso = client.post("/api/devices", json={"name": "Isolated-PC", "ip_address": "10.0.0.99", "device_type": "Computer"}).json()

    # Connections
    client.post("/api/topology/connections", json={"source_device_id": r1["id"], "target_device_id": s1["id"]})
    client.post("/api/topology/connections", json={"source_device_id": s1["id"], "target_device_id": srv1["id"]})
    client.post("/api/topology/connections", json={"source_device_id": s1["id"], "target_device_id": srv2["id"]})

    # 1. BFS Traversal from Router-1
    bfs_res = client.get(f"/api/topology/traverse?start_id={r1['id']}&method=bfs")
    assert bfs_res.status_code == 200
    bfs = bfs_res.json()
    assert bfs["method"] == "BFS"
    assert bfs["start_device_id"] == r1["id"]
    assert len(bfs["visited_nodes"]) == 4  # r1, s1, srv1, srv2 (iso not reachable from r1)

    # 2. DFS Traversal from Switch-1
    dfs_res = client.get(f"/api/topology/traverse?start_id={s1['id']}&method=dfs")
    assert dfs_res.status_code == 200
    dfs = dfs_res.json()
    assert dfs["method"] == "DFS"
    assert len(dfs["visited_nodes"]) == 4

    # 3. Shortest Path between Router-1 and Server-1 (Expected: r1 -> s1 -> srv1, 2 hops)
    path_res = client.get(f"/api/topology/path?source_id={r1['id']}&target_id={srv1['id']}")
    assert path_res.status_code == 200
    p = path_res.json()
    assert p["reachable"] is True
    assert p["hop_count"] == 2
    assert p["path"] == [r1["id"], s1["id"], srv1["id"]]
    assert p["path_names"] == ["Router-1", "Switch-1", "Server-1"]

    # 4. Shortest Path to Isolated-PC (Unreachable)
    unreachable_res = client.get(f"/api/topology/path?source_id={r1['id']}&target_id={iso['id']}")
    assert unreachable_res.status_code == 200
    unr = unreachable_res.json()
    assert unr["reachable"] is False
    assert "No network path exists" in unr["message"]

    # 5. Connected Components Analysis
    comp_res = client.get("/api/topology/components")
    assert comp_res.status_code == 200
    comp = comp_res.json()
    assert comp["is_connected"] is False
    assert comp["total_components"] == 2  # Main network cluster + Isolated-PC

    # 6. Degree and Centrality Analysis
    deg_res = client.get("/api/topology/analysis")
    assert deg_res.status_code == 200
    deg = deg_res.json()
    # Switch-1 is connected to r1, srv1, srv2 -> degree 3 (hub node)
    assert deg["degrees"][str(s1["id"])] == 3
    assert deg["hub_nodes"][0] == s1["id"]


def test_topology_discovery_lldp_matching(client):
    """
    Test automated LLDP discovery where a neighbor's remote_name matches a registered device.
    Verifies that a link is added without inventing fake links.
    """
    d1 = client.post("/api/devices", json={"name": "Core-Switch-A", "ip_address": "10.1.1.1", "device_type": "Switch"}).json()
    d2 = client.post("/api/devices", json={"name": "Core-Switch-B", "ip_address": "10.1.1.2", "device_type": "Switch"}).json()

    mock_neighbors = [
        {
            "remote_name": "Core-Switch-B",
            "remote_port": "TenGigabitEthernet1/1",
            "remote_ip": "10.1.1.2",
            "protocol": "LLDP"
        }
    ]

    with patch("backend.services.topology_service.snmp_poller.discover_topology_neighbors", new_callable=AsyncMock) as mock_disc:
        mock_disc.return_value = mock_neighbors

        disc_res = client.post("/api/topology/discover")
        assert disc_res.status_code == 200
        data = disc_res.json()
        assert data["status"] == "COMPLETED"

        # Verify connection was automatically created
        conns = client.get("/api/topology/connections").json()
        assert len(conns) >= 1
        assert conns[0]["discovery_source"] == "LLDP"

        # Verify change log recorded
        changes = client.get("/api/topology/changes").json()
        assert len(changes) >= 1
        assert changes[0]["change_type"] == "CONNECTION_ADDED"
