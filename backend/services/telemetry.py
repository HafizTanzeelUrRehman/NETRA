"""Optional UDP receivers for syslog, SNMP traps, and NetFlow v5 exports."""
# This service receives UDP events and stores parsed telemetry.

import asyncio
import json
import logging
import os
import re
import socket
import struct
from datetime import datetime, timezone
from typing import Any

from backend import models
from backend.database import SessionLocal

logger = logging.getLogger("netra.telemetry")
SYSLOG_SEVERITIES = {0: "EMERGENCY", 1: "ALERT", 2: "CRITICAL", 3: "ERROR", 4: "WARNING", 5: "NOTICE", 6: "INFO", 7: "DEBUG"}
SEVERITY_NUMBERS = {value: key for key, value in SYSLOG_SEVERITIES.items()}
MAX_DATAGRAM_BYTES = 65507
NETFLOW_V5_HEADER = struct.Struct("!HHIIIIBBH")
NETFLOW_V5_RECORD = struct.Struct("!IIIHHIIIIHHBBBBHHBBH")


# Reads a syslog message into fields NETRA can store.
def parse_syslog_datagram(data: bytes) -> dict[str, Any]:
    raw = data[:8192].decode("utf-8", errors="replace").strip()
    match = re.match(r"^<(\d{1,3})>(.*)$", raw, flags=re.DOTALL)
    facility = None
    severity = "INFO"
    message = raw
    if match:
        priority = int(match.group(1))
        if priority > 191:
            raise ValueError("Invalid syslog PRI value")
        facility, severity_number = divmod(priority, 8)
        severity = SYSLOG_SEVERITIES[severity_number]
        message = match.group(2).strip() or "(empty syslog message)"
    if not message:
        raise ValueError("Empty syslog message")
    return {"facility": facility, "severity": severity, "message": message[:4096]}


def parse_snmp_trap_datagram(data: bytes) -> dict[str, Any]:
    """Decode SNMP v1/v2c trap envelope and retain its varbind summary."""
    from pyasn1.codec.ber import decoder
    from pysnmp.proto import api
    from pysnmp.proto.rfc1905 import SNMPv2TrapPDU
    from pysnmp.proto.rfc1157 import TrapPDU

    version = int(api.decodeMessageVersion(data))
    protocol = api.PROTOCOL_MODULES.get(version)
    if protocol is None or version not in (api.SNMP_VERSION_1, api.SNMP_VERSION_2C):
        raise ValueError("Only SNMP v1 and v2c traps are supported")
    decoded, remainder = decoder.decode(data, asn1Spec=protocol.Message())
    if remainder:
        raise ValueError("Unexpected trailing data in SNMP message")
    pdu = protocol.apiMessage.get_pdu(decoded)
    if pdu.tagSet not in (TrapPDU.tagSet, SNMPv2TrapPDU.tagSet):
        raise ValueError("SNMP packet is not a trap or inform")
    var_binds = protocol.apiPDU.get_varbinds(pdu) if pdu.tagSet == SNMPv2TrapPDU.tagSet else protocol.apiTrapPDU.get_varbinds(pdu)
    bindings = [{"oid": oid.prettyPrint(), "value": value.prettyPrint()} for oid, value in var_binds[:40]]
    if pdu.tagSet == TrapPDU.tagSet:
        trap_type = str(protocol.apiTrapPDU.get_generic_trap(pdu))
    else:
        trap_type = next((binding["value"] for binding in bindings if binding["oid"] == "1.3.6.1.6.3.1.1.4.1.0"), "SNMPv2 notification")
    summary = f"SNMP v{1 if version == 0 else '2c'} trap: {trap_type}"
    return {"version": "v1" if version == 0 else "v2c", "severity": "INFO", "message": summary[:4096], "event_data": {"trap_type": trap_type, "var_binds": bindings}}


