import { useListState } from '../../app/list-state';
import { DateFilter,FilterBar,SearchInput,VariantFilter } from '../../components/Filters';
import { variantText } from '../masters/master-model';
import { ActionLink,useRecordNavigate } from '../../app/record-navigation';
import { useState } from 'react';
import { useParams } from 'react-router';
import { Button, Field, Notice, PageHeader, Panel, Status } from '../../components/ui';
import { DocumentForm, IssueForm, ReversalForm } from '../erp/document-form';
import { resource } from '../erp/api';
import { Allocations, ChildTable, ReturnForm } from '../erp/Settlement';
import { businessDate, documentSort, invoiceStatus, listStatus, productVariant, receiptStatus, recordId, sortDirection } from '../../app/query-contract';
import { Back, DateField, Document, Notes, Pager, Picker, PrintButton, Result, SaveStatus, Table, showDay,
  labelKind, money, useLoad, useSave } from '../erp/shared';
import * as api from './sales-api';
import { cents, decimal, quantity, todayKarachi } from './sales-model';

const saleLabels:Record<api.Invoice['effectiveStatus'],string>={DRAFT:'Draft',CANCELLED:'Cancelled',REVERSED:'Reversed',REVERSAL:'Reversal',
  PAID:'Paid',PARTIALLY_PAID:'Partially paid',UNPAID:'Unpaid'};
/// Settled by credits or returns is not the same as money received.
const saleStatus=(row:api.Invoice&{returnStatus?:string|null})=>row.returnStatus==='FULL'?'Returned'
  :row.effectiveStatus==='PAID'&&Number(row.credited)>0?'Settled':saleLabels[row.effectiveStatus];
const isUndone=(row:api.Invoice)=>['CANCELLED','REVERSED','REVERSAL'].includes(row.effectiveStatus);
const owes=(row:api.Invoice)=>['PAID','PARTIALLY_PAID','UNPAID'].includes(row.effectiveStatus);

export function SalesPage({mode}: {mode:'invoices'|'new'|'invoice'|'prices'|'stock'|'movements'|'opening'|'receipts'|'receipt'}) {
  const params=useParams();
  const navigate=useRecordNavigate();
  if (mode==='new') return <section><PageHeader title="New sales invoice" actions={<Back to="/sales"/>}/>
    <DocumentForm back="/sales" submit={api.postInvoice} done={row=>navigate('/sales/invoices/'+row.id,{replace:true})}/></section>;
  if (mode==='invoice'&&params.id) return <InvoiceDetail key={params.id} id={params.id}/>;
  if (mode==='receipt'&&params.id) return <ReceiptDetail key={params.id} id={params.id}/>;
  if (mode==='prices') return <Prices/>;
  if (mode==='stock') return <Inventory/>;
  if (mode==='movements'&&params.id) return <Movements key={params.id} id={params.id}/>;
  if (mode==='opening') return <Opening/>;
  return <SalesList receipts={mode==='receipts'}/>;
}

