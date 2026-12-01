import { Card } from '../components/common/ui';
import { CityMap } from '../components/map/CityMap';
import { DecisionInspector } from '../components/panels/DecisionInspector';

/** Why an ambulance and hospital were selected, including alternatives. */
export function DecisionsPage() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">AI decision inspector</h1>
        <p className="text-sm text-slate-500">
          Each decision lists every candidate ambulance with its estimated response time and the reason it was chosen or
          rejected.
        </p>
      </div>
      <div className="grid gap-4 2xl:grid-cols-[1fr_520px]">
        <Card title="Decisions">
          <DecisionInspector />
        </Card>
        <Card title="Route of selected incident">
          <CityMap height={460} />
        </Card>
      </div>
    </div>
  );
}
