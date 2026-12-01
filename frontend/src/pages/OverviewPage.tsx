import { Link } from 'react-router-dom';
import { LoadOverTimeChart, ResponseBySeverityChart } from '../components/charts/LiveCharts';
import { Card, StatCard } from '../components/common/ui';
import { CityMap } from '../components/map/CityMap';
import { EventLog } from '../components/panels/EventLog';
import { HospitalTable } from '../components/panels/HospitalTable';
import { IncidentTable } from '../components/panels/IncidentTable';
import { MetricsSummary } from '../components/panels/MetricsSummary';
import { useMetrics, useSimulation } from '../hooks/useSimulation';
import { ACTIVE_INCIDENT, POLICY_LABEL } from '../lib/format';

/** Active incidents, available ambulances, hospital occupancy and key metrics. */
export function OverviewPage() {
  const { state } = useSimulation();
  const { metrics } = useMetrics();
  const active = state?.incidents.filter((i) => ACTIVE_INCIDENT.has(i.status)).length ?? 0;
  const pending = state?.incidents.filter((i) => i.status === 'PENDING').length ?? 0;
  const available = state?.ambulances.filter((a) => a.status === 'AVAILABLE').length ?? 0;
  const fleet = state?.ambulances.length ?? 0;
  const beds = state?.hospitals.reduce((a, h) => a + h.total_capacity, 0) ?? 0;
  const used = state?.hospitals.reduce((a, h) => a + h.occupied_capacity, 0) ?? 0;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Overview</h1>
        <p className="text-sm text-slate-500">
          Scenario {state?.config.scenario_id ?? '—'} · {state ? POLICY_LABEL[state.config.policy] : '—'} · seed{' '}
          {state?.config.seed ?? '—'}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="Active incidents"
          value={active}
          hint={`${pending} waiting for an ambulance`}
          tone={pending > 0 ? 'warn' : 'default'}
        />
        <StatCard
          label="Available ambulances"
          value={`${available}/${fleet}`}
          tone={available === 0 && fleet > 0 ? 'bad' : 'good'}
        />
        <StatCard label="Hospital beds used" value={`${used}/${beds}`} tone={beds && used >= beds ? 'bad' : 'default'} />
        <StatCard label="Resolved" value={metrics?.resolved ?? 0} hint={`${metrics?.incidents_total ?? 0} incidents so far`} />
      </div>

      <MetricsSummary metrics={metrics} />

      <div className="grid gap-4 xl:grid-cols-3">
        <Card
          title="Live city map"
          className="xl:col-span-2"
          actions={
            <Link to="/map" className="text-xs font-medium text-red-700 hover:underline">
              Open full map →
            </Link>
          }
        >
          <CityMap height={420} />
        </Card>
        <Card title="Hospitals">
          <HospitalTable compact />
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Load over time">
          <LoadOverTimeChart />
        </Card>
        <Card title="Mean response by severity">
          <ResponseBySeverityChart metrics={metrics} />
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card
          title="Incident queue"
          className="xl:col-span-2"
          actions={
            <Link to="/incidents" className="text-xs font-medium text-red-700 hover:underline">
              Manage →
            </Link>
          }
        >
          <IncidentTable limit={8} />
        </Card>
        <Card title="Event log">
          <EventLog />
        </Card>
      </div>
    </div>
  );
}