function SalesList({receipts}: {receipts:boolean}) {
  const [{party:customer,search,status,from,to,page,size,sort:column,direction},set]=useListState({party:'',search:'',status:'',from:'',to:'',page:1,size:20,sort:'date',direction:'desc'},
    {party:recordId,status:receipts?receiptStatus:invoiceStatus,from:businessDate,to:businessDate,sort:documentSort,direction:sortDirection});
  const sort={search,status,sort:['number','date','amount'].includes(column)?column:'date',direction:direction==='asc'?'asc' as const:'desc' as const};
  const onSort=(sortColumn:string)=>set({sort:sortColumn,direction:sortColumn===sort.sort&&sort.direction==='desc'?'asc':'desc',page:1});
  const key=JSON.stringify([receipts,customer,from,to,page,size,sort]);
  const change=(number:number,pageSize:number)=>set({page:number,size:pageSize});
  const filtered=!!(customer||search||status||from||to);
  return <section><PageHeader title={receipts?'Invoice receipts':'Sales invoices'} actions={receipts
    ? <ActionLink variant="primary" to="/customer-payments">Customer payments</ActionLink>
    : <><ActionLink to="/sales-returns">Returns</ActionLink><ActionLink to="/sales/prices">Customer prices</ActionLink><ActionLink variant="primary" to="/sales/new">New invoice</ActionLink></>}/>
    <Panel><FilterBar active={filtered} onClear={()=>set({party:'',search:'',status:'',from:'',to:'',page:1})}>
      <SearchInput placeholder="Number, customer or notes…" value={search} onChange={search=>set({search,page:1})}/>
      <label className="ui-field">Status<select value={status} onChange={e=>set({status:e.target.value,page:1})}><option value="">All</option>
        {receipts?<><option value="ACTIVE">Recorded</option><option value="REVERSED">Reversed</option></>
          :<><option value="OPEN">Awaiting payment</option>{Object.entries(saleLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}</>}
      </select></label>
      <Picker source="customers" label="Customer filter" value={customer} onChange={party=>set({party,page:1})} all optional/>
      <DateFilter from={from} to={to} onChange={(from,to)=>set({from,to,page:1})}/>
    </FilterBar>
    {receipts?<ReceiptRows args={[page,size,customer,from,to]} keyValue={key} filtered={filtered} change={change} sort={sort} onSort={onSort}/>
      :<InvoiceRows args={[page,size,customer,from,to]} keyValue={key} filtered={filtered} change={change} sort={sort} onSort={onSort}/>}
    </Panel>
  </section>;
}
type ListArgs = [number,number,string,string,string];
type SalesRowsProps={args:ListArgs;keyValue:string;filtered:boolean;change:(page:number,size:number)=>void;sort:{sort:string;direction:'asc'|'desc';search:string;status:string};onSort:(column:string)=>void};
function ReceiptRows({args,keyValue,filtered,change,sort,onSort}: SalesRowsProps) {
  const load=useLoad(s=>api.listReceipts(...args,s,sort),keyValue);
  return <Result load={load}>{result=><><Table rows={result.data} rowHref={r=>'/sales/receipts/'+r.id} sort={sort.sort} direction={sort.direction} onSort={onSort}
    filtered={filtered} emptyTitle="No receipts yet" emptyDescription="Receipts appear here once a payment is recorded against an invoice." columns={[
    {key:'ref',label:'Receipt',sort:'number',render:r=>'REC-'+r.number},
    {key:'party',label:'Customer',render:r=>r.invoice?.customerName},
    {key:'date',label:'Date',sort:'date',render:r=>showDay(r.date)},
    {key:'account',label:'Account',render:r=>r.account?.name??r.method},
    {key:'amount',label:'Amount',sort:'amount',render:r=>money(r.amount)},
    {key:'status',label:'Status',render:r=><Status tone={r.reversedOn?'warning':'success'}>{r.reversedOn?'Reversed':'Recorded'}</Status>},
  ]}/><Pager meta={result.meta} change={change}/></>}</Result>;
}
function InvoiceRows({args,keyValue,filtered,change,sort,onSort}: SalesRowsProps) {
  const load=useLoad(s=>api.listInvoices(...args,s,sort),keyValue);
  return <Result load={load}>{result=><><Table rows={result.data} rowHref={r=>'/sales/invoices/'+r.id} sort={sort.sort} direction={sort.direction} onSort={onSort}
    filtered={filtered} emptyTitle="No invoices yet" emptyDescription="Issue your first sales invoice to start tracking receivables."
    emptyAction={<ActionLink variant="primary" to="/sales/new">New invoice</ActionLink>} columns={[
    {key:'ref',label:'Invoice',sort:'number',render:r=>'INV-'+r.number},
    {key:'party',label:'Customer',render:r=>r.customerName}, {key:'date',label:'Date',sort:'date',render:r=>showDay(r.date)},
    {key:'status',label:'Status',render:r=><Status tone={r.effectiveStatus==='PAID'?'success':isUndone(r)?'warning':'neutral'}>{saleStatus(r)}</Status>},
    {key:'total',label:'Total',sort:'amount',render:r=>money(r.total)},
    {key:'due',label:'Outstanding',render:r=>owes(r)?money(r.outstanding):'—'},
  ]}/><Pager meta={result.meta} change={change}/></>}</Result>;
}

function InvoiceDetail({id}: {id:string}) {
  const load=useLoad(s=>api.getInvoice(id,s),id);
  return <section><PageHeader title={load.data?'Invoice INV-'+load.data.number:'Sales invoice'}
    actions={<><Back to="/sales" label="Invoices"/>{load.data&&<PrintButton/>}</>}/>
    <Result load={load}>{row=><>
      <Document title={'Sales invoice INV-'+row.number} issued={row.state==='POSTED'?row.issuedAs:undefined}><div className="document-summary"><span>{row.customerName}</span><span>{showDay(row.date)}</span><Status>{saleStatus(row)}</Status></div>
        <Table rows={row.lines} columns={[
          {key:'product',label:'Product',render:r=>r.productName},
          {key:'quantity',label:'Quantity',render:r=>r.cansPerBundle?`${r.quantity} bundles × ${r.cansPerBundle}`:r.quantity},
          ...(row.returns.length?[{key:'returned',label:'Returned',render:(r:api.Line)=>r.returned}]:[]),
          {key:'rate',label:'Unit rate',render:r=>money(r.rate)}, {key:'amount',label:'Amount',render:r=>money(r.total)},
        ]}/>
        <dl className="checks sales-totals"><div><dt>Subtotal</dt><dd>{money(row.subtotal??row.total)}</dd></div>
          <div><dt>Discount</dt><dd>{money(row.discount)}</dd></div><div><dt>Charges</dt><dd>{money(row.charges)}</dd></div>
          <div><dt>Total</dt><dd>{money(row.total)}</dd></div><div><dt>Received</dt><dd>{money(row.received)}</dd></div>
          {Number(row.credited)>0&&<div><dt>Settled by payments on account, credits and returns</dt><dd>{money(row.credited)}</dd></div>}
          {owes(row)&&<div><dt>Outstanding</dt><dd>{money(row.outstanding)}</dd></div>}
        </dl>
        {row.notes&&<p>{row.notes}</p>}
        {row.cancellationReason&&<p>Cancellation reason: {row.cancellationReason}</p>}
        {row.reversal&&<ActionLink to={'/sales/invoices/'+row.reversal.id}>Reversed by INV-{row.reversal.number}</ActionLink>}
        {row.reversesId&&<ActionLink to={'/sales/invoices/'+row.reversesId}>Original invoice</ActionLink>}
      </Document>
      {row.receipts.length>0&&<Panel title="Receipts"><Table rows={row.receipts} rowHref={r=>'/sales/receipts/'+r.id} columns={[
        {key:'number',label:'Receipt',render:r=>'REC-'+r.number},
        {key:'date',label:'Date',render:r=>showDay(r.date)},{key:'amount',label:'Amount',render:r=>money(r.amount)},
        {key:'account',label:'Account',render:r=>r.account?.name??r.method},{key:'status',label:'Status',render:r=>r.reversedOn?'Reversed':'Recorded'},
      ]}/></Panel>}
      <Allocations rows={row.allocations} side="source" done={load.retry}/>
      <ChildTable title="Returns" rows={row.returns} prefix="SRN"/>
      {row.state==='DRAFT'&&<IssueForm verb="Issue invoice" saved="Invoice issued." post={body=>resource('/sales/invoices/'+id+'/issue','POST',body)} done={load.retry}/>}
      {row.acceptsPayment&&<ReceiptForm invoice={row} done={load.retry}/>}
      {row.acceptsReturn&&<ReturnForm key={row.returns.map(r=>r.id+r.reversed).join()} purchase={false} path={'/sales/invoices/'+id} lines={row.lines} done={load.retry}/>}
      {row.reversible&&<ReversalForm label={row.state==='DRAFT'?'Cancel draft':'Reverse invoice and return stock'}
        saved={row.state==='DRAFT'?'Draft cancelled.':'Invoice reversed and stock returned.'} post={body=>resource('/sales/invoices/'+id+'/cancel','POST',body)} done={load.retry}/>}
    </>}</Result>
  </section>;
}
function ReceiptForm({invoice,done}: {invoice:api.Invoice;done:()=>void}) {
  const [date,setDate]=useState(todayKarachi),[amount,setAmount]=useState(''),[account,setAccount]=useState(''),[notes,setNotes]=useState(''),[reference,setReference]=useState('');
  const state=useSave(api.postReceipt,done,true,'Payment recorded.');
  const dirty=Boolean(amount||account||notes||reference)||date!==todayKarachi();
  return <Panel title="Record invoice payment"><form data-unsaved={dirty||undefined} onSubmit={e=>{e.preventDefault();void state.save(()=>({
    requestId:crypto.randomUUID(),invoiceId:invoice.id,date,amount:decimal(cents(amount)),accountId:account,notes,reference,
  }));}}>
    <fieldset className="form-grid" disabled={state.locked}>
      <DateField value={date} onChange={setDate}/><Field label="Amount (PKR)" required inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)}/>
      <Picker source="accounts" label="Payment account" value={account} onChange={setAccount}/>
      <Field label="Reference" value={reference} maxLength={100} onChange={e=>setReference(e.target.value)}/>
      <Notes value={notes} onChange={setNotes}/>
    </fieldset>
    <SaveStatus state={state}/><div className="form-actions"><Button type="submit" disabled={state.busy}>{state.frozen?'Retry submission':'Record payment'}</Button></div>
  </form></Panel>;
}
function ReceiptDetail({id}: {id:string}) {
  const load=useLoad(s=>api.getReceipt(id,s),id);
  return <section><PageHeader title="Customer receipt" actions={<><Back to="/sales/receipts" label="Invoice receipts"/>{load.data&&<PrintButton/>}</>}/>
    <Result load={load}>{r=><><Document title={'Customer receipt REC-'+r.number} issued={r.issuedAs}>
      <dl className="checks"><div><dt>Customer</dt><dd>{r.invoice?.customerName}</dd></div>
        <div><dt>Invoice</dt><dd><ActionLink to={'/sales/invoices/'+r.invoiceId}>INV-{r.invoice?.number}</ActionLink></dd></div>
        <div><dt>Date</dt><dd>{showDay(r.date)}</dd></div><div><dt>Amount</dt><dd>{money(r.amount)}</dd></div>
        <div><dt>Account</dt><dd>{r.account?.name??r.method}</dd></div><div><dt>Reference</dt><dd>{r.reference||'—'}</dd></div>
        {r.reversedOn&&<div><dt>Reversed</dt><dd>{showDay(r.reversedOn)} · {r.reversalReason}</dd></div>}
      </dl>{r.notes&&<p>{r.notes}</p>}
    </Document>{!r.reversedOn&&!r.accountId&&<Notice>This receipt was recorded before payment accounts existed, so reversing it changes no account balance.</Notice>}
      {!r.reversedOn&&<ReversalForm label="Reverse receipt" saved="Receipt reversed." post={body=>resource('/sales/receipts/'+id+'/reverse','POST',body)} done={load.retry}/>}</>}</Result>
  </section>;
}

