/**
 * Synthetic demo scenario that mirrors ai-service/app/simulation/synthetic_city.py and
 * scenario.py: a 5x5 grid city, five ambulances and three hospitals. No real geography.
 */
import type { Ambulance, City, CityNode, Hospital, Road } from '../types/domain';

export function buildGridCity(
  rows = 5,
  cols = 5,
  spacingKm = 1.0,
  baseSpeed = 50,
  arterialSpeed = 70,
): City {
  const nodes: CityNode[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      nodes.push({ id: r * cols + c, x: c * spacingKm, y: r * spacingKm, label: `(${r},${c})` });
    }
  }
  const roads: Road[] = [];
  let roadId = 0;
  const arterialRow = Math.floor(rows / 2);
  const arterialCol = Math.floor(cols / 2);
  const link = (a: number, b: number, speed: number) => {
    for (const [u, v] of [
      [a, b],
      [b, a],
    ]) {
      roads.push({
        id: roadId++,
        from_node: u,
        to_node: v,
        distance: spacingKm,
        speed_limit: speed,
        traffic_factor: 1,
        is_blocked: false,
      });
    }
  };
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const here = r * cols + c;
      if (c + 1 < cols) link(here, here + 1, r === arterialRow ? arterialSpeed : baseSpeed);
      if (r + 1 < rows) link(here, here + cols, c === arterialCol ? arterialSpeed : baseSpeed);
    }
  }
  return { nodes, roads };
}

export function defaultFleet(): Ambulance[] {
  const base = (id: number, node: number, capability: Ambulance['capability'] = 'general'): Ambulance => ({
    id,
    current_node_id: node,
    status: 'AVAILABLE',
    capability,
    assigned_incident_id: null,
    position: null,
    route: [],
    destination_node_id: null,
    destination_hospital_id: null,
  });
  return [base(1, 0), base(2, 4), base(3, 20), base(4, 24, 'trauma'), base(5, 12, 'trauma')];
}

export function defaultHospitals(): Hospital[] {
  return [
    { id: 1, node_id: 6, name: 'Synthetic Central', total_capacity: 5, occupied_capacity: 0, supported_categories: ['general', 'trauma'] },
    { id: 2, node_id: 18, name: 'Synthetic South', total_capacity: 4, occupied_capacity: 0, supported_categories: ['general', 'trauma'] },
    { id: 3, node_id: 10, name: 'Synthetic West Clinic', total_capacity: 3, occupied_capacity: 0, supported_categories: ['general'] },
  ];
}
