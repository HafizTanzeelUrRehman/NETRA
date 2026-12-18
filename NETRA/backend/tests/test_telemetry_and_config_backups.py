import socket
import time
import asyncio

import pytest
from fastapi.testclient import TestClient
from pyasn1.codec.ber.encoder import encode
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.database import Base, get_db
from backend.main import app
from backend import models
from backend.services.telemetry import (
    NETFLOW_V5_HEADER,
    NETFLOW_V5_RECORD,
    parse_netflow_v5_datagram,
    parse_snmp_trap_datagram,
    parse_syslog_datagram,
)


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
    # Do not run the application lifespan: tests use the in-memory database.
    yield TestClient(app)
    app.dependency_overrides.clear()
    Base.metadata.drop_all(bind=engine)


def test_syslog_pri_parser_maps_facility_severity_and_plain_messages():
    assert parse_syslog_datagram(b"<13>Feb 10 10:00:00 sw1 Gi0/1 changed") == {
        "facility": 1,
        "severity": "NOTICE",
        "message": "Feb 10 10:00:00 sw1 Gi0/1 changed",
    }
    assert parse_syslog_datagram(b"plain device message") == {
        "facility": None,
        "severity": "INFO",
        "message": "plain device message",
    }
    with pytest.raises(ValueError):
        parse_syslog_datagram(b"<192>invalid PRI")


def test_snmp_v2c_trap_decoder_extracts_notification_oid_and_varbinds():
    from pysnmp.proto import api

    protocol = api.PROTOCOL_MODULES[api.SNMP_VERSION_2C]
    message = protocol.Message()
    protocol.apiMessage.set_defaults(message)
    protocol.apiMessage.set_version(message, api.SNMP_VERSION_2C)
    pdu = protocol.SNMPv2TrapPDU()
    protocol.apiPDU.set_defaults(pdu)
    protocol.apiPDU.set_varbinds(pdu, [(
        protocol.ObjectIdentifier("1.3.6.1.6.3.1.1.4.1.0"),
        protocol.ObjectIdentifier("1.3.6.1.6.3.1.1.5.1"),
    )])
    protocol.apiMessage.set_pdu(message, pdu)
    decoded = parse_snmp_trap_datagram(encode(message))
    assert decoded["version"] == "v2c"
    assert decoded["event_data"]["trap_type"] == "1.3.6.1.6.3.1.1.5.1"
    assert decoded["event_data"]["var_binds"][0]["oid"] == "1.3.6.1.6.3.1.1.4.1.0"


def test_netflow_v5_parser_validates_header_and_normalizes_flow():
    src = int.from_bytes(socket.inet_aton("192.0.2.10"), "big")
    dst = int.from_bytes(socket.inet_aton("198.51.100.5"), "big")
    now = int(time.time())
    header = NETFLOW_V5_HEADER.pack(5, 1, 100_000, now, 0, 12, 0, 0, 0)
    record = NETFLOW_V5_RECORD.pack(src, dst, 0, 3, 4, 8, 4096, 90_000, 99_000, 54321, 443, 0, 0x10, 6, 0, 0, 0, 24, 24, 0)
    flows = parse_netflow_v5_datagram(header + record)
    assert len(flows) == 1
    assert flows[0]["src_ip"] == "192.0.2.10"
    assert flows[0]["dst_ip"] == "198.51.100.5"
    assert flows[0]["bytes"] == 4096
    assert flows[0]["protocol"] == 6
    with pytest.raises(ValueError):
        parse_netflow_v5_datagram(header[:-1] + record)


def test_config_snapshots_versions_diff_mark_and_restore_candidate(client):
    device = client.post("/api/devices", json={
        "name": "Backup Router", "ip_address": "198.51.100.80", "device_type": "Router", "snmp_enabled": False,
    }).json()
    older = client.post("/api/devices", json={
        "name": "Old Canvas Router", "ip_address": "198.51.100.79", "device_type": "Router", "snmp_enabled": False,
    }).json()
    assert client.get("/api/config-backups/devices").json() == []
    scoped_devices = client.get("/api/config-backups/devices", params=[("device_ids", str(device["id"]))]).json()
    assert [item["id"] for item in scoped_devices] == [device["id"]]
    assert older["id"] not in [item["id"] for item in scoped_devices]
    first = client.post(f"/api/config-backups/devices/{device['id']}", json={
        "label": "Before change", "source": "PASTED", "config_text": "hostname Edge\ninterface Gi0/0\n shutdown\n",
    })
    second = client.post(f"/api/config-backups/devices/{device['id']}", json={
        "label": "After change", "source": "UPLOAD", "config_text": "hostname Edge\ninterface Gi0/0\n no shutdown\n",
    })
    assert first.status_code == 201 and second.status_code == 201
    assert (first.json()["version"], second.json()["version"]) == (1, 2)
    assert len(first.json()["sha256"]) == 64

    comparison = client.get(f"/api/config-backups/devices/{device['id']}/compare", params={
        "left_id": first.json()["id"], "right_id": second.json()["id"],
    }).json()
    assert comparison["identical"] is False
    assert "- shutdown" in comparison["diff"] and "+ no shutdown" in comparison["diff"]

    good = client.post(f"/api/config-backups/devices/{device['id']}/{first.json()['id']}/mark-last-known-good")
    assert good.status_code == 200 and good.json()["is_last_known_good"] is True
    restore = client.get(f"/api/config-backups/devices/{device['id']}/restore-candidate")
    assert restore.status_code == 200
    assert "hostname Edge" in restore.text and "attachment;" in restore.headers["content-disposition"]


