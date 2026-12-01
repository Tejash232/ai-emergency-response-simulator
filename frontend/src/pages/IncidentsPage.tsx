import { useState } from 'react';
import { Card } from '../components/common/ui';
import { CityMap } from '../components/map/CityMap';
import { IncidentForm } from '../components/panels/IncidentForm';
import { IncidentTable } from '../components/panels/IncidentTable';

/** Create incidents, set severity, inspect status and waiting time. */
export function IncidentsPage() {
  const [picked, setPicked] = useState<number | null>(null);
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Incident manager</h1>
      <div className="grid gap-4 xl:grid-cols-[1fr_380px]">
        <Card title="Create incident">
          <IncidentForm pickedNodeId={picked} />
        </Card>
        <Card title="Pick a location">
          <CityMap height={260} onNodeClick={setPicked} pickedNodeId={picked} />
        </Card>
      </div>
      <Card title="Incidents">
        <IncidentTable defaultFilter="all" />
      </Card>
    </div>
  );
}
