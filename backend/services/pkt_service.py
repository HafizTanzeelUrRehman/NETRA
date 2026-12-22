"""Import and export Cisco Packet Tracer workspaces."""
# This service reads and writes Packet Tracer network files.

from __future__ import annotations

import ipaddress
import importlib
import json
import math
import os
import re
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any


MAX_PKT_BYTES = 25 * 1024 * 1024


# Handles Packet Tracer worker python for the backend request.
def _pkt_worker_python() -> Path:
    project_root = Path(__file__).resolve().parents[2]
    candidates = [
        project_root / ".venv" / "Scripts" / "python.exe",
        project_root / ".venv" / "bin" / "python",
    ]
    for interpreter in candidates:
        if not interpreter.is_file():
            continue
        probe = subprocess.run(
            [str(interpreter), "-c", "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}')"],
            capture_output=True,
            text=True,
            timeout=10,
        )
        if probe.returncode == 0:
            try:
                major, minor = (int(part) for part in probe.stdout.strip().split(".", 1))
            except ValueError:
                continue
            if (major, minor) >= (3, 10):
                return interpreter
    raise RuntimeError(
        "Packet Tracer file support needs the project .venv with Python 3.10+ and pktlib installed. "
        "Install the project requirements and restart NETRA."
    )


# Runs a Packet Tracer task in the compatible worker process.
def _run_pkt_worker(action: str, payload: bytes | dict[str, Any]) -> bytes | dict[str, Any]:
    project_root = Path(__file__).resolve().parents[2]
    interpreter = _pkt_worker_python()
    with tempfile.TemporaryDirectory(prefix="netra-pkt-worker-") as temp_dir:
        work_dir = Path(temp_dir)
        input_path = work_dir / ("topology.pkt" if action == "import" else "project.json")
        output_path = work_dir / ("project.json" if action == "import" else "topology.pkt")
        if action == "import":
            input_path.write_bytes(payload)
        else:
            input_path.write_text(json.dumps(payload), encoding="utf-8")
        try:
            result = subprocess.run(
                [str(interpreter), "-m", "backend.services.pkt_worker", action, str(input_path), str(output_path)],
                cwd=project_root,
                capture_output=True,
                text=True,
                timeout=120,
                env={**os.environ, "PYTHONPATH": str(project_root)},
            )
        except subprocess.TimeoutExpired as exc:
            raise ValueError("Packet Tracer file processing took too long. Try a smaller file.") from exc
        if result.returncode != 0:
            detail = (result.stderr or result.stdout or "PKT worker stopped unexpectedly.").strip()
            raise ValueError(f"Packet Tracer file could not be processed: {detail[-1200:]}")
        if action == "import":
            return json.loads(output_path.read_text(encoding="utf-8"))
        return output_path.read_bytes()


# Loads the Packet Tracer library in the worker environment.
def _pktlib():
    try:
        return importlib.import_module("pktlib")
    except (ImportError, SyntaxError):
        project_root = Path(__file__).resolve().parents[2]
        package_paths = [project_root / ".venv" / "Lib" / "site-packages"]
        package_paths.extend((project_root / ".venv" / "lib").glob("python*/site-packages"))
        for package_path in package_paths:
            if not package_path.is_dir():
                continue
            sys.path.insert(0, str(package_path))
            try:
                return importlib.import_module("pktlib")
            except (ImportError, SyntaxError):
                sys.path.remove(str(package_path))
        raise RuntimeError(
            "NETRA .pkt support is not loaded in this backend. Restart NETRA with start-backend.bat "
            "so it uses the project .venv containing pktlib; Python 3.10+ is required."
        )


# Maps a file device to a NETRA device category.
def _device_type(device: Any) -> str:
    kind = f"{getattr(device, 'kind', '')} {getattr(device, 'model', '')}".lower()
    if "router" in kind or "isr" in kind or "asa" in kind or "firewall" in kind:
        return "Firewall" if any(part in kind for part in ("asa", "firewall")) else "Router"
    if "switch" in kind or "multilayer" in kind:
        return "Switch"
    if "server" in kind:
        return "Server"
    if any(part in kind for part in ("pc", "laptop", "workstation")):
        return "Computer"
    return "Other"


