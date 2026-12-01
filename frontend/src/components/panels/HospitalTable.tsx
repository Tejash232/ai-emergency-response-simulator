import { useSimulation } from '../../hooks/useSimulation';
import { Badge, EmptyState, Meter } from '../common/ui';

/** Simulated capacity, occupancy and supported categories per hospital. */
export function HospitalTable({ compact = false }: { compact?: boolean }) {
  const { state } = useSimulation();
  if (!state?.hospitals.length) return <EmptyState>No hospitals in this scenario.</EmptyState>;
  const inbound = new Map<number, number>();
  for (const a of state.ambulances) {
    if (a.status === 'TO_HOSPITAL' && a.destination_hospital_id) {
      inbound.set(a.destination_hospital_id, (inbound.get(a.destination_hospital_id) ?? 0) + 1);
    }
  }

  return (
    <ul className="space-y-3">
      {state.hospitals.map((h) => {
        const free = h.total_capacity - h.occupied_capacity;
        const full = free <= 0;
        return (
          <li key={h.id} className="rounded-lg border border-slate-200 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-semibold">{h.name}</div>
                <div className="text-xs text-slate-500">Node {h.node_id}</div>
              </div>
              <div className="text-right">
                <div className={`text-sm font-semibold tabular-nums ${full ? 'text-red-700' : ''}`}>
                  {h.occupied_capacity}/{h.total_capacity} beds
                </div>
                <div className="text-xs text-slate-500">{full ? 'Full' : `${free} free`}</div>
              </div>
            </div>
            <div className="mt-2">
              <Meter value={h.occupied_capacity} max={h.total_capacity} label={`${h.name} occupancy`} />
            </div>
            {!compact && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                {h.supported_categories.map((c) => (
                  <Badge key={c} className="bg-blue-50 text-blue-800 ring-blue-600/20">{c}</Badge>
                ))}
                {inbound.get(h.id) ? (
                  <span className="ml-auto text-violet-700">{inbound.get(h.id)} inbound</span>
                ) : null}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
