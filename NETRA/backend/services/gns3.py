# This service reads topology data from a configured GNS3 controller.
import os
from typing import Any
import httpx


# Marks controller errors that can be shown to the user.
class Gns3Unavailable(RuntimeError):
    pass


# Returns the configured controller address if one is set.
def gns3_base_url() -> str | None:
    value = os.getenv("NETRA_GNS3_URL", "").strip().rstrip("/")
    return value or None


# Builds controller credentials when a username is configured.
def _auth():
    username = os.getenv("NETRA_GNS3_USERNAME", "").strip()
    password = os.getenv("NETRA_GNS3_PASSWORD", "")
    return (username, password) if username else None


# Reads one resource from the configured GNS3 controller.
async def gns3_get(path: str):
    base = gns3_base_url()
    if not base:
        raise Gns3Unavailable("GNS3 is not configured. Set NETRA_GNS3_URL in the backend environment and restart NETRA.")
    try:
        # Relative request paths keep the /v2 prefix when HTTPX joins the base URL.
        async with httpx.AsyncClient(base_url=f"{base}/v2/", timeout=6.0, auth=_auth()) as client:
            response = await client.get(path.lstrip("/"))
            response.raise_for_status()
            return response.json()
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code == 401:
            raise Gns3Unavailable("GNS3 rejected the configured credentials. Check NETRA_GNS3_USERNAME and NETRA_GNS3_PASSWORD.") from exc
        raise Gns3Unavailable(f"GNS3 returned HTTP {exc.response.status_code} for the requested resource.") from exc
    except (httpx.HTTPError, ValueError) as exc:
        raise Gns3Unavailable(f"Could not read from the GNS3 controller: {exc}") from exc


# Maps a controller node to a NETRA device category.
def _node_category(node: dict[str, Any]) -> str:
    label = " ".join(str(node.get(key) or "") for key in ("name", "node_type", "compute_id", "template_id")).lower()
    if any(token in label for token in ("router", "dynamips", "iosv", "csr", "ios-xe")):
        return "Router"
    if any(token in label for token in ("switch", "ethernet_hub", "ethernet switch")):
        return "Switch"
    if any(token in label for token in ("server", "linux", "ubuntu", "alpine")):
        return "Server"
    if any(token in label for token in ("vpcs", "desktop", "pc", "windows", "host")):
        return "Computer"
    return "Other"


# Turns controller nodes and links into NETRA canvas data.
def normalize_gns3_topology(project: dict[str, Any], nodes: list[dict[str, Any]], links: list[dict[str, Any]]):
    node_map: dict[str, dict[str, Any]] = {}
    normalized_nodes = []
    for index, node in enumerate(nodes):
        remote_id = str(node.get("node_id") or node.get("id") or "")
        if not remote_id:
            continue
        category = _node_category(node)
        item = {
            "id": f"gns3:{remote_id}",
            "gns3_node_id": remote_id,
            "name": str(node.get("name") or f"GNS3 Node {index + 1}"),
            "device_type": category,
            "model": str(node.get("node_type") or node.get("compute_id") or "GNS3 node"),
            "ip_address": None,
            "ip_assignment": "STATIC",
            "location": None,
            "description": f"Imported from GNS3 project {project.get('name') or project.get('project_id') or ''}".strip(),
            "monitoring_enabled": False,
            "snmp_enabled": False,
            "status": "UNKNOWN",
            "gns3_status": node.get("status"),
            "pkt_simulated": False,
            "x": float(node.get("x") or 0) + 160,
            "y": float(node.get("y") or 0) + 120,
            "ports": [],
        }
        node_map[remote_id] = item
        normalized_nodes.append(item)

    normalized_edges = []
    for link in links:
        legs = link.get("nodes") or []
        if len(legs) < 2:
            continue
        left_id = str(legs[0].get("node_id") or "")
        right_id = str(legs[1].get("node_id") or "")
        left = node_map.get(left_id)
        right = node_map.get(right_id)
        if not left or not right:
            continue

        # Returns the best label available for one controller port.
        def port_label(leg: dict[str, Any]) -> str:
            return str(leg.get("label") or leg.get("port_name") or f"Adapter {leg.get('adapter_number', '?')} / Port {leg.get('port_number', '?')}")

        left_port, right_port = port_label(legs[0]), port_label(legs[1])
        for device, port in ((left, left_port), (right, right_port)):
            if port not in device["ports"]:
                device["ports"].append(port)
        normalized_edges.append({
            "id": f"gns3-link:{link.get('link_id') or link.get('id') or len(normalized_edges)}",
            "source": left["id"],
            "target": right["id"],
            "source_name": left["name"],
            "target_name": right["name"],
            "local_interface": left_port,
            "remote_interface": right_port,
            "cable_type": "AUTO",
            "discovery_source": "MANUAL",
            "status": "ACTIVE",
            "weight": 1.0,
            "gns3_link_id": link.get("link_id") or link.get("id"),
        })

    if normalized_nodes:
        min_x = min(node["x"] for node in normalized_nodes)
        min_y = min(node["y"] for node in normalized_nodes)
        for node in normalized_nodes:
            node["x"] += 160 - min_x
            node["y"] += 120 - min_y

    return {
        "name": project.get("name") or "GNS3 project",
        "gns3_project_id": project.get("project_id") or project.get("id"),
        "source": "gns3",
        "nodes": normalized_nodes,
        "edges": normalized_edges,
        "total_nodes": len(normalized_nodes),
        "total_edges": len(normalized_edges),
    }