def _ip_configuration(device: Any) -> tuple[str | None, str | None, int | None]:
    """Return the first configured IPv4 address, interface and prefix length."""
    interfaces = getattr(device, "interfaces", {}) or {}
    configured = (
        (name, getattr(interface, "address", None))
        for name, interface in interfaces.items()
    )
    if not interfaces:
        # End devices store their address on the port rather than in IOS config.
        configured = []
        for name, port in (getattr(device, "ports", {}) or {}).items():
            address = getattr(port, "address", None)
            if not address:
                # Some Packet Tracer files keep a DHCP client's IP but omit
                # its subnet mask. Preserve that address with a /24 preview.
                raw_ip = getattr(port, "ip", None)
                if raw_ip:
                    address = f"{raw_ip}/24"
            configured.append((name, address))
    for name, address in configured:
        if not address:
            continue
        try:
            parsed = ipaddress.ip_interface(str(address))
            if parsed.version != 4 or parsed.ip.is_unspecified:
                continue
            return str(parsed.ip), str(name), parsed.network.prefixlen
        except ValueError:
            try:
                parsed_ip = ipaddress.ip_address(str(address).split("/")[0])
                if parsed_ip.version != 4 or parsed_ip.is_unspecified:
                    continue
                return str(parsed_ip), str(name), None
            except ValueError:
                continue
    return None, None, None


# Returns the first usable address found on a device.
def _first_ip(device: Any) -> str | None:
    return _ip_configuration(device)[0]


# Checks whether the file marks this device for DHCP.
def _is_dhcp(device: Any) -> bool:
    try:
        if device.has_ios:
            return any(line.strip().lower() == "ip address dhcp" for line in device.running_config)
        return bool(device.dhcp)
    except Exception:
        return False


# Yahan file se nodes aur links parh kar canvas banaya jata hai.
def _saved_running_config(device: Any) -> str | None:
    if not getattr(device, "has_ios", False):
        return None
    config = device.running_config
    if isinstance(config, str):
        return config or None
    return "\n".join(str(line) for line in (config or [])) or None


def import_pkt(contents: bytes) -> dict[str, Any]:
    if not contents:
        raise ValueError("The selected Packet Tracer file is empty.")
    if len(contents) > MAX_PKT_BYTES:
        raise ValueError("Packet Tracer files must be 25 MB or smaller.")

    if sys.version_info < (3, 10):
        return _run_pkt_worker("import", contents)

    pktlib = _pktlib()
    with tempfile.TemporaryDirectory(prefix="netra-pkt-") as temp_dir:
        path = Path(temp_dir) / "topology.pkt"
        path.write_bytes(contents)
        network = pktlib.load(path, strict=False)

    devices = list(network)
    id_by_name = {device.name: f"pkt:{index}" for index, device in enumerate(devices, start=1)}
    nodes = []
    for device in devices:
        xy = getattr(device, "xy", (200, 180)) or (200, 180)
        x = float(xy[0]) if len(xy) > 0 else 200.0
        y = float(xy[1]) if len(xy) > 1 else 180.0
        model = str(getattr(device, "model", "") or "")
        ip_address, ip_interface, ip_prefix = _ip_configuration(device)
        nodes.append({
            "id": id_by_name[device.name],
            "name": str(device.name),
            "pkt_original_name": str(device.name),
            "device_type": _device_type(device),
            "model": model,
            "description": f"Cisco {model}" if model else "Imported from Packet Tracer",
            "ip_address": ip_address,
            "ip_interface": ip_interface,
            "ip_prefix": ip_prefix,
            "default_gateway": str(getattr(device, "gateway", "") or "") if _device_type(device) == "Computer" else None,
            "ip_assignment": "DHCP" if _is_dhcp(device) else "STATIC",
            "ports": [str(port.name) for port in device.ports.values()],
            "x": x,
            "y": y,
            "status": "UNKNOWN",
            "pkt_simulated": True,
            "running_config": _saved_running_config(device),
        })

    edges = []
    skipped_links = []
    links_element = network.root.find("NETWORK/LINKS")
    for index, link in enumerate(list(network.links), start=1):
        try:
            port_a, port_b = link.ports
        except pktlib.NotFound:
            # Keep Packet Tracer connections (notably console cables) even if
            # pktlib cannot model one of their ports.
            end_a, end_b = link.ends
            if links_element is not None:
                links_element.remove(link.el)
            if end_a.device not in id_by_name or end_b.device not in id_by_name:
                skipped_links.append(f"{end_a.device}.{end_a.port} ↔ {end_b.device}.{end_b.port}")
                continue
            edges.append({
                "id": f"pkt-link:{index}",
                "source": id_by_name[end_a.device],
                "target": id_by_name[end_b.device],
                "source_name": end_a.device,
                "target_name": end_b.device,
                "local_interface": end_a.port,
                "remote_interface": end_b.port,
                "cable_type": _pkt_cable_type(link),
                "discovery_source": "MANUAL",
                "status": "ACTIVE",
                "unsupported_port": True,
                "raw_link_xml": ET.tostring(link.el, encoding="unicode"),
            })
            continue
        device_a = port_a.device
        device_b = port_b.device
        if device_a.name not in id_by_name or device_b.name not in id_by_name:
            continue
        edges.append({
            "id": f"pkt-link:{index}",
            "source": id_by_name[device_a.name],
            "target": id_by_name[device_b.name],
            "source_name": str(device_a.name),
            "target_name": str(device_b.name),
            "local_interface": str(port_a.name),
            "remote_interface": str(port_b.name),
            "cable_type": _pkt_cable_type(link),
            "discovery_source": "MANUAL",
            "status": "ACTIVE",
        })

    source_xml = network.to_xml()
    if isinstance(source_xml, bytes):
        source_xml = source_xml.decode("utf-8", errors="replace")
    return {
        "nodes": nodes,
        "edges": edges,
        "total_nodes": len(nodes),
        "total_edges": len(edges),
        "skipped_links": skipped_links,
        "sourceXml": source_xml,
    }


