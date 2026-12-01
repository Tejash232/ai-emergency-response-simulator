import {
  Bar,
  BarChart,
  CartesianGrid,
  ErrorBar,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { EvalMetricKey, PolicySummary } from '../../lib/evaluation';
import { POLICY_LABEL } from '../../lib/format';

const POLICY_COLOR: Record<string, string> = {
  baseline: '#dc2626',
  optimal: '#2563eb',
  nearest: '#64748b',
  random: '#a3a3a3',
};

/** Mean per policy with ±1 standard deviation error bars. */
export function PolicyComparisonChart({
  summaries,
  metric,
  label,
  percent = false,
}: {
  summaries: PolicySummary[];
  metric: EvalMetricKey;
  label: string;
  percent?: boolean;
}) {
  const scale = percent ? 100 : 1;
  const data = summaries.map((s) => ({
    policy: POLICY_LABEL[s.policy]?.split(' (')[0] ?? s.policy,
    key: s.policy,
    mean: s.stats[metric].mean !== null ? +(s.stats[metric].mean! * scale).toFixed(2) : 0,
    std: s.stats[metric].std !== null ? +(s.stats[metric].std! * scale).toFixed(2) : 0,
    fill: POLICY_COLOR[s.policy] ?? '#64748b',
  }));
  return (
    <figure>
      <figcaption className="mb-2 text-xs font-semibold text-slate-600">{label}</figcaption>
      <div style={{ height: 200 }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
            <XAxis dataKey="policy" tick={{ fontSize: 11 }} />
            <YAxis tick={{ fontSize: 11 }} unit={percent ? '%' : ''} />
            <Tooltip
              formatter={(v: number, _n, item) => [`${v}${percent ? '%' : ''} ± ${item.payload.std}`, 'Mean ± SD']}
              cursor={{ fill: '#f1f5f9' }}
            />
            <Bar dataKey="mean" radius={[4, 4, 0, 0]} isAnimationActive={false}>
              <ErrorBar dataKey="std" width={6} stroke="#0f172a" />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}