function Inventory() {
  const [{page,size,search,status,variant,direction},set]=useListState({page:1,size:20,search:'',status:'active',variant:'',direction:'asc'},
    {status:listStatus,variant:productVariant,direction:sortDirection});
  const filters={search,variant,status:['active','inactive'].includes(status)?status:'all',direction:direction==='desc'?'desc' as const:'asc' as const};
  const load=useLoad(s=>api.listStocks(page,size,s,filters),JSON.stringify([page,size,filters]));
  return <section><PageHeader title="Inventory" description="Finished products only. Dana, scrap and colour are under Materials." actions={<>
    <ActionLink to="/materials">Materials</ActionLink>    <ActionLink to="/stock-adjustments">Adjustments</ActionLink><ActionLink to="/damaged-stock">Damaged stock</ActionLink>
    <ActionLink variant="primary" to="/finished-stock/opening">Opening stock</ActionLink>
  </>}/><Panel><FilterBar active={!!search||!!variant||status!=='active'} onClear={()=>set({search:'',variant:'',status:'active',page:1})}>
    <SearchInput label="Search products" placeholder="Name or capacity, such as 5L…" value={search} onChange={search=>set({search,page:1})}/>
    <VariantFilter value={variant} onChange={variant=>set({variant,page:1})}/>
    <label className="ui-field">Status<select value={status} onChange={e=>set({status:e.target.value,page:1})}>
      <option value="active">Active</option><option value="inactive">Inactive</option><option value="all">All records</option>
    </select></label>
  </FilterBar><Result load={load}>{result=><><Table rows={result.data} rowHref={r=>'/products/'+r.id} sort="name" direction={filters.direction} onSort={()=>set({direction:filters.direction==='asc'?'desc':'asc',page:1})}
    filtered={!!search||!!variant||status!=='active'} emptyTitle="No products yet" emptyDescription="Inventory follows the product list. Add a product to begin tracking stock."
    emptyAction={<ActionLink variant="primary" to="/products/new">Add product</ActionLink>} columns={[
    {key:'product',label:'Product',sort:'name',render:r=>r.name},
    {key:'size',label:'Size',render:r=>r.size||'—'},{key:'variant',label:'Made from',render:r=>variantText(r.variant)},
    {key:'quantity',label:'On hand',render:r=>r.stock?.quantity??0},
    {key:'threshold',label:'Low-stock threshold',render:r=>r.lowStockThreshold??'—'},
    {key:'status',label:'Status',render:r=><Status tone={!r.isActive?'neutral':r.lowStockThreshold!==null&&(r.stock?.quantity??0)<=r.lowStockThreshold?'warning':'success'}>
      {!r.isActive?'Inactive':r.lowStockThreshold!==null&&(r.stock?.quantity??0)<=r.lowStockThreshold?'Low stock':'Active'}</Status>},
    {key:'history',label:'History',render:r=><ActionLink size="sm" to={'/finished-stock/'+r.id+'/movements'} record={r.id}>Movements</ActionLink>},
  ]}/><Pager meta={result.meta} change={(page,size)=>set({page,size})}/></>}</Result></Panel></section>;
}

