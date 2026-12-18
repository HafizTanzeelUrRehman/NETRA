# This service builds report rows from saved network data.
import csv
import io
from datetime import datetime
from typing import List, Dict, Any, Optional
from sqlalchemy.orm import Session

from backend import models


REPORT_TYPES = {
    "device_inventory": "Device Inventory Report",
    "network_availability": "Network Availability Report",
    "device_health": "Device Health & Telemetry Report",
    "bandwidth_utilization": "Bandwidth Utilization Report",
    "alert_history": "Alert History & Audit Report",
    "topology_summary": "Topology & Connectivity Summary"
}


# Builds device inventory data from saved network data.
def generate_device_inventory_data(db: Session) -> List[Dict[str, Any]]:
    devices = db.query(models.Device).order_by(models.Device.id.asc()).all()
    rows = []
    for d in devices:
        rows.append({
            "Device ID": d.id,
            "Name": d.name,
            "IP Address": d.ip_address,
            "Type": d.device_type,
            "Location": d.location or "N/A",
            "Status": d.status,
            "Monitoring Enabled": "Yes" if d.monitoring_enabled else "No",
            "Latency (ms)": f"{d.last_latency_ms:.2f}" if d.last_latency_ms is not None else "N/A",
            "SNMP Version": d.snmp_version if d.snmp_enabled else "Disabled",
            "CPU (%)": f"{d.cpu_utilization:.1f}%" if d.cpu_utilization is not None else "Unsupported",
            "Memory (%)": f"{d.memory_utilization:.1f}%" if d.memory_utilization is not None else "Unsupported",
            "Uptime (sec)": d.sys_uptime or "N/A",
            "Last Checked": d.last_checked_at.strftime("%Y-%m-%d %H:%M:%S") if d.last_checked_at else "Never"
        })
    return rows


# Builds network availability data from saved network data.
def generate_network_availability_data(
    db: Session,
    start_date: Optional[datetime] = None,
    end_date: Optional[datetime] = None
) -> List[Dict[str, Any]]:
    devices = db.query(models.Device).all()
    rows = []

    for d in devices:
        query = db.query(models.MonitoringLog).filter(models.MonitoringLog.device_id == d.id)
        if start_date:
            query = query.filter(models.MonitoringLog.checked_at >= start_date)
        if end_date:
            query = query.filter(models.MonitoringLog.checked_at <= end_date)

        logs = query.all()
        total = len(logs)
        online = sum(1 for l in logs if l.status == "ONLINE")
        failed = sum(1 for l in logs if l.status == "UNREACHABLE")
        avail_pct = round((online / total) * 100.0, 2) if total > 0 else (100.0 if d.status == "ONLINE" else 0.0)

        rows.append({
            "Device ID": d.id,
            "Device Name": d.name,
            "IP Address": d.ip_address,
            "Device Type": d.device_type,
            "Current Status": d.status,
            "Availability (%)": f"{avail_pct:.2f}%",
            "Total Probes": total,
            "Successful (Online)": online,
            "Failed (Unreachable)": failed,
            "Last Checked": d.last_checked_at.strftime("%Y-%m-%d %H:%M:%S") if d.last_checked_at else "Never"
        })

    return sorted(rows, key=lambda x: x["Availability (%)"], reverse=True)


# Builds device health data from saved network data.
def generate_device_health_data(db: Session) -> List[Dict[str, Any]]:
    devices = db.query(models.Device).all()
    rows = []

    for d in devices:
        active_alerts = (
            db.query(models.Alert)
            .filter(models.Alert.device_id == d.id, models.Alert.state == "ACTIVE")
            .count()
        )
        iface_count = len(d.interfaces)

        rows.append({
            "Device ID": d.id,
            "Name": d.name,
            "IP Address": d.ip_address,
            "Status": d.status,
            "Latency (ms)": f"{d.last_latency_ms:.1f}" if d.last_latency_ms is not None else "N/A",
            "CPU (%)": f"{d.cpu_utilization:.1f}%" if d.cpu_utilization is not None else "Unsupported",
            "Memory (%)": f"{d.memory_utilization:.1f}%" if d.memory_utilization is not None else "Unsupported",
            "Interfaces Count": iface_count,
            "Active Alerts": active_alerts,
            "Health Condition": "Critical" if d.status == "UNREACHABLE" or active_alerts > 0 else "Good"
        })

    return rows


