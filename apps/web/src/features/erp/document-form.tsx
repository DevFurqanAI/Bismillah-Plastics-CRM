import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Button, ConfirmDialog, Field, Notice, Panel } from '../../components/ui';
import { cents, decimal, invoiceAmounts, quantity, todayKarachi, type InvoiceLineDraft } from '../sales/sales-model';
import { getPrice } from '../sales/sales-api';
import { Back, DateField, Notes, Picker, SaveStatus, errorText, money, useSave } from './shared';

type DraftLine = InvoiceLineDraft & {key: string};
function blank(): DraftLine {return {key: crypto.randomUUID(), productId: '', quantity: '1', rate: ''};}
export function DocumentForm<T>({purchase, back, submit, done}: {
  purchase: boolean; back: string; submit: (input: object) => Promise<T>; done: (result: T) => void;
}) {
  const [party,setParty] = useState('');
  const [date,setDate] = useState(todayKarachi);
  const [notes,setNotes] = useState('');
  const [reference,setReference] = useState('');
  const [lines,setLines] = useState<DraftLine[]>(()=>[blank()]);
  const [discount,setDiscount] = useState('0');
  const [charges,setCharges] = useState('0');
  const [paid,setPaid] = useState('0');
  const [account,setAccount] = useState('');
  const [priceError,setPriceError] = useState('');
  const [priceBusy,setPriceBusy] = useState(false);
  const state = useSave(submit,done,true,purchase?'Purchase bill saved.':'Sales invoice saved.');
  let total: ReturnType<typeof invoiceAmounts> | undefined;
  try {total = invoiceAmounts(lines,paid || '0',discount || '0',charges || '0');} catch { /* show validation when submitted */ }
  function update(key:string, changes:Partial<DraftLine>) {
    setLines(items=>items.map(item=>item.key===key ? {...item,...changes} : item));
  }
  async function customerRate(line: DraftLine) {
    if (!line.productId || !party) return;
    setPriceError('');
    setPriceBusy(true);
    try {
      const price = await getPrice(party,line.productId);
      if (price) update(line.key,{rate:price.rate});
      else setPriceError('No customer-specific price is set for this product.');
    } catch (e) {setPriceError(errorText(e));}
    finally {setPriceBusy(false);}
  }
  function payload(draft:boolean) {
    if (!party) throw new Error(purchase?'Choose a supplier.':'Choose a customer.');
    const calculated = invoiceAmounts(lines, draft ? '0' : paid || '0',discount || '0',charges || '0');
    const payment = cents(calculated.received)>0n;
    if (payment && !account) throw new Error('Choose the payment account.');
    const common = {requestId:crypto.randomUUID(),date,notes,draft,discount:decimal(cents(discount||'0')),charges:decimal(cents(charges||'0')),
      lines:lines.map(line=>({productId:line.productId,quantity:quantity(line.quantity),rate:decimal(cents(line.rate))})),
      ...(payment?{accountId:account}:{})};
    return purchase ? {...common, kind:'PURCHASE', supplierId:party, reference, paid:calculated.received}
      : {...common,customerId:party,received:calculated.received};
  }
  const dirty=Boolean(party||notes||reference||account||discount!=='0'||charges!=='0'||paid!=='0'||date!==todayKarachi()||
    lines.length!==1||lines.some(line=>line.productId||line.rate||line.quantity!=='1'));
  const verb = purchase?'Receive purchase':'Issue invoice';
  return <Panel><form className="sales-form" data-unsaved={dirty||undefined} onSubmit={event=>{
    event.preventDefault();
    const native = event.nativeEvent as SubmitEvent;
    void state.save(()=>payload((native.submitter as HTMLButtonElement|null)?.value==='draft'));
  }}>
    <fieldset disabled={state.locked||priceBusy}>
      <div className="form-grid">
        <Picker source={purchase?'suppliers':'customers'} label={purchase?'Supplier':'Customer'} value={party} onChange={setParty}/>
        <DateField value={date} onChange={setDate}/>
        {purchase&&<Field label="Supplier invoice reference" value={reference} maxLength={100} onChange={e=>setReference(e.target.value)}/>}
      </div>
      <div className="erp-lines">
        <h2>Line items</h2>
        {lines.map((line,index)=><div className="sales-line" key={line.key}>
          <div className="line-heading"><h3>Item {index+1}</h3>
            <Button aria-label={'Remove item '+(index+1)} variant="ghost" iconOnly size="sm" disabled={lines.length===1}
              onClick={()=>setLines(items=>items.filter(item=>item.key!==line.key))}><Trash2 size={15}/></Button></div>
          <div className="sales-grid">
            <Picker source="products" label="Product" value={line.productId} onChange={(id,product)=>update(line.key,{productId:id,
              rate:purchase ? '' : product?.sellingPrice ?? ''})}/>
            <Field label="Quantity" inputMode="numeric" value={line.quantity} onChange={e=>update(line.key,{quantity:e.target.value})} required/>
            <Field label="Unit rate (PKR)" inputMode="decimal" value={line.rate} onChange={e=>update(line.key,{rate:e.target.value})} required/>
          </div>
          {!purchase&&<Button variant="ghost" size="sm" disabled={!line.productId||!party} onClick={()=>void customerRate(line)}>Use customer price</Button>}
        </div>)}
        <Button variant="secondary" disabled={lines.length>=100} onClick={()=>setLines(items=>[...items,blank()])}><Plus size={15}/> Add product</Button>
      </div>
      {priceError&&<Notice tone="warning">{priceError}</Notice>}
      <div className="form-grid">
        <Field label="Discount (PKR)" inputMode="decimal" value={discount} onChange={e=>setDiscount(e.target.value)}/>
        <Field label="Additional charges (PKR)" inputMode="decimal" value={charges} onChange={e=>setCharges(e.target.value)}/>
        <Field label="Immediate payment (PKR)" inputMode="decimal" value={paid} onChange={e=>setPaid(e.target.value)}/>
        {Number(paid)>0&&<Picker source="accounts" label="Payment account" value={account} onChange={setAccount} optional/>}
      </div>
      <Notes value={notes} onChange={setNotes}/>
    </fieldset>
    {total&&<dl className="checks sales-totals"><div><dt>Subtotal</dt><dd>{money(total.subtotal)}</dd></div>
      <div><dt>Total</dt><dd>{money(total.total)}</dd></div><div><dt>Outstanding</dt><dd>{money(total.balance)}</dd></div></dl>}
    <SaveStatus state={state}/>
    <div className="form-actions">
      <Button type="submit" disabled={state.busy||priceBusy}>{state.busy?'Saving…':state.frozen?'Retry submission':verb}</Button>
      {!state.frozen&&<Button type="submit" value="draft" variant="secondary" disabled={state.busy||priceBusy}>Save draft</Button>}
      {!state.frozen&&<Back to={back} label="Cancel"/>}
    </div>
  </form></Panel>;
}