function Opening() {
  const navigate=useRecordNavigate();
  const [product,setProduct]=useState(''),[amount,setAmount]=useState(''),[date,setDate]=useState(todayKarachi),[notes,setNotes]=useState('');
  const state=useSave(api.postOpening,r=>navigate('/finished-stock/'+r.productId+'/movements',{replace:true}),true,'Opening stock recorded.');
  const dirty=Boolean(product||amount||notes)||date!==todayKarachi();
  return <section><PageHeader title="Record opening stock" actions={<Back to="/finished-stock"/>}/><Panel><form data-unsaved={dirty||undefined} onSubmit={e=>{e.preventDefault();
    void state.save(()=>({requestId:crypto.randomUUID(),productId:product,quantity:quantity(amount),date,notes}));}}>
    <fieldset className="form-grid" disabled={state.locked}><Picker source="products" label="Product" value={product} onChange={setProduct}/>
      <DateField value={date} onChange={setDate}/><Field label="Quantity counted" inputMode="numeric" required value={amount} onChange={e=>setAmount(e.target.value)}/>
      <Notes value={notes} onChange={setNotes}/></fieldset>
    <SaveStatus state={state}/><div className="form-actions"><Button type="submit" disabled={state.busy}>{state.frozen?'Retry submission':'Record stock'}</Button></div>
  </form></Panel></section>;
}

