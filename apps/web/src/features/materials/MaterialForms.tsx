import { Fragment, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Button, Field, Notice, Panel } from '../../components/ui';
import type { Variant } from '../masters/master-model';
import { cents, decimal, quantity, todayKarachi } from '../sales/sales-model';
import { createTransaction, type BusinessKind, type Transaction } from '../erp/api';
import { Back, DateField, Notes, Picker, SaveStatus, kindLabels, money, useSave } from '../erp/shared';
import { amount, amountText, boughtClasses, classLabels, positiveAmount, purchaseAmounts, purchaseLine, unitLabels, type MaterialClass, type PurchaseDraft, type Unit } from './material-model';

type Done = (result:Transaction)=>void;
type DraftLine = PurchaseDraft & {key:string};
const blank=(service=false):DraftLine=>({key:crypto.randomUUID(),service,id:'',quantity:service?'1':'',rate:'',description:''});
const per=(unit?:Unit)=>unit?' ('+unitLabels[unit]+')':'';

/// A supplier bill: materials that go into stock, and services or supplies that
/// do not. Both are owed to the supplier in the same way.
export function PurchaseForm({back,done}: {back:string;done:Done}) {
  const [supplier,setSupplier]=useState(''),[date,setDate]=useState(todayKarachi),[reference,setReference]=useState(''),[notes,setNotes]=useState('');
  const [lines,setLines]=useState<DraftLine[]>(()=>[blank()]);
  const [discount,setDiscount]=useState('0'),[charges,setCharges]=useState('0'),[paid,setPaid]=useState('0'),[account,setAccount]=useState('');
  const state=useSave(createTransaction,done,true,'Purchase bill saved.');
  const update=(key:string,changes:Partial<DraftLine>)=>setLines(items=>items.map(item=>item.key===key?{...item,...changes}:item));
  let total: ReturnType<typeof purchaseAmounts>|undefined;
  try {total=purchaseAmounts(lines,paid||'0',discount||'0',charges||'0');} catch { /* shown when submitted */ }
  function build(draft:boolean) {
    if(!supplier)throw new Error('Choose a supplier.');
    const figures=purchaseAmounts(lines,draft?'0':paid||'0',discount||'0',charges||'0');
    const payment=cents(figures.paid)>0n;
    if(payment&&!account)throw new Error('Choose the payment account.');
    return {requestId:crypto.randomUUID(),kind:'PURCHASE',supplierId:supplier,date,notes,reference,draft,lines:lines.map(purchaseLine),
      discount:decimal(cents(discount||'0')),charges:decimal(cents(charges||'0')),paid:figures.paid,...(payment?{accountId:account}:{})};
  }
  const dirty=Boolean(supplier||notes||reference||account||discount!=='0'||charges!=='0'||paid!=='0'||date!==todayKarachi()||lines.length!==1||lines.some(line=>line.id||line.rate||line.description||!line.service&&line.quantity));
  return <Panel><form className="sales-form" data-unsaved={dirty||undefined} onSubmit={event=>{
    event.preventDefault();
    const native=event.nativeEvent as SubmitEvent;
    void state.save(()=>build((native.submitter as HTMLButtonElement|null)?.value==='draft'));
  }}>
    <fieldset disabled={state.locked}>
      <div className="form-grid"><Picker source="suppliers" label="Supplier" value={supplier} onChange={setSupplier}/><DateField value={date} onChange={setDate}/>
        <Field label="Supplier invoice reference" value={reference} maxLength={100} onChange={e=>setReference(e.target.value)}/></div>
      <div className="erp-lines"><h2>Materials and services</h2>
        {lines.map((line,index)=><div className="sales-line" key={line.key}>
          <div className="line-heading"><h3>{line.service?'Service or supply':'Material'} {index+1}</h3>
            <Button aria-label={'Remove item '+(index+1)} variant="ghost" iconOnly size="sm" disabled={lines.length===1} onClick={()=>setLines(items=>items.filter(item=>item.key!==line.key))}><Trash2 size={15}/></Button></div>
          <div className="sales-grid">{line.service?<>
            <Picker source="expense-categories" label="Expense category" value={line.id} onChange={id=>update(line.key,{id})}/>
            <Field label="Description" required maxLength={160} value={line.description} onChange={e=>update(line.key,{description:e.target.value})}/>
            <Field label="Amount (PKR)" inputMode="decimal" required value={line.rate} onChange={e=>update(line.key,{rate:e.target.value})}/></>
          :<>
            <Picker source="materials" classes={boughtClasses} label="Material" value={line.id} onChange={(id,row)=>update(line.key,{id,unit:row?.unit})}/>
            <Field label={'Quantity'+per(line.unit)} inputMode="decimal" required value={line.quantity} onChange={e=>update(line.key,{quantity:e.target.value})}/>
            <Field label={'Rate per '+(line.unit?unitLabels[line.unit].replace(/s$/,''):'unit')+' (PKR)'} inputMode="decimal" required value={line.rate} onChange={e=>update(line.key,{rate:e.target.value})}/></>}
          </div></div>)}
        <div className="record-actions"><Button variant="secondary" disabled={lines.length>=100} onClick={()=>setLines(items=>[...items,blank()])}><Plus size={15}/> Add material</Button>
          <Button variant="secondary" disabled={lines.length>=100} onClick={()=>setLines(items=>[...items,blank(true)])}><Plus size={15}/> Add service or supply</Button></div>
        <small>Materials go into material stock. Services and supplies do not: they count as an expense on the date of the bill, so do not enter them again under Expenses.</small>
      </div>
      <div className="form-grid"><Field label="Discount (PKR)" inputMode="decimal" value={discount} onChange={e=>setDiscount(e.target.value)}/>
        <Field label="Additional charges (PKR)" inputMode="decimal" value={charges} onChange={e=>setCharges(e.target.value)}/>
        <Field label="Immediate payment (PKR)" inputMode="decimal" hint="Leave at 0 to buy on credit." value={paid} onChange={e=>setPaid(e.target.value)}/>
        {Number(paid)>0&&<Picker source="accounts" label="Payment account" value={account} onChange={setAccount} optional/>}</div>
      <Notes value={notes} onChange={setNotes}/>
    </fieldset>
    {total&&<dl className="checks sales-totals"><div><dt>Subtotal</dt><dd>{money(total.subtotal)}</dd></div><div><dt>Total</dt><dd>{money(total.total)}</dd></div>
      <div><dt>Outstanding</dt><dd>{money(total.balance)}</dd></div></dl>}
    <SaveStatus state={state}/>
    <div className="form-actions"><Button type="submit" disabled={state.busy}>{state.busy?'Saving…':state.frozen?'Retry submission':'Receive purchase'}</Button>
      {!state.frozen&&<Button type="submit" value="draft" variant="secondary" disabled={state.busy}>Save draft</Button>}{!state.frozen&&<Back to={back} label="Cancel"/>}</div>
  </form></Panel>;
}