# Reads NetFlow v5 records from one UDP packet.
def parse_netflow_v5_datagram(data: bytes) -> list[dict[str, Any]]:
    if len(data) < NETFLOW_V5_HEADER.size:
        raise ValueError("NetFlow datagram is shorter than a v5 header")
    version, count, uptime_ms, unix_seconds, _nanoseconds, _sequence, _engine_type, _engine_id, _sampling = NETFLOW_V5_HEADER.unpack_from(data)
    if version != 5:
        raise ValueError("Only NetFlow v5 is supported")
    if count > 30 or len(data) != NETFLOW_V5_HEADER.size + count * NETFLOW_V5_RECORD.size:
        raise ValueError("NetFlow v5 record count or datagram length is invalid")
    flows = []
    for index in range(count):
        values = NETFLOW_V5_RECORD.unpack_from(data, NETFLOW_V5_HEADER.size + index * NETFLOW_V5_RECORD.size)
        src, dst, _next_hop, if_in, if_out, packets, octets, first_ms, last_ms, src_port, dst_port, _pad, _tcp_flags, protocol, _tos, _src_as, _dst_as, _src_mask, _dst_mask, _pad2 = values
        try:
            started_at = datetime.fromtimestamp(unix_seconds - max(0, (uptime_ms - first_ms) / 1000), timezone.utc).replace(tzinfo=None)
            ended_at = datetime.fromtimestamp(unix_seconds - max(0, (uptime_ms - last_ms) / 1000), timezone.utc).replace(tzinfo=None)
        except (OverflowError, OSError, ValueError):
            started_at = ended_at = None
        flows.append({
            "src_ip": socket.inet_ntoa(struct.pack("!I", src)),
            "dst_ip": socket.inet_ntoa(struct.pack("!I", dst)),
            "src_port": src_port,
            "dst_port": dst_port,
            "protocol": protocol,
            "packets": packets,
            "bytes": octets,
            "input_interface": if_in,
            "output_interface": if_out,
            "started_at": started_at,
            "ended_at": ended_at,
        })
    return flows


# Finds the saved device that sent this event.
def _linked_device(db, address: str):
    return db.query(models.Device).filter(models.Device.ip_address == address).first()


# Removes old rows when a telemetry table grows too large.
def _prune(db, model, max_rows: int) -> None:
    latest_ids = db.query(model.id).order_by(model.received_at.desc()).limit(max_rows).subquery()
    db.query(model).filter(~model.id.in_(latest_ids)).delete(synchronize_session=False)


# Stores a parsed event and updates its linked alert.
def _store_event(source_ip: str, source: str, payload: dict[str, Any]) -> None:
    db = SessionLocal()
    try:
        device = _linked_device(db, source_ip)
        event_data = payload.get("event_data")
        event = models.TelemetryEvent(
            source_ip=source_ip,
            device_id=device.id if device else None,
            source=source,
            severity=payload.get("severity", "INFO"),
            facility=payload.get("facility"),
            message=payload["message"][:4096],
            event_data=json.dumps(event_data, ensure_ascii=False)[:12000] if event_data else None,
        )
        db.add(event)
        db.flush()
        if event.id % 250 == 0:
            _prune(db, models.TelemetryEvent, int(os.getenv("NETRA_TELEMETRY_RETENTION_ROWS", "25000")))
        # A severe syslog message becomes a regular alert and can reuse an open match.
        if source == "SYSLOG" and payload.get("severity") in {"EMERGENCY", "ALERT", "CRITICAL", "ERROR"}:
            from backend.schemas import AlertCreate
            from backend.crud import create_or_update_alert
            create_or_update_alert(db, AlertCreate(
                device_id=device.id if device else None,
                alert_type="SYSLOG_ERROR",
                severity="CRITICAL" if payload.get("severity") in {"EMERGENCY", "ALERT", "CRITICAL"} else "WARNING",
                title=f"Syslog {payload.get('severity', 'error')} from {device.name if device else source_ip}",
                description=payload["message"][:2000],
                evidence=f"facility={payload.get('facility')}; source={source_ip}",
            ))
        else:
            db.commit()
    except Exception:
        db.rollback()
        logger.exception("Failed to persist %s event from %s", source, source_ip)
    finally:
        db.close()


# Stores parsed flow records and removes older rows.
def _store_flows(exporter_ip: str, flows: list[dict[str, Any]]) -> None:
    if not flows:
        return
    db = SessionLocal()
    try:
        exporter = _linked_device(db, exporter_ip)
        records = [models.FlowRecord(
                exporter_ip=exporter_ip,
                source_device_id=exporter.id if exporter else None,
                **flow,
            ) for flow in flows]
        db.add_all(records)
        db.flush()
        if any(record.id % 250 == 0 for record in records):
            _prune(db, models.FlowRecord, int(os.getenv("NETRA_FLOW_RETENTION_ROWS", "50000")))
        db.commit()
    except Exception:
        db.rollback()
        logger.exception("Failed to persist NetFlow v5 datagram from %s", exporter_ip)
    finally:
        db.close()


