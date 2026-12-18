import asyncio
import pytest
from unittest.mock import patch, AsyncMock
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.database import Base, get_db
from backend.main import app
from backend.services.ping import execute_ping
from backend.services.scheduler import MonitoringScheduler

# In-memory SQLite for testing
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


@pytest.mark.anyio
async def test_ping_localhost_online():
    """Test parsing a successful ping reply without depending on host ICMP policy."""
    mock_process = AsyncMock()
    mock_process.returncode = 0
    mock_process.communicate.return_value = (
        b"Reply from 127.0.0.1: bytes=32 time<1ms TTL=128",
        b"",
    )
    with patch("asyncio.create_subprocess_exec", new=AsyncMock(return_value=mock_process)):
        status_res, latency, details = await execute_ping("127.0.0.1", timeout_seconds=1.0)
    assert status_res == "ONLINE"
    assert latency == 0.5
    assert "reply" in details.lower() or "received" in details.lower()


@pytest.mark.anyio
async def test_ping_unreachable_mocked():
    """Test ping behavior when subprocess fails or times out."""
    with patch("asyncio.create_subprocess_exec") as mock_exec:
        mock_proc = AsyncMock()
        mock_proc.returncode = 1
        mock_proc.communicate.return_value = (b"Request timed out.\n", b"")
        mock_exec.return_value = mock_proc

        status_res, latency, details = await execute_ping("192.0.2.1", timeout_seconds=1.0)
        assert status_res == "UNREACHABLE"
        assert latency is None
        assert "timed out" in details.lower()


@pytest.mark.anyio
async def test_ping_timeout_exception():
    """Test ping behavior when subprocess times out."""
    with patch("asyncio.wait_for", side_effect=asyncio.TimeoutError):
        with patch("asyncio.create_subprocess_exec") as mock_exec:
            mock_proc = AsyncMock()
            mock_proc.kill = lambda: None
            mock_exec.return_value = mock_proc

            status_res, latency, details = await execute_ping("10.255.255.1", timeout_seconds=0.1)
            assert status_res == "UNREACHABLE"
            assert latency is None
            assert "timed out" in details.lower()


def test_manual_check_device(client):
    # Register device
    dev_res = client.post("/api/devices", json={
        "name": "Local Loopback",
        "ip_address": "127.0.0.1",
        "device_type": "Server",
        "monitoring_enabled": True
    })
    device_id = dev_res.json()["id"]

    # Trigger manual check
    with patch(
        "backend.routers.monitoring.execute_ping",
        new=AsyncMock(return_value=("ONLINE", 0.25, "Echo reply received (0.25ms)")),
    ):
        check_res = client.post(f"/api/monitoring/check/{device_id}")
    assert check_res.status_code == 200
    data = check_res.json()
    assert data["device_id"] == device_id
    assert data["status"] == "ONLINE"
    assert data["latency_ms"] is not None

    # Check updated device status
    dev_updated = client.get(f"/api/devices/{device_id}").json()
    assert dev_updated["status"] == "ONLINE"
    assert dev_updated["last_latency_ms"] is not None
    assert dev_updated["last_checked_at"] is not None

    # Check history endpoint
    hist_res = client.get(f"/api/monitoring/history/{device_id}")
    assert hist_res.status_code == 200
    logs = hist_res.json()
    assert len(logs) >= 1
    assert logs[0]["status"] == "ONLINE"


def test_canvas_ip_check_reports_status_without_saving_device_history(client):
    with patch(
        "backend.routers.monitoring.execute_ping",
        new=AsyncMock(return_value=("ONLINE", 1.25, "Echo reply received (1.25ms)")),
    ) as mock_ping:
        response = client.post("/api/monitoring/check-ips", json=["192.0.2.10", "192.0.2.11"])

    assert response.status_code == 200
    assert [result["ip_address"] for result in response.json()] == ["192.0.2.10", "192.0.2.11"]
    assert all(result["status"] == "ONLINE" and result["latency_ms"] == 1.25 for result in response.json())
    assert mock_ping.await_count == 2


def test_manual_check_nonexistent_device(client):
    res = client.post("/api/monitoring/check/9999")
    assert res.status_code == 404


def test_check_all_devices(client):
    # Register devices
    client.post("/api/devices", json={
        "name": "Dev1",
        "ip_address": "127.0.0.1",
        "device_type": "Server",
        "monitoring_enabled": True
    })
    client.post("/api/devices", json={
        "name": "Dev2",
        "ip_address": "127.0.0.2",
        "device_type": "Computer",
        "monitoring_enabled": False
    })

    res = client.post("/api/monitoring/check-all")
    assert res.status_code == 200
    data = res.json()
    # Only Dev1 has monitoring_enabled=True
    assert data["total_checked"] == 1
    assert data["results"][0]["name"] == "Dev1"
