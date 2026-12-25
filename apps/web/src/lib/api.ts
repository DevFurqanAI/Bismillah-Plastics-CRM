export type HealthResponse = { status: 'ok'; service: 'bismillah-api'; database: 'not-configured' };
export async function getHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const response = await fetch('/api/v1/health', { signal, cache: 'no-store', headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`API returned HTTP ${response.status}`);
  const data: unknown = await response.json();
  if (typeof data !== 'object' || data === null || !('status' in data) || data.status !== 'ok' || !('service' in data) || data.service !== 'bismillah-api' || !('database' in data) || data.database !== 'not-configured') throw new Error('Unexpected API response');
  return { status: 'ok', service: 'bismillah-api', database: 'not-configured' };
}
