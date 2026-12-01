import L from 'leaflet';
import { SEVERITY_COLOR } from '../../lib/format';

export const markerIcon = (src: string, borderColor: string, badge?: string) => L.divIcon({
  className: 'image-map-marker',
  html: `<span style="position:relative;display:grid;width:36px;height:36px;place-items:center;box-sizing:border-box;border:3px solid ${borderColor};border-radius:50%;background:#fff;box-shadow:0 1px 5px rgba(15,23,42,.45)"><img src="${src}" alt="" style="display:block;width:27px;height:27px;object-fit:contain" />${badge ? `<span style="position:absolute;right:-5px;bottom:-4px;min-width:14px;height:14px;padding:0 2px;box-sizing:border-box;border:1px solid #fff;border-radius:8px;background:${borderColor};color:#fff;text-align:center;font:700 9px/12px system-ui">${badge}</span>` : ''}</span>`,
  iconSize: [36, 36],
  iconAnchor: [18, 18],
  popupAnchor: [0, -18],
});

export const hospitalIcon = (full: boolean) => markerIcon('/icons/hospital.svg', full ? '#b91c1c' : '#2563eb');
export const ambulanceIcon = (id: number, color: string) =>
  markerIcon('/icons/ambulance.svg', color, String(id));
export const incidentIcon = (severity: string, selected: boolean) => markerIcon(
  '/icons/incident.svg', selected ? '#1e3a8a' : SEVERITY_COLOR[severity as keyof typeof SEVERITY_COLOR],
);
