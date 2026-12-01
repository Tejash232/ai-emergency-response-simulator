import { useEntityMaps, useSimulation } from '../../hooks/useSimulation';
import { AMBULANCE_STATUS_BADGE, humanize, km, pct } from '../../lib/format';
import type { SimulationMetrics } from '../../types/domain';
import { Badge, EmptyState, Table } from '../common/ui';

/** Ambulance status, current assignment and destination. */
export function FleetTable({ metrics }: { metrics?: SimulationMetrics | null }) {
  const { state, selectIncident } = useSimulation();
  const maps = useEntityMaps();
  if (!state?.ambulances.length) return <EmptyState>No ambulances in this scenario.</EmptyState>;

  return (
    <Table head={['Unit', 'Capability', 'Status', 'Location', 'Assignment', 'Destination', 'Distance', 'Utilization']}>
      {state.ambulances.map((a) => {
        const inc = a.assigned_incident_id !== null ? maps.incidents.get(a.assigned_incident_id) : undefined;
        const hosp = a.destination_hospital_id ? maps.hospitals.get(a.destination_hospital_id) : undefined;
        const dest = hosp
          ? hosp.name
          : a.destination_node_id !== null && a.destination_node_id !== undefined
            ? `Node ${a.destination_node_id}`
            : '—';
        return (
          <tr key={a.id}>
            <td className="px-4 py-2 font-semibold">A{a.id}</td>
            <td className="px-4 py-2">{a.capability}</td>
            <td className="px-4 py-2"><Badge className={AMBULANCE_STATUS_BADGE[a.status]}>{humanize(a.status)}</Badge></td>
            <td className="px-4 py-2 tabular-nums">Node {a.current_node_id}{a.position ? ' (moving)' : ''}</td>
            <td className="px-4 py-2">
              {inc ? (
                <button className="text-blue-700 underline-offset-2 hover:underline" onClick={() => selectIncident(inc.id)}>
                  Incident #{inc.id} ({inc.severity})
                </button>
              ) : (
                '—'
              )}
            </td>
            <td className="px-4 py-2">{dest}</td>
            <td className="px-4 py-2 tabular-nums">{km(metrics?.distance_by_ambulance_km[a.id])}</td>
            <td className="px-4 py-2 tabular-nums">{pct(metrics?.utilization_by_ambulance[a.id])}</td>
          </tr>
        );
      })}
    </Table>
  );
}
