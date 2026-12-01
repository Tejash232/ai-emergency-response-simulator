import L from 'leaflet';
import { useEffect, useMemo, useState } from 'react';
import {
  CircleMarker,
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
  Tooltip,
  useMap,
} from 'react-leaflet';
import { useEntityMaps, useSimulation } from '../../hooks/useSimulation';
import { toLatLng } from '../../lib/geo';
import { ACTIVE_INCIDENT, AMBULANCE_COLOR, humanize, SEVERITY_COLOR } from '../../lib/format';
import type { Road } from '../../types/domain';
import { hospitalIcon, incidentIcon } from './mapIcons';
import { AnimatedAmbulanceMarker } from './AnimatedAmbulanceMarker';

interface Props {
  height?: number | string;
  /** When set, clicking an intersection reports its id (e.g. to place an incident). */
  onNodeClick?: (nodeId: number) => void;
  pickedNodeId?: number | null;
  /** Allow closing / opening roads and changing traffic from road popups. */
  editableRoads?: boolean;
}

function trafficColor(road: Road) {
  if (road.is_blocked) return '#dc2626';
  if (road.traffic_factor >= 3) return '#b91c1c';
  if (road.traffic_factor >= 2) return '#f97316';
  if (road.traffic_factor > 1) return '#eab308';
  return '#64748b';
}

/** Group the two directed roads of a street so it is drawn once. */
function streets(roads: Road[]) {
  const byKey = new Map<string, Road[]>();
  for (const r of roads) {
    const key = [Math.min(r.from_node, r.to_node), Math.max(r.from_node, r.to_node)].join('-');
    (byKey.get(key) ?? byKey.set(key, []).get(key)!).push(r);
  }
  return [...byKey.entries()].map(([key, rs]) => {
    // Show the worse direction so closures and jams are never hidden.
    const worst = [...rs].sort(
      (a, b) => Number(b.is_blocked) - Number(a.is_blocked) || b.traffic_factor - a.traffic_factor,
    )[0];
    return { key, roads: rs, worst };
  });
}

function FitBounds({ bounds }: { bounds: L.LatLngBoundsExpression }) {
  const map = useMap();
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (done) return;
    map.fitBounds(bounds, { padding: [30, 30] });
    setDone(true);
  }, [map, bounds, done]);
  return null;
}

