import type { Marker as LeafletMarker } from 'leaflet';
import { useEffect, useMemo, useRef } from 'react';
import { Marker, Popup, Tooltip } from 'react-leaflet';
import { toLatLng } from '../../lib/geo';
import { RouteMotion, buildRoadMotionPlan, pointOnSegment } from '../../lib/routeMotion';
import { humanize } from '../../lib/format';
import type { Ambulance, Incident, Point, Road, SimulationState } from '../../types/domain';
import { ambulanceIcon } from './mapIcons';

interface Props {
  ambulance: Ambulance;
  simulationId: string;
  tick: number;
  simulationStatus: SimulationState['status'];
  motionMode: 'running' | 'paused' | 'step';
  nodePoints: Map<number, Point>;
  roads: Road[];
  roadKey: string;
  speedScale: number;
  color: string;
  incident?: Incident;
}

export function AnimatedAmbulanceMarker({
  ambulance, simulationId, tick, simulationStatus, motionMode, nodePoints, roads, roadKey,
  speedScale, color, incident,
}: Props) {
  const route = ambulance.route ?? [];
  const currentNode = nodePoints.get(ambulance.current_node_id);
  const reportedPosition = ambulance.position;
  const validReportedPosition = reportedPosition && isOnAuthoritativeRoad(
    reportedPosition, ambulance.current_node_id, route, nodePoints, roads,
  )
    ? reportedPosition : null;
  const authoritative = validReportedPosition ?? currentNode;
  const fallbackPosition = authoritative ?? { x: 0, y: 0 };

  const markerRef = useRef<LeafletMarker | null>(null);
  const animationRef = useRef<number | null>(null);
  const motionRef = useRef<RouteMotion | null>(null);
  const previousRouteRef = useRef<number[]>([]);
  const previousSimulationRef = useRef<string | null>(null);
  const previousTickRef = useRef<number | null>(null);
  const previousTargetRef = useRef<string>('');
  const lastValidPositionRef = useRef(fallbackPosition);
  if (!motionRef.current) motionRef.current = new RouteMotion(fallbackPosition);
  const initialLatLngRef = useRef<[number, number]>(toLatLng(fallbackPosition));
  const icon = useMemo(() => ambulanceIcon(ambulance.id, color), [ambulance.id, color]);
  const routeKey = route.join(',');
  const targetKey = JSON.stringify([
    simulationId, ambulance.current_node_id, ambulance.position?.x ?? null,
    ambulance.position?.y ?? null, routeKey, speedScale, roadKey,
  ]);
  const paused = motionMode === 'paused' || simulationStatus === 'IDLE' || simulationStatus === 'FINISHED';

  useEffect(() => {
    const marker = markerRef.current;
    const motion = motionRef.current;
    if (!marker || !motion) return;
    const now = performance.now();
    const reset = (previousSimulationRef.current !== null
      && previousSimulationRef.current !== simulationId)
      || (previousTickRef.current !== null && tick < previousTickRef.current);

    if (animationRef.current !== null) {
      cancelAnimationFrame(animationRef.current);
      animationRef.current = null;
    }

    if (reset) {
      motion.snap(fallbackPosition);
      marker.setLatLng(toLatLng(fallbackPosition));
      lastValidPositionRef.current = fallbackPosition;
      previousRouteRef.current = [...route];
      previousTargetRef.current = targetKey;
    } else if (previousTargetRef.current !== targetKey) {
      const visual = motion.sample(now) ?? fallbackPosition;
      let plan = buildRoadMotionPlan({
        currentNodeId: ambulance.current_node_id,
        position: validReportedPosition,
        route,
        previousRoute: previousRouteRef.current,
        visualPosition: visual,
        nodes: nodePoints,
        roads,
        speedScale,
      });
      if (!plan) {
        // A route that cannot be joined to the current visual point is an invalid
        // state. Recover at the authoritative graph node, never at a raw coordinate.
        const currentNode = nodePoints.get(ambulance.current_node_id);
        if (currentNode && isWithinCityGrid(currentNode, nodePoints)) {
          motion.snap(currentNode);
          marker.setLatLng(toLatLng(currentNode));
          lastValidPositionRef.current = currentNode;
          plan = buildRoadMotionPlan({
            currentNodeId: ambulance.current_node_id,
            position: validReportedPosition,
            route,
            previousRoute: [],
            visualPosition: currentNode,
            nodes: nodePoints,
            roads,
            speedScale,
          });
        }
      }
      if (plan) {
        motion.retarget(plan.legs, now);
        // Keep the inbound path while Python reports scene/handover snapshots with
        // only a one-node route; it is needed to connect a still-moving marker to
        // the incident before appending the hospital route.
        if (plan.path.length) previousRouteRef.current = plan.path;
      }
      previousTargetRef.current = targetKey;
    }

    previousSimulationRef.current = simulationId;
    previousTickRef.current = tick;

    if (paused) {
      motion.pause(now);
      const position = motion.position;
      if (position) marker.setLatLng(toLatLng(position));
      return;
    }

    motion.resume(now);
    const frame = (time: number) => {
      const point = motion.sample(time);
      if (!point) return;
      if (!isWithinCityGrid(point, nodePoints)) {
        const lastValid = lastValidPositionRef.current;
        motion.snap(lastValid);
        marker.setLatLng(toLatLng(lastValid));
        animationRef.current = null;
        return;
      }
      marker.setLatLng(toLatLng(point));
      lastValidPositionRef.current = point;
      if (motion.moving) animationRef.current = requestAnimationFrame(frame);
      else animationRef.current = null;
    };
    if (motion.moving) animationRef.current = requestAnimationFrame(frame);
    else {
      const position = motion.position;
      if (position) marker.setLatLng(toLatLng(position));
    }

    return () => {
      if (animationRef.current !== null) {
        cancelAnimationFrame(animationRef.current);
        animationRef.current = null;
      }
    };
  }, [
    fallbackPosition.x, fallbackPosition.y, ambulance.current_node_id,
    ambulance.position?.x, ambulance.position?.y, routeKey, targetKey,
    simulationId, tick, simulationStatus, paused, nodePoints, roadKey, speedScale,
  ]);

  if (!authoritative) return null;

  return (
    <Marker
      ref={markerRef}
      position={initialLatLngRef.current}
      icon={icon}
      zIndexOffset={1000}
    >
      <Tooltip direction="top" offset={[0, -10]}>
        Ambulance {ambulance.id} ({ambulance.capability}) Â· {humanize(ambulance.status)}
        {incident && ` Â· incident ${incident.id}`}
      </Tooltip>
      <Popup>
        <strong>Ambulance {ambulance.id}</strong><br />
        Status: {humanize(ambulance.status)}<br />
        {incident ? `Assigned incident: ${incident.id}` : 'No assigned incident'}
      </Popup>
    </Marker>
  );
}

function isWithinCityGrid(point: Point, nodes: Map<number, Point>): boolean {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || nodes.size === 0) return false;
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  nodes.forEach((node) => {
    minX = Math.min(minX, node.x);
    maxX = Math.max(maxX, node.x);
    minY = Math.min(minY, node.y);
    maxY = Math.max(maxY, node.y);
  });
  const tolerance = 1e-5;
  return point.x >= minX - tolerance && point.x <= maxX + tolerance
    && point.y >= minY - tolerance && point.y <= maxY + tolerance;
}

function isOnAuthoritativeRoad(
  point: Point, currentNodeId: number, route: number[], nodes: Map<number, Point>, roads: Road[],
): boolean {
  if (!isWithinCityGrid(point, nodes)) return false;
  if (route.length < 2 || route[0] !== currentNodeId) {
    const node = nodes.get(currentNodeId);
    return Boolean(node && pointOnSegment(point, node, node));
  }
  const from = nodes.get(route[0]);
  const to = nodes.get(route[1]);
  const connected = roads.some((road) => (
    (road.from_node === route[0] && road.to_node === route[1])
    || (road.from_node === route[1] && road.to_node === route[0])
  ));
  return Boolean(from && to && connected && pointOnSegment(point, from, to));
}
