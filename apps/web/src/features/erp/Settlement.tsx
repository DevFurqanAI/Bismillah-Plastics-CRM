import { useEffect, useState } from 'react';
import { Button, ConfirmDialog, Field, Notice, Panel } from '../../components/ui';
import { ActionLink } from '../../app/record-navigation';
import { cents, decimal, quantity, todayKarachi } from '../sales/sales-model';
import { amount, amountText, measure, positiveAmount, unitLabels, type Unit } from '../materials/material-model';
import { page, resource, type Allocation, type Child, type OpenItems, type OpenItem, type ReturnQuote, type Transaction } from './api';
import { apiQuery } from '../../app/query-contract';
import { DateField, Notes, Pager, Picker, Result, SaveStatus, Table, showDay, kindPrefix, labelKind, money, useLoad, useSave } from './shared';

type Scope = 'customers'|'suppliers';
const itemKind = (kind:string)=>kind==='INVOICE'?'Sales invoice':labelKind(kind);
const itemReference = (item:{kind:string;number:number})=>kindPrefix(item.kind)+'-'+item.number;
const itemLink = (item:{kind:string;id:string})=>(item.kind==='INVOICE'?'/sales/invoices/':'/transactions/')+item.id;
const openItems = (scope:Scope,id:string,side:'documents'|'credits',number:number,signal?:AbortSignal)=>
  page<OpenItem>('/erp/open-items/'+scope+'/'+encodeURIComponent(id)+apiQuery('/erp/open-items',{side,page:number,pageSize:20}),signal) as Promise<OpenItems>;

/// Which documents a payment or credit settles, or what settles a document.
/// `side` names the column that is worth showing.
export function Allocations({rows,side,done}: {rows:Allocation[];side:'target'|'source';done:()=>void}) {
  const [removing,remove]=useState<Allocation>();
  if(!rows.length)return null;
  return <Panel title={side==='target'?'Allocated to':'Settled by payments and credits'}>
    <Table rows={rows} columns={[
      {key:'reference',label:side==='target'?'Document':'Payment or credit',render:r=><ActionLink size="sm" to={itemLink(r[side])}>{itemReference(r[side])}</ActionLink>},
      {key:'kind',label:'Type',render:r=>itemKind(r[side].kind)},{key:'date',label:'Date',render:r=>showDay(r.date)},
      {key:'amount',label:'Amount',render:r=>money(r.amount)},
      {key:'status',label:'Status',render:r=>r.releasedOn?'Removed '+showDay(r.releasedOn)+(r.releaseReason?': '+r.releaseReason:'')
        :<Button size="sm" variant="secondary" onClick={()=>remove(r)}>Remove</Button>},
    ]}/>
    {removing&&<ReleaseDialog key={removing.id} row={removing} close={()=>remove(undefined)} done={done}/>}
  </Panel>;
}
function ReleaseDialog({row,close,done}: {row:Allocation;close:()=>void;done:()=>void}) {
  const [notes,setNotes]=useState('');
  const state=useSave(body=>resource('/erp/allocations/'+row.id+'/release','POST',body),()=>{close();done();},true,'Allocation removed.');
  return <ConfirmDialog title="Remove allocation" open busy={state.locked} onClose={close}>
    <p>{money(row.amount)} will be outstanding on {itemReference(row.target)} again and unallocated on {itemReference(row.source)}. No money moves.</p>
    <form onSubmit={e=>{e.preventDefault();void state.save(()=>({requestId:crypto.randomUUID(),notes}));}}>
      <fieldset className="form-grid" disabled={state.locked}><Notes label="Reason" required value={notes} onChange={setNotes}/></fieldset>
      <SaveStatus state={state}/>
      <div className="form-actions"><Button variant="secondary" disabled={state.locked} onClick={close}>Cancel</Button>
        <Button variant="danger" type="submit" loading={state.busy}>{state.frozen?'Retry submission':'Remove'}</Button></div>
    </form></ConfirmDialog>;
}

