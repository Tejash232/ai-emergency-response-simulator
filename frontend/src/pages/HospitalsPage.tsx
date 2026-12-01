import { Card, StatCard } from '../components/common/ui';
import { HospitalTable } from '../components/panels/HospitalTable';
import { useMetrics, useSimulation } from '../hooks/useSimulation';
import { minutes, pct } from '../lib/format';

/** Capacity, occupancy and simulated suitability. */
export function HospitalsPage() {
  const { state } = useSimulation();
  const { metrics } = useMetrics();
  const full = state?.hospitals.filter((h) => h.occupied_capacity >= h.total_capacity).length ?? 0;
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Hospitals</h1>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Bed occupancy" value={pct(metrics?.hospital_occupancy_ratio)} />
        <StatCard label="Full hospitals" value={`${full}/${state?.hospitals.length ?? 0}`} tone={full ? 'bad' : 'good'} />
        <StatCard
          label="Missions delayed"
          value={metrics?.hospital_delayed_missions ?? 0}
          hint="Waited on scene for a bed"
          tone={metrics?.hospital_delayed_missions ? 'warn' : 'default'}
        />
        <StatCard label="Total bed wait" value={minutes(metrics?.hospital_wait_min_total)} />
      </div>
      <Card title="Capacity and capabilities">
        <HospitalTable />
      </Card>
      <p className="text-xs text-slate-500">
        A hospital is suitable when it supports the incident&apos;s required capability and has a free bed. Among suitable
        hospitals the one with the lowest estimated travel time is chosen, and the bed is reserved in the same tick.
      </p>
    </div>
  );
}
