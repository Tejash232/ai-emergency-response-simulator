import { useSimulation } from '../../hooks/useSimulation';
import { clock, humanize } from '../../lib/format';
import { EmptyState } from '../common/ui';

const TONE: Record<string, string> = {
  incident_created: 'text-red-700',
  incident_expired: 'text-slate-500',
  dispatched: 'text-sky-700',
  arrived_at_incident: 'text-indigo-700',
  transport_started: 'text-violet-700',
  incident_resolved: 'text-emerald-700',
  waiting_for_bed: 'text-amber-700',
  traffic_changed: 'text-orange-700',
  road_updated: 'text-orange-700',
};

export function EventLog({ limit = 40 }: { limit?: number }) {
  const { state } = useSimulation();
  const events = (state?.events ?? []).slice(0, limit);
  if (!events.length) return <EmptyState>No events yet.</EmptyState>;
  return (
    <ol className="max-h-80 space-y-1 overflow-y-auto font-mono text-xs" aria-label="Simulation events">
      {events.map((e) => (
        <li key={e.id} className="flex gap-2">
          <span className="shrink-0 tabular-nums text-slate-400">{clock(e.time_min)}</span>
          <span className={`shrink-0 font-semibold ${TONE[e.event_type] ?? 'text-slate-600'}`}>{humanize(e.event_type)}</span>
          <span className="text-slate-600">{e.detail}</span>
        </li>
      ))}
    </ol>
  );
}
