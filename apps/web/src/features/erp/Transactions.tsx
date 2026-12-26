import { useListState } from '../../app/list-state';
import { AmountFilter,DateFilter,FilterBar,SearchInput } from '../../components/Filters';
import { ActionLink,useRecordNavigate } from '../../app/record-navigation';
import { useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { Button, Field, Notice, PageHeader, Panel, Status } from '../../components/ui';
import { cents, decimal, quantity, todayKarachi } from '../sales/sales-model';
import { createTransaction, getTransaction, page, resource, type BusinessKind, type Transaction } from './api';
import { apiQuery, businessDate, documentSort, recordId, sortDirection } from '../../app/query-contract';
import { DocumentForm, IssueForm, ReversalForm } from './document-form';
import { Back, DateField, Document, Notes, Pager, Picker, PrintButton, Result, SaveStatus, Table, ExportButtons, exportRows, type ExportFormat, isoDay,
  kindLabels, money, useLoad, useSave } from './shared';

export const transactionRoutes = {
  PURCHASE:'/purchases', SUPPLIER_PAYMENT:'/supplier-payments', CUSTOMER_PAYMENT:'/customer-payments',
  SUPPLIER_OPENING:'/supplier-ledgers',CUSTOMER_OPENING:'/customer-ledgers',PRODUCTION:'/production',
  ADJUSTMENT:'/stock-adjustments',DAMAGE:'/damaged-stock',EXPENSE:'/expenses',TRANSFER:'/transfers',
  CONTRIBUTION:'/contributions',WITHDRAWAL:'/withdrawals',
} satisfies Record<BusinessKind,string>;
const titles: Record<BusinessKind,string> = {
  PURCHASE:'Purchase bills', SUPPLIER_PAYMENT:'Supplier payments', CUSTOMER_PAYMENT:'Customer payments',
  SUPPLIER_OPENING:'Supplier opening balances', CUSTOMER_OPENING:'Customer opening balances', PRODUCTION:'Production',
  ADJUSTMENT:'Stock adjustments', DAMAGE:'Damaged stock', EXPENSE:'Expenses', TRANSFER:'Transfers',
  CONTRIBUTION:'Owner contributions', WITHDRAWAL:'Owner withdrawals',
};
const inventoryTypes = new Set<BusinessKind>(['PRODUCTION','ADJUSTMENT','DAMAGE']);
const prefix = (kind:BusinessKind)=>kind==='PURCHASE'?'BILL':kind==='CUSTOMER_PAYMENT'?'REC':kind==='SUPPLIER_PAYMENT'?'VCH':'TXN';
export const referenceFor = (row: Transaction)=>prefix(row.kind)+'-'+row.number;
function transactionStatus(row: Transaction) {
  if(row.reversesId)return 'Reversal';
  if(row.reversal)return 'Reversed';
  if(row.state==='DRAFT')return 'Draft';
  if(row.state==='CANCELLED')return 'Cancelled';
  if(row.kind!=='PURCHASE')return 'Posted';
  return row.status==='PAID'?'Paid':row.status==='UNPAID'?'Received':'Partially paid';
}

export function TransactionList({kind}: {kind:BusinessKind}) {
  const [{party,employee,product,category,search,from,to,page:number,size,min,max,sort,direction},set]=useListState({
    party:'',employee:'',product:'',category:'',search:'',from:'',to:'',page:1,size:20,min:'',max:'',sort:'date',direction:'desc',
  },{party:recordId,employee:recordId,product:recordId,category:recordId,from:businessDate,to:businessDate,
    sort:documentSort,direction:sortDirection});
  const [saving,setSaving]=useState(false);
  const [exportError,setExportError]=useState(false);
  const moneyRange=!inventoryTypes.has(kind);
  const validMoney=(v:string)=>/^\d{1,12}(?:\.\d{1,2})?$/.test(v);
  const rangeValid=!min||!max||Number(min)<=Number(max);
  const filters={kind,partyId:party,employeeId:employee,productId:product,categoryId:category,from,to,search,
    sort:['date','number','amount'].includes(sort)?sort:'date',direction:direction==='asc'?'asc':'desc',
    minAmount:moneyRange&&rangeValid&&validMoney(min)?min.replace(/^0+(?=\d)/,''):undefined,
    maxAmount:moneyRange&&rangeValid&&validMoney(max)?max.replace(/^0+(?=\d)/,''):undefined};
  const path='/erp/transactions';
  const load=useLoad(s=>page<Transaction>(path+apiQuery('/erp/transactions',{...filters,page:number,pageSize:size}),s),JSON.stringify([filters,number,size]));
  const inventory=inventoryTypes.has(kind);
  const supplier=kind==='PURCHASE'||kind==='SUPPLIER_PAYMENT';
  const customer=kind==='CUSTOMER_PAYMENT';
  const route=transactionRoutes[kind];
  const update=(key:'party'|'employee'|'product'|'category')=>(value:string)=>set({[key]:value,page:1});
  async function download(format:ExportFormat) {
    setSaving(true);setExportError(false);
    try {
      const rows: Transaction[]=[];
      for(let next=1;;next++){
        const result=await page<Transaction>(path+apiQuery('/erp/transactions',{...filters,page:next,pageSize:100}));
        rows.push(...result.data);
        if(next>=result.meta.totalPages)break;
      }
      await exportRows(format,route.slice(1),['Reference','Date','Party','Product','Employee','Category','Status','Quantity','Amount (PKR)','Notes'],
        rows.map(r=>[referenceFor(r),isoDay(r.date),r.partyName,r.lines.map(l=>l.productName).join(', '),r.employee?.name??null,
          r.category?.name??null,transactionStatus(r),inventory?r.lines[0]?.quantity??null:null,inventory?null:r.amount,r.notes]));
    } catch {setExportError(true);}
    finally {setSaving(false);}
  }
  const filtered=!!(search||from||to||party||product||employee||category||min||max);
  return <section><PageHeader title={titles[kind]} actions={<>
    {customer&&<ActionLink to="/sales/receipts">Invoice receipts</ActionLink>}
    {kind==='EXPENSE'&&<ActionLink to="/expense-categories">Categories</ActionLink>}
    <ExportButtons disabled={!load.data?.meta.total} busy={saving} download={format=>void download(format)}/>
    <ActionLink variant="primary" to={route+'/new'}>New {kindLabels[kind].toLowerCase()}</ActionLink>
  </>}/>
  <Panel><FilterBar active={filtered}
    onClear={()=>set({search:'',from:'',to:'',party:'',product:'',employee:'',category:'',min:'',max:'',page:1})}>
    <SearchInput placeholder="Reference, name or notes…" value={search} onChange={search=>set({search,page:1})}/>
    <DateFilter from={from} to={to} onChange={(from,to)=>set({from,to,page:1})}/>
    {moneyRange&&<AmountFilter min={min} max={max} onChange={(min,max)=>set({min,max,page:1})}/>}
  </FilterBar>
  {(supplier||customer||inventory||kind==='EXPENSE')&&<div className="form-grid list-pickers">
    {(supplier||customer)&&<Picker optional all source={supplier?'suppliers':'customers'} label={supplier?'Supplier filter':'Customer filter'} value={party} onChange={update('party')}/>}
    {inventory&&<Picker optional all source="products" label="Product filter" value={product} onChange={update('product')}/>}
    {kind==='PRODUCTION'&&<Picker optional all source="employees" label="Employee filter" value={employee} onChange={update('employee')}/>}
    {kind==='EXPENSE'&&<Picker optional all source="expense-categories" label="Category filter" value={category} onChange={update('category')}/>}
  </div>}
  {exportError&&<Notice tone="danger">Could not export the filtered records. Try again.</Notice>}
  <Result load={load}>{result=><><Table rows={result.data} rowHref={r=>'/transactions/'+r.id} sort={sort} direction={direction==='asc'?'asc':'desc'}
    onSort={column=>set({sort:column,direction:column===sort&&direction==='desc'?'asc':'desc',page:1})}
    filtered={filtered} emptyTitle={'No '+titles[kind].toLowerCase()+' yet'}
    emptyDescription={'Records appear here once the first '+kindLabels[kind].toLowerCase()+' is saved.'}
    emptyAction={<ActionLink variant="primary" to={route+'/new'}>New {kindLabels[kind].toLowerCase()}</ActionLink>} columns={[
    {key:'reference',label:'Reference',sort:'number',render:r=>referenceFor(r)},
    {key:'date',label:'Date',sort:'date',render:r=>isoDay(r.date)},
    {key:'party',label:inventory?'Product':supplier?'Supplier':customer?'Customer':kind==='EXPENSE'?'Category':'Account',
      render:r=>inventory?r.lines.map(l=>l.productName).join(', '):r.partyName||r.category?.name||[r.outgoing?.name,r.incoming?.name].filter(Boolean).join(' → ')},
    {key:'amount',label:inventory?'Quantity':'Amount',sort:inventory?undefined:'amount',render:r=>inventory?r.lines[0]?.quantity:money(r.amount)},
    {key:'status',label:'Status',render:r=><Status tone={r.reversal||r.reversesId?'warning':r.state==='POSTED'?'success':'neutral'}>{transactionStatus(r)}</Status>},
  ]}/><Pager meta={result.meta} change={(page,size)=>set({page,size})}/></>}</Result></Panel></section>;
}

export function TransactionNew({kind}: {kind:BusinessKind}) {
  const navigate=useRecordNavigate();
  const [params]=useSearchParams();
  const done=(result:Transaction)=>navigate('/transactions/'+result.id,{replace:true});
  const back=transactionRoutes[kind];
  return <section><PageHeader title={'New '+kindLabels[kind].toLowerCase()} actions={<Back to={back}/>}/>
    {kind==='PURCHASE'?<DocumentForm purchase back={back} submit={createTransaction} done={done}/>
      :<EntryForm kind={kind} done={done} party={params.get('party')??''}/>}
  </section>;
}

export function EntryForm({kind,done,party='',billId='',inline=false}: {
  kind:Exclude<BusinessKind,'PURCHASE'>;done:(result:Transaction)=>void;party?:string;billId?:string;inline?:boolean;
}) {
  const [date,setDate]=useState(todayKarachi),[notes,setNotes]=useState(''),[reference,setReference]=useState('');
  const [amount,setAmount]=useState(''),[owner,setOwner]=useState(party),[account,setAccount]=useState(''),[destination,setDestination]=useState('');
  const [product,setProduct]=useState(''),[employee,setEmployee]=useState(''),[category,setCategory]=useState('');
  const state=useSave(createTransaction,done,true,kindLabels[kind]+' saved.');
  const inventory=inventoryTypes.has(kind);
  const supplier=kind==='SUPPLIER_PAYMENT'||kind==='SUPPLIER_OPENING';
  const customer=kind==='CUSTOMER_PAYMENT'||kind==='CUSTOMER_OPENING';
  const opening=kind==='SUPPLIER_OPENING'||kind==='CUSTOMER_OPENING';
  const reason=kind==='DAMAGE'||kind==='ADJUSTMENT';
  function build() {
    const base={requestId:crypto.randomUUID(),kind,date,notes,reference};
    if(inventory) {
      const negative=kind==='ADJUSTMENT'&&amount.startsWith('-');
      return {...base,productId:product,quantity:quantity(negative?amount.slice(1):amount)*(negative?-1:1),...(employee?{employeeId:employee}:{})};
    }
    const value=cents(amount);
    if(value<=0n)throw new Error('Enter an amount greater than zero.');
    return {...base,amount:decimal(value),...(opening?{}:{accountId:account}),...(supplier?{supplierId:owner}:{}),
      ...(customer?{customerId:owner}:{}),...(billId?{billId}:{}),...(destination?{destinationId:destination}:{}),...(category?{categoryId:category}:{})};
  }
  const dirty=Boolean(amount||notes||reference||account||destination||product||employee||category||owner!==party)||date!==todayKarachi();
  return <Panel title={inline?kindLabels[kind]:undefined}><form data-unsaved={dirty||undefined} onSubmit={e=>{e.preventDefault();void state.save(build);}}>
    <fieldset className="form-grid" disabled={state.locked}>
      <DateField value={date} onChange={setDate}/>
      <Field label={inventory?'Quantity':'Amount (PKR)'} inputMode={inventory&&!reason?'numeric':'decimal'}
        required hint={kind==='ADJUSTMENT'?'Use a negative quantity to remove stock.':undefined} value={amount} onChange={e=>setAmount(e.target.value)}/>
      {inventory&&<Picker source="products" label="Product" value={product} onChange={setProduct}/>}
      {kind==='PRODUCTION'&&<Picker source="employees" label="Employee" value={employee} optional onChange={setEmployee}/>}
      {(supplier||customer)&&!billId&&!(opening&&inline&&party)&&<Picker source={supplier?'suppliers':'customers'} label={supplier?'Supplier':'Customer'} value={owner} onChange={setOwner} all/>}
      {!inventory&&!opening&&<Picker source="accounts" label={kind==='TRANSFER'?'Source account':'Payment account'} value={account} onChange={setAccount}/>}
      {kind==='TRANSFER'&&<Picker source="accounts" label="Destination account" value={destination} onChange={setDestination}/>}
      {kind==='EXPENSE'&&<Picker source="expense-categories" label="Category" value={category} onChange={setCategory}/>}
      <Field label="Reference" maxLength={100} value={reference} onChange={e=>setReference(e.target.value)}/>
      <Notes value={notes} onChange={setNotes} label={reason?'Reason':kind==='EXPENSE'?'Description and notes':'Notes'} required={reason||kind==='EXPENSE'}/>
    </fieldset>
    <SaveStatus state={state}/><div className="form-actions"><Button type="submit" disabled={state.busy}>{state.busy?'Saving…':state.frozen?'Retry submission':'Save '+kindLabels[kind].toLowerCase()}</Button></div>
  </form></Panel>;
}

export function TransactionDetail() {
  const {id=''}=useParams();
  const load=useLoad(s=>getTransaction(id,s),id);
  return <section><PageHeader title={load.data?kindLabels[load.data.kind]+' '+referenceFor(load.data):'Transaction'}
    actions={load.data&&<><Back to={transactionRoutes[load.data.kind]}/><PrintButton/></>}/>
    <Result load={load}>{row=><DetailContent key={row.id+transactionStatus(row)} row={row} reload={load.retry}/>}</Result>
  </section>;
}
function DetailContent({row,reload}: {row:Transaction;reload:()=>void}) {
  const isBill=row.kind==='PURCHASE';
  const inventory=inventoryTypes.has(row.kind);
  const status=transactionStatus(row);
  const reversible=row.state!=='CANCELLED'&&!row.reversal&&!row.reversesId;
  return <>
    <Document title={kindLabels[row.kind]+' '+referenceFor(row)}>
      <div className="document-summary"><span>{row.partyName||row.category?.name||row.employee?.name}</span><span>{isoDay(row.date)}</span><Status>{status}</Status></div>
      {row.lines.length>0&&<Table rows={row.lines} columns={[
        {key:'name',label:'Product',render:r=>r.productName},{key:'quantity',label:'Quantity',render:r=>r.quantity},
        ...(!inventory?[{key:'rate',label:'Unit rate',render:(r:Transaction['lines'][number])=>money(r.rate)},
          {key:'total',label:'Line total',render:(r:Transaction['lines'][number])=>money(r.total)}]:[]),
      ]}/>}
      <dl className="checks sales-totals">
        {isBill&&<><div><dt>Subtotal</dt><dd>{money(row.subtotal)}</dd></div><div><dt>Discount</dt><dd>{money(row.discount)}</dd></div>
          <div><dt>Charges</dt><dd>{money(row.charges)}</dd></div></>}
        {!inventory&&<div><dt>Amount</dt><dd>{money(row.amount)}</dd></div>}
        {isBill&&row.state==='POSTED'&&!row.reversal&&!row.reversesId&&<div><dt>Outstanding</dt><dd>{money(row.outstanding??'0.00')}</dd></div>}
        {row.incoming&&<div><dt>Account credited</dt><dd>{row.incoming.name}</dd></div>}
        {row.outgoing&&<div><dt>Account debited</dt><dd>{row.outgoing.name}</dd></div>}
        {row.reference&&<div><dt>Reference</dt><dd>{row.reference}</dd></div>}
      </dl>
      {row.notes&&<p>{row.notes}</p>}
      {row.reversesId&&<ActionLink to={'/transactions/'+row.reversesId}>Original transaction</ActionLink>}
      {row.reversal&&<ActionLink to={'/transactions/'+row.reversal.id}>View reversal</ActionLink>}
      {row.billId&&<ActionLink to={'/transactions/'+row.billId}>View purchase bill</ActionLink>}
    </Document>
    {row.payments.length>0&&<Panel title="Bill payments"><Table rows={row.payments} rowHref={r=>'/transactions/'+r.id} columns={[
      {key:'reference',label:'Voucher',render:r=>'VCH-'+r.number},
      {key:'amount',label:'Amount',render:r=>money(r.amount)},{key:'type',label:'Type',render:r=>r.reversesId?'Reversal':'Payment'},
    ]}/></Panel>}
    {isBill&&row.state==='DRAFT'&&<IssueForm verb="Receive purchase" saved="Purchase received." post={body=>resource('/erp/transactions/'+row.id+'/receive','POST',body)} done={reload}/>}
    {isBill&&reversible&&row.state==='POSTED'&&row.supplierId&&cents(row.outstanding??'0.00')>0n&&
      <EntryForm kind="SUPPLIER_PAYMENT" billId={row.id} party={row.supplierId} inline done={reload}/>}
    {reversible&&<ReversalForm label={row.state==='DRAFT'?'Cancel draft':isBill?'Reverse bill and return stock':'Reverse transaction'}
      saved={row.state==='DRAFT'?'Draft cancelled.':isBill?'Bill reversed and stock returned.':'Transaction reversed.'}
      post={body=>resource('/erp/transactions/'+row.id+'/reverse','POST',body)} done={reload}/>}
  </>;
}