/// Cans made, and an estimate of what went into them. The product says which
/// dana it is made from, so pure and recycled cannot be put on one entry, and
/// neither can the wrong dana. Bought and own recycled dana may both be used;
/// each is chosen and measured on its own.
export function ProductionForm({done}: {done:Done}) {
  const [date,setDate]=useState(todayKarachi),[notes,setNotes]=useState(''),[reference,setReference]=useState('');
  const [product,setProduct]=useState(''),[variant,setVariant]=useState<Variant|null>(),[count,setCount]=useState(''),[employee,setEmployee]=useState('');
  const [measured,setMeasured]=useState(false);
  type Used={id:string;quantity:string;unit?:Unit};
  const [used,setUsed]=useState<Partial<Record<MaterialClass,Used>>>({});
  const kinds:MaterialClass[]=variant==='PURE'?['PURE_DANA','COLOUR']:variant==='RECYCLED'?['RECYCLED_DANA_PURCHASED','RECYCLED_DANA_INTERNAL','COLOUR']:[];
  const entry=(kind:MaterialClass):Used=>used[kind]??{id:'',quantity:''};
  const change=(kind:MaterialClass,changes:Partial<Used>)=>setUsed(all=>({...all,[kind]:{...(all[kind]??{id:'',quantity:''}),...changes}}));
  const state=useSave(createTransaction,done,true,'Production saved.');
  function build() {
    if(!product)throw new Error('Choose the finished product.');
    if(!variant)throw new Error('Say on the product whether it is made from pure or recycled dana, then record its production.');
    for(const kind of kinds)if(!entry(kind).id&&entry(kind).quantity.trim())throw new Error('Choose the material for '+classLabels[kind].toLowerCase()+', or clear its quantity.');
    const chosen=kinds.filter(kind=>entry(kind).id);
    if(!chosen.some(kind=>kind!=='COLOUR'))throw new Error('Choose the dana the cans were made from.');
    const basis=measured?'MEASURED':'ESTIMATED';
    return {requestId:crypto.randomUUID(),kind:'PRODUCTION',date,notes,reference,productId:product,quantity:quantity(count),...(employee?{employeeId:employee}:{}),
      materials:chosen.map(entry).map(item=>({materialId:item.id,quantity:amountText(positiveAmount(item.quantity,item.unit)),basis}))};
  }
  const dirty=Boolean(notes||reference||product||count||employee||Object.values(used).some(item=>item.id||item.quantity))||date!==todayKarachi();
  const label=measured?'Weighed quantity':'Estimated quantity';
  return <Panel><form data-unsaved={dirty||undefined} onSubmit={e=>{e.preventDefault();void state.save(build);}}>
    <fieldset disabled={state.locked}>
      <div className="form-grid"><DateField value={date} onChange={setDate}/><Picker source="products" label="Finished product" value={product} onChange={(id,row)=>{setProduct(id);setVariant(row?.variant??null);setUsed({});}}/>
        <Field label="Number of cans" inputMode="numeric" required value={count} onChange={e=>setCount(e.target.value)}/>
        <Picker source="employees" label="Employee" value={employee} optional onChange={setEmployee}/></div>
      <div className="erp-lines"><h2>Materials used</h2>
      <div className="form-grid">
        {kinds.map(kind=><Fragment key={variant+kind}>
          <Picker source="materials" classes={[kind]} label={classLabels[kind]} optional={kind!=='PURE_DANA'} value={entry(kind).id} onChange={(id,row)=>change(kind,{id,unit:row?.unit})}/>
          <Field label={label+' of '+classLabels[kind].toLowerCase()+per(entry(kind).unit)} inputMode="decimal" required={Boolean(entry(kind).id)} value={entry(kind).quantity} onChange={e=>change(kind,{quantity:e.target.value})}/>
        </Fragment>)}
        <label className="ui-field">How is it known?<select value={measured?'MEASURED':'ESTIMATED'} onChange={e=>setMeasured(e.target.value==='MEASURED')}>
          <option value="ESTIMATED">Estimated by the workers</option><option value="MEASURED">Weighed or measured</option></select></label>
      </div>
      {product&&!variant?<Notice tone="warning">This product is not marked as pure or recycled. Set “Made from” on the product before recording its production.</Notice>
        :<small>{variant==='RECYCLED'?'Use bought recycled dana, your own, or both. Each comes out of its own stock. Pure dana makes a different product.'
          :variant==='PURE'?'This product is made from pure dana only. Recycled dana makes a different product.':'Choose the product first. It decides which dana can be used.'}</small>}</div>
      <div className="form-grid"><Field label="Reference" maxLength={100} value={reference} onChange={e=>setReference(e.target.value)}/><Notes value={notes} onChange={setNotes}/></div>
    </fieldset>
    <SaveStatus state={state}/><div className="form-actions"><Button type="submit" disabled={state.busy}>{state.busy?'Saving…':state.frozen?'Retry submission':'Save production'}</Button></div>
  </form></Panel>;
}

