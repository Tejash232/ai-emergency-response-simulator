export interface MotionPoint {
  x: number;
  y: number;
}

export interface MotionLeg {
  to: MotionPoint;
  duration_ms: number;
}

export interface MotionRoad {
  from_node: number;
  to_node: number;
  distance: number;
  speed_limit: number;
  traffic_factor: number;
}

export interface RoadMotionPlan {
  legs: MotionLeg[];
  /** Valid node path retained from the visual position through the new destination. */
  path: number[];
}

export function isMotionPoint(point: MotionPoint): boolean {
  return Number.isFinite(point.x) && Number.isFinite(point.y);
}

/** True only when a point lies on the closed segment between two route nodes. */
export function pointOnSegment(
  point: MotionPoint, from: MotionPoint, to: MotionPoint, tolerance = 1e-5,
): boolean {
  if (![point, from, to].every(isMotionPoint)) return false;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared <= tolerance * tolerance) {
    return Math.hypot(point.x - from.x, point.y - from.y) <= tolerance;
  }
  const projection = ((point.x - from.x) * dx + (point.y - from.y) * dy) / lengthSquared;
  if (projection < -tolerance || projection > 1 + tolerance) return false;
  const closestX = from.x + dx * projection;
  const closestY = from.y + dy * projection;
  return Math.hypot(point.x - closestX, point.y - closestY) <= tolerance;
}