def test_alert_silence_and_outbox_only_enqueue_when_delivery_configured(client, monkeypatch):
    device = client.post("/api/devices", json={
        "name": "Alert Router", "ip_address": "198.51.100.81", "device_type": "Router", "snmp_enabled": False,
    }).json()
    monkeypatch.delenv("NETRA_ALERT_WEBHOOK_URL", raising=False)
    monkeypatch.delenv("NETRA_SMTP_HOST", raising=False)
    created = client.post("/api/alerts", json={
        "device_id": device["id"], "alert_type": "TEST_ALERT", "severity": "WARNING", "title": "Test alert", "description": "Alert test",
    })
    assert created.status_code == 201
    alert_id = created.json()["id"]
    status = client.get("/api/alerts/delivery-status").json()
    assert status["configured_channels"] == []
    assert status["queue"].get("pending", 0) == 0

    monkeypatch.setenv("NETRA_ALERT_WEBHOOK_URL", "https://hooks.example.test/netra")
    client.post("/api/alerts", json={
        "device_id": device["id"], "alert_type": "SECOND_ALERT", "severity": "CRITICAL", "title": "Queued alert", "description": "Will be queued, not sent by this test",
    })
    assert client.get("/api/alerts/delivery-status").json()["queue"]["pending"] == 1
    delivery = client.get("/api/alerts/deliveries").json()[0]
    assert delivery["target"] == "hooks.example.test"
    assert "netra" not in delivery["target"]

    silenced = client.post(f"/api/alerts/{alert_id}/silence", json={"duration_minutes": 60, "reason": "Maintenance window"})
    assert silenced.status_code == 200
    assert silenced.json()["silenced_by"] == "admin"
    assert silenced.json()["silenced_reason"] == "Maintenance window"
    assert silenced.json()["silence_active"] is True
    unsilenced = client.delete(f"/api/alerts/{alert_id}/silence")
    assert unsilenced.status_code == 200 and unsilenced.json()["silenced_until"] is None


def test_telemetry_api_returns_empty_status_and_flow_summary(client):
    status = client.get("/api/telemetry/status")
    assert status.status_code == 200
    assert {item["kind"] for item in status.json()["collectors"]} == {"SYSLOG", "SNMP_TRAP", "NETFLOW_V5"}
    assert client.get("/api/telemetry/events").json() == []
    flow = client.get("/api/telemetry/flows/summary").json()
    assert flow["flows"] == 0 and flow["bytes"] == 0 and flow["top_talkers"] == []


def test_received_syslog_and_flow_data_are_persisted_and_queryable(client, monkeypatch):
    from backend.services import telemetry

    monkeypatch.setattr(telemetry, "SessionLocal", Session)
    telemetry._store_event("203.0.113.10", "SYSLOG", {
        "facility": 4, "severity": "WARNING", "message": "Interface Gi0/1 changed state",
    })
    telemetry._store_flows("203.0.113.20", [{
        "src_ip": "203.0.113.1", "dst_ip": "203.0.113.2", "src_port": 1234, "dst_port": 443,
        "protocol": 6, "packets": 3, "bytes": 900, "input_interface": 1, "output_interface": 2,
        "started_at": None, "ended_at": None,
    }])
    event = client.get("/api/telemetry/events?source=SYSLOG").json()[0]
    assert event["source_ip"] == "203.0.113.10"
    assert event["message"] == "Interface Gi0/1 changed state"
    flow = client.get("/api/telemetry/flows/summary").json()
    assert flow["flows"] == 1 and flow["bytes"] == 900
    assert flow["recent_flows"][0]["dst_ip"] == "203.0.113.2"


def test_delivery_worker_holds_silenced_queue_then_sends_after_unsilence(client, monkeypatch):
    from backend.services import alert_delivery

    monkeypatch.setenv("NETRA_ALERT_WEBHOOK_URL", "https://hooks.example.test/netra")
    monkeypatch.setattr(alert_delivery, "SessionLocal", Session)
    delivered = []

    async def fake_deliver(delivery, alert):
        delivered.append((delivery.id, alert.id))

    monkeypatch.setattr(alert_delivery, "_deliver", fake_deliver)
    device = client.post("/api/devices", json={
        "name": "Queue Router", "ip_address": "198.51.100.82", "device_type": "Router", "snmp_enabled": False,
    }).json()
    alert = client.post("/api/alerts", json={
        "device_id": device["id"], "alert_type": "QUEUE_TEST", "severity": "WARNING", "title": "Queue test", "description": "Test delivery worker",
    }).json()
    assert client.post(f"/api/alerts/{alert['id']}/silence", json={"duration_minutes": 60}).status_code == 200
    asyncio.run(alert_delivery.dispatch_pending_alert_deliveries())
    check = Session()
    try:
        queued = check.query(models.AlertDelivery).one()
        assert queued.state == "PENDING" and queued.attempts == 0
    finally:
        check.close()
    assert delivered == []

    assert client.delete(f"/api/alerts/{alert['id']}/silence").status_code == 200
    asyncio.run(alert_delivery.dispatch_pending_alert_deliveries())
    check = Session()
    try:
        sent = check.query(models.AlertDelivery).one()
        assert sent.state == "SENT" and sent.attempts == 1
    finally:
        check.close()
    assert len(delivered) == 1