export function RecyclingForm({done}: {done:Done}) {
  const [date,setDate]=useState(todayKarachi),[notes,setNotes]=useState(''),[reference,setReference]=useState('');
  const none={id:'',quantity:''} as {id:string;quantity:string;unit?:Unit};
  const [scrap,setScrap]=useState(none),[dana,setDana]=useState(none);
  const state=useSave(createTransaction,done,true,'Recycling saved.');
  const build=()=>({requestId:crypto.randomUUID(),kind:'RECYCLING',date,notes,reference,scrapId:scrap.id,scrapQuantity:amountText(positiveAmount(scrap.quantity,scrap.unit)),
    danaId:dana.id,danaQuantity:amountText(positiveAmount(dana.quantity,dana.unit))});
  const dirty=Boolean(notes||reference||scrap.id||scrap.quantity||dana.id||dana.quantity)||date!==todayKarachi();
  return <Panel><form data-unsaved={dirty||undefined} onSubmit={e=>{e.preventDefault();void state.save(build);}}>
    <fieldset className="form-grid" disabled={state.locked}><DateField value={date} onChange={setDate}/>
      <Picker source="materials" classes={['SCRAP']} label="Scrap used" value={scrap.id} onChange={(id,row)=>setScrap({...scrap,id,unit:row?.unit})}/>
      <Field label={'Quantity of scrap'+per(scrap.unit)} inputMode="decimal" required value={scrap.quantity} onChange={e=>setScrap({...scrap,quantity:e.target.value})}/>
      <Picker source="materials" classes={['RECYCLED_DANA_INTERNAL']} label="Recycled dana made" value={dana.id} onChange={(id,row)=>setDana({...dana,id,unit:row?.unit})}/>
      <Field label={'Quantity of dana made'+per(dana.unit)} inputMode="decimal" required value={dana.quantity} onChange={e=>setDana({...dana,quantity:e.target.value})}/>
      <Field label="Reference" maxLength={100} value={reference} onChange={e=>setReference(e.target.value)}/><Notes value={notes} onChange={setNotes}/>
    </fieldset>
    <small>Enter both quantities as they were weighed. Any difference is kept as recorded and is not treated as waste. No money moves.</small>
    <SaveStatus state={state}/><div className="form-actions"><Button type="submit" disabled={state.busy}>{state.busy?'Saving…':state.frozen?'Retry submission':'Save recycling'}</Button></div>
  </form></Panel>;
}

