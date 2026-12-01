import { useEffect, useRef, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useSimulation } from '../../hooks/useSimulation';
import { ACTIVE_INCIDENT, SEVERITY_COLOR } from '../../lib/format';
import { SEVERITIES, type SimulationMetrics } from '../../types/domain';

interface Sample {
  tick: number;
  active: number;
  available: number;
  busy: number;
}

const MAX_SAMPLES = 240;

/** Active incidents vs. ambulance availability over the run (sampled client-side per tick). */
export function LoadOverTimeChart() {
  const { state } = useSimulation();
  const [samples, setSamples] = useState<Sample[]>([]);
  const runId = useRef<string | null>(null);

  useEffect(() => {
    if (!state) return;
    const sample: Sample = {
      tick: state.tick,
      active: state.incidents.filter((i) => ACTIVE_INCIDENT.has(i.status)).length,
      available: state.ambulances.filter((a) => a.status === 'AVAILABLE').length,
      busy: state.ambulances.filter((a) => a.status !== 'AVAILABLE').length,
    };
    setSamples((prev) => {
      // New run, or the run was reset: start over.
      if (runId.current !== state.id || (prev.length && state.tick < prev[prev.length - 1].tick)) {
        runId.current = state.id;
        return [sample];
      }
      const last = prev[prev.length - 1];
      if (last && last.tick === sample.tick) return [...prev.slice(0, -1), sample];
      return [...prev, sample].slice(-MAX_SAMPLES);
    });
  }, [state]);

  return (
    <div style={{ height: 220 }}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={samples} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
          <XAxis dataKey="tick" tick={{ fontSize: 11 }} />
          <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
          <Tooltip labelFormatter={(t) => `Tick ${t}`} />
          <Legend wrapperStyle={{ fontSize: 11 }} />
          <Area type="monotone" dataKey="active" name="Active incidents" stroke="#dc2626" fill="#fecaca" isAnimationActive={false} />
          <Area type="monotone" dataKey="busy" name="Busy ambulances" stroke="#2563eb" fill="#bfdbfe" isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Mean response time per severity for the current run. */
export function ResponseBySeverityChart({ metrics }: { metrics: SimulationMetrics | null }) {
  const data = SEVERITIES.map((s) => ({
    severity: s,
    minutes: metrics?.mean_response_by_severity[s] !== undefined ? +metrics.mean_response_by_severity[s]!.toFixed(1) : 0,
    fill: SEVERITY_COLOR[s],
  }));
  return (
    <div style={{ height: 220 }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
          <XAxis dataKey="severity" tick={{ fontSize: 11 }} />
          <YAxis tick={{ fontSize: 11 }} unit="m" />
          <Tooltip formatter={(v: number) => [`${v} min`, 'Mean response']} cursor={{ fill: '#f1f5f9' }} />
          <Bar dataKey="minutes" radius={[4, 4, 0, 0]} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
