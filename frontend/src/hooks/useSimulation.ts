import { useContext, useEffect, useMemo, useState } from 'react';
import { SimulationContext } from '../context/SimulationContext';
import type { SimulationMetrics } from '../types/domain';

export function useSimulation() {
  const ctx = useContext(SimulationContext);
  if (!ctx) throw new Error('useSimulation must be used inside <SimulationProvider>');
  return ctx;
}

/** Lookup maps for the current snapshot. */
export function useEntityMaps() {
  const { state } = useSimulation();
  return useMemo(
    () => ({
      nodes: new Map(state?.city.nodes.map((n) => [n.id, n]) ?? []),
      ambulances: new Map(state?.ambulances.map((a) => [a.id, a]) ?? []),
      hospitals: new Map(state?.hospitals.map((h) => [h.id, h]) ?? []),
      incidents: new Map(state?.incidents.map((i) => [i.id, i]) ?? []),
    }),
    [state],
  );
}

/**
 * Fetches GET /api/simulations/:id/metrics, refreshing whenever the tick changes
 * (throttled to at most once every `minIntervalMs`).
 */
export function useMetrics(minIntervalMs = 1000) {
  const { state, transport } = useSimulation();
  const [metrics, setMetrics] = useState<SimulationMetrics | null>(null);
  const [error, setError] = useState<string | null>(null);
  const id = state?.id;
  const tick = state?.tick;
  const [lastFetch, setLastFetch] = useState(0);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    const wait = Math.max(0, lastFetch + minIntervalMs - Date.now());
    const timer = setTimeout(() => {
      transport
        .getMetrics(id)
        .then((m) => {
          if (cancelled) return;
          setMetrics(m);
          setError(null);
          setLastFetch(Date.now());
        })
        .catch((e: Error) => !cancelled && setError(e.message));
    }, wait);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [id, tick, transport, minIntervalMs]);

  return { metrics, error };
}
