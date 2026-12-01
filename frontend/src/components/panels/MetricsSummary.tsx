import { km, minutes, pct } from '../../lib/format';
import type { SimulationMetrics } from '../../types/domain';
import { StatCard } from '../common/ui';

/** Evaluation metrics from the architecture doc, section 12. */
export function MetricsSummary({ metrics }: { metrics: SimulationMetrics | null }) {
  const m = metrics;
  const unservedPct = m && m.incidents_total ? m.unserved / m.incidents_total : null;
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
      <StatCard label="Avg response" value={minutes(m?.mean_response_min)} hint="Creation → first arrival" />
      <StatCard label="P95 response" value={minutes(m?.p95_response_min)} hint={`Served: ${m?.served ?? 0}`} />
      <StatCard
        label="Unserved"
        value={m ? `${m.unserved}` : '—'}
        hint={unservedPct !== null ? `${pct(unservedPct)} of ${m!.incidents_total}` : undefined}
        tone={m && m.unserved > 0 ? 'warn' : 'default'}
      />
      <StatCard label="Distance" value={km(m?.total_distance_km)} hint="All ambulances" />
      <StatCard label="Utilization" value={pct(m?.mean_utilization)} hint="Busy / elapsed time" />
      <StatCard
        label="Hospital delays"
        value={m ? `${m.hospital_delayed_missions}` : '—'}
        hint={`Bed occupancy ${pct(m?.hospital_occupancy_ratio)}`}
        tone={m && m.hospital_delayed_missions > 0 ? 'bad' : 'good'}
      />
    </div>
  );
}
