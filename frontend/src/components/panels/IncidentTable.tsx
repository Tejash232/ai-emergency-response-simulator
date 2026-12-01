import { useMemo, useState } from 'react';
import { useSimulation } from '../../hooks/useSimulation';
import {
  ACTIVE_INCIDENT,
  humanize,
  INCIDENT_STATUS_BADGE,
  minutes,
  SEVERITY_BADGE,
  SEVERITY_RANK,
} from '../../lib/format';
import type { Incident } from '../../types/domain';
import { Badge, EmptyState, Table } from '../common/ui';

type Filter = 'active' | 'all' | 'closed';

/** Incident queue: status, severity, waiting time; click a row to inspect its decision. */
export function IncidentTable({ limit, defaultFilter = 'active' }: { limit?: number; defaultFilter?: Filter }) {
  const { state, selectedIncidentId, selectIncident } = useSimulation();
  const [filter, setFilter] = useState<Filter>(defaultFilter);

  const rows = useMemo(() => {
    const list = (state?.incidents ?? []).filter((i) =>
      filter === 'all' ? true : filter === 'active' ? ACTIVE_INCIDENT.has(i.status) : !ACTIVE_INCIDENT.has(i.status),
    );
    // Same priority the baseline dispatcher uses: severity, then waiting time.
    list.sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || a.created_at - b.created_at || a.id - b.id);
    return limit ? list.slice(0, limit) : list;
  }, [state?.incidents, filter, limit]);

  const tick = state?.tick ?? 0;
  const tickMin = state?.config.tick_minutes ?? 1;

  return (
    <div>
      <div className="mb-3 flex gap-1" role="tablist" aria-label="Incident filter">
        {(['active', 'closed', 'all'] as Filter[]).map((f) => (
          <button
            key={f}
            role="tab"
            aria-selected={filter === f}
            onClick={() => setFilter(f)}
            className={`rounded-md px-2.5 py-1 text-xs font-medium ${filter === f ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
          >
            {humanize(f)}
          </button>
        ))}
      </div>
      {rows.length === 0 ? (
        <EmptyState>No {filter === 'all' ? '' : filter} incidents.</EmptyState>
      ) : (
        <Table head={['ID', 'Severity', 'Status', 'Node', 'Need', 'Waiting', 'Ambulance', 'Response']}>
          {rows.map((i) => (
            <Row
              key={i.id}
              inc={i}
              waiting={waitingMin(i, tick, tickMin)}
              selected={selectedIncidentId === i.id}
              onSelect={() => selectIncident(selectedIncidentId === i.id ? null : i.id)}
            />
          ))}
        </Table>
      )}
    </div>
  );
}

function waitingMin(i: Incident, tick: number, tickMin: number): number | null {
  if (i.status !== 'PENDING') return null;
  return Math.max(0, (tick - i.created_at) * tickMin);
}

function Row({ inc, waiting, selected, onSelect }: { inc: Incident; waiting: number | null; selected: boolean; onSelect: () => void }) {
  return (
    <tr
      onClick={onSelect}
      className={`cursor-pointer ${selected ? 'bg-blue-50' : 'hover:bg-slate-50'}`}
      aria-selected={selected}
    >
      <td className="px-4 py-2 font-mono text-xs">#{inc.id}</td>
      <td className="px-4 py-2"><Badge className={SEVERITY_BADGE[inc.severity]}>{inc.severity}</Badge></td>
      <td className="px-4 py-2"><Badge className={INCIDENT_STATUS_BADGE[inc.status]}>{humanize(inc.status)}</Badge></td>
      <td className="px-4 py-2 tabular-nums">{inc.node_id}</td>
      <td className="px-4 py-2">{inc.required_capability}</td>
      <td className={`px-4 py-2 tabular-nums ${waiting !== null && waiting > 15 ? 'font-semibold text-red-700' : ''}`}>
        {minutes(waiting, 0)}
      </td>
      <td className="px-4 py-2">{inc.assigned_ambulance_id !== null ? `A${inc.assigned_ambulance_id}` : '—'}</td>
      <td className="px-4 py-2 tabular-nums">{minutes(inc.response_time_min)}</td>
    </tr>
  );
}
