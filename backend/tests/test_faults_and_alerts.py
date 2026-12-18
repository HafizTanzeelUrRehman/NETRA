import pytest
from datetime import datetime, timedelta
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.main import app
from backend.database import Base, get_db
from backend import models, schemas, crud
from backend.services.fault_service import calculate_z_score, evaluate_device_faults, evaluate_all_network_faults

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


def test_statistical_z_score_calculation():
    # 1. Test insufficient data (<5 samples) returns None
    insufficient = [10.0, 12.0, 11.0]
    res_none = calculate_z_score(15.0, insufficient)
    assert res_none is None, "Should reject statistical anomaly detection on fewer than 5 samples."

    # 2. Test sufficient baseline with normal value
    baseline = [10.0, 11.0, 10.5, 9.8, 10.2, 10.7]
    res_normal = calculate_z_score(10.4, baseline)
    assert res_normal is not None
    assert abs(res_normal["z_score"]) < 2.0
    assert res_normal["confidence"] == 0.0

    # 3. Test significant anomaly (Z >= 2.5)
    res_anomaly = calculate_z_score(25.0, baseline)
    assert res_anomaly is not None
    assert res_anomaly["z_score"] > 5.0
    assert res_anomaly["confidence"] > 0.8


def test_device_fault_evaluation_hard_thresholds():
    db = TestingSessionLocal()
    dev = models.Device(
        name="Test-Core-Router",
        ip_address="10.0.0.1",
        device_type="Router",
        status="ONLINE",
        last_latency_ms=180.0,  # Exceeds critical latency of 150ms
        cpu_utilization=94.5,   # Exceeds critical CPU of 92%
        memory_utilization=88.0 # Exceeds warning memory of 85%
    )
    db.add(dev)
    db.commit()
    db.refresh(dev)

    # Add interface with admin UP, oper DOWN
    iface = models.DeviceInterface(
        device_id=dev.id,
        if_index=1,
        name="GigabitEthernet0/1",
        admin_status="UP",
        oper_status="DOWN"
    )
    db.add(iface)
    db.commit()

    issues = evaluate_device_faults(db, dev, auto_generate_alerts=True)
    issue_types = [i.issue_type for i in issues]

    assert "HIGH_LATENCY" in issue_types
    assert "HIGH_CPU" in issue_types
    assert "HIGH_MEMORY" in issue_types
    assert "INTERFACE_DOWN" in issue_types

    # Verify alerts were saved to database
    alerts = db.query(models.Alert).filter(models.Alert.device_id == dev.id).all()
    assert len(alerts) >= 4
    db.close()


def test_alert_duplicate_suppression():
    db = TestingSessionLocal()
    dev = models.Device(
        name="Test-Server",
        ip_address="10.0.0.2",
        device_type="Server",
        status="ONLINE"
    )
    db.add(dev)
    db.commit()
    db.refresh(dev)

    alert_in = schemas.AlertCreate(
        device_id=dev.id,
        alert_type="HIGH_LATENCY",
        severity="WARNING",
        title="High Latency Alert",
        description="Measured latency is 95ms",
        metric_value=95.0,
        threshold_value=75.0
    )

    # First alert creation
    a1 = crud.create_or_update_alert(db, alert_in)
    assert a1.recurrence_count == 1
    initial_id = a1.id

    # Second identical alert on same device and state ACTIVE
    alert_in_repeat = schemas.AlertCreate(
        device_id=dev.id,
        alert_type="HIGH_LATENCY",
        severity="CRITICAL",  # Escalated
        title="High Latency Alert",
        description="Measured latency is 160ms",
        metric_value=160.0,
        threshold_value=75.0
    )
    a2 = crud.create_or_update_alert(db, alert_in_repeat)

    # Should update the existing alert rather than creating a duplicate row!
    assert a2.id == initial_id
    assert a2.recurrence_count == 2
    assert a2.severity == "CRITICAL"
    assert a2.metric_value == 160.0

    total_alerts = db.query(models.Alert).count()
    assert total_alerts == 1

    db.close()


def test_alert_lifecycle_api():
    client = TestClient(app)
    db = TestingSessionLocal()

    dev = models.Device(
        name="Edge-Gateway",
        ip_address="192.168.100.1",
        device_type="Router",
        status="ONLINE"
    )
    db.add(dev)
    db.commit()
    db.refresh(dev)

    # Create alert via POST /api/alerts
    resp = client.post("/api/alerts", json={
        "device_id": dev.id,
        "alert_type": "DEVICE_DOWN",
        "severity": "CRITICAL",
        "title": "Edge Gateway Unreachable",
        "description": "3 consecutive ping timeouts",
        "state": "ACTIVE"
    })
    assert resp.status_code == 201
    alert_data = resp.json()
    alert_id = alert_data["id"]
    assert alert_data["state"] == "ACTIVE"

    # Acknowledge alert via POST /api/alerts/{id}/acknowledge
    ack_resp = client.post(f"/api/alerts/{alert_id}/acknowledge")
    assert ack_resp.status_code == 200
    assert ack_resp.json()["state"] == "ACKNOWLEDGED"

    # Resolve alert via POST /api/alerts/{id}/resolve
    res_resp = client.post(f"/api/alerts/{alert_id}/resolve")
    assert res_resp.status_code == 200
    assert res_resp.json()["state"] == "RESOLVED"

    # Verify stats
    stats_resp = client.get("/api/alerts/stats")
    assert stats_resp.status_code == 200
    stats = stats_resp.json()
    assert stats["total_alerts"] == 1
    assert stats["resolved_count"] == 1
    assert stats["active_count"] == 0

    db.close()