# Returns a safe canvas position for a node.
def _safe_position(node: dict[str, Any]) -> tuple[float, float]:
    try:
        x, y = float(node.get("x", 200)), float(node.get("y", 180))
    except (TypeError, ValueError):
        x, y = 200.0, 180.0
    if not math.isfinite(x) or not math.isfinite(y):
        return 200.0, 180.0
    return x, y


# Makes values easier to compare across different devices.
def _normal(value: Any) -> str:
    return re.sub(r"[^a-z0-9]", "", str(value or "").lower())


MODEL_ALIASES = {
    "4321": ("ISR4321",),
    "3560": ("3560-24PS", "3560-24TS"),
    "3650": ("3650-24PS", "3650-24TS"),
    "asa5505": ("ASA 5505", "ASA-5505"),
    "asa5506x": ("ASA 5506-X", "ASA-5506-X"),
    "appt": ("AccessPoint-PT", "AccessPoint-PT-A"),
    "homegateway": ("Home Gateway", "HomeGateway-PT", "HomeRouter-PT-AC"),
    "cloudpt": ("Cloud", "Cloud-PT"),
    "dslmodem": ("DSL Modem", "DSL-Modem-PT"),
    "cablemodem": ("Cable Modem", "Cable-Modem-PT"),
    "routerpt": ("Router-PT-Empty", "Router-PT"),
    "switchpt": ("Switch-PT", "Switch-PT-Empty"),
    "bridgept": ("Bridge-PT",),
    "hubpt": ("Hub-PT",),
    "2960": ("2960-24TT", "2960-24TC"),
    "295024": ("2950-24", "2950T-24"),
    "pcpt": ("PC-PT",),
    "serverpt": ("Server-PT",),
    "laptoppt": ("Laptop-PT",),
    "printerpt": ("Printer-PT",),
    "7960": ("7960", "7960 IP Phone"),
    "smartphone": ("SMARTPHONE-PT", "Smartphone-PT"),
    "tabletpt": ("TabletPC-PT", "Tablet-PT"),
    "tvpt": ("TV-PT",),
    "wrt300n": ("Linksys-WRT300N", "WRT300N"),
}


# Creates one Packet Tracer device from a canvas node.
def _create_device(network: Any, node: dict[str, Any], name: str, xy: tuple[float, float]):
    pktlib = _pktlib()
    requested = str(node.get("model") or "").strip()
    description = str(node.get("description") or "")
    if not requested:
        match = re.search(r"Cisco\s+([^,;]+)", description, flags=re.IGNORECASE)
        requested = match.group(1).strip() if match else ""
    device_type = str(node.get("device_type") or "").lower()
    fallbacks = {
        "router": "2911",
        "firewall": "ASA 5505",
        "switch": "2960-24TT",
        "server": "Server-PT",
        "computer": "PC-PT",
        "other": "Cloud-PT",
    }
    candidates = [requested]
    candidates.extend(MODEL_ALIASES.get(_normal(requested), ()))
    candidates.append(fallbacks.get(device_type, "PC-PT"))
    attempted = set()
    last_error: Exception | None = None
    for model in candidates:
        if not model or _normal(model) in attempted:
            continue
        attempted.add(_normal(model))
        try:
            return network.add_device(name, model, at=xy)
        except (ValueError, KeyError) as exc:
            last_error = exc
    raise ValueError(f"Could not create '{name}' from Cisco model '{requested or device_type}': {last_error}")


