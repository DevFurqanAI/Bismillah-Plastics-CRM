import { BusinessError, request } from '../features/masters/master-api.ts';
import { showDay } from './dates.ts';

/// Postings whose result is not known yet, per account, in this browser.
///
/// A posting is written here before it is sent and removed once the server has
/// answered for certain. If the connection drops, the tab is closed or the
/// session ends in between, the same request (same key, same body) can still be
/// finished later, and the server will not record it twice. Holding it only in
/// the form lost the key, so the next attempt was a second posting.
///
/// Entries hold amounts, notes and record ids, never credentials, and exist
/// only while a posting is unsettled.
export type Pending = {requestId:string;path:string;method:string;body:object;label:string;at:string};

const key = (user:string) => 'bp-unconfirmed:'+user;
const sending = new Set<string>();
const listeners = new Set<() => void>();
/// Used when the browser refuses storage, so that a retry within the page works.
/// It is gone when the page is, so `keptOnDevice` tells the user which it is.
const fallback = new Map<string,string>();
let owner: string|undefined;
let shown: readonly Pending[] = [];

function read(user:string): Pending[] {
  try {
    const saved: unknown = JSON.parse(fallback.get(user) ?? localStorage.getItem(key(user)) ?? '[]');
    return Array.isArray(saved) ? saved.filter((x): x is Pending => !!x && typeof x.requestId==='string' && typeof x.path==='string'
      && typeof x.method==='string' && !!x.body && typeof x.body==='object') : [];
  } catch {return [];}
}
function write(user:string, items:Pending[]) {
  const text = JSON.stringify(items);
  try {
    if (items.length) localStorage.setItem(key(user),text); else localStorage.removeItem(key(user));
    fallback.delete(user);
  } catch {fallback.set(user,text);}
  publish();
}
function publish() {
  shown = owner ? read(owner).filter(item=>!sending.has(item.requestId)) : [];
  for (const listener of listeners) listener();
}
/// Shows the journal of whoever is signed in, and of nobody else.
export function openJournal(user?:string) {if (owner!==user) {owner=user;publish();}}
export const unconfirmed = () => shown;
/// Whether what is unconfirmed would still be here after closing the page.
export const keptOnDevice = () => !owner || !fallback.has(owner);
export function watchJournal(listener:() => void) {
  // Another tab may settle an entry.
  const changed = (event:StorageEvent) => {if (owner && event.key===key(owner)) publish();};
  listeners.add(listener);
  if (typeof window!=='undefined') window.addEventListener('storage',changed);
  return () => {listeners.delete(listener);if (typeof window!=='undefined') window.removeEventListener('storage',changed);};
}

/// Whether a failure proves that nothing was recorded.
///
/// Losing access is only proof on a first attempt: the server checks access
/// before it looks up the key, so on a repeat it says nothing about the first.
export function provesUnsaved(error:unknown, repeated:boolean) {
  if (!(error instanceof BusinessError) || !error.code || error.status<400 || error.status>=500) return false;
  if ([401,408,429].includes(error.status) || ['TRANSACTION_CONFLICT','REQUEST_REUSED'].includes(error.code)) return false;
  return ![403,426].includes(error.status) || !repeated;
}

const registers: Record<string,string|undefined> = {accounts:'account',employees:'employee','expense-categories':'expense category'};
function describe(path:string, body:Record<string,unknown>) {
  const kind = typeof body.kind==='string' ? body.kind.toLowerCase().replaceAll('_',' ') : 'entry';
  const name = path.endsWith('/reverse')||path.endsWith('/cancel') ? 'reversal' : path.endsWith('/issue') ? 'issue of a draft'
    : path.endsWith('/returns') ? 'return of goods' : path.endsWith('/cost-corrections') ? 'cost of damaged stock' : path.endsWith('/release') ? 'removal of an allocation' : path==='/erp/allocations' ? 'allocation of a payment'
    : path==='/sales/invoices' ? 'sales invoice' : path==='/sales/receipts' ? 'invoice payment'
    : path==='/finished-stock/opening' ? 'opening stock' : path==='/materials/opening' ? 'opening stock of a material' : ['/materials','/customers','/suppliers','/products'].includes(path) ? `new ${path.slice(1,-1)} ${String(body.name)}` : path.startsWith('/erp/registers/') ? `new ${registers[path.split('/')[3]] ?? 'record'} ${String(body.name)}` : kind;
  const amount = typeof body.amount==='string' ? ' of PKR '+body.amount : '';
  const date = typeof body.date==='string' ? ' dated '+showDay(body.date) : '';
  return name[0].toUpperCase()+name.slice(1)+amount+date;
}

/// Sends a posting under its request key.
export async function sendPosting(path:string, method:string, body:object & {requestId:string}): Promise<unknown> {
  const user = owner;
  if (!user) return request(path,method,body);
  const {requestId} = body;
  const repeated = read(user).some(item=>item.requestId===requestId);
  sending.add(requestId);
  if (!repeated) write(user,[...read(user),{requestId,path,method,body,label:describe(path,body as Record<string,unknown>),at:new Date().toISOString()}]);
  const settle = () => {sending.delete(requestId);write(user,read(user).filter(item=>item.requestId!==requestId));};
  try {
    const response = await request(path,method,body);
    // Something other than the CRM may answer 200 on its behalf.
    if (!response || typeof response!=='object' || !('data' in response)) throw new BusinessError(0,'Unexpected response from the CRM.');
    settle();
    return response;
  } catch (error) {
    if (!provesUnsaved(error,repeated)) {sending.delete(requestId);publish();throw error;}
    // This attempt was refused, but an earlier one may still be on its way and
    // succeed. The user is about to correct and resend, so make sure.
    if (repeated && (error as BusinessError).code!=='REQUEST_DISCARDED') {
      let recorded: string|undefined;
      try {recorded = await giveUp(requestId);}
      catch {sending.delete(requestId);publish();throw new BusinessError(0,'The save could not be confirmed. Try again.');}
      // The same request again answers with the whole record.
      if (recorded) {settle();return await request(path,method,body).catch(() => ({data:{id:recorded}}));}
    }
    settle();
    throw error;
  }
}
export const finish = (item:Pending) => sendPosting(item.path,item.method,item.body as {requestId:string});

/// Has the server refuse this key from now on. Returns the id of what it had
/// recorded, or undefined once nothing was and nothing can be.
///
/// Asking whether a record exists would not do: an attempt can still be waiting
/// its turn there, or not have arrived.
async function giveUp(requestId:string): Promise<string|undefined> {
  const response = await request('/erp/requests/discard','POST',{requestId}) as {data?:{committed?:unknown;resultId?:unknown}}|null;
  const result = response?.data;
  if (result?.committed===false) return undefined;
  if (result?.committed===true && typeof result.resultId==='string') return result.resultId;
  throw new BusinessError(0,'Unexpected response from the CRM.');
}

/// Drops an entry once the server guarantees it can no longer be recorded.
/// Returns false when it had been recorded after all.
export async function discard(item:Pending) {
  const user = owner;
  const recorded = await giveUp(item.requestId);
  if (user) write(user,read(user).filter(other=>other.requestId!==item.requestId));
  return recorded===undefined;
}
