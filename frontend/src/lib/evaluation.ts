import type { Policy, SimulationMetrics } from '../types/domain';
import { mean, stdDev } from './format';

export const EVAL_METRICS = [
  { key: 'mean_response_min', label: 'Avg response (min)', lowerIsBetter: true },
  { key: 'p95_response_min', label: 'P95 response (min)', lowerIsBetter: true },
  { key: 'unserved', label: 'Unserved incidents', lowerIsBetter: true },
  { key: 'total_distance_km', label: 'Total distance (km)', lowerIsBetter: true },
  { key: 'mean_utilization', label: 'Utilization', lowerIsBetter: false },
  { key: 'hospital_delayed_missions', label: 'Hospital delays', lowerIsBetter: true },
] as const;

export type EvalMetricKey = (typeof EVAL_METRICS)[number]['key'];

export interface Stat {
  mean: number | null;
  std: number | null;
  n: number;
}

export interface PolicySummary {
  policy: Policy;
  runs: number;
  stats: Record<EvalMetricKey, Stat>;
}

/**
 * Mean and sample standard deviation per policy across seeds. Null values (e.g. no served
 * incidents in a run) are skipped and reflected in `n`.
 */
export function summarize(runs: SimulationMetrics[]): PolicySummary[] {
  const byPolicy = new Map<Policy, SimulationMetrics[]>();
  for (const r of runs) (byPolicy.get(r.policy) ?? byPolicy.set(r.policy, []).get(r.policy)!).push(r);
  return [...byPolicy.entries()].map(([policy, rs]) => {
    const stats = {} as Record<EvalMetricKey, Stat>;
    for (const { key } of EVAL_METRICS) {
      const vals = rs.map((r) => r[key]).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
      stats[key] = { mean: mean(vals), std: stdDev(vals), n: vals.length };
    }
    return { policy, runs: rs.length, stats };
  });
}

/** Policy with the best mean for a metric, or null when nothing is comparable. */
export function bestPolicy(summaries: PolicySummary[], key: EvalMetricKey): Policy | null {
  const def = EVAL_METRICS.find((m) => m.key === key)!;
  let best: PolicySummary | null = null;
  for (const s of summaries) {
    const v = s.stats[key].mean;
    if (v === null) continue;
    const b = best?.stats[key].mean ?? null;
    if (b === null || (def.lowerIsBetter ? v < b : v > b)) best = s;
  }
  return best?.policy ?? null;
}
