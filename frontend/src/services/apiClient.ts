/** Small fetch wrapper for the Express API with timeouts and typed errors. */

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly detail?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export function apiBaseUrl(): string {
  const base = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '';
  return base.replace(/\/+$/, '');
}

export async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, timeoutMs = 10_000, signal } = opts;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort);

  try {
    const res = await fetch(`${apiBaseUrl()}${path}`, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const text = await res.text();
    const data = text ? safeJson(text) : null;
    if (!res.ok) {
      const obj = asRecord(data);
      const nestedError = asRecord(obj.error);
      const errorCode = typeof obj.error === 'string'
        ? obj.error
        : typeof nestedError.code === 'string' ? nestedError.code : undefined;
      const detail = nestedError.details ?? nestedError.detail ?? obj.detail;
      throw new ApiError(
        (typeof nestedError.message === 'string' ? nestedError.message : undefined)
          ?? (typeof obj.message === 'string' ? obj.message : undefined)
          ?? (typeof obj.error === 'string' ? obj.error : undefined)
          ?? `Request failed with status ${res.status}`,
        res.status,
        errorCode,
        detail,
      );
    }
    // Express wraps successful data; unwrap explicitly while still accepting the
    // unwrapped Python response format during direct service development.
    const obj = asRecord(data);
    return (obj.success === true && Object.prototype.hasOwnProperty.call(obj, 'data')
      ? obj.data : data) as T;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if ((err as Error).name === 'AbortError') {
      throw new ApiError(`Request to ${path} timed out`, 0, 'timeout');
    }
    throw new ApiError(`Could not reach the backend (${(err as Error).message})`, 0, 'network');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return { message: text };
  }
}