/// Splits what is left of a payment or credit over the party's open documents.
/// The user chooses every document and amount; nothing is filled in for them.
export function AllocateForm({row,done}: {row:Transaction;done:()=>void}) {
  const scope:Scope=row.customerId?'customers':'suppliers',party=(row.customerId??row.supplierId)!;
  const [number,setNumber]=useState(1);
  const load=useLoad(s=>openItems(scope,party,'documents',number,s),[party,number].join('/'));
  // Kept by document so that amounts survive turning the page.
  const [chosen,choose]=useState<Record<string,{item:OpenItem;amount:string}>>({});
  const state=useSave(body=>resource<Transaction>('/erp/allocations','POST',body),done,true,'Payment allocated.');
  const entries=Object.values(chosen).filter(entry=>entry.amount.trim());
  let left:bigint|undefined;
  try {left=cents(row.available!)-entries.reduce((sum,entry)=>sum+cents(entry.amount),0n);} catch {left=undefined;}
  function build() {
    if(!entries.length)throw new Error('Enter an amount beside at least one document.');
    if(left===undefined)throw new Error('Enter valid PKR amounts with at most two decimal places.');
    if(left<0n)throw new Error('The amounts add up to more than is unallocated.');
    for(const {item,amount} of entries) {
      if(cents(amount)<=0n)throw new Error('Enter amounts greater than zero.');
      if(cents(amount)>cents(item.remaining))throw new Error(itemReference(item)+' has only '+money(item.remaining)+' outstanding.');
    }
    return {requestId:crypto.randomUUID(),sourceId:row.id,items:entries.map(({item,amount})=>
      ({[item.kind==='INVOICE'?'invoiceId':'documentId']:item.id,amount:decimal(cents(amount))}))};
  }
  return <Panel title="Allocate to documents"><p>{money(row.available)} is unallocated. Choose which {scope==='customers'?'invoices':'bills'} it settles. This moves no money and does not change the balance.</p>
    <Result load={load}>{result=>result.meta.total===0?<p>{row.partyName} has no open documents. The amount stays as {scope==='customers'?'customer credit':'a supplier advance'}.</p>
      :<form data-unsaved={entries.length>0||undefined} onSubmit={e=>{e.preventDefault();void state.save(build);}}><fieldset disabled={state.locked}>
        <Table rows={result.data} columns={[
          {key:'reference',label:'Document',render:r=><ActionLink size="sm" to={itemLink(r)}>{itemReference(r)}</ActionLink>},
          {key:'kind',label:'Type',render:r=>itemKind(r.kind)},{key:'date',label:'Date',render:r=>showDay(r.date)},
          {key:'outstanding',label:'Outstanding',render:r=>money(r.remaining)},
          {key:'amount',label:'Allocate (PKR)',render:r=><input aria-label={'Amount for '+itemReference(r)} inputMode="decimal" value={chosen[r.id]?.amount??''}
            onChange={e=>choose({...chosen,[r.id]:{item:r,amount:e.target.value}})}/>},
        ]}/></fieldset><Pager meta={result.meta} change={setNumber}/>
        <p role="status">{left===undefined?'Check the amounts.':left<0n?'More than is unallocated by '+money(decimal(-left))+'.':money(decimal(left))+' will stay unallocated.'}</p>
        <SaveStatus state={state}/><div className="form-actions"><Button type="submit" disabled={state.busy}>{state.frozen?'Retry submission':'Allocate'}</Button></div>
      </form>}</Result></Panel>;
}

/// The two sides of a party's balance: what is open, and what is not yet
/// matched to anything.
export function PartyPosition({scope,id}: {scope:Scope;id:string}) {
  const [number,setNumber]=useState(1);
  const load=useLoad(s=>openItems(scope,id,'credits',number,s),[scope,id,number].join('/'));
  const customer=scope==='customers';
  return <Panel title="Open documents and unallocated amounts"><Result load={load}>{result=><>
    <dl className="checks sales-totals"><div><dt>Outstanding on {customer?'invoices':'bills'} and opening balance</dt><dd>{money(result.owed)}</dd></div>
      <div><dt>{customer?'Unallocated customer credit':'Unallocated supplier advance'}</dt><dd>{money(result.unallocated)}</dd></div></dl>
    {result.meta.total>0&&<><p>Open one of these to allocate or refund it.</p><Table rows={result.data} rowHref={itemLink} columns={[
      {key:'reference',label:'Payment or credit',render:itemReference},{key:'kind',label:'Type',render:r=>itemKind(r.kind)},
      {key:'date',label:'Date',render:r=>showDay(r.date)},{key:'amount',label:'Amount',render:r=>money(r.amount)},{key:'remaining',label:'Unallocated',render:r=>money(r.remaining)},
    ]}/><Pager meta={result.meta} change={setNumber}/></>}</>}</Result></Panel>;
}