function Movements({id}: {id:string}) {
  const [{from,to,page,size},set]=useListState({from:'',to:'',page:1,size:20},{from:businessDate,to:businessDate});
  const load=useLoad(s=>api.listMovements(id,page,size,s,{from,to}),[id,from,to,page,size].join('/'));
  return <section><PageHeader title="Stock movements" actions={<Back to="/finished-stock" label="Inventory"/>}/><Panel><FilterBar active={!!(from||to)} onClear={()=>set({from:'',to:'',page:1})}>
    <DateFilter from={from} to={to} onChange={(from,to)=>set({from,to,page:1})}/></FilterBar><Result load={load}>{result=><>
    <Table rows={result.data} rowHref={r=>r.invoiceId?'/sales/invoices/'+r.invoiceId:r.transactionId?'/transactions/'+r.transactionId:undefined} rowLabel={r=>labelKind(r.kind)+' on '+showDay(r.date)}
      emptyTitle="No stock movements" emptyDescription="Production, sales, adjustments and damage for this product will be listed here." columns={[
      {key:'date',label:'Date',render:r=>showDay(r.date)}, {key:'kind',label:'Movement',render:r=>labelKind(r.kind)},
      {key:'qty',label:'Quantity',render:r=>r.cansPerBundle?`${r.quantity} bundles × ${r.cansPerBundle}`:r.quantity},
      {key:'ref',label:'Source',render:r=>r.invoiceId?'Invoice':r.transactionId?'Transaction':'Opening stock'},
      {key:'notes',label:'Notes',render:r=>r.notes||'—'},
      {key:'actor',label:'Recorded by',render:r=>r.actorName??'Account removed'},
    ]}/><Pager meta={result.meta} change={(page,size)=>set({page,size})}/></>}</Result></Panel></section>;
}

