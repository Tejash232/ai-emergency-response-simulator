import { useEffect, useState } from 'react';
import { useSimulation } from '../../hooks/useSimulation';
import { clock, POLICY_LABEL } from '../../lib/format';
import { POLICIES, type Policy } from '../../types/domain';
import { Button } from '../common/ui';

/** Start / pause / step / reset plus scenario setup (policy + seed). */
export function SimulationControls() {
  const { state, busy, start, pause, step, reset, createSimulation } = useSimulation();
  const [policy, setPolicy] = useState<Policy>(state?.config.policy ?? 'baseline');
  const [seed, setSeed] = useState<number>(state?.config.seed ?? 42);
  const [automaticIncidents, setAutomaticIncidents] = useState(
    state?.config.automatic_incident_generation ?? false,
  );
  // Follow the active run's settings when a run is created or loaded.
  useEffect(() => {
    if (!state) return;
    setPolicy(state.config.policy);
    setSeed(state.config.seed);
    setAutomaticIncidents(state.config.automatic_incident_generation);
  }, [state?.id]);
  const running = state?.status === 'RUNNING';
  const finished = state?.status === 'FINISHED';
  const configChanged = state && (state.config.policy !== policy || state.config.seed !== seed
    || state.config.automatic_incident_generation !== automaticIncidents);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="mr-2 flex items-baseline gap-2 font-mono text-sm text-slate-700" aria-live="polite">
        <span className="text-xs uppercase tracking-wide text-slate-500">Tick</span>
        <span data-testid="tick" className="tabular-nums font-semibold">{state?.tick ?? 0}</span>
        <span className="text-slate-400">·</span>
        <span className="tabular-nums">{clock(state?.time_min ?? 0)}</span>
        <StatusPill status={state?.status ?? 'IDLE'} />
        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-sans font-semibold text-slate-600">
          Active auto incidents: {state?.config.automatic_incident_generation ? 'ON' : 'OFF'}
        </span>
      </div>

      {running ? (
        <Button onClick={pause} disabled={busy || !state}>
          <PauseIcon /> Pause
        </Button>
      ) : (
        <Button variant="primary" onClick={start} disabled={busy || !state || finished}>
          <PlayIcon /> Start
        </Button>
      )}
      <Button onClick={step} disabled={busy || !state || finished} title="Advance one deterministic tick">
        <StepIcon /> Step
      </Button>
      <Button onClick={reset} disabled={busy || !state} title="Reset the run to tick 0 with the same seed">
        <ResetIcon /> Reset
      </Button>

      <div className="ml-auto flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1 text-xs text-slate-600">
          Policy
          <select
            className="rounded-md border-slate-300 py-1 pl-2 pr-7 text-sm"
            value={policy}
            onChange={(e) => setPolicy(e.target.value as Policy)}
          >
            {POLICIES.map((p) => (
              <option key={p} value={p}>
                {POLICY_LABEL[p]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 rounded-md border border-slate-200 px-2 py-1 text-xs text-slate-700">
          <input
            aria-label="Automatic Incident Generation"
            type="checkbox"
            className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
            checked={automaticIncidents}
            onChange={(e) => setAutomaticIncidents(e.target.checked)}
          />
          <span>
            <span className="block font-medium">Automatic Incident Generation</span>
            <span className="block text-[10px] text-slate-500">
              {automaticIncidents ? 'ON: synthetic incidents arrive during ticks' : 'OFF: only manually created incidents'}
            </span>
          </span>
        </label>
        <label className="flex items-center gap-1 text-xs text-slate-600">
          Seed
          <input
            type="number"
            min={0}
            className="w-20 rounded-md border-slate-300 py-1 text-sm"
            value={seed}
            onChange={(e) => setSeed(Math.max(0, Number(e.target.value) || 0))}
          />
        </label>
        <Button
          onClick={() => createSimulation({
            policy, seed, automatic_incident_generation: automaticIncidents,
          })}
          disabled={busy}
          variant={configChanged ? 'primary' : 'secondary'}
          title="Create a new run with the selected policy, seed, and incident generation setting"
        >
          New run
        </Button>
      </div>
    </div>
  );
}

function StatusPill({ status }: { status: string }) {
  const cls =
    status === 'RUNNING'
      ? 'bg-emerald-100 text-emerald-800'
      : status === 'PAUSED'
        ? 'bg-amber-100 text-amber-800'
        : status === 'FINISHED'
          ? 'bg-slate-800 text-white'
          : 'bg-slate-100 text-slate-700';
  return <span className={`ml-1 rounded px-1.5 py-0.5 text-[11px] font-sans font-semibold ${cls}`}>{status}</span>;
}

const iconProps = { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'currentColor', 'aria-hidden': true };
const PlayIcon = () => <svg {...iconProps}><path d="M4 2.5v11l9-5.5z" /></svg>;
const PauseIcon = () => <svg {...iconProps}><path d="M4 2h3v12H4zM9 2h3v12H9z" /></svg>;
const StepIcon = () => <svg {...iconProps}><path d="M3 2.5v11l7-5.5zM11 2h2v12h-2z" /></svg>;
const ResetIcon = () => (
  <svg {...iconProps} fill="none" stroke="currentColor" strokeWidth={1.8}>
    <path d="M2.5 8a5.5 5.5 0 1 0 1.6-3.9M2.5 2v3h3" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
