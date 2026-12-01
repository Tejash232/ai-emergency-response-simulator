"""Weighted directed city graph with traffic factors and road blocking."""
from __future__ import annotations

import math

import networkx as nx

from app.models.entities import Node, Road


class CityGraph:
    def __init__(self) -> None:
        self._g: nx.DiGraph = nx.DiGraph()
        self._roads_by_id: dict[int, Road] = {}
        self._routing_revision = 0

    @property
    def routing_revision(self) -> int:
        """Changes only when a road's travel cost or availability changes."""
        return self._routing_revision

    #  construction 
    def add_node(self, node: Node) -> None:
        if node.id in self._g:
            raise ValueError(f"duplicate node id {node.id}")
        self._g.add_node(node.id, node=node)

    def add_road(self, road: Road) -> None:
        if road.from_node not in self._g or road.to_node not in self._g:
            raise ValueError("road endpoints must be existing nodes")
        if road.id in self._roads_by_id:
            raise ValueError(f"duplicate road id {road.id}")
        if self._g.has_edge(road.from_node, road.to_node):
            raise ValueError("a road between these nodes already exists")
        # Keeps the A* straight-line heuristic admissible.
        if road.distance_km + 1e-9 < self.euclidean_km(road.from_node, road.to_node):
            raise ValueError("road distance cannot be shorter than straight-line distance")
        self._g.add_edge(road.from_node, road.to_node, road=road)
        self._roads_by_id[road.id] = road

    # queries
    @property
    def nodes(self) -> list[Node]:
        return [self._g.nodes[n]["node"] for n in sorted(self._g.nodes)]

    @property
    def roads(self) -> list[Road]:
        return [self._roads_by_id[i] for i in sorted(self._roads_by_id)]

    def node(self, node_id: int) -> Node:
        return self._g.nodes[node_id]["node"]

    def road(self, road_id: int) -> Road:
        return self._roads_by_id[road_id]

    def road_between(self, from_node: int, to_node: int) -> Road | None:
        data = self._g.get_edge_data(from_node, to_node)
        return data["road"] if data else None

    def outgoing_roads(self, node_id: int, include_blocked: bool = False) -> list[Road]:
        """Roads leaving a node, sorted by target id so searches are deterministic."""
        roads = [self._g[node_id][t]["road"] for t in sorted(self._g.successors(node_id))]
        return roads if include_blocked else [r for r in roads if not r.is_blocked]

    def euclidean_km(self, a: int, b: int) -> float:
        na, nb = self._g.nodes[a]["node"], self._g.nodes[b]["node"]
        return math.hypot(na.x - nb.x, na.y - nb.y)

    def min_minutes_per_km(self) -> float:
        """Fastest possible travel rate on the map (lower bound for the heuristic)."""
        return min(60.0 / r.speed_limit_kmh for r in self._roads_by_id.values())

    # dynamic changes (used by the simulation) 
    def set_traffic_factor(self, road_id: int, factor: float) -> None:
        if factor < 1.0:
            raise ValueError("traffic_factor must be >= 1.0")
        road = self._roads_by_id[road_id]
        if road.traffic_factor != factor:
            road.traffic_factor = factor
            self._routing_revision += 1

    def set_blocked(self, road_id: int, blocked: bool) -> None:
        road = self._roads_by_id[road_id]
        if road.is_blocked != blocked:
            road.is_blocked = blocked
            self._routing_revision += 1

    def is_strongly_connected(self, ignore_blocked: bool = True) -> bool:
        """True if every node can reach every other node."""
        if self._g.number_of_nodes() == 0:
            return False
        sub = nx.DiGraph()
        sub.add_nodes_from(self._g.nodes)
        sub.add_edges_from(
            (r.from_node, r.to_node)
            for r in self._roads_by_id.values()
            if not (ignore_blocked and r.is_blocked)
        )
        return nx.is_strongly_connected(sub)
