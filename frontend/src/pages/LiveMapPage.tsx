import { useState } from 'react';
import { Card } from '../components/common/ui';
import { CityMap } from '../components/map/CityMap';
import { DecisionInspector } from '../components/panels/DecisionInspector';
import { IncidentForm } from '../components/panels/IncidentForm';

/** Roads, traffic, closures, incidents, ambulance positions and selected routes. */
export function LiveMapPage() {
  const [picked, setPicked] = useState<number | null>(null);
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Live city map</h1>
        <p className="text-sm text-slate-500">
          Click a road to close it or change its traffic. Click an intersection to place an incident. Click an incident
          to see its route and decision.
        </p>
      </div>
      <div className="grid gap-4 xl:grid-cols-[1fr_420px]">
        <Card>
          <CityMap height="min(70vh, 680px)" editableRoads onNodeClick={setPicked} pickedNodeId={picked} />
        </Card>
        <div className="space-y-4">
          <Card title="New incident">
            <IncidentForm pickedNodeId={picked} onCreated={() => setPicked(null)} />
          </Card>
          <Card title="Selected decision">
            <DecisionInspector />
          </Card>
        </div>
      </div>
    </div>
  );
}
