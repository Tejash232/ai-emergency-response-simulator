import type { AmbulanceStatus, IncidentStatus, Severity } from '../types/domain';

export const SEVERITY_COLOR: Record<Severity, string> = {
  LOW: '#16a34a',
  MEDIUM: '#ca8a04',
  HIGH: '#ea580c',
  CRITICAL: '#dc2626',
};

export const SEVERITY_BADGE: Record<Severity, string> = {
  LOW: 'bg-green-100 text-green-800 ring-green-600/20',
  MEDIUM: 'bg-yellow-100 text-yellow-800 ring-yellow-600/20',
  HIGH: 'bg-orange-100 text-orange-800 ring-orange-600/20',
  CRITICAL: 'bg-red-100 text-red-800 ring-red-600/20',
};

export const INCIDENT_STATUS_BADGE: Record<IncidentStatus, string> = {
  PENDING: 'bg-amber-100 text-amber-800 ring-amber-600/20',
  ASSIGNED: 'bg-sky-100 text-sky-800 ring-sky-600/20',
  EN_ROUTE: 'bg-sky-100 text-sky-800 ring-sky-600/20',
  ARRIVED: 'bg-indigo-100 text-indigo-800 ring-indigo-600/20',
  TRANSPORTING: 'bg-violet-100 text-violet-800 ring-violet-600/20',
  RESOLVED: 'bg-emerald-100 text-emerald-800 ring-emerald-600/20',
  UNASSIGNED: 'bg-slate-200 text-slate-700 ring-slate-500/20',
};

export const AMBULANCE_STATUS_BADGE: Record<AmbulanceStatus, string> = {
  AVAILABLE: 'bg-emerald-100 text-emerald-800 ring-emerald-600/20',
  TO_INCIDENT: 'bg-sky-100 text-sky-800 ring-sky-600/20',
  AT_INCIDENT: 'bg-indigo-100 text-indigo-800 ring-indigo-600/20',
  TO_HOSPITAL: 'bg-violet-100 text-violet-800 ring-violet-600/20',
  UNAVAILABLE: 'bg-slate-200 text-slate-700 ring-slate-500/20',
};

export const AMBULANCE_COLOR: Record<AmbulanceStatus, string> = {
  AVAILABLE: '#059669',
  TO_INCIDENT: '#0284c7',
  AT_INCIDENT: '#4f46e5',
  TO_HOSPITAL: '#7c3aed',
  UNAVAILABLE: '#64748b',
};

export const POLICY_LABEL: Record<string, string> = {
  baseline: 'Baseline (greedy)',
  optimal: 'Optimal (global assignment)',
  nearest: 'Nearest only',
  random: 'Random',
};

export const ACTIVE_INCIDENT: ReadonlySet<IncidentStatus> = new Set([
  'PENDING',
  'ASSIGNED',
  'EN_ROUTE',
  'ARRIVED',
  'TRANSPORTING',
  'UNASSIGNED',
]);

export function humanize(s: string): string {
  return s.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
}

export function minutes(v: number | null | undefined, digits = 1): string {
  return v === null || v === undefined || !Number.isFinite(v) ? '—' : `${v.toFixed(digits)} min`;
}

export function pct(v: number | null | undefined, digits = 0): string {
  return v === null || v === undefined || !Number.isFinite(v) ? '—' : `${(v * 100).toFixed(digits)}%`;
}

export function km(v: number | null | undefined, digits = 1): string {
  return v === null || v === undefined || !Number.isFinite(v) ? '—' : `${v.toFixed(digits)} km`;
}

/** Simulated clock: tick minutes -> "hh:mm". */
export function clock(timeMin: number): string {
  const h = Math.floor(timeMin / 60);
  const m = Math.floor(timeMin % 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function mean(values: number[]): number | null {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
}

export function stdDev(values: number[]): number | null {
  const m = mean(values);
  if (m === null || values.length < 2) return null;
  return Math.sqrt(values.reduce((a, v) => a + (v - m) ** 2, 0) / (values.length - 1));
}

export const SEVERITY_RANK: Record<Severity, number> = { LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };
