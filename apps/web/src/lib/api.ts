export type HealthResponse = {
  status: 'ok' | 'degraded'; service: 'bismillah-api';
  database: 'not-configured' | 'ready' | 'unavailable';
};
export async function getHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const response = await fetch('/api/v1/health', { signal, cache: 'no-store', headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`API returned HTTP ${response.status}`);
  const data: unknown = await response.json();
  if (typeof data !== 'object' || data === null || !('status' in data) || !('service' in data) || data.service !== 'bismillah-api' || !('database' in data)) throw new Error('Unexpected API response');
  const { status, database } = data;
  if (status === 'ok' && (database === 'ready' || database === 'not-configured')) return { status, service: 'bismillah-api', database };
  if (status === 'degraded' && database === 'unavailable') return { status, service: 'bismillah-api', database };
  throw new Error('Unexpected API response');
}
