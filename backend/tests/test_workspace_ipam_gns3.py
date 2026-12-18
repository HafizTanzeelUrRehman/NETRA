import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.database import Base, get_db
from backend.main import app
from backend.routers import integrations
from backend.services import gns3
from backend.env_config import load_env_file


engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
Session = sessionmaker(autocommit=False, autoflush=False, bind=engine)


def override_get_db():
    db = Session()
    try:
        yield db
    finally:
        db.close()


@pytest.fixture
def client():
    Base.metadata.create_all(bind=engine)
    app.dependency_overrides[get_db] = override_get_db
    # Avoid app lifespan here: it initializes the user's real SQLite database and scheduler.
    yield TestClient(app)
    app.dependency_overrides.clear()
    Base.metadata.drop_all(bind=engine)


def test_named_project_versions_restore_independently(client):
    first_canvas = {"nodes": [{"id": "a", "name": "Router0"}], "edges": []}
    created = client.post("/api/projects", json={"name": "Branch Lab", "canvas": first_canvas})
    assert created.status_code == 201
    project_id = created.json()["id"]

    second_canvas = {"nodes": [{"id": "a", "name": "Router0"}, {"id": "b", "name": "Switch0"}], "edges": []}
    saved = client.post(f"/api/projects/{project_id}/snapshots", json={"label": "Added switch", "canvas": second_canvas})
    assert saved.status_code == 201
    assert saved.json()["version"] == 2

    project = client.get(f"/api/projects/{project_id}").json()
    assert len(project["canvas"]["nodes"]) == 2
    versions = client.get(f"/api/projects/{project_id}/snapshots").json()
    assert [version["version"] for version in versions] == [2, 1]
    restored = client.get(f"/api/projects/{project_id}/snapshots/{versions[1]['id']}").json()
    assert restored["canvas"] == first_canvas


def test_ipam_validates_non_overlapping_subnets_and_allocates_addresses(client):
    vlan = client.post("/api/ipam/vlans", json={"vlan_id": 20, "name": "Staff"})
    assert vlan.status_code == 201
    vlan_id = vlan.json()["id"]

    subnet = client.post("/api/ipam/subnets", json={
        "name": "Staff LAN", "cidr": "192.168.20.0/29", "gateway": "192.168.20.1", "vlan_id": vlan_id,
    })
    assert subnet.status_code == 201
    subnet_id = subnet.json()["id"]
    assert subnet.json()["available_count"] == 5

    device = client.post("/api/devices", json={
        "name": "Staff workstation", "ip_address": "192.168.20.6", "device_type": "Computer", "snmp_enabled": False,
    })
    assert device.status_code == 201
    refreshed = client.get("/api/ipam/subnets").json()[0]
    assert refreshed["available_count"] == 4

    allocation = client.post(f"/api/ipam/subnets/{subnet_id}/addresses", json={"hostname": "workstation-1"})
    assert allocation.status_code == 201
    assert allocation.json()["address"] == "192.168.20.2"

    duplicate = client.post(f"/api/ipam/subnets/{subnet_id}/addresses", json={"address": "192.168.20.2"})
    assert duplicate.status_code == 409
    linked = client.post(f"/api/ipam/subnets/{subnet_id}/addresses", json={"device_id": device.json()["id"], "hostname": "workstation-1"})
    assert linked.status_code == 201
    assert linked.json()["address"] == "192.168.20.6"
    conflicting_manual = client.post(f"/api/ipam/subnets/{subnet_id}/addresses", json={"address": "192.168.20.6"})
    assert conflicting_manual.status_code == 409
    overlap = client.post("/api/ipam/subnets", json={"name": "Overlap", "cidr": "192.168.20.0/28"})
    assert overlap.status_code == 409
    unsupported_point_to_point = client.post("/api/ipam/subnets", json={"name": "Tiny", "cidr": "192.168.30.0/31"})
    assert unsupported_point_to_point.status_code == 422


def test_ipam_tracks_switch_port_vlan_intent_without_changing_device_config(client):
    vlan = client.post("/api/ipam/vlans", json={"vlan_id": 30, "name": "Voice"}).json()
    device = client.post("/api/devices", json={
        "name": "Switch-IPAM", "ip_address": "198.51.100.10", "device_type": "Switch", "snmp_enabled": False,
    }).json()
    config = client.put("/api/ipam/ports", json={
        "device_id": device["id"], "interface_name": "GigabitEthernet0/1", "mode": "ACCESS", "access_vlan_id": vlan["id"],
    })
    assert config.status_code == 200
    assert config.json()["access_vlan_number"] == 30
    protected_delete = client.delete(f"/api/ipam/vlans/{vlan['id']}")
    assert protected_delete.status_code == 409

    router = client.post("/api/devices", json={
        "name": "Not-a-switch", "ip_address": "198.51.100.12", "device_type": "Router", "snmp_enabled": False,
    }).json()
    invalid_profile = client.put("/api/ipam/ports", json={
        "device_id": router["id"], "interface_name": "Gi0/1", "mode": "ACCESS", "access_vlan_id": vlan["id"],
    })
    assert invalid_profile.status_code == 400


