# This service records and discovers network connections.
import logging
from datetime import datetime
from typing import Dict, Any, Optional
from sqlalchemy.orm import Session

from backend import models
from backend.services.snmp import snmp_poller

logger = logging.getLogger("netra.topology")


def log_topology_change(
    db: Session,
    change_type: str,
    description: str,
    source_device_id: Optional[int] = None,
    target_device_id: Optional[int] = None
) -> models.TopologyChangeLog:
    """Records an event in the topology change history table."""
    change = models.TopologyChangeLog(
        change_type=change_type,
        description=description,
        source_device_id=source_device_id,
        target_device_id=target_device_id,
        detected_at=datetime.utcnow()
    )
    db.add(change)
    db.commit()
    db.refresh(change)
    return change


async def run_topology_discovery(db: Session, project_id: Optional[int] = None) -> Dict[str, Any]:
    """
    Executes automated topology discovery by querying registered devices via SNMP LLDP and CDP.
    Correlates neighbor attributes against registered devices in SQLite.
    Never invents links; strictly relies on verified discovery data or manual configurations.
    """
    device_query = (
        db.query(models.Device)
        .filter(models.Device.monitoring_enabled.is_(True))
        .filter(models.Device.snmp_enabled.is_(True))
    )
    if project_id is not None:
        device_query = device_query.filter(models.Device.project_id == project_id)
    devices = device_query.all()

    # Build local lookup tables for matching
    name_lookup = {d.name.lower(): d for d in devices}
    ip_lookup = {d.ip_address: d for d in devices}
    # Also index by sys_name if available
    sys_name_lookup = {d.sys_name.lower(): d for d in devices if d.sys_name}

    new_connections_count = 0
    updated_connections_count = 0
    discovered_links = []

    for dev in devices:
        try:
            neighbors = await snmp_poller.discover_topology_neighbors(dev)
            for n in neighbors:
                remote_name = (n.get("remote_name") or "").lower()
                remote_ip = n.get("remote_ip")
                protocol = n.get("protocol", "LLDP")
                remote_port = n.get("remote_port")

                # Match against registered devices
                matched_dev = None
                if remote_ip and remote_ip in ip_lookup:
                    matched_dev = ip_lookup[remote_ip]
                elif remote_name in name_lookup:
                    matched_dev = name_lookup[remote_name]
                elif remote_name in sys_name_lookup:
                    matched_dev = sys_name_lookup[remote_name]

                # Ignore matches that point back to the same device.
                if matched_dev and matched_dev.id != dev.id:
                    # Check if connection already exists in either direction
                    existing = (
                        db.query(models.TopologyConnection)
                        .filter(
                            ((models.TopologyConnection.source_device_id == dev.id) & (models.TopologyConnection.target_device_id == matched_dev.id)) |
                            ((models.TopologyConnection.source_device_id == matched_dev.id) & (models.TopologyConnection.target_device_id == dev.id))
                        )
                        .first()
                    )

                    now = datetime.utcnow()
                    if existing:
                        existing.last_detected_at = now
                        existing.status = "ACTIVE"
                        if protocol in ["LLDP", "CDP"]:
                            existing.discovery_source = protocol
                        if remote_port and not existing.remote_interface:
                            existing.remote_interface = remote_port
                        db.commit()
                        updated_connections_count += 1
                    else:
                        new_conn = models.TopologyConnection(
                            source_device_id=dev.id,
                            target_device_id=matched_dev.id,
                            remote_interface=remote_port,
                            discovery_source=protocol,
                            status="ACTIVE",
                            last_detected_at=now,
                            created_at=now
                        )
                        db.add(new_conn)
                        db.commit()
                        db.refresh(new_conn)
                        new_connections_count += 1

                        # Log discovery change
                        log_topology_change(
                            db=db,
                            change_type="CONNECTION_ADDED",
                            description=f"Discovered {protocol} link between {dev.name} and {matched_dev.name}",
                            source_device_id=dev.id,
                            target_device_id=matched_dev.id
                        )

                    discovered_links.append({
                        "source_id": dev.id,
                        "source_name": dev.name,
                        "target_id": matched_dev.id,
                        "target_name": matched_dev.name,
                        "protocol": protocol,
                        "remote_port": remote_port
                    })

        except Exception as e:
            logger.error(f"Error discovering topology on device {dev.id} ({dev.name}): {e}")

    return {
        "status": "COMPLETED",
        "scanned_devices": len(devices),
        "new_connections": new_connections_count,
        "updated_connections": updated_connections_count,
        "discovered_links": discovered_links
    }