# Builds bandwidth data from saved network data.
def generate_bandwidth_data(db: Session) -> List[Dict[str, Any]]:
    interfaces = db.query(models.DeviceInterface).all()
    rows = []

    for iface in interfaces:
        dev = iface.device
        dev_name = dev.name if dev else "Unknown"
        dev_ip = dev.ip_address if dev else "Unknown"
        speed_str = f"{iface.speed_bps / 1e6:.0f} Mbps" if iface.speed_bps else "Auto"

        rows.append({
            "Interface ID": iface.id,
            "Interface Name": iface.name,
            "Description": iface.description or "N/A",
            "Device Name": dev_name,
            "Device IP": dev_ip,
            "Admin Status": iface.admin_status,
            "Oper Status": iface.oper_status,
            "Speed": speed_str,
            "Inbound (bps)": f"{iface.in_bandwidth_bps:.1f}",
            "Outbound (bps)": f"{iface.out_bandwidth_bps:.1f}",
            "Total Throughput (bps)": f"{iface.in_bandwidth_bps + iface.out_bandwidth_bps:.1f}",
            "Last Polled": iface.last_counter_time.strftime("%Y-%m-%d %H:%M:%S") if iface.last_counter_time else "Never"
        })

    return rows


# Builds alert history data from saved network data.
def generate_alert_history_data(
    db: Session,
    start_date: Optional[datetime] = None,
    end_date: Optional[datetime] = None
) -> List[Dict[str, Any]]:
    query = db.query(models.Alert)
    if start_date:
        query = query.filter(models.Alert.created_at >= start_date)
    if end_date:
        query = query.filter(models.Alert.created_at <= end_date)

    alerts = query.order_by(models.Alert.created_at.desc()).all()
    rows = []

    for a in alerts:
        dev_name = a.device.name if a.device else "Network-Wide"
        rows.append({
            "Alert ID": a.id,
            "Device ID": a.device_id,
            "Device": dev_name,
            "Type": a.alert_type,
            "Severity": a.severity,
            "Title": a.title,
            "State": a.state,
            "Is Anomaly": "Yes" if a.is_anomaly else "No",
            "Recurrences": a.recurrence_count,
            "Created At": a.created_at.strftime("%Y-%m-%d %H:%M:%S"),
            "Acknowledged By": a.acknowledged_by or "None",
            "Resolved At": a.resolved_at.strftime("%Y-%m-%d %H:%M:%S") if a.resolved_at else "Unresolved"
        })

    return rows


# Builds topology summary data from saved network data.
def generate_topology_summary_data(db: Session) -> List[Dict[str, Any]]:
    devices = db.query(models.Device).all()
    connections = db.query(models.TopologyConnection).all()

    lldp_count = sum(1 for c in connections if c.discovery_source == "LLDP")
    cdp_count = sum(1 for c in connections if c.discovery_source == "CDP")
    manual_count = sum(1 for c in connections if c.discovery_source == "MANUAL")

    rows = [
        {"Metric": "Total Registered Nodes", "Value": str(len(devices))},
        {"Metric": "Total Active Connections", "Value": str(len(connections))},
        {"Metric": "Discovered via IEEE 802.1AB LLDP", "Value": str(lldp_count)},
        {"Metric": "Discovered via Cisco CDP", "Value": str(cdp_count)},
        {"Metric": "Manually Configured Links", "Value": str(manual_count)},
    ]

    for c in connections:
        src = c.source_device.name if c.source_device else str(c.source_device_id)
        dst = c.target_device.name if c.target_device else str(c.target_device_id)
        rows.append({
            "Metric": f"Link: {src} -> {dst}",
            "Value": f"Source: {c.discovery_source} | Weight: {c.link_weight} | Local: {c.local_interface or 'N/A'} -> Remote: {c.remote_interface or 'N/A'}"
        })

    return rows