export type CorrectionKind = Extract<BusinessKind,'MATERIAL_ADJUSTMENT'|'MATERIAL_DAMAGE'|'MATERIAL_COUNT'>;
export const isCorrection = (kind:BusinessKind):kind is CorrectionKind => kind==='MATERIAL_ADJUSTMENT'||kind==='MATERIAL_DAMAGE'||kind==='MATERIAL_COUNT';
export function CorrectionForm({kind,material='',done}: {kind:CorrectionKind;material?:string;done:Done}) {
  const [date,setDate]=useState(todayKarachi),[notes,setNotes]=useState(''),[reference,setReference]=useState('');
  const [id,setId]=useState(material),[unit,setUnit]=useState<Unit>(),[value,setValue]=useState('');
  const state=useSave(createTransaction,done,true,kindLabels[kind]+' saved.');
  const count=kind==='MATERIAL_COUNT',adjustment=kind==='MATERIAL_ADJUSTMENT';
  function build() {
    const base={requestId:crypto.randomUUID(),kind,date,notes,reference,materialId:id},text=value.trim();
    if(count)return {...base,countedQuantity:amountText(amount(text,unit))};
    const less=adjustment&&text.startsWith('-'),size=positiveAmount(less?text.slice(1):text,unit);
    return {...base,quantity:amountText(less?-size:size)};
  }
  const dirty=Boolean(notes||reference||value||id!==material)||date!==todayKarachi();
  return <Panel><form data-unsaved={dirty||undefined} onSubmit={e=>{e.preventDefault();void state.save(build);}}>
    <fieldset className="form-grid" disabled={state.locked}><DateField value={date} onChange={setDate}/>
      <Picker source="materials" label="Material" value={id} onChange={(id,row)=>{setId(id);setUnit(row?.unit);}} onResolved={row=>setUnit(row.unit)}/>
      <Field label={(count?'Quantity counted':'Quantity')+per(unit)} inputMode={adjustment?undefined:'decimal'} required value={value} onChange={e=>setValue(e.target.value)}
        hint={count?'Enter what is really there. Stock is corrected by the difference.':adjustment?'Use a negative quantity to remove stock.':undefined}/>
      <Field label="Reference" maxLength={100} value={reference} onChange={e=>setReference(e.target.value)}/>
      <Notes value={notes} onChange={setNotes} label={count?'Notes':'Reason'} required={!count}/></fieldset>
    <SaveStatus state={state}/><div className="form-actions"><Button type="submit" disabled={state.busy}>{state.busy?'Saving…':state.frozen?'Retry submission':'Save '+kindLabels[kind].toLowerCase()}</Button></div>
  </form></Panel>;
}