/// Supplies the cost of damage recorded without one. The damage is not changed
/// and today's product cost is not suggested: it may not be what it was then.
export function CostCorrection({row,done}: {row:Transaction;done:()=>void}) {
  const [cost,setCost]=useState(''),[notes,setNotes]=useState('');
  const made=row.lines[0].costCorrections;
  const state=useSave(body=>resource<Transaction>('/erp/transactions/'+row.id+'/cost-corrections','POST',body),done,true,'Cost recorded.');
  function build() {
    if(cents(cost)<=0n)throw new Error('Enter a unit cost greater than zero.');
    return {requestId:crypto.randomUUID(),unitCost:decimal(cents(cost)),notes};
  }
  return <Panel title={made.length?'Cost supplied later':'Supply the missing cost'}>
    {made.length>0&&<Table rows={made} columns={[{key:'date',label:'Entered',render:r=>showDay(r.date)},
      {key:'previous',label:'Before',render:r=>r.previousCost===null?'Unknown':money(r.previousCost)},
      {key:'corrected',label:'Unit cost',render:r=>money(r.correctedCost)},{key:'reason',label:'Reason',render:r=>r.reason}]}/>}
    <p>{made.length?'Enter another only to correct a mistake. The last one counts.':'No cost was saved with this damage, so its loss and the net profit of that period are unavailable. Enter what one unit cost on '+showDay(row.date)+', from a bill or your records.'}</p>
    <form data-unsaved={Boolean(cost||notes)||undefined} onSubmit={e=>{e.preventDefault();void state.save(build);}}>
      <fieldset className="form-grid" disabled={state.locked}><Field label="Unit cost at that time (PKR)" inputMode="decimal" required value={cost} onChange={e=>setCost(e.target.value)}/>
        <Notes label="Reason" required value={notes} onChange={setNotes}/></fieldset>
      <SaveStatus state={state}/><div className="form-actions"><Button type="submit" disabled={state.busy}>{state.frozen?'Retry submission':'Save cost'}</Button></div>
    </form></Panel>;
}

export function ChildTable({title,rows,prefix}: {title:string;rows:Child[];prefix:string}) {
  return rows.length?<Panel title={title}><Table rows={rows} rowHref={r=>'/transactions/'+r.id} columns={[
    {key:'reference',label:'Reference',render:r=>prefix+'-'+r.number},{key:'date',label:'Date',render:r=>showDay(r.date)},
    {key:'amount',label:'Amount',render:r=>money(r.amount)},{key:'status',label:'Status',render:r=>r.reversed?'Reversed':'Posted'},
  ]}/></Panel>:null;
}

