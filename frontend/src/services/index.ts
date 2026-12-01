import { ApiTransport } from './apiTransport';
import { MockTransport } from './mockTransport';
import type { SimulationTransport } from './transport';

export type DataSource = 'mock' | 'api';

export function configuredDataSource(): DataSource {
  const v = String(import.meta.env.VITE_DATA_SOURCE ?? 'mock').toLowerCase();
  return v === 'api' ? 'api' : 'mock';
}

export function createTransport(source: DataSource = configuredDataSource()): SimulationTransport {
  return source === 'api' ? new ApiTransport() : new MockTransport();
}

export type { SimulationTransport, ConnectionStatus } from './transport';
export { ApiError } from './apiClient';
