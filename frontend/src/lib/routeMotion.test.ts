import { describe, expect, it } from 'vitest';
import { buildRoadMotionLegs, buildRoadMotionPlan, RouteMotion } from './routeMotion';

describe('RouteMotion', () => {
  it('follows authoritative route nodes when updates advance to the next road', () => {
    const nodes = new Map([[0, { x: 0, y: 0 }], [1, { x: 1, y: 0 }], [2, { x: 1, y: 1 }]]);
    const roads = [
      { from_node: 0, to_node: 1, distance: 1, speed_limit: 60, traffic_factor: 1 },
      { from_node: 1, to_node: 2, distance: 1, speed_limit: 60, traffic_factor: 1 },
    ];
    const legs = buildRoadMotionLegs({
      currentNodeId: 1,
      position: { x: 1, y: 0.5 },
      route: [1, 2],
      previousRoute: [0, 1, 2],
      visualPosition: { x: 0.5, y: 0 },
      nodes,
      roads,
      speedScale: 1,
    });
    const motion = new RouteMotion({ x: 0.5, y: 0 });
    motion.retarget(legs, 0);
    expect(motion.sample(500)).toEqual({ x: 1, y: 0 });
    expect(motion.sample(750)).toEqual({ x: 1, y: 0.25 });
  });

  it('rejects visual or authoritative coordinates outside the road route', () => {
    const nodes = new Map([[0, { x: 0, y: 0 }], [1, { x: 1, y: 0 }], [2, { x: 1, y: 1 }]]);
    const roads = [
      { from_node: 0, to_node: 1, distance: 1, speed_limit: 60, traffic_factor: 1 },
      { from_node: 1, to_node: 2, distance: 1, speed_limit: 60, traffic_factor: 1 },
    ];
    expect(buildRoadMotionLegs({
      currentNodeId: 1, position: { x: 1, y: 0.5 }, route: [1, 2], previousRoute: [0, 1, 2],
      visualPosition: { x: 2, y: 0 }, nodes, roads, speedScale: 1,
    })).toEqual([]);
    expect(buildRoadMotionLegs({
      currentNodeId: 1, position: { x: 1, y: 2 }, route: [1, 2], previousRoute: [0, 1, 2],
      visualPosition: { x: 0.5, y: 0 }, nodes, roads, speedScale: 1,
    })).toEqual([]);
  });

  it('lands exactly on the final destination without extrapolating past it', () => {
    const nodes = new Map([[0, { x: 0, y: 0 }], [1, { x: 1, y: 0 }]]);
    const roads = [{ from_node: 0, to_node: 1, distance: 1, speed_limit: 60, traffic_factor: 1 }];
    const legs = buildRoadMotionLegs({
      currentNodeId: 0, position: { x: 1, y: 0 }, route: [0, 1], previousRoute: [],
      visualPosition: { x: 0, y: 0 }, nodes, roads, speedScale: 1,
    });
    const motion = new RouteMotion({ x: 0, y: 0 });
    motion.retarget(legs, 0);
    expect(motion.sample(10_000)).toEqual({ x: 1, y: 0 });
    expect(motion.moving).toBe(false);
  });

  it('continues from an authoritative position already on the current road', () => {
    const nodes = new Map([[0, { x: 0, y: 0 }], [1, { x: 1, y: 0 }]]);
    const roads = [{ from_node: 0, to_node: 1, distance: 1, speed_limit: 60, traffic_factor: 1 }];
    const legs = buildRoadMotionLegs({
      currentNodeId: 0, position: { x: 0.75, y: 0 }, route: [0, 1], previousRoute: [],
      visualPosition: { x: 0.5, y: 0 }, nodes, roads, speedScale: 1,
    });
    const motion = new RouteMotion({ x: 0.5, y: 0 });
    motion.retarget(legs, 0);
    expect(motion.sample(250)).toEqual({ x: 0.75, y: 0 });
  });

  it('carries the incident approach path into the hospital route without teleporting', () => {
    const nodes = new Map([
      [0, { x: 0, y: 0 }], [1, { x: 1, y: 0 }],
      [2, { x: 1, y: 1 }], [3, { x: 2, y: 1 }],
    ]);
    const roads = [
      { from_node: 0, to_node: 1, distance: 1, speed_limit: 60, traffic_factor: 1 },
      { from_node: 1, to_node: 2, distance: 1, speed_limit: 60, traffic_factor: 1 },
      { from_node: 2, to_node: 3, distance: 1, speed_limit: 60, traffic_factor: 1 },
    ];
    const motion = new RouteMotion({ x: 0.5, y: 0 });
    const scenePlan = buildRoadMotionPlan({
      currentNodeId: 1, position: null, route: [1], previousRoute: [0, 1],
      visualPosition: { x: 0.5, y: 0 }, nodes, roads, speedScale: 1,
    })!;
    motion.retarget(scenePlan.legs, 0);
    const stillApproaching = motion.sample(200)!;
    expect(stillApproaching.x).toBeGreaterThan(0.5);
    expect(stillApproaching.x).toBeLessThan(1);

    const hospitalPlan = buildRoadMotionPlan({
      currentNodeId: 1, position: { x: 1, y: 0.2 }, route: [1, 2, 3],
      previousRoute: scenePlan.path, visualPosition: stillApproaching, nodes, roads, speedScale: 1,
    })!;
    expect(hospitalPlan.path).toEqual([0, 1, 2, 3]);
    motion.retarget(hospitalPlan.legs, 200);
    const onIncidentApproach = motion.sample(300)!;
    expect(onIncidentApproach.x).toBeGreaterThan(stillApproaching.x);
    expect(onIncidentApproach.x).toBeLessThanOrEqual(1);
    expect(onIncidentApproach.y).toBe(0);
    const onHospitalRoad = motion.sample(800)!;
    expect(onHospitalRoad.x).toBe(1);
    expect(onHospitalRoad.y).toBe(0.2);
    const nextHospitalSnapshot = buildRoadMotionPlan({
      currentNodeId: 1, position: { x: 1, y: 0.6 }, route: [1, 2, 3],
      previousRoute: hospitalPlan.path, visualPosition: onHospitalRoad, nodes, roads, speedScale: 1,
    })!;
    motion.retarget(nextHospitalSnapshot.legs, 800);
    const furtherAlongHospitalRoad = motion.sample(900)!;
    expect(furtherAlongHospitalRoad.x).toBe(1);
    expect(furtherAlongHospitalRoad.y).toBeCloseTo(0.3);
    expect(motion.sample(1_000)!.y).toBeCloseTo(0.4);
  });

  it('retargets quickly arriving positions from the current visual point without dropping the route', () => {
    const nodes = new Map([[0, { x: 0, y: 0 }], [1, { x: 1, y: 0 }], [2, { x: 2, y: 0 }]]);
    const roads = [
      { from_node: 0, to_node: 1, distance: 1, speed_limit: 60, traffic_factor: 1 },
      { from_node: 1, to_node: 2, distance: 1, speed_limit: 60, traffic_factor: 1 },
    ];
    const motion = new RouteMotion({ x: 0, y: 0 });
    let path = [0, 1, 2];
    let lastX = 0;
    for (const [time, x] of [[0, 0.2], [100, 0.4], [200, 0.6], [300, 0.8]] as const) {
      const visual = motion.sample(time)!;
      const plan = buildRoadMotionPlan({
        currentNodeId: 0, position: { x, y: 0 }, route: [0, 1, 2], previousRoute: path,
        visualPosition: visual, nodes, roads, speedScale: 1,
      })!;
      path = plan.path;
      motion.retarget(plan.legs, time);
      const current = motion.sample(time + 50)!;
      expect(current.y).toBe(0);
      expect(current.x).toBeGreaterThanOrEqual(lastX - 1e-6);
      expect(current.x).toBeLessThanOrEqual(1);
      lastX = current.x;
    }
    expect(path).toEqual([0, 1, 2]);
  });

  it('does not reverse or stop when a delayed same-route position trails the visual marker', () => {
    const nodes = new Map([[0, { x: 0, y: 0 }], [1, { x: 1, y: 0 }]]);
    const roads = [{ from_node: 0, to_node: 1, distance: 1, speed_limit: 60, traffic_factor: 1 }];
    const plan = buildRoadMotionPlan({
      currentNodeId: 0, position: { x: 0.2, y: 0 }, route: [0, 1], previousRoute: [0, 1],
      visualPosition: { x: 0.4, y: 0 }, nodes, roads, speedScale: 1,
    })!;
    const motion = new RouteMotion({ x: 0.4, y: 0 });
    motion.retarget(plan.legs, 0);
    expect(motion.sample(300)!.x).toBeGreaterThan(0.4);
    expect(plan.path).toEqual([0, 1]);
  });

  it('joins a replanned route through a valid old-road segment when visual progress is ahead', () => {
    const nodes = new Map([
      [0, { x: 0, y: 0 }], [1, { x: 1, y: 0 }], [2, { x: 2, y: 0 }],
      [3, { x: 1, y: 1 }], [4, { x: 2, y: 1 }],
    ]);
    const roads = [
      { from_node: 0, to_node: 1, distance: 1, speed_limit: 60, traffic_factor: 1 },
      { from_node: 1, to_node: 2, distance: 1, speed_limit: 60, traffic_factor: 1 },
      { from_node: 1, to_node: 3, distance: 1, speed_limit: 60, traffic_factor: 1 },
      { from_node: 3, to_node: 4, distance: 1, speed_limit: 60, traffic_factor: 1 },
    ];
    const plan = buildRoadMotionPlan({
      currentNodeId: 1, position: { x: 1, y: 0.2 }, route: [1, 3, 4],
      previousRoute: [0, 1, 2], visualPosition: { x: 1.5, y: 0 }, nodes, roads, speedScale: 1,
    })!;
    expect(plan.path).toEqual([2, 1, 3, 4]);
    const motion = new RouteMotion({ x: 1.5, y: 0 });
    motion.retarget(plan.legs, 0);
    expect(motion.sample(250)).toEqual({ x: 1.25, y: 0 });
    expect(motion.sample(550)).toEqual({ x: 1, y: 0.05 });
  });

  it('pauses and resumes along the hospital route without leaving the road', () => {
    const motion = new RouteMotion({ x: 1, y: 0 });
    motion.retarget([
      { to: { x: 1, y: 1 }, duration_ms: 1000 },
      { to: { x: 2, y: 1 }, duration_ms: 1000 },
    ], 0);
    motion.pause(400);
    const pausedAt = motion.position!;
    expect(pausedAt).toEqual({ x: 1, y: 0.4 });
    expect(motion.sample(900)).toEqual(pausedAt);
    motion.resume(900);
    expect(motion.sample(1200)).toEqual({ x: 1, y: 0.7 });
    expect(motion.sample(1800)).toEqual({ x: 1.3, y: 1 });
  });

  it('interpolates smoothly along each road leg', () => {
    const motion = new RouteMotion({ x: 0, y: 0 });
    motion.retarget([
      { to: { x: 10, y: 0 }, duration_ms: 1000 },
      { to: { x: 10, y: 10 }, duration_ms: 1000 },
    ], 0);

    expect(motion.sample(500)).toEqual({ x: 5, y: 0 });
    expect(motion.sample(1250)).toEqual({ x: 10, y: 2.5 });
    expect(motion.sample(2000)).toEqual({ x: 10, y: 10 });
  });

  it('holds the current visual position while paused and resumes with remaining travel', () => {
    const motion = new RouteMotion({ x: 0, y: 0 });
    motion.retarget([{ to: { x: 10, y: 0 }, duration_ms: 1000 }], 0);
    motion.pause(400);
    expect(motion.position).toEqual({ x: 4, y: 0 });
    expect(motion.sample(900)).toEqual({ x: 4, y: 0 });
    motion.resume(900);
    expect(motion.sample(1200)).toEqual({ x: 7, y: 0 });
    expect(motion.sample(1500)).toEqual({ x: 10, y: 0 });
  });

  it('retargets from the current position along a replanned road without jumping', () => {
    const motion = new RouteMotion({ x: 0, y: 0 });
    motion.retarget([{ to: { x: 10, y: 0 }, duration_ms: 1000 }], 0);
    const beforeReplan = motion.sample(400)!;
    motion.retarget([
      { to: { x: 10, y: 0 }, duration_ms: 300 },
      { to: { x: 10, y: 10 }, duration_ms: 1000 },
    ], 400);
    expect(motion.position).toEqual(beforeReplan);
    expect(motion.sample(401)!.x).toBeGreaterThanOrEqual(beforeReplan.x);
    expect(motion.sample(850)).toEqual({ x: 10, y: 1.5 });
  });

  it('keeps simultaneous ambulance motions independent', () => {
    const eastbound = new RouteMotion({ x: 0, y: 0 });
    const southbound = new RouteMotion({ x: 4, y: 4 });
    eastbound.retarget([{ to: { x: 8, y: 0 }, duration_ms: 800 }], 0);
    southbound.retarget([{ to: { x: 4, y: 8 }, duration_ms: 800 }], 0);
    expect(eastbound.sample(400)).toEqual({ x: 4, y: 0 });
    expect(southbound.sample(400)).toEqual({ x: 4, y: 6 });
    eastbound.snap({ x: 0, y: 0 });
    expect(southbound.sample(800)).toEqual({ x: 4, y: 8 });
  });
});
