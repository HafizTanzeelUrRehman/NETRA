# This service builds network graphs and runs path analysis.
from typing import List
import networkx as nx
from sqlalchemy.orm import Session

from backend import models, schemas


class NetworkGraphEngine:
    """
    Graph processing engine powered by NetworkX.
    Constructs in-memory graph representation of authorized network infrastructure
    and executes graph theory algorithms (BFS, DFS, Shortest Path, Connected Components, Centrality).
    """

    # Builds the graph from current device and connection rows.
    def __init__(self):
        self.graph = nx.Graph()

    def build_graph(self, db: Session) -> nx.Graph:
        """Constructs a NetworkX graph from database devices and active connections."""
        G = nx.Graph()

        # Query all registered devices
        devices = db.query(models.Device).all()
        device_lookup = {}
        for dev in devices:
            device_lookup[dev.id] = dev.name
            G.add_node(
                dev.id,
                name=dev.name,
                ip_address=dev.ip_address,
                device_type=dev.device_type,
                status=dev.status,
                location=dev.location,
                last_latency_ms=dev.last_latency_ms,
                cpu_utilization=dev.cpu_utilization,
                memory_utilization=dev.memory_utilization
            )

        # Query active topology connections
        connections = db.query(models.TopologyConnection).all()
        for conn in connections:
            # Ensure both endpoints exist in the registered devices
            if conn.source_device_id in G.nodes and conn.target_device_id in G.nodes:
                G.add_edge(
                    conn.source_device_id,
                    conn.target_device_id,
                    connection_id=conn.id,
                    local_interface=conn.local_interface,
                    remote_interface=conn.remote_interface,
                    cable_type=conn.cable_type or "AUTO",
                    discovery_source=conn.discovery_source,
                    weight=conn.link_weight or 1.0,
                    status=conn.status,
                    source_name=device_lookup.get(conn.source_device_id, f"Node {conn.source_device_id}"),
                    target_name=device_lookup.get(conn.target_device_id, f"Node {conn.target_device_id}")
                )

        self.graph = G
        return G

    def get_topology_snapshot(self, db: Session) -> schemas.TopologyGraphResponse:
        """Returns the complete serialized graph payload for frontend visualization."""
        G = self.build_graph(db)

        degrees = dict(G.degree())
        nodes: List[schemas.TopologyNode] = []
        for node_id, data in G.nodes(data=True):
            nodes.append(schemas.TopologyNode(
                id=node_id,
                name=data.get("name", f"Node {node_id}"),
                ip_address=data.get("ip_address", "0.0.0.0"),
                device_type=data.get("device_type", "Other"),
                status=data.get("status", "UNKNOWN"),
                location=data.get("location"),
                last_latency_ms=data.get("last_latency_ms"),
                cpu_utilization=data.get("cpu_utilization"),
                memory_utilization=data.get("memory_utilization"),
                degree=degrees.get(node_id, 0)
            ))

        edges: List[schemas.TopologyEdge] = []
        for u, v, data in G.edges(data=True):
            edges.append(schemas.TopologyEdge(
                id=data.get("connection_id", 0),
                source=u,
                target=v,
                source_name=data.get("source_name", f"Node {u}"),
                target_name=data.get("target_name", f"Node {v}"),
                local_interface=data.get("local_interface"),
                remote_interface=data.get("remote_interface"),
                cable_type=data.get("cable_type", "AUTO"),
                discovery_source=data.get("discovery_source", "MANUAL"),
                weight=data.get("weight", 1.0),
                status=data.get("status", "ACTIVE")
            ))

        from datetime import datetime
        return schemas.TopologyGraphResponse(
            nodes=nodes,
            edges=edges,
            total_nodes=len(nodes),
            total_edges=len(edges),
            discovered_at=datetime.utcnow()
        )

    def run_bfs(self, db: Session, start_device_id: int) -> schemas.GraphTraversalResponse:
        """
        Executes Breadth-First Search (BFS) starting from a specific node.
        Discovers level-by-level neighbors and records node depth layers.
        """
        G = self.build_graph(db)

        if start_device_id not in G:
            raise ValueError(f"Start device {start_device_id} not found in the topology graph.")

        visited_nodes = [start_device_id]
        visited_names = [G.nodes[start_device_id].get("name", str(start_device_id))]
        traversal_edges = []
        layer_depths = {start_device_id: 0}

        # BFS edge generator
        for u, v in nx.bfs_edges(G, source=start_device_id):
            if v not in visited_nodes:
                visited_nodes.append(v)
                visited_names.append(G.nodes[v].get("name", str(v)))
                layer_depths[v] = layer_depths[u] + 1
            traversal_edges.append([u, v])

        return schemas.GraphTraversalResponse(
            method="BFS",
            start_device_id=start_device_id,
            visited_nodes=visited_nodes,
            visited_node_names=visited_names,
            traversal_edges=traversal_edges,
            layer_depths=layer_depths
        )

    def run_dfs(self, db: Session, start_device_id: int) -> schemas.GraphTraversalResponse:
        """
        Executes Depth-First Search (DFS) starting from a specific node.
        Explores network branches deeply before backtracking.
        """
        G = self.build_graph(db)

        if start_device_id not in G:
            raise ValueError(f"Start device {start_device_id} not found in the topology graph.")

        visited_nodes = [start_device_id]
        visited_names = [G.nodes[start_device_id].get("name", str(start_device_id))]
        traversal_edges = []
        layer_depths = {start_device_id: 0}

        for u, v in nx.dfs_edges(G, source=start_device_id):
            if v not in visited_nodes:
                visited_nodes.append(v)
                visited_names.append(G.nodes[v].get("name", str(v)))
                layer_depths[v] = layer_depths[u] + 1
            traversal_edges.append([u, v])

        return schemas.GraphTraversalResponse(
            method="DFS",
            start_device_id=start_device_id,
            visited_nodes=visited_nodes,
            visited_node_names=visited_names,
            traversal_edges=traversal_edges,
            layer_depths=layer_depths
        )

    def find_shortest_path(
        self,
        db: Session,
        source_id: int,
        target_id: int,
        use_weight: bool = False
    ) -> schemas.ShortestPathResponse:
        """
        Computes the shortest path between two devices.
        Defaults to unweighted hop count; optionally factors in configured link weights.
        """
        G = self.build_graph(db)

        if source_id not in G:
            return schemas.ShortestPathResponse(
                source_id=source_id,
                target_id=target_id,
                source_name=f"Device {source_id}",
                target_name=f"Device {target_id}",
                path=[],
                path_names=[],
                hop_count=0,
                total_weight=0.0,
                reachable=False,
                message=f"Source device {source_id} not found in topology."
            )

        if target_id not in G:
            return schemas.ShortestPathResponse(
                source_id=source_id,
                target_id=target_id,
                source_name=G.nodes[source_id].get("name", f"Device {source_id}"),
                target_name=f"Device {target_id}",
                path=[],
                path_names=[],
                hop_count=0,
                total_weight=0.0,
                reachable=False,
                message=f"Target device {target_id} not found in topology."
            )

        source_name = G.nodes[source_id].get("name", f"Device {source_id}")
        target_name = G.nodes[target_id].get("name", f"Device {target_id}")

        if source_id == target_id:
            return schemas.ShortestPathResponse(
                source_id=source_id,
                target_id=target_id,
                source_name=source_name,
                target_name=target_name,
                path=[source_id],
                path_names=[source_name],
                hop_count=0,
                total_weight=0.0,
                reachable=True,
                message="Source and destination are the same device."
            )

        weight_field = "weight" if use_weight else None

        try:
            path = nx.shortest_path(G, source=source_id, target=target_id, weight=weight_field)
            path_names = [G.nodes[n].get("name", str(n)) for n in path]
            hop_count = len(path) - 1

            total_weight = 0.0
            for i in range(len(path) - 1):
                edge_data = G.get_edge_data(path[i], path[i + 1]) or {}
                total_weight += edge_data.get("weight", 1.0)

            return schemas.ShortestPathResponse(
                source_id=source_id,
                target_id=target_id,
                source_name=source_name,
                target_name=target_name,
                path=path,
                path_names=path_names,
                hop_count=hop_count,
                total_weight=round(total_weight, 2),
                reachable=True,
                message=f"Optimal path identified: {hop_count} hops (Cost: {total_weight:.2f})"
            )

        except nx.NetworkXNoPath:
            return schemas.ShortestPathResponse(
                source_id=source_id,
                target_id=target_id,
                source_name=source_name,
                target_name=target_name,
                path=[],
                path_names=[],
                hop_count=0,
                total_weight=0.0,
                reachable=False,
                message=f"No network path exists between {source_name} and {target_name}."
            )

    def analyze_connected_components(self, db: Session) -> schemas.ConnectedComponentsResponse:
        """Identifies separate network clusters or isolated device islands."""
        G = self.build_graph(db)

        if len(G) == 0:
            return schemas.ConnectedComponentsResponse(
                total_components=0,
                is_connected=True,
                components=[],
                component_details=[]
            )

        raw_components = list(nx.connected_components(G))
        # Sort largest cluster first
        raw_components.sort(key=len, reverse=True)

        components_list = [sorted(list(c)) for c in raw_components]
        details_list = []
        for c in components_list:
            comp_nodes = []
            for n_id in c:
                data = G.nodes[n_id]
                comp_nodes.append({
                    "id": n_id,
                    "name": data.get("name"),
                    "ip_address": data.get("ip_address"),
                    "device_type": data.get("device_type")
                })
            details_list.append(comp_nodes)

        return schemas.ConnectedComponentsResponse(
            total_components=len(raw_components),
            is_connected=len(raw_components) == 1,
            components=components_list,
            component_details=details_list
        )

    def analyze_degrees(self, db: Session) -> schemas.DegreeAnalysisResponse:
        """Calculates degree, degree centrality, and betweenness centrality to find key hubs and bridges."""
        G = self.build_graph(db)

        if len(G) == 0:
            return schemas.DegreeAnalysisResponse(
                degrees={},
                degree_centrality={},
                betweenness_centrality={},
                hub_nodes=[]
            )

        degrees = dict(G.degree())
        deg_centrality = nx.degree_centrality(G)
        bet_centrality = nx.betweenness_centrality(G)

        # Identify hub nodes (highest degree)
        sorted_by_deg = sorted(degrees.items(), key=lambda x: x[1], reverse=True)
        hub_nodes = [node_id for node_id, deg in sorted_by_deg if deg > 0][:5]

        return schemas.DegreeAnalysisResponse(
            degrees=degrees,
            degree_centrality={k: round(v, 4) for k, v in deg_centrality.items()},
            betweenness_centrality={k: round(v, 4) for k, v in bet_centrality.items()},
            hub_nodes=hub_nodes
        )


graph_engine = NetworkGraphEngine()
