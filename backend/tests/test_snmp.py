import pytest
from datetime import datetime, timedelta
from unittest.mock import patch, AsyncMock
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.database import Base, get_db
from backend.main import app
from backend.services.bandwidth import calculate_bandwidth, format_bandwidth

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


# ==========================================
# Bandwidth Calculation Unit Tests
# ==========================================

def test_bandwidth_standard_calculation():
    t1 = datetime(2026, 1, 1, 12, 0, 0)
    t2 = datetime(2026, 1, 1, 12, 0, 10)  # delta = 10s
    in1 = 1_000_000
    in2 = 2_000_000  # delta = 1,000,000 bytes = 8,000,000 bits

    bps = calculate_bandwidth(in1, in2, t1, t2)
    # bps = 8,000,000 / 10 = 800,000 bps
    assert bps == 800_000.0
    val, unit = format_bandwidth(bps)
    assert val == 800.0
    assert unit == "Kbps"


def test_bandwidth_counter_wrap_32bit():
    t1 = datetime(2026, 1, 1, 12, 0, 0)
    t2 = datetime(2026, 1, 1, 12, 0, 10)  # 10s
    # Counter wraps past 2^32 (4,294,967,296)
    last_octets = 4_294_900_000  # near 32-bit ceiling
    cur_octets = 200_000        # wrapped around 0

    # Delta = (4,294,967,296 - 4,294,900,000) + 200,000 = 67,296 + 200,000 = 267,296 bytes
    bps = calculate_bandwidth(last_octets, cur_octets, t1, t2, is_64bit=False)
    expected_bps = (267_296 * 8.0) / 10.0
    assert abs(bps - expected_bps) < 0.01


def test_bandwidth_counter_reset_reboot():
    t1 = datetime(2026, 1, 1, 12, 0, 0)
    t2 = datetime(2026, 1, 1, 12, 0, 10)
    # Device rebooted: counter fell from 1,000 to 10 without being near max
    bps = calculate_bandwidth(1000, 10, t1, t2)
    assert bps == 0.0


def test_bandwidth_zero_elapsed_time():
    t1 = datetime(2026, 1, 1, 12, 0, 0)
    bps = calculate_bandwidth(100, 200, t1, t1)
    assert bps == 0.0


# ==========================================
# SNMP API & Polling Tests
# ==========================================

def test_snmp_poll_success_mocked(client):
    # Register device with SNMP enabled
    res = client.post("/api/devices", json={
        "name": "Router-Core",
        "ip_address": "192.168.1.1",
        "device_type": "Router",
        "snmp_enabled": True,
        "snmp_version": "v2c",
        "snmp_community": "public"
    })
    device_id = res.json()["id"]

    mock_metrics = {
        "device_id": device_id,
        "system_name": "Cisco-Core-Edge",
        "system_description": "Cisco IOS Software, C2900 Software",
        "uptime_seconds": 123456,
        "cpu_percent": 18.5,
        "memory_percent": 42.0,
        "memory_used_bytes": 420000000,
        "memory_total_bytes": 1000000000,
        "is_cpu_supported": True,
        "is_memory_supported": True,
        "status": "SUCCESS",
        "error_message": None,
        "interfaces": [
            {
                "if_index": 1,
                "name": "GigabitEthernet0/0",
                "description": "WAN Interface",
                "if_type": "ethernetCsmacd",
                "speed_bps": 1_000_000_000,
                "admin_status": "UP",
                "oper_status": "UP",
                "in_octets": 10_000_000,
                "out_octets": 5_000_000
            }
        ]
    }

    with patch("backend.routers.snmp.snmp_poller.collect_metrics", new_callable=AsyncMock) as mock_poll:
        mock_poll.return_value = mock_metrics

        poll_res = client.post(f"/api/snmp/poll/{device_id}")
        assert poll_res.status_code == 200
        data = poll_res.json()
        assert data["sys_name"] == "Cisco-Core-Edge"
        assert data["cpu_percent"] == 18.5
        assert data["memory_percent"] == 42.0
        assert data["is_cpu_supported"] is True
        assert data["is_memory_supported"] is True
        assert len(data["interfaces"]) == 1

        # Check interfaces endpoint
        if_res = client.get(f"/api/snmp/interfaces/{device_id}")
        assert if_res.status_code == 200
        ifaces = if_res.json()
        assert len(ifaces) == 1
        assert ifaces[0]["name"] == "GigabitEthernet0/0"

        # Check metrics history endpoint
        metrics_res = client.get(f"/api/snmp/metrics/{device_id}")
        assert metrics_res.status_code == 200
        metrics = metrics_res.json()
        assert len(metrics) == 1
        assert metrics[0]["cpu_percent"] == 18.5


def test_snmp_unsupported_cpu_memory(client):
    """Verify that unsupported OIDs return None and is_cpu_supported=False without fabricating values."""
    res = client.post("/api/devices", json={
        "name": "Simple-Switch",
        "ip_address": "10.0.0.5",
        "device_type": "Switch",
        "snmp_enabled": True
    })
    device_id = res.json()["id"]

    mock_metrics = {
        "device_id": device_id,
        "system_name": "Generic-Switch",
        "system_description": "Standard Unmanaged Switch",
        "uptime_seconds": 500,
        "cpu_percent": None,
        "memory_percent": None,
        "memory_used_bytes": None,
        "memory_total_bytes": None,
        "is_cpu_supported": False,
        "is_memory_supported": False,
        "status": "SUCCESS",
        "error_message": None,
        "interfaces": []
    }

    with patch("backend.routers.snmp.snmp_poller.collect_metrics", new_callable=AsyncMock) as mock_poll:
        mock_poll.return_value = mock_metrics

        poll_res = client.post(f"/api/snmp/poll/{device_id}")
        assert poll_res.status_code == 200
        data = poll_res.json()
        assert data["cpu_percent"] is None
        assert data["memory_percent"] is None
        assert data["is_cpu_supported"] is False
        assert data["is_memory_supported"] is False


def test_snmp_poll_timeout_handling(client):
    res = client.post("/api/devices", json={
        "name": "Unreachable-Host",
        "ip_address": "192.0.2.55",
        "device_type": "Server",
        "snmp_enabled": True
    })
    device_id = res.json()["id"]

    mock_metrics = {
        "device_id": device_id,
        "system_name": None,
        "system_description": None,
        "uptime_seconds": None,
        "cpu_percent": None,
        "memory_percent": None,
        "is_cpu_supported": False,
        "is_memory_supported": False,
        "status": "TIMEOUT",
        "error_message": "SNMP request timed out",
        "interfaces": []
    }

    with patch("backend.routers.snmp.snmp_poller.collect_metrics", new_callable=AsyncMock) as mock_poll:
        mock_poll.return_value = mock_metrics

        poll_res = client.post(f"/api/snmp/poll/{device_id}")
        assert poll_res.status_code == 200
        data = poll_res.json()
        assert data["status"] == "TIMEOUT"
        assert "timed out" in data["error_message"].lower()
