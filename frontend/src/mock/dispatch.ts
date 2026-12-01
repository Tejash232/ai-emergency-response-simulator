/**
 * Demo dispatch policies. They mirror the ai-service policies closely enough for UI work;
 * the backend + ai-service remain the source of truth for real runs.
 */
import { SEVERITY_RANK } from '../lib/format';
import { astar, type Graph } from '../lib/routing';
import type {
  Ambulance,
  Candidate,
  DispatchDecision,
  Incident,
  Policy,
  RouteResult,
} from '../types/domain';
import type { Rng } from './rng';

export { SEVERITY_RANK };

export function canServe(amb: Ambulance, inc: Incident): boolean {
  return inc.required_capability === 'general' || amb.capability === inc.required_capability;
}

interface Option {
  amb: Ambulance;
  route: RouteResult | null;
  feasible: boolean;
  note: string;
}

function optionsFor(g: Graph, inc: Incident, ambulances: Ambulance[]): Option[] {
  return ambulances.map((amb) => {
    if (!canServe(amb, inc)) {
      return { amb, route: null, feasible: false, note: `rejected: capability ${amb.capability} cannot serve ${inc.required_capability}` };
    }
    const route = astar(g, amb.current_node_id, inc.node_id);
    if (!route) return { amb, route: null, feasible: false, note: 'rejected: no route (road closures)' };
    return { amb, route, feasible: true, note: `feasible: ${route.total_time_min.toFixed(1)} min` };
  });
}

function byPriority(a: Incident, b: Incident) {
  return SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || a.created_at - b.created_at || a.id - b.id;
}

function decision(
  inc: Incident,
  chosen: Option | null,
  opts: Option[],
  policy: Policy,
  tick: number,
  why: string,
): DispatchDecision {
  const candidates: Candidate[] = opts.map((o) => ({
    ambulance_id: o.amb.id,
    response_time_min: o.route?.total_time_min ?? null,
    note: o === chosen ? `selected (${o.route!.total_time_min.toFixed(1)} min)` : o.note,
  }));
  return {
    incident_id: inc.id,
    ambulance_id: chosen?.amb.id ?? null,
    response_time_min: chosen?.route?.total_time_min ?? null,
    route: chosen?.route ?? null,
    candidates,
    explanation: chosen
      ? `Simulation estimate: ambulance ${chosen.amb.id} -> incident ${inc.id} (${inc.severity}, waited ${tick - inc.created_at} ticks). ${why}`
      : `Simulation estimate: no feasible ambulance for incident ${inc.id} (${inc.severity}). It stays pending.`,
    tick,
    policy,
  };
}

/** Pick per incident in a fixed order, removing the chosen ambulance each time. */
function greedy(
  g: Graph,
  incidents: Incident[],
  ambulances: Ambulance[],
  tick: number,
  policy: Policy,
  order: (a: Incident, b: Incident) => number,
  pick: (feasible: Option[]) => Option,
  why: string,
): DispatchDecision[] {
  const free = ambulances.filter((a) => a.status === 'AVAILABLE');
  const out: DispatchDecision[] = [];
  for (const inc of [...incidents].sort(order)) {
    if (!free.length) {
      out.push(decision(inc, null, [], policy, tick, ''));
      continue;
    }
    const opts = optionsFor(g, inc, free);
    const feasible = opts.filter((o) => o.feasible);
    const chosen = feasible.length ? pick(feasible) : null;
    out.push(decision(inc, chosen, opts, policy, tick, why));
    if (chosen) free.splice(free.indexOf(chosen.amb), 1);
  }
  return out;
}

const fastest = (opts: Option[]) =>
  [...opts].sort((a, b) => a.route!.total_time_min - b.route!.total_time_min || a.amb.id - b.amb.id)[0];

/**
 * Small exhaustive assignment (fine for the demo's 5-ambulance fleet): maximise served
 * severity, then minimise severity-weighted response time. Stands in for the Hungarian
 * solver in the ai-service.
 */
function optimal(g: Graph, incidents: Incident[], ambulances: Ambulance[], tick: number): DispatchDecision[] {
  const free = ambulances.filter((a) => a.status === 'AVAILABLE');
  const incs = [...incidents].sort(byPriority).slice(0, 8);
  const opts = incs.map((inc) => optionsFor(g, inc, free));
  let best: { served: number; cost: number; pick: (number | null)[] } = { served: -1, cost: Infinity, pick: [] };
  const used = new Set<number>();
  const pick: (number | null)[] = [];
  const search = (i: number, served: number, cost: number) => {
    if (i === incs.length) {
      if (served > best.served || (served === best.served && cost < best.cost - 1e-9)) {
        best = { served, cost, pick: [...pick] };
      }
      return;
    }
    const w = SEVERITY_RANK[incs[i].severity];
    opts[i].forEach((o, j) => {
      if (!o.feasible || used.has(j)) return;
      used.add(j);
      pick.push(j);
      search(i + 1, served + w, cost + w * o.route!.total_time_min);
      pick.pop();
      used.delete(j);
    });
    pick.push(null);
    search(i + 1, served, cost);
    pick.pop();
  };
  search(0, 0, 0);
  const decided = incs.map((inc, i) => {
    const j = best.pick[i];
    const chosen = j === null || j === undefined ? null : opts[i][j];
    return decision(inc, chosen, opts[i], 'optimal', tick, 'Chosen by global assignment (severity-weighted total time).');
  });
  const rest = incidents.filter((inc) => !incs.includes(inc)).map((inc) => decision(inc, null, [], 'optimal', tick, ''));
  return [...decided, ...rest];
}

export function dispatch(
  policy: Policy,
  g: Graph,
  pending: Incident[],
  ambulances: Ambulance[],
  tick: number,
  rng: Rng,
): DispatchDecision[] {
  switch (policy) {
    case 'baseline':
      return greedy(g, pending, ambulances, tick, policy, byPriority, fastest,
        'Priority: severity, then waiting time, then fastest feasible ambulance.');
    case 'nearest':
      return greedy(g, pending, ambulances, tick, policy,
        (a, b) => a.created_at - b.created_at || a.id - b.id, fastest,
        'First come, first served; nearest feasible ambulance.');
    case 'random':
      return greedy(g, pending, ambulances, tick, policy,
        (a, b) => a.created_at - b.created_at || a.id - b.id, (f) => rng.choice(f),
        'Random feasible ambulance (comparison baseline).');
    case 'optimal':
      return optimal(g, pending, ambulances, tick);
  }
}
