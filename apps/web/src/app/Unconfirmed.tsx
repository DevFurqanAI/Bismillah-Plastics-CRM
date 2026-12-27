import { useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router';
import { Button, ConfirmDialog, EmptyState, Notice, PageHeader, Panel, useNotification } from '../components/ui';
import { errorText } from './data';
import { discard, finish, provesUnsaved, unconfirmed, watchJournal, type Pending } from './submissions';

export const useUnconfirmed = () => useSyncExternalStore(watchJournal, unconfirmed);

export function UnconfirmedNotice() {
  const count = useUnconfirmed().length;
  return count ? <Notice tone="warning">{count===1?'1 entry is':count+' entries are'} not confirmed. <Link to="/unconfirmed">Review</Link></Notice> : null;
}

/// Everything sent without a known result, to finish or put aside.
export function UnconfirmedPage() {
  const items = useUnconfirmed();
  const notify = useNotification();
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  const [dropping,setDropping] = useState<Pending>();
  async function run(item:Pending, drop:boolean) {
    setBusy(true);setMessage('');
    try {
      if (!drop) {await finish(item);notify({text:item.label+' is saved.',tone:'success'});}
      else notify({text:await discard(item)?'Entry discarded.':item.label+' had already been saved.',tone:'success'});
    } catch (error) {
      setMessage((!drop&&provesUnsaved(error,true)?item.label+' was not saved. ':'')+errorText(error));
    } finally {setBusy(false);setDropping(undefined);}
  }
  return <section><PageHeader title="Unconfirmed entries"/><Panel>
    {message&&<Notice tone="danger">{message}</Notice>}
    {items.length ? <><p>The connection was lost before the CRM answered. Finish each entry when you are connected; one that was already saved will not be saved again.</p>
      <dl className="checks">{items.map(item=><div key={item.requestId}><dt>{item.label}<br/><small>Entered {new Date(item.at).toLocaleString('en-PK',{timeZone:'Asia/Karachi'})}</small></dt>
        <dd className="record-actions"><Button variant="secondary" disabled={busy} onClick={()=>setDropping(item)}>Discard</Button>
          <Button disabled={busy} onClick={()=>void run(item,false)}>Finish</Button></dd></div>)}</dl></>
      : <EmptyState title="Everything is confirmed" description="Nothing is waiting to be sent."/>}
  </Panel>
    <ConfirmDialog title="Discard this entry?" open={!!dropping} busy={busy} onClose={()=>setDropping(undefined)}>
      <p>{dropping?.label} is removed only if the CRM has no record of it. You would then have to enter it again.</p>
      <div className="form-actions"><Button variant="secondary" disabled={busy} onClick={()=>setDropping(undefined)}>Keep</Button>
        <Button variant="danger" loading={busy} onClick={()=>dropping&&void run(dropping,true)}>Discard</Button></div>
    </ConfirmDialog>
  </section>;
}
