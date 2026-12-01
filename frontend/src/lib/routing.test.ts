import { describe, expect, it } from 'vitest';
import { buildGridCity } from '../mock/city';
import { astar, buildGraph, roadTimeMin } from './routing';

describe('astar', () => {
  it('returns a zero-cost route when start equals goal', () => {
    const g = buildGraph(buildGridCity());
    expect(astar(g, 7, 7)).toEqual({ path: [7], steps: [], total_time_min: 0, total_distance: 0 });
  });

  it('finds a shortest-time route across the grid', () => {
    const city = buildGridCity();
    const r = astar(buildGraph(city), 0, 24)!;
    expect(r.path[0]).toBe(0);
    expect(r.path[r.path.length - 1]).toBe(24);
    expect(r.total_distance).toBeCloseTo(8);
    // 8 blocks; the fastest route uses the 70 km/h arterials where it can.
    expect(r.total_time_min).toBeLessThan((8 / 50) * 60);
    expect(r.steps.reduce((a, s) => a + s.time_min, 0)).toBeCloseTo(r.total_time_min);
  });

  it('routes around a closed road', () => {
    const city = buildGridCity();
    const before = astar(buildGraph(city), 0, 1)!;
    expect(before.path).toEqual([0, 1]);
    city.roads.filter((r) => r.from_node === 0 && r.to_node === 1).forEach((r) => (r.is_blocked = true));
    const after = astar(buildGraph(city), 0, 1)!;
    expect(after.path).not.toEqual([0, 1]);
    expect(after.total_time_min).toBeGreaterThan(before.total_time_min);
  });

  it('returns null when the goal is unreachable', () => {
    const city = buildGridCity();
    // Cut every road into node 0.
    city.roads.filter((r) => r.to_node === 0).forEach((r) => (r.is_blocked = true));
    expect(astar(buildGraph(city), 12, 0)).toBeNull();
  });

  it('returns null for unknown nodes', () => {
    expect(astar(buildGraph(buildGridCity()), 0, 999)).toBeNull();
  });

  it('scales edge time with traffic and treats blocked roads as infinite', () => {
    const road = { id: 0, from_node: 0, to_node: 1, distance: 1, speed_limit: 60, traffic_factor: 2, is_blocked: false };
    expect(roadTimeMin(road)).toBeCloseTo(2);
    expect(roadTimeMin({ ...road, is_blocked: true })).toBe(Infinity);
  });
});