# Finds the requested port or picks a usable one.
def _select_port(device: Any, requested_name: Any = None):
    ports = getattr(device, "ports", {})
    if requested_name:
        wanted = _normal(requested_name)
        for name, port in ports.items():
            if _normal(name) == wanted and getattr(port, "link", None) is None:
                return port
    for port in ports.values():
        if getattr(port, "link", None) is None:
            return port
    raise ValueError(f"No available port on '{device.name}'.")


# Applies the address settings from the canvas node.
def _apply_ip_assignment(device: Any, node: dict[str, Any]) -> None:
    assignment = str(node.get("ip_assignment") or ("STATIC" if node.get("ip_address") else "DHCP")).upper()
    address = node.get("ip_address")
    kind = str(node.get("device_type") or "").lower()
    if assignment != "DHCP" and not address:
        return
    if kind not in {"router", "firewall", "switch", "server", "computer"}:
        return
    if kind in {"router", "firewall", "switch"} and not device.has_ios:
        return

    if device.has_ios:
        interface_name = node.get("ip_interface") or ("Vlan1" if kind == "switch" else next(iter(device.ports), None))
        if interface_name is None:
            raise ValueError(f"No IP-capable interface is available on '{device.name}'.")
        if assignment == "DHCP":
            device.config([f"interface {interface_name}", " ip address dhcp", " no shutdown"])
        else:
            ip = ipaddress.IPv4Address(str(address))
            prefix = int(node.get("ip_prefix") or 24)
            if not 0 <= prefix <= 32:
                prefix = 24
            mask = ipaddress.IPv4Network(f"0.0.0.0/{prefix}").netmask
            device.config([f"interface {interface_name}", f" ip address {ip} {mask}", " no shutdown"])
        return

    if assignment == "DHCP":
        port_name = node.get("ip_interface")
        device.use_dhcp(port=str(port_name) if port_name else None)
    elif address:
        prefix = int(node.get("ip_prefix") or 24)
        if not 0 <= prefix <= 32:
            prefix = 24
        port_name = node.get("ip_interface")
        device.set_ip(
            f"{ipaddress.IPv4Address(str(address))}/{prefix}",
            port=str(port_name) if port_name else None,
        )


# Maps a cable label to a Packet Tracer cable type.
def _cable_kind(value: Any) -> str | None:
    normalized = str(value or "").lower()
    normalized = {
        "copper_straight_through": "straight",
        "copper_crossover": "cross",
        "serial_dce": "serial",
        "serial_dte": "serial-dte",
        "coaxial": "coax",
    }.get(normalized, normalized)
    for token, result in (("serial", "serial"), ("coax", "coax"), ("phone", "phone"), ("cross", "cross")):
        if token in normalized:
            return result
    if "straight" in normalized or "copper" in normalized:
        return "straight"
    return None


# Chooses the cable type used by Packet Tracer.
def _pkt_cable_type(link: Any) -> str:
    value = str(getattr(link, "cable", "") or "").lower()
    if "cross" in value:
        return "COPPER_CROSSOVER"
    if "straight" in value:
        return "COPPER_STRAIGHT_THROUGH"
    if "serial" in value:
        return "SERIAL_DCE"
    if "fiber" in value:
        return "FIBER"
    if "coax" in value:
        return "COAXIAL"
    if "phone" in value:
        return "PHONE"
    if "console" in value:
        return "CONSOLE"
    return "AUTO"


