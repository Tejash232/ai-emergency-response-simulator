import { useEffect, useState, type FormEvent } from 'react';
import { useSimulation } from '../../hooks/useSimulation';
import { CAPABILITIES, SEVERITIES, type Capability, type Severity } from '../../types/domain';
import { Button } from '../common/ui';

interface Props {
  /** Node picked on the map, if any. */
  pickedNodeId?: number | null;
  onCreated?: () => void;
}

/** Create a synthetic incident at an intersection (POST /api/incidents). */
export function IncidentForm({ pickedNodeId, onCreated }: Props) {
  const { state, createIncident, busy } = useSimulation();
  const nodeIds = state?.city.nodes.map((n) => n.id) ?? [];
  const [nodeId, setNodeId] = useState<number | ''>('');
  const [severity, setSeverity] = useState<Severity>('HIGH');
  const [capability, setCapability] = useState<Capability>('general');
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (pickedNodeId !== null && pickedNodeId !== undefined) setNodeId(pickedNodeId);
  }, [pickedNodeId]);

  const valid = nodeId !== '' && nodeIds.includes(nodeId);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!valid) return;
    const ok = await createIncident({ node_id: nodeId as number, severity, required_capability: capability });
    if (ok) {
      setMessage(`${severity} incident created at node ${nodeId}.`);
      onCreated?.();
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3" aria-label="Create incident">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="block text-xs font-medium text-slate-600">
          Location (node)
          <select
            className="mt-1 block w-full rounded-md border-slate-300 text-sm"
            value={nodeId}
            onChange={(e) => setNodeId(e.target.value === '' ? '' : Number(e.target.value))}
            required
          >
            <option value="">Select…</option>
            {state?.city.nodes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.id} {n.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-xs font-medium text-slate-600">
          Severity
          <select
            className="mt-1 block w-full rounded-md border-slate-300 text-sm"
            value={severity}
            onChange={(e) => setSeverity(e.target.value as Severity)}
          >
            {SEVERITIES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-xs font-medium text-slate-600">
          Required capability
          <select
            className="mt-1 block w-full rounded-md border-slate-300 text-sm"
            value={capability}
            onChange={(e) => setCapability(e.target.value as Capability)}
          >
            {CAPABILITIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" disabled={!valid || busy || !state}>
          Create incident
        </Button>
        <span className="text-xs text-slate-500">Tip: click an intersection on the map to pick it.</span>
      </div>
      {message && (
        <p role="status" className="text-xs text-emerald-700">
          {message}
        </p>
      )}
    </form>
  );
}