# Receives one kind of UDP telemetry for its owner.
class _UdpReceiver(asyncio.DatagramProtocol):
    # Stores the listener type and the collector that tracks its state.
    def __init__(self, kind: str, owner: "TelemetryCollectors"):
        self.kind = kind
        self.owner = owner

    # Yahan hum packet ko read karke uski values save karte hain.
    def datagram_received(self, data: bytes, addr):
        if len(data) > MAX_DATAGRAM_BYTES:
            self.owner.record_error(self.kind, "Datagram exceeds UDP size limit")
            return
        source_ip = addr[0]
        self.owner.record_received(self.kind)
        try:
            if self.kind == "SYSLOG":
                _store_event(source_ip, self.kind, parse_syslog_datagram(data))
            elif self.kind == "SNMP_TRAP":
                _store_event(source_ip, self.kind, parse_snmp_trap_datagram(data))
            else:
                _store_flows(source_ip, parse_netflow_v5_datagram(data))
        except Exception as exc:
            self.owner.record_error(self.kind, str(exc)[:255])
            logger.debug("Rejected %s datagram from %s: %s", self.kind, source_ip, exc)

    # Records a listener error so the status page can show it.
    def error_received(self, exc):
        self.owner.record_error(self.kind, str(exc)[:255])


class TelemetryCollectors:
    """Manages optional, isolated UDP listeners with observable bind status."""

    SPECS = (
        ("SYSLOG", "NETRA_SYSLOG_ENABLED", "NETRA_SYSLOG_BIND", "NETRA_SYSLOG_PORT", "5514"),
        ("SNMP_TRAP", "NETRA_SNMP_TRAP_ENABLED", "NETRA_SNMP_TRAP_BIND", "NETRA_SNMP_TRAP_PORT", "2162"),
        ("NETFLOW_V5", "NETRA_NETFLOW_ENABLED", "NETRA_NETFLOW_BIND", "NETRA_NETFLOW_PORT", "2055"),
    )

    # Stores the listener type and the collector that tracks its state.
    def __init__(self):
        self.transports = {}
        self.statuses = {
            kind: {
                "kind": kind,
                "enabled": os.getenv(enabled_env, "false").lower() in {"1", "true", "yes"},
                "listening": False,
                "bind": os.getenv(bind_env, "0.0.0.0").strip() or "0.0.0.0",
                "port": int(os.getenv(port_env, default_port)) if os.getenv(port_env, default_port).isdigit() else None,
                "received": 0,
                "errors": 0,
                "last_error": None,
            }
            for kind, enabled_env, bind_env, port_env, default_port in self.SPECS
        }

    # Starts each enabled UDP listener and records any bind errors.
    async def start(self):
        loop = asyncio.get_running_loop()
        for kind, enabled_env, bind_env, port_env, default_port in self.SPECS:
            bind_host = os.getenv(bind_env, "0.0.0.0").strip() or "0.0.0.0"
            try:
                port = int(os.getenv(port_env, default_port))
                if not 1 <= port <= 65535:
                    raise ValueError("UDP port must be between 1 and 65535")
            except ValueError as exc:
                self.statuses[kind] = {"kind": kind, "enabled": True, "listening": False, "bind": bind_host, "port": None, "received": 0, "errors": 1, "last_error": str(exc)}
                logger.warning("Invalid %s telemetry port: %s", kind, exc)
                continue
            enabled = os.getenv(enabled_env, "false").lower() in {"1", "true", "yes"}
            status = {"kind": kind, "enabled": enabled, "listening": False, "bind": bind_host, "port": port, "received": 0, "errors": 0, "last_error": None}
            self.statuses[kind] = status
            if not enabled:
                continue
            try:
                transport, _protocol = await loop.create_datagram_endpoint(lambda k=kind: _UdpReceiver(k, self), local_addr=(bind_host, port))
                self.transports[kind] = transport
                status["listening"] = True
            except Exception as exc:
                status["last_error"] = str(exc)[:255]
                status["errors"] += 1
                logger.warning("%s telemetry listener unavailable (%s:%s): %s", kind, bind_host, port, exc)

    # Closes active UDP listeners and clears their transport handles.
    async def stop(self):
        for transport in list(self.transports.values()):
            transport.close()
        self.transports.clear()

    # Counts one packet received by a listener.
    def record_received(self, kind: str):
        self.statuses[kind]["received"] += 1

    # Saves the latest listener error for the status view.
    def record_error(self, kind: str, message: str):
        status = self.statuses.setdefault(kind, {"kind": kind, "enabled": False, "listening": False, "received": 0, "errors": 0})
        status["errors"] += 1
        status["last_error"] = message

    # Returns the current state of every telemetry listener.
    def status(self):
        return {"collectors": list(self.statuses.values()), "supported": ["Syslog", "SNMP v1/v2c traps", "NetFlow v5"], "note": "Enable listeners with NETRA_*_ENABLED settings and configure exporters to send to this host and port."}


telemetry_collectors = TelemetryCollectors()
