import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.database import Base, get_db
from backend.main import app

# Create in-memory SQLite database for testing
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


def test_health_check(client):
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json()["status"] == "healthy"


def test_create_device_valid(client):
    payload = {
        "name": "Core Router 01",
        "ip_address": "192.168.1.1",
        "device_type": "Router",
        "location": "Server Room A",
        "description": "Main gateway router",
        "monitoring_enabled": True
    }
    response = client.post("/api/devices", json=payload)
    assert response.status_code == 201
    data = response.json()
    assert data["id"] is not None
    assert data["name"] == "Core Router 01"
    assert data["ip_address"] == "192.168.1.1"
    assert data["device_type"] == "Router"
    assert data["status"] == "UNKNOWN"
    assert data["monitoring_enabled"] is True


def test_create_duplicate_ip_rejected(client):
    payload1 = {
        "name": "Router 1",
        "ip_address": "10.0.0.1",
        "device_type": "Router",
        "monitoring_enabled": True
    }
    res1 = client.post("/api/devices", json=payload1)
    assert res1.status_code == 201

    payload2 = {
        "name": "Router 2",
        "ip_address": "10.0.0.1",
        "device_type": "Router",
        "monitoring_enabled": False
    }
    res2 = client.post("/api/devices", json=payload2)
    assert res2.status_code == 400
    assert "already registered" in res2.json()["detail"]


def test_create_invalid_ip_format(client):
    invalid_ips = ["999.999.999.999", "192.168.1", "abc.def.ghi.jkl", "256.0.0.1", "192.168.1.1/24"]
    for ip in invalid_ips:
        payload = {
            "name": "Invalid Device",
            "ip_address": ip,
            "device_type": "Server"
        }
        res = client.post("/api/devices", json=payload)
        assert res.status_code == 422


def test_create_invalid_device_type(client):
    payload = {
        "name": "Invalid Type Device",
        "ip_address": "10.0.0.2",
        "device_type": "Microwave"
    }
    res = client.post("/api/devices", json=payload)
    assert res.status_code == 422


def test_list_and_search_devices(client):
    devices = [
        {"name": "Core-Switch", "ip_address": "10.1.1.1", "device_type": "Switch", "location": "Building 1"},
        {"name": "App-Server", "ip_address": "10.1.1.20", "device_type": "Server", "location": "Data Center"},
        {"name": "Backup-Router", "ip_address": "10.1.2.1", "device_type": "Router", "location": "Building 2"},
    ]
    for d in devices:
        res = client.post("/api/devices", json=d)
        assert res.status_code == 201

    # Test list all
    res = client.get("/api/devices")
    assert res.status_code == 200
    assert len(res.json()) == 3

    # Test search by name
    res = client.get("/api/devices?search=App")
    assert res.status_code == 200
    assert len(res.json()) == 1
    assert res.json()[0]["name"] == "App-Server"

    # Test search by IP
    res = client.get("/api/devices?search=10.1.2")
    assert res.status_code == 200
    assert len(res.json()) == 1
    assert res.json()[0]["name"] == "Backup-Router"

    # Test filter by device_type
    res = client.get("/api/devices?device_type=Switch")
    assert res.status_code == 200
    assert len(res.json()) == 1
    assert res.json()[0]["name"] == "Core-Switch"


def test_update_device(client):
    create_res = client.post("/api/devices", json={
        "name": "Old Name",
        "ip_address": "192.168.10.5",
        "device_type": "Computer",
        "monitoring_enabled": True
    })
    device_id = create_res.json()["id"]

    # Update name and disable monitoring
    update_res = client.put(f"/api/devices/{device_id}", json={
        "name": "Updated PC",
        "monitoring_enabled": False
    })
    assert update_res.status_code == 200
    data = update_res.json()
    assert data["name"] == "Updated PC"
    assert data["monitoring_enabled"] is False
    assert data["ip_address"] == "192.168.10.5"


def test_delete_device(client):
    create_res = client.post("/api/devices", json={
        "name": "To Delete",
        "ip_address": "172.16.0.1",
        "device_type": "Other"
    })
    device_id = create_res.json()["id"]

    del_res = client.delete(f"/api/devices/{device_id}")
    assert del_res.status_code == 200

    # Verify not found
    get_res = client.get(f"/api/devices/{device_id}")
    assert get_res.status_code == 404


def test_device_statistics(client):
    devices = [
        {"name": "R1", "ip_address": "10.0.1.1", "device_type": "Router", "monitoring_enabled": True},
        {"name": "S1", "ip_address": "10.0.1.2", "device_type": "Switch", "monitoring_enabled": True},
        {"name": "SRV1", "ip_address": "10.0.1.3", "device_type": "Server", "monitoring_enabled": False},
    ]
    for d in devices:
        client.post("/api/devices", json=d)

    res = client.get("/api/devices/stats")
    assert res.status_code == 200
    stats = res.json()
    assert stats["total_devices"] == 3
    assert stats["monitoring_enabled_count"] == 2
    assert stats["monitoring_disabled_count"] == 1
    assert stats["by_type"]["Router"] == 1
    assert stats["by_type"]["Switch"] == 1
    assert stats["by_type"]["Server"] == 1
    assert stats["by_status"]["UNKNOWN"] == 3
