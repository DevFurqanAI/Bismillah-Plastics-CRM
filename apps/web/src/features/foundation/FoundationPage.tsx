import { Link } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { useEffect, useState } from 'react';
import { PageHeader, Status, Notice, Button } from '../../components/ui';
import { getHealth, type HealthResponse } from '../../lib/api';
type Status = 'checking' | 'online' | 'offline';
export function FoundationPage() {
  const {state}=useAuth();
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
  return <section>
    <PageHeader title="Application foundation" description="Service readiness and workspace status."/>
    <Notice>Master data, sales invoices, customer receipts and finished stock are available. Purchases and manufacturing are planned.</Notice>
    <div className="master-shortcuts">{state.kind==='ready'&&[['products','Products','Finished products, bundles and wage rates'],['customers','Customers','Customer business and contact details'],['suppliers','Suppliers','Supplier business and contact details']].filter(([path])=>state.session.access.permissions.includes(path+'.read')).map(([path,title,description])=><Link key={path} to={'/'+path} className="master-shortcut"><strong>{title}</strong><span>{description}</span><span className="shortcut-link">Manage records →</span></Link>)}</div><div className="card"><h2>Service checks</h2><dl className="checks"><div><dt>Web application</dt><dd><Status tone="success">Running</Status></dd></div><div><dt>NestJS API</dt><dd aria-live="polite" className={status === 'online' ? 'good' : status === 'offline' ? 'bad' : ''}>{status === 'online' ? 'Reachable' : status === 'offline' ? 'Not reachable' : 'Checking…'}</dd></div><div><dt>PostgreSQL</dt><dd aria-live="polite" className={database === 'ready' ? 'good' : database === 'unavailable' ? 'bad' : ''}>{status === 'checking' ? 'Checking…' : status === 'offline' ? 'Unknown (API unreachable)' : database === 'ready' ? 'Ready' : database === 'unavailable' ? 'Unavailable / migration missing' : 'Not configured yet'}</dd></div><div><dt>Authentication</dt><dd>Signed in · MFA and backend access control enabled</dd></div></dl>
    <Button disabled={status === 'checking'} onClick={() => setAttempt(n => n + 1)}>Check API again</Button>
    {database === 'unavailable' && <p role="status">Check PostgreSQL credentials and run the migration, then retry.</p>}
    {status === 'offline' && <p role="status">Start the API with npm run dev:api in a separate terminal, then retry.</p>}</div>
    <p className="notice">Local development only. Purchases, manufacturing and full accounting are not yet available.</p>
  </section>;
}
