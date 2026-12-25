import { useEffect, useState } from 'react';
import { getHealth } from '../../lib/api';
type Status = 'checking' | 'online' | 'offline';
export function FoundationPage() {
  const [status, setStatus] = useState<Status>('checking');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 5000);
    let active = true;
    setStatus('checking');
    getHealth(controller.signal).then(() => { if (active) setStatus('online'); }).catch(() => { if (active) setStatus('offline'); }).finally(() => window.clearTimeout(timer));
    return () => { active = false; window.clearTimeout(timer); controller.abort(); };
  }, [attempt]);
  return <section aria-labelledby="heading">
    <h1 id="heading">Application foundation</h1><p>Stage A.2 • Verify the local application before connecting business data.</p>
    <div className="card"><h2>Service checks</h2><dl className="checks"><div><dt>Web application</dt><dd className="good">Running</dd></div><div><dt>NestJS API</dt><dd aria-live="polite" className={status === 'online' ? 'good' : status === 'offline' ? 'bad' : ''}>{status === 'online' ? 'Reachable' : status === 'offline' ? 'Not reachable' : 'Checking…'}</dd></div><div><dt>PostgreSQL</dt><dd>Not configured yet</dd></div><div><dt>Authentication</dt><dd>Not implemented yet</dd></div></dl>
    <button type="button" disabled={status === 'checking'} onClick={() => setAttempt(n => n + 1)}>Check API again</button>
    {status === 'offline' && <p role="status">Start the API with npm run dev:api in a separate terminal, then retry.</p>}</div>
    <p className="notice">No business records or credentials are stored in this starter. This is not a production deployment.</p>
  </section>;
}
