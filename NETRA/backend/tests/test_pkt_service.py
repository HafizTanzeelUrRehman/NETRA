import pytest

pktlib = pytest.importorskip("pktlib")

from backend.services.pkt_service import export_pkt, import_pkt


def sample_pkt():
    network = pktlib.Network.new(seed=42)
    router = network.router("Router0", "2911", at=(120, 140))
    switch = network.switch("Switch0", "2960-24TT", at=(320, 140))
    pc = network.pc("PC0", at=(520, 140), ip="192.0.2.12/24")
    router.config([
        "interface GigabitEthernet0/0",
        " ip address 192.0.2.11 255.255.255.0",
        " no shutdown",
    ])
    network.connect(router, "GigabitEthernet0/0", switch, "GigabitEthernet0/1", cable="straight")
    network.connect(switch, "FastEthernet0/1", pc, "FastEthernet0", cable="cross")
    return network.to_bytes()


def test_pkt_import_export_preserves_devices_ips_ports_and_cables():
    project = import_pkt(sample_pkt())

    assert len(project["nodes"]) == 3
    assert len(project["edges"]) == 2
    devices = {device["name"]: device for device in project["nodes"]}
    assert devices["Router0"]["ip_address"] == "192.0.2.11"
    assert devices["PC0"]["ip_address"] == "192.0.2.12"
    assert "FastEthernet0" in devices["PC0"]["ports"]

    reopened = import_pkt(export_pkt(project))
    assert len(reopened["nodes"]) == 3
    assert len(reopened["edges"]) == 2
    assert {edge["cable_type"] for edge in reopened["edges"]} == {
        "COPPER_STRAIGHT_THROUGH",
        "COPPER_CROSSOVER",
    }


def test_pkt_export_applies_edits_and_removes_deleted_devices_and_cables():
    project = import_pkt(sample_pkt())
    edited = dict(project)
    edited["nodes"] = [
        {**node, "name": "PC1", "ip_address": "192.0.2.13"} if node["name"] == "PC0" else dict(node)
        for node in project["nodes"]
    ]
    edited_roundtrip = import_pkt(export_pkt(edited))
    pc = next(node for node in edited_roundtrip["nodes"] if node["name"] == "PC1")
    assert pc["ip_address"] == "192.0.2.13"

    pc_id = pc["id"]
    edited_roundtrip["nodes"] = [node for node in edited_roundtrip["nodes"] if node["id"] != pc_id]
    edited_roundtrip["edges"] = [
        edge for edge in edited_roundtrip["edges"]
        if str(edge["source"]) != str(pc_id) and str(edge["target"]) != str(pc_id)
    ]
    deleted_roundtrip = import_pkt(export_pkt(edited_roundtrip))
    assert {node["name"] for node in deleted_roundtrip["nodes"]} == {"Router0", "Switch0"}
    assert len(deleted_roundtrip["edges"]) == 1


def test_pkt_export_accepts_empty_canvas():
    project = import_pkt(export_pkt({"nodes": [], "edges": []}))
    assert project["nodes"] == []
    assert project["edges"] == []