# Turns the current canvas into a Packet Tracer file.
def export_pkt(project: dict[str, Any]) -> bytes:
    nodes = project.get("nodes") or []
    edges = project.get("edges") or []
    source_xml = project.get("sourceXml")
    if len(nodes) > 2000 or len(edges) > 5000:
        raise ValueError("This canvas is too large to export as a Packet Tracer file.")
    names = [str(node.get("name", "")).strip() for node in nodes]
    if any(not name for name in names):
        raise ValueError("Every device needs a name before export.")
    if len({_normal(name) for name in names}) != len(names):
        raise ValueError("Device names must be unique in a Packet Tracer file.")

    if sys.version_info < (3, 10):
        return _run_pkt_worker("export", project)

    pktlib = _pktlib()
    try:
        if source_xml:
            if len(source_xml) > MAX_PKT_BYTES:
                raise ValueError("The imported Packet Tracer project is too large to export.")
            network = pktlib.Network.from_xml(source_xml)
        else:
            network = pktlib.new()

        existing = {device.name: device for device in list(network)}
        existing_ids = {id(device) for device in existing.values()}
        source_devices_by_id = {
            f"pkt:{index}": device
            for index, device in enumerate(list(network), start=1)
        } if source_xml else {}

        xs, ys = [], []
        for node in nodes:
            x, y = _safe_position(node)
            xs.append(x)
            ys.append(y)
        shift_x = max(0.0, 32.0 - min(xs, default=0.0))
        shift_y = max(0.0, 32.0 - min(ys, default=0.0))

        device_by_id = {}
        retained_existing_ids = set()
        retained_existing_names = set()
        for node in nodes:
            name = str(node["name"]).strip()
            x, y = _safe_position(node)
            xy = (round(x + shift_x), round(y + shift_y))
            original_name = str(node.get("pkt_original_name") or "").strip()
            if not original_name and source_xml:
                source_device = source_devices_by_id.get(str(node.get("id")))
                original_name = source_device.name if source_device is not None else ""
            device = existing.get(original_name) if source_xml and original_name else None
            if device is None and not source_xml:
                device = existing.get(name)
            if device is not None and id(device) in retained_existing_ids:
                device = None
            if device is None:
                device = _create_device(network, node, name, xy)
            else:
                if device.name != name:
                    device.name = name
                device.xy = xy
                retained_existing_ids.add(id(device))
                retained_existing_names.add(original_name or device.name)
            device_by_id[str(node.get("id"))] = device

        # pktlib yields fresh Python wrapper objects each time the network is
        # pktlib makes fresh wrappers during each pass so object identity is not stable.
        # Use the stable original device names captured before any renames.
        for original_name in existing:
            if original_name not in retained_existing_names:
                network.remove_device(original_name)

        # Rebuild the cable list from the current canvas. Disconnecting both
        # pktlib removes a link after the first port disconnects so a second call may fail.
        # second disconnect raises NotFound. It also cannot resolve some
        # imported console links. Clearing the XML list handles both cases;
        # Supported and raw links are added back from the edge list below.
        links_element = network.root.find("NETWORK/LINKS")
        if links_element is None:
            raise ValueError("The Packet Tracer workspace has no cable list.")
        for old_link in list(links_element):
            links_element.remove(old_link)

        for edge in edges:
            if edge.get("unsupported_port"):
                continue
            source = device_by_id.get(str(edge.get("source")))
            target = device_by_id.get(str(edge.get("target")))
            if source is None or target is None:
                raise ValueError("A cable refers to a device that is not on the canvas.")
            source_port = _select_port(source, edge.get("local_interface"))
            target_port = _select_port(target, edge.get("remote_interface"))
            cable = _cable_kind(edge.get("cable_type"))
            if cable == "serial-dte":
                target_port.connect(source_port, cable="serial")
            else:
                source_port.connect(target_port, cable=cable)

        # Reinsert untouched links that use Packet Tracer ports pktlib cannot
        # Resolve some ports and update device references when a node was renamed.
        for edge in edges:
            if not edge.get("unsupported_port") or not edge.get("raw_link_xml"):
                continue
            if links_element is None:
                raise ValueError("The Packet Tracer workspace has no cable list.")
            source = device_by_id.get(str(edge.get("source")))
            target = device_by_id.get(str(edge.get("target")))
            if source is None or target is None:
                raise ValueError("A cable refers to a device that is not on the canvas.")
            raw_link = ET.fromstring(str(edge["raw_link_xml"]))
            cable_element = raw_link.find("CABLE")
            if raw_link.tag != "LINK" or cable_element is None:
                raise ValueError("An imported cable entry is malformed.")
            for tag, value in (
                ("FROM", source.ref),
                ("TO", target.ref),
                ("FROM_DEVICE_MEM_ADDR", source.dev_addr),
                ("TO_DEVICE_MEM_ADDR", target.dev_addr),
            ):
                element = cable_element.find(tag)
                if element is not None:
                    element.text = value
            dce_device = cable_element.find("DCEDEV")
            dce_port = cable_element.findtext("DCEPORT")
            if dce_device is not None:
                dce_device.text = source.ref if dce_port == edge.get("local_interface") else target.ref
            links_element.append(raw_link)

        for node in nodes:
            device = device_by_id[str(node.get("id"))]
            imported_ip = _first_ip(device) if id(device) in existing_ids else None
            requested_ip = node.get("ip_address")
            assignment = str(node.get("ip_assignment") or "").upper()
            # Keep imported masks gateways and interface values when nothing changed.
            # unless the user changed the address or selected DHCP.
            if assignment == "DHCP" or requested_ip != imported_ip:
                _apply_ip_assignment(device, node)

        return network.to_bytes()
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError(f"Could not create the Packet Tracer file: {exc}") from exc
