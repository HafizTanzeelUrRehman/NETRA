import pytest
from datetime import datetime, timedelta
from unittest.mock import patch
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.main import app
from backend.database import Base, get_db
from backend import models, schemas, crud

SQLALCHEMY_TEST_DATABASE_URL = "sqlite:///:memory:"
test_engine = create_engine(
    SQLALCHEMY_TEST_DATABASE_URL,
    connect_args={"check_same_thread": False},
    poolclass=StaticPool
)
TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)


def override_get_db():
    db = TestingSessionLocal()
    try:
        yield db
    finally:
        db.close()


@pytest.fixture(autouse=True)
def setup_db():
    Base.metadata.create_all(bind=test_engine)
    app.dependency_overrides[get_db] = override_get_db
    yield
    Base.metadata.drop_all(bind=test_engine)
    app.dependency_overrides.clear()


@pytest.fixture
def client():
    return TestClient(app)


def test_complete_six_phase_lifecycle(client):
    """
    End-to-End System Test verifying the seamless integration of all 6 phases:
    1. Phase 1: Device Management
    2. Phase 2: ICMP Reachability Monitoring
    3. Phase 3: SNMP Telemetry & Bandwidth
    4. Phase 4: Topology Graph & NetworkX Algorithms
    5. Phase 5: Fault Detection & Alert Management
    6. Phase 6: Authentication & Report Generation
    """
    # =========================================================================
    # PHASE 1: Device Registration & Inventory
    # =========================================================================
    r1 = client.post("/api/devices", json={
        "name": "HQ-Core-Router",
        "ip_address": "10.0.0.1",
        "device_type": "Router",
        "location": "HQ Server Room",
        "monitoring_enabled": True
    })
    assert r1.status_code == 201
    dev1_id = r1.json()["id"]

    r2 = client.post("/api/devices", json={
        "name": "HQ-Dist-Switch",
        "ip_address": "10.0.0.2",
        "device_type": "Switch",
        "location": "HQ Distribution Rack",
        "monitoring_enabled": True
    })
    assert r2.status_code == 201
    dev2_id = r2.json()["id"]

    r3 = client.post("/api/devices", json={
        "name": "HQ-App-Server",
        "ip_address": "10.0.0.3",
        "device_type": "Server",
        "location": "Blade Center 1",
        "monitoring_enabled": True
    })
    assert r3.status_code == 201
    dev3_id = r3.json()["id"]

    # =========================================================================
    # PHASE 2: ICMP Reachability Monitoring
    # =========================================================================
    with patch("backend.routers.monitoring.execute_ping") as mock_ping:
        mock_ping.return_value = ("ONLINE", 4.5, "Echo reply received")
        check_resp = client.post(f"/api/monitoring/check/{dev1_id}")
        assert check_resp.status_code == 200
        assert check_resp.json()["status"] == "ONLINE"
        assert check_resp.json()["latency_ms"] == 4.5

    # Check history drawer endpoint
    hist_resp = client.get(f"/api/monitoring/history/{dev1_id}")
    assert hist_resp.status_code == 200
    assert len(hist_resp.json()) == 1

    # =========================================================================
    # PHASE 3: SNMP Telemetry & Interface Throughput
    # =========================================================================
    db = TestingSessionLocal()
    # Mock interfaces and metrics for dev1
    iface = models.DeviceInterface(
        device_id=dev1_id,
        if_index=1,
        name="GigabitEthernet0/0",
        description="WAN Link",
        speed_bps=1000000000,
        admin_status="UP",
        oper_status="UP",
        in_bandwidth_bps=50000000.0,
        out_bandwidth_bps=25000000.0,
        last_counter_time=datetime.utcnow()
    )
    db.add(iface)

    dev1_obj = db.query(models.Device).filter(models.Device.id == dev1_id).first()
    dev1_obj.cpu_utilization = 95.0  # High CPU to trigger Phase 5 alert
    dev1_obj.memory_utilization = 62.0
    dev1_obj.sys_uptime = 864000
    db.commit()
    db.close()

    snmp_resp = client.get(f"/api/snmp/device/{dev1_id}")
    assert snmp_resp.status_code == 200
    assert snmp_resp.json()["cpu_percent"] == 95.0
    assert len(snmp_resp.json()["interfaces"]) == 1

    # =========================================================================
    # PHASE 4: NetworkX Graph Topology & Shortest Path
    # =========================================================================
    # Link dev1 -> dev2 (Router to Switch)
    c1 = client.post("/api/topology/connections", json={
        "source_device_id": dev1_id,
        "target_device_id": dev2_id,
        "local_interface": "Gi0/0",
        "remote_interface": "Te1/1",
        "discovery_source": "LLDP",
        "weight": 1.0
    })
    assert c1.status_code == 201

    # Link dev2 -> dev3 (Switch to Server)
    c2 = client.post("/api/topology/connections", json={
        "source_device_id": dev2_id,
        "target_device_id": dev3_id,
        "local_interface": "Gi1/0/24",
        "remote_interface": "eth0",
        "discovery_source": "MANUAL",
        "weight": 1.0
    })
    assert c2.status_code == 201

    # Find shortest path dev1 -> dev3
    path_resp = client.get(f"/api/topology/path?source_id={dev1_id}&target_id={dev3_id}")
    assert path_resp.status_code == 200
    pdata = path_resp.json()
    assert pdata["reachable"] is True
    assert pdata["path"] == [dev1_id, dev2_id, dev3_id]
    assert pdata["hop_count"] == 2

    # Graph Traversal (BFS)
    bfs_resp = client.get(f"/api/topology/traverse?start_id={dev1_id}&method=bfs")
    assert bfs_resp.status_code == 200
    assert len(bfs_resp.json()["visited_nodes"]) == 3

    # =========================================================================
    # PHASE 5: Fault Detection & Alert Management
    # =========================================================================
    # Evaluate network faults (should catch high CPU on dev1)
    eval_resp = client.get("/api/faults/evaluate?auto_generate_alerts=true")
    assert eval_resp.status_code == 200
    eval_data = eval_resp.json()
    assert eval_data["total_issues"] >= 1

    # List alerts
    alerts_resp = client.get("/api/alerts")
    assert alerts_resp.status_code == 200
    alerts_list = alerts_resp.json()
    assert len(alerts_list) >= 1
    target_alert = alerts_list[0]
    assert target_alert["alert_type"] == "HIGH_CPU"
    assert target_alert["severity"] == "CRITICAL"

    # Acknowledge and resolve alert
    ack_res = client.post(f"/api/alerts/{target_alert['id']}/acknowledge")
    assert ack_res.status_code == 200
    assert ack_res.json()["state"] == "ACKNOWLEDGED"

    res_res = client.post(f"/api/alerts/{target_alert['id']}/resolve")
    assert res_res.status_code == 200
    assert res_res.json()["state"] == "RESOLVED"

    # Analytics summary
    sum_resp = client.get("/api/analytics/summary")
    assert sum_resp.status_code == 200
    assert sum_resp.json()["total_devices"] == 3

    # =========================================================================
    # PHASE 6: Authentication & Network Reporting
    # =========================================================================
    # Seed admin user
    db = TestingSessionLocal()
    from backend.services.auth_service import hash_password
    pw_hash, pw_salt = hash_password("AdminPass2026!")
    user = models.User(
        username="netra_admin",
        hashed_password=pw_hash,
        salt=pw_salt,
        role="admin",
        is_active=True
    )
    db.add(user)
    db.commit()
    db.close()

    # Authenticate via /api/auth/login
    login_res = client.post("/api/auth/login", json={
        "username": "netra_admin",
        "password": "AdminPass2026!"
    })
    assert login_res.status_code == 200
    token = login_res.json()["access_token"]
    assert token is not None

    # Verify profile via /api/auth/me
    me_res = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me_res.status_code == 200
    assert me_res.json()["username"] == "netra_admin"

    # Generate and Export Reports
    rep_resp = client.get("/api/reports/view?report_type=device_inventory")
    assert rep_resp.status_code == 200
    assert rep_resp.json()["metadata"]["total_records"] == 3

    # Export CSV
    csv_resp = client.get("/api/reports/export/csv?report_type=device_inventory")
    assert csv_resp.status_code == 200
    assert "HQ-Core-Router" in csv_resp.text
    assert "10.0.0.1" in csv_resp.text

    # Export HTML
    html_resp = client.get("/api/reports/export/html?report_type=device_inventory")
    assert html_resp.status_code == 200
    assert "NETRA — Device Inventory Report" in html_resp.text