export function IssueForm<T>({verb,saved,post,done}: {verb:string;saved:string;post:(input:object)=>Promise<T>;done:(r:T)=>void}) {
  const [paid,setPaid]=useState('0');
  const [account,setAccount]=useState('');
  const state=useSave(post,done,true,saved);
  return <Panel title={verb}><form onSubmit={event=>{event.preventDefault();void state.save(()=>{
    const payment=cents(paid||'0');
    if(payment>0n&&!account)throw new Error('Select a payment account.');
    return {requestId:crypto.randomUUID(),paid:decimal(payment),...(payment?{accountId:account}:{})};
  });}}>
    <fieldset className="form-grid" disabled={state.locked}>
      <Field label="Immediate payment (PKR)" value={paid} inputMode="decimal" onChange={e=>setPaid(e.target.value)}/>
      {Number(paid)>0&&<Picker source="accounts" label="Payment account" value={account} onChange={setAccount}/>}
    </fieldset>
    <SaveStatus state={state}/><div className="form-actions"><Button type="submit" disabled={state.busy}>{state.frozen?'Retry submission':verb}</Button></div>
  </form></Panel>;
}

export function ReversalForm<T>({label,note,saved,post,done}: {label:string;note?:string;saved:string;post:(input:object)=>Promise<T>;done:(r:T)=>void}) {
  const [date,setDate]=useState(todayKarachi);
  const [notes,setNotes]=useState('');
  const [open,setOpen]=useState(false);
  const state=useSave(post,result=>{setOpen(false);done(result);},true,saved);
  return <Panel><Button variant="secondary" onClick={()=>setOpen(true)}>{label}</Button>
    <ConfirmDialog title={label} open={open} busy={state.locked} onClose={()=>setOpen(false)}>
      <p>Enter the effective date and a reason for the transaction history.</p>{note&&<p>{note}</p>}
      <form onSubmit={event=>{event.preventDefault();void state.save(()=>({requestId:crypto.randomUUID(),date,notes}));}}>
        <fieldset className="form-grid" disabled={state.locked}><DateField value={date} onChange={setDate}/>
          <Notes label="Reason" value={notes} onChange={setNotes} required/></fieldset>
        <SaveStatus state={state}/>
        <div className="form-actions"><Button variant="secondary" disabled={state.locked} onClick={()=>setOpen(false)}>Cancel</Button>
          <Button variant="danger" type="submit" loading={state.busy}>{state.frozen?'Retry submission':'Confirm'}</Button></div>
      </form>
    </ConfirmDialog>
  </Panel>;
}