/// `unit` is set for materials, whose quantities are exact decimal strings.
type Returnable = {id:string;productName:string;quantity:number|string;returned:number|string;rate:string;unit?:Unit|null;cansPerBundle?:number|null};
/// In thousandths, so that whole products and weighed materials compare alike.
const leftOf=(line:Returnable)=>amount(String(line.quantity))-amount(String(line.returned));
const entered=(line:Returnable,text:string)=>line.unit?positiveAmount(text,line.unit):BigInt(quantity(text))*1000n;
const sent=(line:Returnable,value:bigint)=>line.unit?amountText(value):Number(value/1000n);
/// Takes back part of a document. The server prices the return, so what is
/// shown here is what will be posted.
export function ReturnForm({purchase,path,lines,done}: {purchase:boolean;path:string;lines:Returnable[];done:(result:Transaction)=>void}) {
  const [open,setOpen]=useState(false);
  return open?<ReturnFields purchase={purchase} path={path} lines={lines.filter(line=>!line.cansPerBundle&&leftOf(line)>0n)} close={()=>setOpen(false)} done={done}/>
    :<Panel><Button variant="secondary" onClick={()=>setOpen(true)}>{purchase?'Return goods to supplier':'Return goods from customer'}</Button></Panel>;
}
function ReturnFields({purchase,path,lines,close,done}: {purchase:boolean;path:string;lines:Returnable[];close:()=>void;done:(result:Transaction)=>void}) {
  const [date,setDate]=useState(todayKarachi),[notes,setNotes]=useState(''),[reference,setReference]=useState('');
  const [counts,setCounts]=useState<Record<string,string>>({}),[damaged,setDamaged]=useState<Record<string,string>>({});
  const [refund,setRefund]=useState(''),[account,setAccount]=useState('');
  const state=useSave(body=>resource<Transaction>(path+'/returns','POST',body),done,true,'Return posted.');
  function selection() {
    const rows=lines.filter(line=>counts[line.id]?.trim()).map(line=>({line,quantity:entered(line,counts[line.id].trim())}));
    for(const {line,quantity} of rows)if(quantity>leftOf(line))throw new Error('Only '+measure(amountText(leftOf(line)),line.unit)+' of '+line.productName+' can still be returned.');
    return rows;
  }
  let wanted='';
  try {wanted=JSON.stringify(selection().map(({line,quantity})=>({lineId:line.id,quantity:sent(line,quantity)})));} catch {wanted='';}
  const [quote,setQuote]=useState<{key:string;value?:ReturnQuote;failed?:boolean}>();
  useEffect(()=>{
    if(!wanted||wanted==='[]')return;
    const abort=new AbortController();
    const wait=setTimeout(()=>resource<ReturnQuote>(path+'/return-quote','POST',{lines:JSON.parse(wanted)},abort.signal)
      .then(value=>setQuote({key:wanted,value}),()=>{if(!abort.signal.aborted)setQuote({key:wanted,failed:true});}),250);
    return ()=>{clearTimeout(wait);abort.abort();};
  },[wanted,path]);
  const current=quote?.key===wanted?quote:undefined,value=current?.value;
  const party=purchase?'supplier':'customer';
  function build() {
    const rows=selection();
    if(!rows.length)throw new Error('Enter a quantity beside at least one item.');
    const back=cents(refund.trim()||'0');
    if(back>0n&&!account)throw new Error('Choose the account for the refund.');
    if(value&&back>cents(value.excess))throw new Error('At most '+money(value.excess)+' of this return can be refunded.');
    return {requestId:crypto.randomUUID(),date,notes,reference,refund:decimal(back),...(back>0n?{accountId:account}:{}),
      lines:rows.map(({line,quantity:count})=>{
        const broken=damaged[line.id]?.trim();
        if(broken&&broken!=='0'&&entered(line,broken)>count)throw new Error('More of '+line.productName+' is marked damaged than returned.');
        return {lineId:line.id,quantity:sent(line,count),...(purchase?{}:{damagedQuantity:broken&&broken!=='0'?quantity(broken):0})};
      })};
  }
  const field=(label:string,line:Returnable,values:Record<string,string>,set:(next:Record<string,string>)=>void)=>
    <input aria-label={label+' '+line.productName+(line.unit?' in '+unitLabels[line.unit]:'')} inputMode={line.unit?'decimal':'numeric'} value={values[line.id]??''} onChange={e=>set({...values,[line.id]:e.target.value})}/>;
  return <Panel title={purchase?'Return goods to supplier':'Return goods from customer'}>
    <form data-unsaved={Object.values(counts).some(Boolean)||notes!==''||undefined} onSubmit={e=>{e.preventDefault();void state.save(build);}}>
      <fieldset disabled={state.locked}>
        <Table rows={lines} columns={[
          {key:'product',label:purchase?'Item':'Product',render:r=>r.productName},{key:'left',label:'Can be returned',render:r=>measure(amountText(leftOf(r)),r.unit)},
          {key:'rate',label:'Unit rate',render:r=>money(r.rate)},{key:'quantity',label:'Return quantity',render:r=>field('Return quantity of',r,counts,setCounts)},
          ...(purchase?[]:[{key:'damaged',label:'Of these, damaged',render:(r:Returnable)=>field('Damaged quantity of',r,damaged,setDamaged)}]),
        ]}/>
        {!purchase&&<p>Damaged units do not go back into stock. Their cost is recorded as an inventory loss.</p>}
        {current?.failed&&<Notice tone="warning">The value could not be worked out. It will be checked again when you post.</Notice>}
        {value&&<dl className="checks sales-totals" aria-live="polite"><div><dt>Goods at original rates</dt><dd>{money(value.subtotal)}</dd></div>
          <div><dt>Less share of discount</dt><dd>{money(value.discount)}</dd></div><div><dt>Plus share of charges</dt><dd>{money(value.charges)}</dd></div>
          <div><dt>Return value</dt><dd>{money(value.amount)}</dd></div><div><dt>Taken off the outstanding balance</dt><dd>{money(value.appliedToBalance)}</dd></div>
          <div><dt>{purchase?'Kept as supplier advance, or refunded':'Kept as customer credit, or refunded'}</dt><dd>{money(value.excess)}</dd></div></dl>}
        <div className="form-grid"><DateField value={date} onChange={setDate}/>
          {value&&cents(value.excess)>0n&&<><Field label="Refund now (PKR)" inputMode="decimal" hint={'Up to '+money(value.excess)+'. Leave empty to keep it as credit.'} value={refund} onChange={e=>setRefund(e.target.value)}/>
            {Number(refund)>0&&<Picker source="accounts" label={purchase?'Received into account':'Refunded from account'} value={account} onChange={setAccount}/>}</>}
          <Field label="Reference" maxLength={100} value={reference} onChange={e=>setReference(e.target.value)}/>
          <Notes label="Reason" required value={notes} onChange={setNotes}/></div>
      </fieldset>
      <SaveStatus state={state}/>
      <div className="form-actions"><Button type="submit" disabled={state.busy}>{state.frozen?'Retry submission':'Post return'}</Button>
        {!state.frozen&&<Button variant="secondary" disabled={state.busy} onClick={close}>Cancel</Button>}</div>
      <small>The original document is not changed. The {party}’s balance is.</small>
    </form></Panel>;
}