def test_ipam_trunk_vlan_numbers_resolve_and_protect_native_and_allowed_vlans(client):
    native_vlan = client.post("/api/ipam/vlans", json={"vlan_id": 40, "name": "Native"}).json()
    allowed_vlan = client.post("/api/ipam/vlans", json={"vlan_id": 50, "name": "Data"}).json()
    device = client.post("/api/devices", json={
        "name": "Trunk-Switch", "ip_address": "198.51.100.11", "device_type": "Switch", "snmp_enabled": False,
    }).json()
    response = client.put("/api/ipam/ports", json={
        "device_id": device["id"], "interface_name": "Gi0/1", "mode": "TRUNK",
        "native_vlan_id": native_vlan["id"], "allowed_vlan_ids": [allowed_vlan["id"]],
    })
    assert response.status_code == 200
    assert response.json()["native_vlan_number"] == 40
    assert response.json()["allowed_vlan_ids"] == [allowed_vlan["id"]]
    assert client.delete(f"/api/ipam/vlans/{native_vlan['id']}").status_code == 409
    assert client.delete(f"/api/ipam/vlans/{allowed_vlan['id']}").status_code == 409


def test_invalid_project_canvas_does_not_create_orphan_project(client):
    response = client.post("/api/projects", json={"name": "Invalid", "canvas": {"nodes": "wrong", "edges": []}})
    assert response.status_code == 400
    assert client.get("/api/projects").json() == []


def test_gns3_read_only_topology_normalizes_nodes_and_links(monkeypatch, client):
    async def fake_gns3_get(path):
        if path == "/projects":
            return [{"project_id": "lab-id", "name": "Campus"}]
        if path == "/projects/lab-id/nodes":
            return [
                {"node_id": "r1", "name": "Edge Router", "node_type": "dynamips", "x": 10, "y": 20, "status": "started"},
                {"node_id": "s1", "name": "Access Switch", "node_type": "ethernet_switch", "x": 250, "y": 20, "status": "started"},
            ]
        if path == "/projects/lab-id/links":
            return [{"link_id": "l1", "nodes": [
                {"node_id": "r1", "label": "Gi0/0", "adapter_number": 0, "port_number": 0},
                {"node_id": "s1", "label": "Gi0/1", "adapter_number": 0, "port_number": 1},
            ]}]
        raise AssertionError(path)

    monkeypatch.setattr(integrations, "gns3_get", fake_gns3_get)
    response = client.get("/api/integrations/gns3/projects/lab-id/topology")
    assert response.status_code == 200
    topology = response.json()
    assert topology["source"] == "gns3"
    assert topology["total_nodes"] == 2
    assert topology["total_edges"] == 1
    assert topology["nodes"][0]["id"] == "gns3:r1"
    assert topology["nodes"][0]["device_type"] == "Router"
    assert min(node["x"] for node in topology["nodes"]) >= 160
    assert min(node["y"] for node in topology["nodes"]) >= 120
    assert topology["edges"][0]["local_interface"] == "Gi0/0"


def test_gns3_status_reports_unconfigured_without_network_access(monkeypatch, client):
    monkeypatch.delenv("NETRA_GNS3_URL", raising=False)
    response = client.get("/api/integrations/gns3/status")
    assert response.status_code == 200
    assert response.json()["configured"] is False


def test_gns3_client_keeps_controller_v2_prefix(monkeypatch):
    import httpx

    seen_paths = []
    def handler(request):
        seen_paths.append(request.url.path)
        return httpx.Response(200, json={"version": "2.2.0"})

    real_client = httpx.AsyncClient
    monkeypatch.setenv("NETRA_GNS3_URL", "http://gns3.local:3080/")
    monkeypatch.setattr(gns3.httpx, "AsyncClient", lambda **kwargs: real_client(transport=httpx.MockTransport(handler), **kwargs))

    import asyncio
    result = asyncio.run(gns3.gns3_get("/version"))
    assert result["version"] == "2.2.0"
    assert seen_paths == ["/v2/version"]


def test_local_env_settings_load_without_overriding_environment(tmp_path, monkeypatch):
    env_file = tmp_path / ".env"
    env_file.write_text('NETRA_GNS3_URL="http://127.0.0.1:3080"\nNETRA_GNS3_USERNAME=from-file\n', encoding="utf-8")
    monkeypatch.setenv("NETRA_GNS3_USERNAME", "from-system")
    monkeypatch.delenv("NETRA_GNS3_URL", raising=False)

    load_env_file(env_file)

    assert gns3.gns3_base_url() == "http://127.0.0.1:3080"
    assert __import__("os").environ["NETRA_GNS3_USERNAME"] == "from-system"
