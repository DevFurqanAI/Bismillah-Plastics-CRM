import { useEffect, useState } from 'react';
import { getHealth, type HealthResponse } from '../../lib/api';
type Status = 'checking' | 'online' | 'offline';
export function FoundationPage() {
  const [status, setStatus] = useState<Status>('checking');
  const [database, setDatabase] = useState<HealthResponse['database'] | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    let active = true;
    setStatus('checking');
    setDatabase(null);
    getHealth(controller.signal).then(result => { if (active) { setDatabase(result.database); setStatus('online'); } }).catch(() => { if (active) setStatus('offline'); }).finally(() => window.clearTimeout(timer));
    return () => { active = false; window.clearTimeout(timer); controller.abort(); };
  }, [attempt]);
  return <section aria-labelledby="heading">
    <h1 id="heading">Application foundation</h1><p>Stage A.5.3 • Backend authentication and authorization.</p>
    <div className="card"><h2>Service checks</h2><dl className="checks"><div><dt>Web application</dt><dd className="good">Running</dd></div><div><dt>NestJS API</dt><dd aria-live="polite" className={status === 'online' ? 'good' : status === 'offline' ? 'bad' : ''}>{status === 'online' ? 'Reachable' : status === 'offline' ? 'Not reachable' : 'Checking…'}</dd></div><div><dt>PostgreSQL</dt><dd aria-live="polite" className={database === 'ready' ? 'good' : database === 'unavailable' ? 'bad' : ''}>{status === 'checking' ? 'Checking…' : status === 'offline' ? 'Unknown (API unreachable)' : database === 'ready' ? 'Ready' : database === 'unavailable' ? 'Unavailable / migration missing' : 'Not configured yet'}</dd></div><div><dt>Authentication</dt><dd>API login and access control implemented; browser login pending</dd></div></dl>
    <button type="button" disabled={status === 'checking'} onClick={() => setAttempt(n => n + 1)}>Check API again</button>
    {database === 'unavailable' && <p role="status">Check PostgreSQL credentials and run the migration, then retry.</p>}
    {status === 'offline' && <p role="status">Start the API with npm run dev:api in a separate terminal, then retry.</p>}</div>
    <p className="notice">No business records are stored in this foundation. This is not a production deployment.</p>
  </section>;
}
