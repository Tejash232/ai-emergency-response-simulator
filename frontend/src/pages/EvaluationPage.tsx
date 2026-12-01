import { useMemo, useState, type FormEvent } from 'react';
import { PolicyComparisonChart } from '../components/charts/PolicyComparisonChart';
import { Button, Card, EmptyState, Table } from '../components/common/ui';
import { useSimulation } from '../hooks/useSimulation';
import { bestPolicy, EVAL_METRICS, summarize } from '../lib/evaluation';
import { POLICY_LABEL } from '../lib/format';
import { POLICIES, type EvaluationResult, type Policy } from '../types/domain';

const MAX_SEEDS = 50;

/** Compare policies over the same scenario seeds (architecture doc, section 12). */
export function EvaluationPage() {
  const { transport } = useSimulation();
  const [policies, setPolicies] = useState<Policy[]>([...POLICIES]);
  const [seedCount, setSeedCount] = useState(10);
  const [firstSeed, setFirstSeed] = useState(0);
  const [ticks, setTicks] = useState(240);
  const [result, setResult] = useState<EvaluationResult | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const summaries = useMemo(() => (result ? summarize(result.runs) : []), [result]);

  async function run(e: FormEvent) {
    e.preventDefault();
    if (!policies.length) return;
    setRunning(true);
    setError(null);
    try {
      const seeds = Array.from({ length: seedCount }, (_, i) => firstSeed + i);
      setResult(await transport.runEvaluation({ policies, seeds, ticks }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setRunning(false);
    }
  }

  const toggle = (p: Policy) =>
    setPolicies((prev) => (prev.includes(p) ? prev.filter((x) => x !== p) : POLICIES.filter((x) => x === p || prev.includes(x))));

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Evaluation</h1>
        <p className="text-sm text-slate-500">
          Every policy runs on the same seeds and scenario, so incidents and traffic are identical across policies. Results
          show the mean and spread over seeds; avoid drawing conclusions from a single run.
        </p>
      </div>

      <Card title="Experiment setup">
        <form onSubmit={run} className="flex flex-wrap items-end gap-4" aria-label="Evaluation setup">
          <fieldset>
            <legend className="text-xs font-medium text-slate-600">Policies</legend>
            <div className="mt-1 flex flex-wrap gap-3">
              {POLICIES.map((p) => (
                <label key={p} className="flex items-center gap-1.5 text-sm">
                  <input type="checkbox" checked={policies.includes(p)} onChange={() => toggle(p)} />
                  {POLICY_LABEL[p]}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="text-xs font-medium text-slate-600">
            Seeds
            <input
              type="number"
              min={1}
              max={MAX_SEEDS}
              value={seedCount}
              onChange={(e) => setSeedCount(clamp(Number(e.target.value), 1, MAX_SEEDS))}
              className="mt-1 block w-24 rounded-md border-slate-300 text-sm"
            />
          </label>
          <label className="text-xs font-medium text-slate-600">
            First seed
            <input
              type="number"
              min={0}
              value={firstSeed}
              onChange={(e) => setFirstSeed(Math.max(0, Number(e.target.value) || 0))}
              className="mt-1 block w-24 rounded-md border-slate-300 text-sm"
            />
          </label>
          <label className="text-xs font-medium text-slate-600">
            Ticks (min)
            <input
              type="number"
              min={10}
              max={2000}
              value={ticks}
              onChange={(e) => setTicks(clamp(Number(e.target.value), 10, 2000))}
              className="mt-1 block w-24 rounded-md border-slate-300 text-sm"
            />
          </label>
          <Button type="submit" variant="primary" disabled={running || !policies.length}>
            {running ? 'Running…' : 'Run comparison'}
          </Button>
        </form>
        {error && (
          <p role="alert" className="mt-3 text-sm text-red-700">
            {error}
          </p>
        )}
        {transport.kind === 'mock' && (
          <p className="mt-3 text-xs text-amber-700">
            Demo mode: runs use the in-browser demo engine. Use the backend (VITE_DATA_SOURCE=api) for reportable results.
          </p>
        )}
      </Card>

      {!result ? (
        <Card>
          <EmptyState>Run a comparison to see results.</EmptyState>
        </Card>
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {EVAL_METRICS.map((m) => (
              <Card key={m.key}>
                <PolicyComparisonChart
                  summaries={summaries}
                  metric={m.key}
                  label={m.label}
                  percent={m.key === 'mean_utilization'}
                />
              </Card>
            ))}
          </div>

          <Card title={`Summary (mean ± SD over ${result.request.seeds.length} seeds, ${result.request.ticks} simulated minutes)`}>
            <Table head={['Policy', ...EVAL_METRICS.map((m) => m.label)]}>
              {summaries.map((s) => (
                <tr key={s.policy}>
                  <td className="whitespace-nowrap px-4 py-2 font-medium">{POLICY_LABEL[s.policy]}</td>
                  {EVAL_METRICS.map((m) => {
                    const st = s.stats[m.key];
                    const best = bestPolicy(summaries, m.key) === s.policy && summaries.length > 1;
                    const scale = m.key === 'mean_utilization' ? 100 : 1;
                    const unit = m.key === 'mean_utilization' ? '%' : '';
                    return (
                      <td key={m.key} className={`whitespace-nowrap px-4 py-2 tabular-nums ${best ? 'font-semibold text-emerald-700' : ''}`}>
                        {st.mean === null ? '—' : `${(st.mean * scale).toFixed(1)}${unit}`}
                        {st.std !== null && <span className="text-xs text-slate-400"> ± {(st.std * scale).toFixed(1)}</span>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </Table>
            <p className="mt-3 text-xs text-slate-500">
              Response times cover served incidents only; read them alongside unserved counts. Best value per column is
              highlighted.
            </p>
          </Card>

          <Card title="Per-seed runs">
            <Table head={['Policy', 'Seed', 'Incidents', 'Served', 'Unserved', 'Avg resp.', 'P95 resp.', 'Distance', 'Util.']}>
              {result.runs.map((r) => (
                <tr key={`${r.policy}-${r.seed}`}>
                  <td className="px-4 py-1.5">{r.policy}</td>
                  <td className="px-4 py-1.5 tabular-nums">{r.seed}</td>
                  <td className="px-4 py-1.5 tabular-nums">{r.incidents_total}</td>
                  <td className="px-4 py-1.5 tabular-nums">{r.served}</td>
                  <td className="px-4 py-1.5 tabular-nums">{r.unserved}</td>
                  <td className="px-4 py-1.5 tabular-nums">{r.mean_response_min?.toFixed(1) ?? '—'}</td>
                  <td className="px-4 py-1.5 tabular-nums">{r.p95_response_min?.toFixed(1) ?? '—'}</td>
                  <td className="px-4 py-1.5 tabular-nums">{r.total_distance_km.toFixed(1)}</td>
                  <td className="px-4 py-1.5 tabular-nums">{(r.mean_utilization * 100).toFixed(0)}%</td>
                </tr>
              ))}
            </Table>
          </Card>
        </>
      )}
    </div>
  );
}

function clamp(v: number, lo: number, hi: number) {
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : lo;
}
