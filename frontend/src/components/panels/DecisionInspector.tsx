import { useEntityMaps, useSimulation } from '../../hooks/useSimulation';
import { humanize, minutes, POLICY_LABEL, SEVERITY_BADGE } from '../../lib/format';
import type { DispatchDecision } from '../../types/domain';
import { Badge, EmptyState } from '../common/ui';

/** Why an ambulance and hospital were selected, including rejected alternatives. */
export function DecisionInspector() {
  const { state, selectedIncidentId, selectIncident } = useSimulation();
  const decisions = state?.decisions ?? [];
  const selected =
    selectedIncidentId !== null ? decisions.find((d) => d.incident_id === selectedIncidentId) : decisions[0];

  if (!decisions.length) {
    return <EmptyState>No dispatch decisions yet. Start or step the simulation, or create an incident.</EmptyState>;
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[240px_1fr]">
      <ul className="max-h-[560px] space-y-1 overflow-y-auto pr-1" aria-label="Recent decisions">
        {decisions.map((d) => {
          const active = selected?.incident_id === d.incident_id && selected?.tick === d.tick;
          return (
            <li key={`${d.incident_id}-${d.tick}`}>
              <button
                onClick={() => selectIncident(d.incident_id)}
                className={`w-full rounded-lg px-3 py-2 text-left text-sm ${active ? 'bg-blue-50 ring-1 ring-blue-200' : 'hover:bg-slate-50'}`}
              >
                <div className="font-medium">
                  Incident #{d.incident_id} → {d.ambulance_id !== null ? `A${d.ambulance_id}` : 'unassigned'}
                </div>
                <div className="text-xs text-slate-500">
                  Tick {d.tick} · {minutes(d.response_time_min)}
                </div>
              </button>
            </li>
          );
        })}
      </ul>
      {selected ? (
        <DecisionDetail decision={selected} />
      ) : (
        <EmptyState>Incident #{selectedIncidentId} has no dispatch decision yet.</EmptyState>
      )}
    </div>
  );
}

export function DecisionDetail({ decision: d }: { decision: DispatchDecision }) {
  const maps = useEntityMaps();
  const inc = maps.incidents.get(d.incident_id);
  const best = d.candidates
    .filter((c) => c.response_time_min !== null)
    .reduce<number | null>((m, c) => (m === null || c.response_time_min! < m ? c.response_time_min : m), null);

  return (
    <div className="space-y-4">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-base font-semibold">
            Incident #{d.incident_id} → {d.ambulance_id !== null ? `Ambulance ${d.ambulance_id}` : 'no ambulance'}
          </h3>
          {inc && <Badge className={SEVERITY_BADGE[inc.severity]}>{inc.severity}</Badge>}
          {inc && <span className="text-xs text-slate-500">{humanize(inc.status)} · needs {inc.required_capability}</span>}
        </div>
        <div className="mt-1 text-xs text-slate-500">
          {POLICY_LABEL[d.policy] ?? d.policy} · decided at tick {d.tick}
        </div>
        <p className="mt-2 rounded-lg bg-slate-50 p-3 text-sm text-slate-700">{d.explanation}</p>
      </div>

      <div>
        <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Ambulance candidates</h4>
        <ul className="space-y-1.5">
          {[...d.candidates]
            .sort((a, b) => (a.response_time_min ?? Infinity) - (b.response_time_min ?? Infinity) || a.ambulance_id - b.ambulance_id)
            .map((c) => {
              const chosen = c.ambulance_id === d.ambulance_id;
              const width = c.response_time_min !== null && best ? Math.min(100, (best / c.response_time_min) * 100) : 0;
              return (
                <li key={c.ambulance_id} className={`rounded-lg border p-2 text-sm ${chosen ? 'border-emerald-300 bg-emerald-50' : 'border-slate-200'}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">
                      A{c.ambulance_id} {chosen && <span className="text-emerald-700">✓ selected</span>}
                    </span>
                    <span className="tabular-nums text-slate-600">{minutes(c.response_time_min)}</span>
                  </div>
                  {c.response_time_min !== null && (
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100" aria-hidden>
                      <div className={`h-full ${chosen ? 'bg-emerald-500' : 'bg-slate-400'}`} style={{ width: `${width}%` }} />
                    </div>
                  )}
                  <div className="mt-1 text-xs text-slate-500">{c.note}</div>
                </li>
              );
            })}
          {!d.candidates.length && <li className="text-sm text-slate-500">No ambulances were available.</li>}
        </ul>
      </div>

      {d.route && (
        <div>
          <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Planned route (A*)</h4>
          <p className="text-sm">
            {d.route.path.join(' → ')}{' '}
            <span className="text-slate-500">
              · {d.route.total_distance.toFixed(1)} km · {minutes(d.route.total_time_min)}
            </span>
          </p>
        </div>
      )}

      {d.hospital && (
        <div>
          <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Hospital selection</h4>
          <p className="mb-2 rounded-lg bg-slate-50 p-3 text-sm text-slate-700">{d.hospital.explanation}</p>
          <ul className="space-y-1.5">
            {d.hospital.candidates.map((c) => {
              const chosen = c.hospital_id === d.hospital!.hospital_id;
              const h = maps.hospitals.get(c.hospital_id);
              return (
                <li key={c.hospital_id} className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2 text-sm ${chosen ? 'border-emerald-300 bg-emerald-50' : 'border-slate-200'}`}>
                  <span className="font-medium">{h?.name ?? `Hospital ${c.hospital_id}`}</span>
                  <span className="text-xs text-slate-500">
                    {c.available_capacity} free · {minutes(c.travel_time_min)} · {c.note}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
