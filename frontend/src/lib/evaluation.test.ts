import { describe, expect, it } from 'vitest';
import { MockTransport } from '../services/mockTransport';
import { bestPolicy, summarize } from './evaluation';

describe('summarize', () => {
  it('aggregates mean and spread per policy across seeds', async () => {
    const t = new MockTransport();
    const { runs } = await t.runEvaluation({ policies: ['baseline', 'random'], seeds: [0, 1, 2], ticks: 120 });
    expect(runs).toHaveLength(6);
    const s = summarize(runs);
    expect(s.map((x) => x.policy)).toEqual(['baseline', 'random']);
    for (const p of s) {
      expect(p.runs).toBe(3);
      expect(p.stats.unserved.n).toBe(3);
      expect(p.stats.unserved.std).not.toBeNull();
    }
  });

  it('picks the best policy honouring the metric direction', () => {
    const mk = (policy: 'baseline' | 'random', unserved: number, util: number) =>
      ({ policy, unserved, mean_utilization: util, mean_response_min: null }) as never;
    const s = summarize([mk('baseline', 1, 0.2), mk('random', 4, 0.6)]);
    expect(bestPolicy(s, 'unserved')).toBe('baseline');
    expect(bestPolicy(s, 'mean_utilization')).toBe('random');
    expect(bestPolicy(s, 'mean_response_min')).toBeNull();
  });
});
