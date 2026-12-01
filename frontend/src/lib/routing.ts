/**
 * A* on the synthetic road graph, used by the demo engine. Same cost model as the
 * ai-service: edge time = distance / speed_limit * 60 * traffic_factor; blocked roads are
 * skipped; heuristic = straight-line distance at the fastest speed (admissible).
 */
import type { City, Road, RouteResult, RouteStep } from '../types/domain';

export function roadTimeMin(road: Road): number {
  if (road.is_blocked) return Infinity;
  return (road.distance / road.speed_limit) * 60 * road.traffic_factor;
}

export interface Graph {
  city: City;
  out: Map<number, Road[]>;
  pos: Map<number, { x: number; y: number }>;
  maxSpeed: number;
}

export function buildGraph(city: City): Graph {
  const out = new Map<number, Road[]>();
  for (const n of city.nodes) out.set(n.id, []);
  for (const r of city.roads) out.get(r.from_node)?.push(r);
  const pos = new Map(city.nodes.map((n) => [n.id, { x: n.x, y: n.y }]));
  const maxSpeed = Math.max(1, ...city.roads.map((r) => r.speed_limit));
  return { city, out, pos, maxSpeed };
}

export function astar(g: Graph, from: number, to: number): RouteResult | null {
  if (!g.pos.has(from) || !g.pos.has(to)) return null;
  if (from === to) return { path: [from], steps: [], total_time_min: 0, total_distance: 0 };

  const goal = g.pos.get(to)!;
  const h = (id: number) => {
    const p = g.pos.get(id)!;
    return (Math.hypot(p.x - goal.x, p.y - goal.y) / g.maxSpeed) * 60;
  };
  const gScore = new Map<number, number>([[from, 0]]);
  const cameBy = new Map<number, Road>();
  const closed = new Set<number>();
  // Tiny binary heap of [f, nodeId]; ties broken by node id for determinism.
  const heap: [number, number][] = [[h(from), from]];
  const less = (a: [number, number], b: [number, number]) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
  const push = (item: [number, number]) => {
    heap.push(item);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!less(heap[i], heap[p])) break;
      [heap[i], heap[p]] = [heap[p], heap[i]];
      i = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < heap.length && less(heap[l], heap[m])) m = l;
        if (r < heap.length && less(heap[r], heap[m])) m = r;
        if (m === i) break;
        [heap[i], heap[m]] = [heap[m], heap[i]];
        i = m;
      }
    }
    return top;
  };

  while (heap.length) {
    const [, u] = pop();
    if (closed.has(u)) continue;
    if (u === to) break;
    closed.add(u);
    for (const road of g.out.get(u) ?? []) {
      const cost = roadTimeMin(road);
      if (!Number.isFinite(cost)) continue;
      const tentative = gScore.get(u)! + cost;
      if (tentative < (gScore.get(road.to_node) ?? Infinity)) {
        gScore.set(road.to_node, tentative);
        cameBy.set(road.to_node, road);
        push([tentative + h(road.to_node), road.to_node]);
      }
    }
  }
  if (!gScore.has(to)) return null;

  const steps: RouteStep[] = [];
  let cur = to;
  while (cur !== from) {
    const road = cameBy.get(cur)!;
    steps.push({
      road_id: road.id,
      from_node: road.from_node,
      to_node: road.to_node,
      distance: road.distance,
      time_min: roadTimeMin(road),
    });
    cur = road.from_node;
  }
  steps.reverse();
  return {
    path: [from, ...steps.map((s) => s.to_node)],
    steps,
    total_time_min: steps.reduce((a, s) => a + s.time_min, 0),
    total_distance: steps.reduce((a, s) => a + s.distance, 0),
  };
}
