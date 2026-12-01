import { Card, StatCard } from '../components/common/ui';
import { FleetTable } from '../components/panels/FleetTable';
import { useMetrics, useSimulation } from '../hooks/useSimulation';
import { humanize } from '../lib/format';
import { AMBULANCE_STATUSES } from '../types/domain';

/** Ambulance status, current assignment and destination. */
export function FleetPage() {
  const { state } = useSimulation();
  const { metrics } = useMetrics();
  const count = (s: string) => state?.ambulances.filter((a) => a.status === s).length ?? 0;
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Fleet</h1>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {AMBULANCE_STATUSES.map((s) => (
          <StatCard key={s} label={humanize(s)} value={count(s)} />
        ))}
      </div>
      <Card title="Ambulances">
        <FleetTable metrics={metrics} />
      </Card>
    </div>
  );
}
