import pytest
from datetime import datetime, timedelta
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.main import app
from backend.database import Base, get_db
from backend import models, crud
from backend.services import analytics_service, report_service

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


def test_analytics_availability_and_latency_trends():
    db = TestingSessionLocal()
    dev = models.Device(
        name="Router-Alpha",
        ip_address="192.168.1.50",
        device_type="Router",
        status="ONLINE",
        last_latency_ms=12.5
    )
    db.add(dev)
    db.commit()
    db.refresh(dev)
    # Insert historical monitoring logs
    now = datetime.utcnow()
    logs = [
        models.MonitoringLog(device_id=dev.id, status="ONLINE", latency_ms=10.0, checked_at=now - timedelta(hours=3)),
        models.MonitoringLog(device_id=dev.id, status="ONLINE", latency_ms=14.0, checked_at=now - timedelta(hours=2)),
        models.MonitoringLog(device_id=dev.id, status="UNREACHABLE", latency_ms=None, checked_at=now - timedelta(hours=1)),
        models.MonitoringLog(device_id=dev.id, status="ONLINE", latency_ms=12.0, checked_at=now),
    ]
    db.add_all(logs)
    db.commit()

    # Test availability trends
    avail_trends = analytics_service.get_availability_trends(db, hours=24)
    assert len(avail_trends) > 0
    total_checks = sum(t.total_checks for t in avail_trends)
    assert total_checks == 4

    # Test latency trends
    lat_trends = analytics_service.get_latency_trends(db, hours=24)
    assert len(lat_trends) > 0
    for item in lat_trends:
        assert item.avg_latency_ms >= 10.0

    # Test packet loss stats
    loss_stats = analytics_service.get_packet_loss_statistics(db, hours=24)
    assert len(loss_stats) == 1
    assert loss_stats[0].packet_loss_percent == 25.0  # 1 out of 4 is unreachable

    # Test performance summary
    summary = analytics_service.get_network_performance_summary(db)
    assert summary.total_devices == 1
    assert summary.online_devices == 1
    assert summary.overall_availability == 75.0  # 3/4 online

    db.close()


def test_reports_data_and_csv_export():
    client = TestClient(app)
    db = TestingSessionLocal()

    dev = models.Device(
        name="Core-Switch",
        ip_address="10.10.10.1",
        device_type="Switch",
        location="Floor 1 Network Closet",
        status="ONLINE",
        last_latency_ms=2.4
    )
    db.add(dev)
    db.commit()
    db.refresh(dev)

    # The in-memory test engine uses StaticPool (one SQLite connection). Close
    # the seeding session before TestClient sends requests from its worker
    # thread so the request dependency can safely reuse that connection.
    db.close()

    # 1. Test GET /api/reports/types
    types_resp = client.get("/api/reports/types")
    assert types_resp.status_code == 200
    types_list = [t["id"] for t in types_resp.json()]
    assert "device_inventory" in types_list
    assert "network_availability" in types_list
    assert "bandwidth_utilization" in types_list
    assert "alert_history" in types_list

    # 2. Test GET /api/reports/view?report_type=device_inventory
    view_resp = client.get("/api/reports/view?report_type=device_inventory")
    assert view_resp.status_code == 200
    view_data = view_resp.json()
    assert view_data["metadata"]["total_records"] == 1
    assert view_data["records"][0]["Name"] == "Core-Switch"

    # 3. Test GET /api/reports/export/csv?report_type=device_inventory
    csv_resp = client.get("/api/reports/export/csv?report_type=device_inventory")
    assert csv_resp.status_code == 200
    assert "text/csv" in csv_resp.headers["content-type"]
    csv_text = csv_resp.text
    assert "Core-Switch" in csv_text
    assert "10.10.10.1" in csv_text

    # 4. Test GET /api/reports/export/html?report_type=device_inventory
    html_resp = client.get("/api/reports/export/html?report_type=device_inventory")
    assert html_resp.status_code == 200
    assert "text/html" in html_resp.headers["content-type"]
    assert "NETRA — Device Inventory Report" in html_resp.text


def test_every_report_category_generates_view_csv_and_printable_html():
    client = TestClient(app)
    db = TestingSessionLocal()
    db.add(models.Device(
        name="Report-Test-Router",
        ip_address="192.0.2.50",
        device_type="Router",
        location="Test Lab",
        status="UNKNOWN",
    ))
    db.commit()
    db.close()

    for report_type in report_service.REPORT_TYPES:
        view = client.get("/api/reports/view", params={"report_type": report_type})
        assert view.status_code == 200, (report_type, view.text)
        assert isinstance(view.json()["records"], list)

        csv_export = client.get("/api/reports/export/csv", params={"report_type": report_type})
        assert csv_export.status_code == 200, (report_type, csv_export.text)
        assert "text/csv" in csv_export.headers["content-type"]

        html_export = client.get("/api/reports/export/html", params={"report_type": report_type})
        assert html_export.status_code == 200, (report_type, html_export.text)
        assert "text/html" in html_export.headers["content-type"]