function Prices() {
  const [{customer,product},set]=useListState({customer:'',product:'',pricePage:1},{customer:recordId,product:recordId});
  const setCustomer=(customer:string)=>set({customer,pricePage:1});
  const setProduct=(product:string)=>set({product});
  return <section><PageHeader title="Customer prices" actions={<Back to="/sales" label="Invoices"/>}/>
    <Panel><div className="form-grid"><Picker source="customers" label="Customer" value={customer} onChange={setCustomer}/>
      <Picker source="products" label="Product" value={product} onChange={setProduct}/></div></Panel>
    {customer&&<CurrentPrices key={customer} customer={customer} product={product}/>}
  </section>;
}
function CurrentPrices({customer,product}: {customer:string;product:string}) {
  const [{pricePage:page,priceSize:size},set]=useListState({pricePage:1,priceSize:20});
  const load=useLoad(s=>api.listPrices(customer,page,s,size),[customer,page,size].join('/'));
  return <><Panel title="Rates per unit"><Result load={load}>{r=><><Table rows={r.data.map(p=>({...p,id:p.productId}))}
    emptyTitle="No agreed prices" emptyDescription="This customer is invoiced at each product’s standard selling price until a rate is set here." columns={[
    {key:'name',label:'Product',render:p=>p.product.name},{key:'size',label:'Size',render:p=>p.product.size||'—'},{key:'variant',label:'Made from',render:p=>variantText(p.product.variant)},{key:'price',label:'Rate',render:p=>money(p.rate)},
  ]}/><Pager meta={r.meta} change={(pricePage,priceSize)=>set({pricePage,priceSize})}/></>}</Result></Panel>
    {product&&<PriceEditor key={customer+product} customer={customer} product={product} done={load.retry}/>}</>;
}
function PriceEditor({customer,product,done}: {customer:string;product:string;done:()=>void}) {
  const load=useLoad(s=>api.getPrice(customer,product,s),customer+product);
  const [rate,setRate]=useState('');
  // The global toast is the only confirmation; a local success notice beside it
  // said the same thing twice.
  const state=useSave(api.savePrice,()=>{setRate('');load.retry();done();},false,'Price saved.');
  return <Panel title="Set customer price"><Result load={load}>{price=><form data-unsaved={rate!==''||undefined} onSubmit={e=>{e.preventDefault();void state.save(()=>
    ({customerId:customer,productId:product,rate:decimal(cents(rate)),expectedRevision:price?.revision??0}));}}>
    {price&&<p>Current rate {money(price.rate)}</p>}
    <Field label="Unit price (PKR)" value={rate} required inputMode="decimal" onChange={e=>setRate(e.target.value)}/>
    <SaveStatus state={state}/>
    <div className="form-actions"><Button type="submit" disabled={state.locked}>Save price</Button></div>
  </form>}</Result></Panel>;
}
