import { afterEach, describe, expect, it } from 'vitest';
import { MockTransport } from './mockTransport';

const transports: MockTransport[] = [];
afterEach(() => {
  transports.splice(0).forEach((transport) => transport.dispose());
});

describe('MockTransport idle lifecycle', () => {
  it('stops empty auto ticks, resumes for a manual incident, and supports pause/reset', async () => {
    const transport = new MockTransport(4);
    transports.push(transport);
    const initial = await transport.createSimulation({
      automatic_incident_generation: false,
      incident_probability: 0,
      traffic_change_probability: 1,
      max_ticks: null,
    });
    await transport.start(initial.id);
    await new Promise((resolve) => setTimeout(resolve, 30));
    const idle = await transport.getState(initial.id);
    expect(idle.status).toBe('IDLE');
    expect(idle.events.some((event) => event.event_type === 'traffic_changed')).toBe(false);

    await transport.createIncident(initial.id, {
      node_id: 12, severity: 'CRITICAL', required_capability: 'general',
    });
    const resumed = await transport.start(initial.id);
    expect(resumed.status).toBe('RUNNING');
    await new Promise((resolve) => setTimeout(resolve, 12));
    const working = await transport.getState(initial.id);
    expect(working.ambulances.some((ambulance) => ambulance.status !== 'AVAILABLE')).toBe(true);
    const paused = await transport.pause(initial.id);
    expect(paused.status).toBe('PAUSED');
    expect((await transport.start(initial.id)).status).toBe('RUNNING');
    expect((await transport.pause(initial.id)).status).toBe('PAUSED');
    const reset = await transport.reset(initial.id);
    expect(reset.status).toBe('IDLE');
    expect(reset.tick).toBe(0);
    expect(reset.config.automatic_incident_generation).toBe(false);
  });
});