export function CityMap({ height = 520, onNodeClick, pickedNodeId, editableRoads = false }: Props) {
  const { state, updateRoad, selectedIncidentId, selectIncident, motionMode } = useSimulation();
  const maps = useEntityMaps();
  const [showTiles, setShowTiles] = useState(true);

  const nodeKey = state?.city.nodes.map((node) => `${node.id}:${node.x}:${node.y}`).join('|') ?? '';
  const roadKey = state?.city.roads.map((road) => [
    road.id, road.from_node, road.to_node, road.distance, road.speed_limit,
    road.traffic_factor, Number(road.is_blocked),
  ].join(':')).join('|') ?? '';
  const nodePos = useMemo(
    () => new Map(state?.city.nodes.map((n) => [n.id, toLatLng(n)]) ?? []),
    [nodeKey],
  );
  const nodePoints = useMemo(
    () => new Map(state?.city.nodes.map((n) => [n.id, { x: n.x, y: n.y }]) ?? []),
    [nodeKey],
  );
  const [movementSpeed, setMovementSpeed] = useState<'Slow' | 'Normal' | 'Fast'>('Slow');
  const speedScale = movementSpeed === 'Slow' ? 1.5 : movementSpeed === 'Normal' ? 1 : 0.55;
  const bounds = useMemo(() => {
    const pts = [...nodePos.values()];
    return pts.length ? L.latLngBounds(pts) : null;
  }, [nodePos]);

  if (!state || !bounds) {
    return <div style={{ height }} className="grid place-items-center rounded-lg bg-slate-100 text-sm text-slate-500">Loading mapâ€¦</div>;
  }

  const selectedDecision = selectedIncidentId !== null
    ? state.decisions.find((d) => d.incident_id === selectedIncidentId)
    : undefined;

  return (
    <div className="relative">
      <MapContainer
        bounds={bounds}
        style={{ height, width: '100%' }}
        className="rounded-lg"
        scrollWheelZoom
        attributionControl
      >
        <FitBounds bounds={bounds} />
        {showTiles && (
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            opacity={0.45}
          />
        )}

        {streets(state.city.roads).map(({ key, roads, worst }) => {
          const a = nodePos.get(worst.from_node);
          const b = nodePos.get(worst.to_node);
          if (!a || !b) return null;
          return (
            <Polyline
              key={key}
              positions={[a, b]}
              pathOptions={{
                color: trafficColor(worst),
                weight: worst.is_blocked ? 5 : 4 + Math.min(3, worst.traffic_factor - 1) * 1.5,
                dashArray: worst.is_blocked ? '6 6' : undefined,
                opacity: 0.9,
              }}
            >
              <Popup>
                <div className="space-y-2 text-xs">
                  {roads.map((r) => (
                    <div key={r.id}>
                      <div className="font-semibold">
                        Road {r.id}: {r.from_node} â†’ {r.to_node}
                      </div>
                      <div>
                        {r.distance.toFixed(1)} km Â· {r.speed_limit} km/h Â· traffic Ã—{r.traffic_factor}
                        {r.is_blocked && <span className="font-semibold text-red-700"> Â· CLOSED</span>}
                      </div>
                      {editableRoads && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          <button
                            className="rounded border px-1.5 py-0.5 hover:bg-slate-50"
                            onClick={() => updateRoad(r.id, { is_blocked: !r.is_blocked })}
                          >
                            {r.is_blocked ? 'Reopen' : 'Close road'}
                          </button>
                          {[1, 1.5, 2, 3].map((f) => (
                            <button
                              key={f}
                              className={`rounded border px-1.5 py-0.5 hover:bg-slate-50 ${r.traffic_factor === f ? 'bg-slate-200' : ''}`}
                              onClick={() => updateRoad(r.id, { traffic_factor: f })}
                            >
                              Ã—{f}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </Popup>
            </Polyline>
          );
        })}

        {selectedDecision?.route && selectedDecision.route.path.length > 1 && (
          <Polyline
            positions={selectedDecision.route.path.map((id) => nodePos.get(id)!).filter(Boolean)}
            pathOptions={{ color: '#2563eb', weight: 7, opacity: 0.55 }}
          />
        )}

        {state.ambulances
          .filter((a) => a.route && a.route.length > 1)
          .map((a) => (
            <Polyline
              key={`route-${a.id}`}
              positions={[
                a.position ? toLatLng(a.position) : nodePos.get(a.current_node_id)!,
                ...a.route!.slice(1).map((id) => nodePos.get(id)!),
              ]}
              pathOptions={{ color: AMBULANCE_COLOR[a.status], weight: 2, dashArray: '4 4' }}
            />
          ))}

        {state.city.nodes.map((n) => (
          <CircleMarker
            key={`n-${n.id}`}
            center={nodePos.get(n.id)!}
            radius={pickedNodeId === n.id ? 8 : 4}
            pathOptions={{
              color: pickedNodeId === n.id ? '#dc2626' : '#334155',
              fillColor: pickedNodeId === n.id ? '#fecaca' : '#fff',
              fillOpacity: 1,
              weight: 2,
            }}
            eventHandlers={onNodeClick ? { click: () => onNodeClick(n.id) } : undefined}
          >
            <Tooltip direction="top">Node {n.id} {n.label}</Tooltip>
          </CircleMarker>
        ))}

        {state.hospitals.map((h) => {
          const full = h.occupied_capacity >= h.total_capacity;
          return (
            <Marker key={`h-${h.id}`} position={nodePos.get(h.node_id)!} icon={hospitalIcon(full)}>
              <Tooltip direction="top" offset={[0, -10]}>
                {h.name}: {h.occupied_capacity}/{h.total_capacity} beds Â· {h.supported_categories.join(', ')}
              </Tooltip>
              <Popup>
                <strong>{h.name}</strong><br />
                Beds: {h.occupied_capacity}/{h.total_capacity}<br />
                Capabilities: {h.supported_categories.join(', ')}
              </Popup>
            </Marker>
          );
        })}

        {state.incidents
          .filter((i) => ACTIVE_INCIDENT.has(i.status))
          .map((i) => {
            const p = nodePos.get(i.node_id)!;
            const selected = selectedIncidentId === i.id;
            return (
              <Marker
                key={`i-${i.id}`}
                position={[p[0] + 0.0012, p[1] + 0.0012]}
                icon={incidentIcon(i.severity, selected)}
                eventHandlers={{ click: () => selectIncident(i.id) }}
              >
                <Tooltip direction="top">
                  Incident {i.id} Â· {i.severity} Â· {humanize(i.status)}
                  {i.assigned_ambulance_id !== null && ` Â· A${i.assigned_ambulance_id}`}
                </Tooltip>
                <Popup>
                  <strong>Incident {i.id}</strong><br />
                  Severity: {i.severity}<br />
                  Status: {humanize(i.status)}
                  {i.assigned_ambulance_id !== null && <><br />Ambulance: {i.assigned_ambulance_id}</>}
                </Popup>
              </Marker>
            );
          })}

        {state.ambulances.map((a) => (
          <AnimatedAmbulanceMarker
            key={`a-${a.id}`}
            ambulance={a}
            simulationId={state.id}
            tick={state.tick}
            simulationStatus={state.status}
            motionMode={motionMode}
            nodePoints={nodePoints}
            roads={state.city.roads}
            roadKey={roadKey}
            speedScale={speedScale}
            color={AMBULANCE_COLOR[a.status]}
            incident={a.assigned_incident_id !== null ? maps.incidents.get(a.assigned_incident_id) : undefined}
          />
        ))}
      </MapContainer>

      <div className="pointer-events-none absolute bottom-2 left-2 z-[500] flex flex-col gap-2">
        <MapLegend />
      </div>
      <label className="absolute right-2 top-2 z-[500] flex items-center gap-1.5 rounded-md bg-white/90 px-2 py-1 text-xs shadow">
        <input type="checkbox" checked={showTiles} onChange={(e) => setShowTiles(e.target.checked)} />
        Basemap
      </label>
      <label className="absolute right-2 top-11 z-[500] flex items-center gap-1.5 rounded-md bg-white/90 px-2 py-1 text-xs shadow">
        Ambulance speed
        <select
          aria-label="Ambulance movement speed"
          title="Visual animation speed only; simulation routes and decisions are unchanged"
          className="rounded border-slate-300 py-0.5 text-xs"
          value={movementSpeed}
          onChange={(event) => setMovementSpeed(event.target.value as typeof movementSpeed)}
        >
          <option>Slow</option>
          <option>Normal</option>
          <option>Fast</option>
        </select>
      </label>
    </div>
  );
}

function MapLegend() {
  const row = (color: string, label: string, shape: 'dot' | 'line' | 'dash' = 'dot') => (
    <div className="flex items-center gap-1.5">
      {shape === 'dot' ? (
        <span className="h-2.5 w-2.5 rounded-full" style={{ background: color }} />
      ) : (
        <span className="h-0 w-4 border-t-[3px]" style={{ borderColor: color, borderStyle: shape === 'dash' ? 'dashed' : 'solid' }} />
      )}
      {label}
    </div>
  );
  return (
    <div className="pointer-events-auto grid grid-cols-2 gap-x-3 gap-y-0.5 rounded-md bg-white/90 p-2 text-[11px] text-slate-700 shadow">
      {row(SEVERITY_COLOR.CRITICAL, 'Critical')}
      {symbolRow('/icons/ambulance.svg', 'Ambulance')}
      {symbolRow('/icons/hospital.svg', 'Hospital')}
      {symbolRow('/icons/incident.svg', 'Incident')}
      {row('#64748b', 'Free flow', 'line')}
      {row(SEVERITY_COLOR.HIGH, 'High')}
      {row('#f97316', 'Heavy traffic', 'line')}
      {row(SEVERITY_COLOR.MEDIUM, 'Medium')}
      {row('#dc2626', 'Closed', 'dash')}
      {row(SEVERITY_COLOR.LOW, 'Low')}
      {row('#2563eb', 'Selected route', 'line')}
    </div>
  );
}

function symbolRow(src: string, label: string) {
  return (
    <div className="flex items-center gap-1.5">
      <img src={src} alt="" className="h-4 w-4 object-contain" />
      {label}
    </div>
  );
}