/** Build a road-validated continuation across consecutive authoritative route updates. */
export function buildRoadMotionPlan(args: {
  currentNodeId: number;
  position: MotionPoint | null;
  route: number[];
  previousRoute: number[];
  visualPosition: MotionPoint;
  nodes: Map<number, MotionPoint>;
  roads: MotionRoad[];
  speedScale: number;
}): RoadMotionPlan | null {
  const {
    currentNodeId, position, route, previousRoute, visualPosition, nodes, roads, speedScale,
  } = args;
  if (!isMotionPoint(visualPosition) || !Number.isFinite(speedScale) || speedScale <= 0) return null;
  const currentRouteIndex = previousRoute.lastIndexOf(currentNodeId);
  const currentPoint = nodes.get(currentNodeId);
  const atCurrentNode = Boolean(currentPoint
    && Math.hypot(visualPosition.x - currentPoint.x, visualPosition.y - currentPoint.y) <= 1e-5);
  let routePrefix: number[] | null = null;
  let routeStartIndex = 0;
  if (atCurrentNode) {
    routePrefix = [currentNodeId];
  } else if (currentRouteIndex >= 0) {
    // Find the latest previous-route road segment containing the visual point. This
    // supports skipped snapshots while never projecting onto an unrelated segment.
    let visualSegmentIndex = -1;
    for (let index = 0; index < currentRouteIndex; index += 1) {
      const fromPoint = nodes.get(previousRoute[index]);
      const toPoint = nodes.get(previousRoute[index + 1]);
      if (fromPoint && toPoint && findRoad(roads, previousRoute[index], previousRoute[index + 1])
        && pointOnSegment(visualPosition, fromPoint, toPoint)) {
        visualSegmentIndex = index;
      }
    }
    if (visualSegmentIndex >= 0) {
      routePrefix = previousRoute.slice(visualSegmentIndex, currentRouteIndex + 1);
    } else {
      // A fast visual marker can be ahead of Python's current node when a route is
      // replanned. Return to that authoritative junction on the existing road path,
      // then follow the newly selected route; never jump to the new route's origin.
      let aheadSegmentIndex = -1;
      for (let index = currentRouteIndex; index < previousRoute.length - 1; index += 1) {
        const fromPoint = nodes.get(previousRoute[index]);
        const toPoint = nodes.get(previousRoute[index + 1]);
        if (fromPoint && toPoint && findRoad(roads, previousRoute[index], previousRoute[index + 1])
          && pointOnSegment(visualPosition, fromPoint, toPoint)) {
          const sameCurrentRoad = index === currentRouteIndex
            && route[0] === currentNodeId && route[1] === previousRoute[index + 1];
          if (sameCurrentRoad) continue;
          aheadSegmentIndex = index;
          break;
        }
      }
      if (aheadSegmentIndex >= currentRouteIndex) {
        routePrefix = [previousRoute[aheadSegmentIndex + 1]];
        for (let index = aheadSegmentIndex; index >= currentRouteIndex; index -= 1) {
          routePrefix.push(previousRoute[index]);
        }
      }
    }
  }

  // On first render or after a valid replan, the authoritative position may already
  // lie partway along the new current road. Continue from there without snapping back.
  if (!routePrefix && route[0] === currentNodeId && route.length > 1) {
    // If the visual marker is ahead of the latest Python position, continue on the
    // matching later road in the same authoritative route instead of snapping back.
    let matchingSegment = -1;
    for (let index = 0; index < route.length - 1; index += 1) {
      const fromPoint = nodes.get(route[index]);
      const toPoint = nodes.get(route[index + 1]);
      if (fromPoint && toPoint && findRoad(roads, route[index], route[index + 1])
        && pointOnSegment(visualPosition, fromPoint, toPoint)) {
        matchingSegment = index;
      }
    }
    if (matchingSegment >= 0) {
      routeStartIndex = matchingSegment;
      routePrefix = [route[routeStartIndex]];
    }
  }
  if (!routePrefix) return null;

  const target = position ?? nodes.get(currentNodeId);
  if (!target || !isMotionPoint(target)) return null;

  // Carry the inbound route prefix through the current node, then append the
  // authoritative remaining route. This preserves the path across scene/handover
  // snapshots whose own route is only the current node.
  const path = [...routePrefix];
  if (route.length > 0) {
    if (route[0] !== currentNodeId) return null;
    for (const nodeId of route.slice(routeStartIndex + 1)) {
      const from = path[path.length - 1];
      if (!findRoad(roads, from, nodeId)) return null;
      path.push(nodeId);
    }
  }

  const points: Array<{ point: MotionPoint; fromNode: number; toNode: number }> = [];
  let start = visualPosition;
  if (routePrefix.length > 1) {
    let fromNode = routePrefix[0];
    for (const nodeId of routePrefix.slice(1)) {
      const point = nodes.get(nodeId);
      if (!point || !findRoad(roads, fromNode, nodeId)) return null;
      points.push({ point, fromNode, toNode: nodeId });
      fromNode = nodeId;
      start = point;
    }
  }

  if (route.length > routeStartIndex + 1) {
    const routeFromNode = route[routeStartIndex];
    const routeToNode = route[routeStartIndex + 1];
    const fromPoint = nodes.get(routeFromNode);
    const toPoint = nodes.get(routeToNode);
    if (!fromPoint || !toPoint || !findRoad(roads, routeFromNode, routeToNode)
      || !pointOnSegment(start, fromPoint, toPoint)) return null;
    let targetAdded = false;
    if (position && routeStartIndex === 0) {
      if (!pointOnSegment(target, fromPoint, toPoint)) return null;
      const startProgress = segmentProgress(start, fromPoint, toPoint);
      const targetProgress = segmentProgress(target, fromPoint, toPoint);
      // Fast visual motion can be ahead of Python's latest position on this road.
      // Never reverse to that older sample; continue forward to the next route node.
      if (targetProgress >= startProgress - 1e-5
        && Math.hypot(target.x - start.x, target.y - start.y) > 1e-5) {
        points.push({ point: target, fromNode: routeFromNode, toNode: routeToNode });
        start = target;
        targetAdded = true;
      }
    }
    // If visual progress has already passed Python's sample, keep moving forward
    // along the same valid road to its next node instead of reversing or stalling.
    if (!targetAdded && Math.hypot(toPoint.x - start.x, toPoint.y - start.y) > 1e-5) {
      points.push({ point: toPoint, fromNode: routeFromNode, toNode: routeToNode });
    }
  } else if (Math.hypot(target.x - start.x, target.y - start.y) > 1e-5) {
    return null;
  }

  const legs: MotionLeg[] = [];
  let legStart = visualPosition;
  for (const waypoint of points) {
    const road = findRoad(roads, waypoint.fromNode, waypoint.toNode);
    if (!road || road.speed_limit <= 0 || road.distance <= 0 || road.traffic_factor < 1) return null;
    const legDistance = Math.hypot(waypoint.point.x - legStart.x, waypoint.point.y - legStart.y);
    const roadFrom = nodes.get(waypoint.fromNode)!;
    const roadTo = nodes.get(waypoint.toNode)!;
    const geometricLength = Math.hypot(roadTo.x - roadFrom.x, roadTo.y - roadFrom.y);
    if (geometricLength <= 0 || legDistance > geometricLength + 1e-5) return null;
    const travelMinutes = road.distance / road.speed_limit * 60 * road.traffic_factor;
    const fraction = legDistance / geometricLength;
    legs.push({
      to: { ...waypoint.point },
      duration_ms: Math.max(60, travelMinutes * fraction * 1000 * speedScale),
    });
    legStart = waypoint.point;
  }
  return { legs, path };
}

