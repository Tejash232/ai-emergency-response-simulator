/**
 * The synthetic city lives in a flat km coordinate system (x east, y south, as rows grow).
 * For display only, it is placed on the map at an arbitrary origin. Nothing about the
 * location is real: all roads, incidents and hospitals remain synthetic.
 */
import type { Point } from '../types/domain';

const KM_PER_DEG_LAT = 110.574;

export function mapOrigin(): [number, number] {
  const raw = String(import.meta.env.VITE_MAP_ORIGIN ?? '');
  const [lat, lng] = raw.split(',').map((v) => Number(v.trim()));
  return Number.isFinite(lat) && Number.isFinite(lng) && raw ? [lat, lng] : [28.6139, 77.209];
}

export function toLatLng(p: Point, origin = mapOrigin()): [number, number] {
  const [lat0, lng0] = origin;
  const kmPerDegLng = 111.32 * Math.cos((lat0 * Math.PI) / 180);
  return [lat0 - p.y / KM_PER_DEG_LAT, lng0 + p.x / kmPerDegLng];
}