def get_report_data(
    db: Session,
    report_type: str,
    start_date: Optional[datetime] = None,
    end_date: Optional[datetime] = None
) -> List[Dict[str, Any]]:
    """Dispatches report data generation for the requested report type."""
    t = report_type.strip().lower()
    if t == "device_inventory":
        return generate_device_inventory_data(db)
    elif t == "network_availability":
        return generate_network_availability_data(db, start_date, end_date)
    elif t == "device_health":
        return generate_device_health_data(db)
    elif t == "bandwidth_utilization":
        return generate_bandwidth_data(db)
    elif t == "alert_history":
        return generate_alert_history_data(db, start_date, end_date)
    elif t == "topology_summary":
        return generate_topology_summary_data(db)
    else:
        raise ValueError(f"Unknown report type '{report_type}'. Valid types: {list(REPORT_TYPES.keys())}")


def export_report_to_csv(report_title: str, data: List[Dict[str, Any]]) -> str:
    """Exports structured report records to an RFC 4180 CSV string."""
    if not data:
        return "No data available for the specified report parameters."

    output = io.StringIO()
    writer = csv.DictWriter(output, fieldnames=list(data[0].keys()))
    writer.writeheader()
    for row in data:
        writer.writerow(row)

    return output.getvalue()


def export_report_to_html(
    report_title: str,
    report_type: str,
    data: List[Dict[str, Any]],
    date_range_str: str = "All Available Records"
) -> str:
    """
    Renders a print-ready, professional HTML report formatted for PDF export or browser printing.
    Uses pure inline CSS with @media print optimization.
    """
    if not data:
        headers_html = "<th>Status</th>"
        rows_html = "<tr><td>No records available</td></tr>"
    else:
        headers = list(data[0].keys())
        headers_html = "".join(f"<th>{h}</th>" for h in headers)
        rows_list = []
        for row in data:
            cols = "".join(f"<td>{row.get(h, '')}</td>" for h in headers)
            rows_list.append(f"<tr>{cols}</tr>")
        rows_html = "\n".join(rows_list)

    html = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>NETRA — {report_title}</title>
<style>
    body {{
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
        color: #1f2937;
        margin: 40px;
        background-color: #ffffff;
    }}
    .header {{
        border-bottom: 2px solid #3b82f6;
        padding-bottom: 16px;
        margin-bottom: 24px;
        display: flex;
        justify-content: space-between;
        align-items: flex-end;
    }}
    .title {{
        font-size: 24px;
        font-weight: 700;
        color: #0f172a;
        margin: 0;
    }}
    .subtitle {{
        font-size: 13px;
        color: #64748b;
        margin-top: 4px;
    }}
    .meta {{
        text-align: right;
        font-size: 12px;
        color: #64748b;
    }}
    table {{
        width: 100%;
        border-collapse: collapse;
        font-size: 12px;
        margin-top: 16px;
    }}
    th {{
        background-color: #f1f5f9;
        color: #334155;
        text-align: left;
        padding: 10px 12px;
        border-bottom: 2px solid #cbd5e1;
        font-weight: 600;
        text-transform: uppercase;
        font-size: 11px;
        letter-spacing: 0.05em;
    }}
    td {{
        padding: 8px 12px;
        border-bottom: 1px solid #e2e8f0;
    }}
    tr:nth-child(even) {{
        background-color: #f8fafc;
    }}
    .footer {{
        margin-top: 40px;
        padding-top: 12px;
        border-top: 1px solid #e2e8f0;
        font-size: 11px;
        color: #94a3b8;
        display: flex;
        justify-content: space-between;
    }}
    @media print {{
        body {{ margin: 20px; }}
        .no-print {{ display: none; }}
        table {{ page-break-inside: auto; }}
        tr {{ page-break-inside: avoid; page-break-after: auto; }}
    }}
</style>
</head>
<body>
<div class="header">
    <div>
        <h1 class="title">NETRA — {report_title}</h1>
        <div class="subtitle">Network Topology & Resource Analyzer • Official System Report</div>
    </div>
    <div class="meta">
        <div><strong>Date Range:</strong> {date_range_str}</div>
        <div><strong>Generated:</strong> {datetime.utcnow().strftime('%Y-%m-%d %H:%M:%S UTC')}</div>
        <div><strong>Total Records:</strong> {len(data)}</div>
    </div>
</div>

<table>
    <thead>
        <tr>{headers_html}</tr>
    </thead>
    <tbody>
        {rows_html}
    </tbody>
</table>

<div class="footer">
    <div>Generated by NETRA v2.0 Network Monitoring</div>
    <div>Confidential & Proprietary • For Authorized Use Only</div>
</div>
</body>
</html>
"""
    return html