function segmentProgress(point: MotionPoint, from: MotionPoint, to: MotionPoint): number {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const lengthSquared = dx * dx + dy * dy;
  return lengthSquared === 0
    ? 0
    : ((point.x - from.x) * dx + (point.y - from.y) * dy) / lengthSquared;
}

/** Compatibility helper for callers that only need legs. */
export function buildRoadMotionLegs(args: Parameters<typeof buildRoadMotionPlan>[0]): MotionLeg[] {
  return buildRoadMotionPlan(args)?.legs ?? [];
}

function findRoad(roads: MotionRoad[], from: number, to: number): MotionRoad | undefined {
  return roads.find((road) => road.from_node === from && road.to_node === to)
    ?? roads.find((road) => road.from_node === to && road.to_node === from);
}

/** Small per-ambulance interpolator, driven by requestAnimationFrame in the map layer. */
export class RouteMotion {
  private point: MotionPoint | null;
  private legs: MotionLeg[] = [];
  private legIndex = 0;
  private legFrom: MotionPoint | null = null;
  private legStartedAt = 0;
  private paused = false;

  constructor(initial: MotionPoint) {
    this.point = { ...initial };
  }

  get position(): MotionPoint | null {
    return this.point ? { ...this.point } : null;
  }

  get moving(): boolean {
    return !this.paused && this.legIndex < this.legs.length;
  }

  snap(point: MotionPoint): void {
    this.point = { ...point };
    this.legs = [];
    this.legIndex = 0;
    this.legFrom = null;
    this.paused = false;
  }

  retarget(legs: MotionLeg[], now: number): void {
    if (!this.paused) this.sample(now);
    this.legs = legs.filter((leg) => leg.duration_ms > 0);
    this.legIndex = 0;
    this.legFrom = this.point ? { ...this.point } : null;
    this.legStartedAt = now;
  }

  sample(now: number): MotionPoint | null {
    if (!this.point || this.paused) return this.position;
    while (this.legIndex < this.legs.length) {
      const leg = this.legs[this.legIndex];
      const from = this.legFrom ?? this.point;
      const progress = Math.max(0, Math.min(1, (now - this.legStartedAt) / leg.duration_ms));
      if (progress >= 1) {
        this.point = { ...leg.to };
        this.legIndex += 1;
        this.legFrom = this.point;
        this.legStartedAt += leg.duration_ms;
        continue;
      }
      this.point = interpolateOnLeg(from, leg.to, progress);
      return this.position;
    }
    return this.position;
  }

  pause(now: number): void {
    if (this.paused) return;
    this.sample(now);
    const leg = this.legs[this.legIndex];
    if (leg && this.legFrom) {
      const elapsed = Math.max(0, now - this.legStartedAt);
      const progress = Math.max(0, Math.min(1, elapsed / leg.duration_ms));
      this.legs[this.legIndex] = {
        ...leg,
        duration_ms: Math.max(1, leg.duration_ms * (1 - progress)),
      };
      this.legFrom = this.point ? { ...this.point } : null;
    }
    this.paused = true;
  }

  resume(now: number): void {
    if (!this.paused) return;
    this.paused = false;
    this.legFrom = this.point ? { ...this.point } : null;
    this.legStartedAt = now;
  }
}

export function interpolateOnLeg(from: MotionPoint, to: MotionPoint, progress: number): MotionPoint {
  const t = Math.max(0, Math.min(1, progress));
  return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
}
