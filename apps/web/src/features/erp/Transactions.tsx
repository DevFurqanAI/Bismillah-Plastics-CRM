import { useListState } from '../../app/list-state';
import { AmountFilter,DateFilter,FilterBar,SearchInput } from '../../components/Filters';
import { ActionLink,useRecordNavigate } from '../../app/record-navigation';
import { useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { Button, Field, Notice, PageHeader, Panel, Status } from '../../components/ui';
import { cents, decimal, quantity, todayKarachi } from '../sales/sales-model';
import { createTransaction, getTransaction, page, resource, type BusinessKind, type Supply, type Transaction } from './api';
import { apiQuery, businessDate, documentSort, recordId, sortDirection, transactionStatus as statusFilter } from '../../app/query-contract';
import { IssueForm, ReversalForm } from './document-form';
import { wholeList } from '../../app/whole-list';
import { Back, DateField, Document, Notes, Pager, Picker, PrintButton, Result, SaveStatus, Table, ExportButtons, exportRows, type ExportFormat, showDay,
  kindLabels, kindPrefix, labelKind, money, useLoad, useSave } from './shared';
import { CorrectionForm, ProductionForm, PurchaseForm, RecyclingForm, isCorrection } from '../materials/MaterialForms';
import { classLabels, measure, withoutSign } from '../materials/material-model';
import { AllocateForm, Allocations, ChildTable, CostCorrection, ReturnForm } from './Settlement';

export const transactionRoutes = {
  PURCHASE:'/purchases', SUPPLIER_PAYMENT:'/supplier-payments', CUSTOMER_PAYMENT:'/customer-payments',
  SUPPLIER_OPENING:'/supplier-ledgers',CUSTOMER_OPENING:'/customer-ledgers',PRODUCTION:'/production',
  ADJUSTMENT:'/stock-adjustments',DAMAGE:'/damaged-stock',EXPENSE:'/expenses',TRANSFER:'/transfers',
  CONTRIBUTION:'/contributions',WITHDRAWAL:'/withdrawals',
  SALE_RETURN:'/sales-returns',PURCHASE_RETURN:'/purchase-returns',CUSTOMER_REFUND:'/customer-refunds',SUPPLIER_REFUND:'/supplier-refunds',
  CUSTOMER_OPENING_CREDIT:'/customer-ledgers',SUPPLIER_OPENING_ADVANCE:'/supplier-ledgers',ACCOUNT_OPENING_CORRECTION:'/accounts',
  RECYCLING:'/recycling',MATERIAL_ADJUSTMENT:'/material-adjustments',MATERIAL_DAMAGE:'/material-damage',MATERIAL_COUNT:'/material-counts',
} satisfies Record<BusinessKind,string>;
const titles: Record<BusinessKind,string> = {
  PURCHASE:'Purchase bills', SUPPLIER_PAYMENT:'Supplier payments', CUSTOMER_PAYMENT:'Customer payments',
  SUPPLIER_OPENING:'Supplier opening balances', CUSTOMER_OPENING:'Customer opening balances', PRODUCTION:'Production',
  ADJUSTMENT:'Stock adjustments', DAMAGE:'Damaged stock', EXPENSE:'Expenses', TRANSFER:'Transfers',
  CONTRIBUTION:'Owner contributions', WITHDRAWAL:'Owner withdrawals',
  SALE_RETURN:'Sales returns', PURCHASE_RETURN:'Purchase returns', CUSTOMER_REFUND:'Customer refunds', SUPPLIER_REFUND:'Supplier refunds',
  CUSTOMER_OPENING_CREDIT:'Opening customer credits', SUPPLIER_OPENING_ADVANCE:'Opening supplier advances', ACCOUNT_OPENING_CORRECTION:'Opening balance corrections',
  RECYCLING:'Recycling', MATERIAL_ADJUSTMENT:'Material adjustments', MATERIAL_DAMAGE:'Damaged materials', MATERIAL_COUNT:'Material counts',
};
const inventoryTypes = new Set<BusinessKind>(['PRODUCTION','ADJUSTMENT','DAMAGE','RECYCLING','MATERIAL_ADJUSTMENT','MATERIAL_DAMAGE','MATERIAL_COUNT']);
/// Records of materials alone, with no finished product on them.
const materialTypes = new Set<BusinessKind>(['RECYCLING','MATERIAL_ADJUSTMENT','MATERIAL_DAMAGE','MATERIAL_COUNT']);
const itemsOf = (row:Transaction)=>[...row.lines.map(l=>l.productName),...(row.kind==='PRODUCTION'?[]:row.supplies.map(l=>l.description))].join(', ');
/// Each quantity keeps its own unit; they are listed, never added up.
const quantitiesOf = (row:Transaction)=>materialTypes.has(row.kind)?row.supplies.map(l=>measure(row.kind==='MATERIAL_COUNT'?l.countedQuantity:l.quantity,l.unit)).join(' → '):String(row.lines[0]?.quantity??'');
const usedIn = (row:Transaction)=>row.supplies.map(l=>l.description+' '+measure(withoutSign(l.quantity),l.unit)).join(', ')||'Not recorded';
const basisLabels = {ENTERED:'Entered',ESTIMATED:'Estimated',MEASURED:'Measured',COUNTED:'Counted'};
/// Made from the document or credit they belong to, never on their own.
const derived: Partial<Record<BusinessKind,string>> = {
  SALE_RETURN:'Open the invoice the goods were sold on and choose “Return goods from customer”.',
  PURCHASE_RETURN:'Open the purchase bill the goods came on and choose “Return goods to supplier”.',
  CUSTOMER_REFUND:'Open the payment, return or credit that is being paid back.',
  SUPPLIER_REFUND:'Open the payment, return or advance that is being paid back.',
};
export const referenceFor = (row: Transaction)=>kindPrefix(row.kind)+'-'+row.number;
const accountsOf = (row: Transaction)=>[row.outgoing?.name,row.incoming?.name].filter(Boolean).join(' → ');
function transactionStatus(row: Transaction) {
  if(row.reversesId)return 'Reversal';
  if(row.reversal)return 'Reversed';
  if(row.state==='DRAFT')return 'Draft';
  if(row.state==='CANCELLED')return 'Cancelled';
  if(row.kind!=='PURCHASE')return 'Posted';
  if(row.returnStatus==='FULL')return 'Returned';
  return row.status==='PAID'?row.settlements.some(item=>!item.releasedOn)?'Settled':'Paid':row.status==='UNPAID'?'Unpaid':'Partially paid';
}

export function TransactionList({kind}: {kind:BusinessKind}) {
  const [{party,employee,product,material,category,search,status,from,to,page:number,size,min,max,sort,direction},set]=useListState({
    party:'',employee:'',product:'',material:'',category:'',search:'',status:'',from:'',to:'',page:1,size:20,min:'',max:'',sort:'date',direction:'desc',
  },{party:recordId,employee:recordId,product:recordId,material:recordId,category:recordId,from:businessDate,to:businessDate,status:statusFilter,
    sort:documentSort,direction:sortDirection});
  const [saving,setSaving]=useState(false);
  const [exportError,setExportError]=useState(false);
  const moneyRange=!inventoryTypes.has(kind);
  const validMoney=(v:string)=>/^\d{1,12}(?:\.\d{1,2})?$/.test(v);
  const rangeValid=!min||!max||Number(min)<=Number(max);
  const filters={kind,partyId:party,employeeId:employee,productId:product,materialId:material,categoryId:category,from,to,search,status,
    sort:['date','number','amount'].includes(sort)?sort:'date',direction:direction==='asc'?'asc':'desc',
    minAmount:moneyRange&&rangeValid&&validMoney(min)?min.replace(/^0+(?=\d)/,''):undefined,
    maxAmount:moneyRange&&rangeValid&&validMoney(max)?max.replace(/^0+(?=\d)/,''):undefined};
  const path='/erp/transactions';
  const load=useLoad(s=>page<Transaction>(path+apiQuery('/erp/transactions',{...filters,page:number,pageSize:size}),s),JSON.stringify([filters,number,size]));
  const inventory=inventoryTypes.has(kind),materials=materialTypes.has(kind);
  const supplier=['PURCHASE','SUPPLIER_PAYMENT','PURCHASE_RETURN','SUPPLIER_REFUND'].includes(kind);
  const customer=['CUSTOMER_PAYMENT','SALE_RETURN','CUSTOMER_REFUND'].includes(kind);
  const route=transactionRoutes[kind];
  const update=(key:'party'|'employee'|'product'|'material'|'category')=>(value:string)=>set({[key]:value,page:1});
  async function download(format:ExportFormat) {
    setSaving(true);setExportError(false);
    try {
      const rows=await wholeList(next=>page<Transaction>(path+apiQuery('/erp/transactions',{...filters,page:next,pageSize:100})));
      await exportRows(format,route.slice(1),['Reference','Date','Party','Items','Employee','Category','Status','Quantity',...(kind==='PRODUCTION'?['Materials used']:[]),'Amount (PKR)','Notes'],
        rows.map(r=>[referenceFor(r),showDay(r.date),r.partyName,itemsOf(r),r.employee?.name??null,
          r.category?.name??null,transactionStatus(r),inventory?quantitiesOf(r):null,...(kind==='PRODUCTION'?[usedIn(r)]:[]),inventory?null:r.amount,r.notes]));
    } catch {setExportError(true);}
    finally {setSaving(false);}
  }
  const filtered=!!(search||status||from||to||party||product||material||employee||category||min||max);
  return <section><PageHeader title={titles[kind]} actions={<>
    {kind==='CUSTOMER_PAYMENT'&&<ActionLink to="/customer-refunds">Refunds</ActionLink>}
    {kind==='SUPPLIER_PAYMENT'&&<ActionLink to="/supplier-refunds">Refunds</ActionLink>}
    {kind==='PURCHASE'&&<ActionLink to="/purchase-returns">Returns</ActionLink>}
    {kind==='PRODUCTION'&&<ActionLink to="/recycling">Recycling</ActionLink>}
    {materials&&<ActionLink to="/materials">Materials</ActionLink>}
    {kind==='CUSTOMER_PAYMENT'&&<ActionLink to="/sales/receipts">Invoice receipts</ActionLink>}
    {kind==='EXPENSE'&&<ActionLink to="/expense-categories">Categories</ActionLink>}
    <ExportButtons disabled={!load.data?.meta.total} busy={saving} download={format=>void download(format)}/>
    {!derived[kind]&&<ActionLink variant="primary" to={route+'/new'}>New {kindLabels[kind].toLowerCase()}</ActionLink>}
  </>}/>
  <Panel><FilterBar active={filtered}
    onClear={()=>set({search:'',status:'',from:'',to:'',party:'',product:'',material:'',employee:'',category:'',min:'',max:'',page:1})}>
    <SearchInput placeholder="Reference, name or notes…" value={search} onChange={search=>set({search,page:1})}/>
    <label className="ui-field">Status<select value={status} onChange={e=>set({status:e.target.value,page:1})}><option value="">All</option>
      {kind==='PURCHASE'?<><option value="OPEN">Awaiting payment</option><option value="PAID">Paid</option><option value="DRAFT">Draft</option></>:<option value="POSTED">Posted</option>}
      <option value="REVERSED">Reversed</option><option value="REVERSAL">Reversal</option></select></label>
    <DateFilter from={from} to={to} onChange={(from,to)=>set({from,to,page:1})}/>
    {moneyRange&&<AmountFilter min={min} max={max} onChange={(min,max)=>set({min,max,page:1})}/>}
  </FilterBar>
  {(supplier||customer||inventory||kind==='EXPENSE')&&<div className="form-grid list-pickers">
    {(supplier||customer)&&<Picker optional all source={supplier?'suppliers':'customers'} label={supplier?'Supplier filter':'Customer filter'} value={party} onChange={update('party')}/>}
    {(materials||kind==='PURCHASE'||kind==='PURCHASE_RETURN'||kind==='PRODUCTION')&&<Picker optional all source="materials" label="Material filter" value={material} onChange={update('material')}/>}
    {inventory&&!materials&&<Picker optional all source="products" label="Product filter" value={product} onChange={update('product')}/>}
    {kind==='PRODUCTION'&&<Picker optional all source="employees" label="Employee filter" value={employee} onChange={update('employee')}/>}
    {kind==='EXPENSE'&&<Picker optional all source="expense-categories" label="Category filter" value={category} onChange={update('category')}/>}
  </div>}
  {exportError&&<Notice tone="danger">Could not export the filtered records. Try again.</Notice>}
  <Result load={load}>{result=><><Table rows={result.data} rowHref={r=>'/transactions/'+r.id} sort={sort} direction={direction==='asc'?'asc':'desc'}
    onSort={column=>set({sort:column,direction:column===sort&&direction==='desc'?'asc':'desc',page:1})}
    filtered={filtered} emptyTitle={'No '+titles[kind].toLowerCase()+' yet'}
    emptyDescription={derived[kind]??'Records appear here once the first '+kindLabels[kind].toLowerCase()+' is saved.'}
    emptyAction={derived[kind]?undefined:<ActionLink variant="primary" to={route+'/new'}>New {kindLabels[kind].toLowerCase()}</ActionLink>} columns={[
    {key:'reference',label:'Reference',sort:'number',render:r=>referenceFor(r)},
    {key:'date',label:'Date',sort:'date',render:r=>showDay(r.date)},
    {key:'party',label:materials?'Material':inventory?'Product':supplier?'Supplier':customer?'Customer':kind==='EXPENSE'?'Category':'Account',
      render:r=>inventory?itemsOf(r):r.partyName||r.category?.name||accountsOf(r)},
    {key:'amount',label:inventory?'Quantity':'Amount',sort:inventory?undefined:'amount',render:r=>inventory?quantitiesOf(r):money(r.amount)},
    ...(kind==='PRODUCTION'?[{key:'used',label:'Materials used',render:usedIn}]:[]),
    {key:'status',label:'Status',render:r=><Status tone={r.reversal||r.reversesId?'warning':r.state==='POSTED'?'success':'neutral'}>{transactionStatus(r)}</Status>},
  ]}/><Pager meta={result.meta} change={(page,size)=>set({page,size})}/></>}</Result></Panel></section>;
}

export function TransactionNew({kind}: {kind:BusinessKind}) {
  const navigate=useRecordNavigate();
  const [params]=useSearchParams();
  const done=(result:Transaction)=>navigate('/transactions/'+result.id,{replace:true});
  const back=transactionRoutes[kind];
  const material=params.get('material')??'';
  return <section><PageHeader title={'New '+kindLabels[kind].toLowerCase()} actions={<Back to={back}/>}/>
    {derived[kind]?<Notice>{derived[kind]}</Notice>:kind==='PURCHASE'?<PurchaseForm back={back} done={done}/>:kind==='PRODUCTION'?<ProductionForm done={done}/>
      :kind==='RECYCLING'?<RecyclingForm done={done}/>:isCorrection(kind)?<CorrectionForm kind={kind} material={material} done={done}/>:<EntryForm kind={kind} done={done} party={params.get('party')??''}/>}
  </section>;
}

export function EntryForm({kind,done,party='',billId='',sourceId='',accountId='',inline=false}: {
  kind:BusinessKind;done:(result:Transaction)=>void;party?:string;billId?:string;sourceId?:string;accountId?:string;inline?:boolean;
}) {
  const [date,setDate]=useState(todayKarachi),[notes,setNotes]=useState(''),[reference,setReference]=useState('');
  const [amount,setAmount]=useState(''),[owner,setOwner]=useState(party),[account,setAccount]=useState(accountId),[destination,setDestination]=useState('');
  const [product,setProduct]=useState(''),[category,setCategory]=useState(''),[direction,setDirection]=useState('INCREASE');
  const correction=kind==='ACCOUNT_OPENING_CORRECTION';
  const state=useSave(createTransaction,done,true,kindLabels[kind]+' saved.');
  const inventory=inventoryTypes.has(kind);
  const supplier=['SUPPLIER_PAYMENT','SUPPLIER_OPENING','SUPPLIER_OPENING_ADVANCE'].includes(kind);
  const customer=['CUSTOMER_PAYMENT','CUSTOMER_OPENING','CUSTOMER_OPENING_CREDIT'].includes(kind);
  const opening=kind.includes('_OPENING')&&!correction;
  const reason=kind==='DAMAGE'||kind==='ADJUSTMENT'||correction;
  function build() {
    const base={requestId:crypto.randomUUID(),kind,date,notes,reference};
    if(inventory) {
      const negative=kind==='ADJUSTMENT'&&amount.startsWith('-');
      return {...base,productId:product,quantity:quantity(negative?amount.slice(1):amount)*(negative?-1:1)};
    }
    const value=cents(amount);
    if(value<=0n)throw new Error('Enter an amount greater than zero.');
    return {...base,amount:decimal(value),...(opening?{}:{accountId:account}),...(supplier?{supplierId:owner}:{}),
      ...(customer?{customerId:owner}:{}),...(billId?{billId}:{}),...(sourceId?{sourceId}:{}),...(correction?{direction}:{}),...(destination?{destinationId:destination}:{}),...(category?{categoryId:category}:{})};
  }
  const dirty=Boolean(amount||notes||reference||account!==accountId||destination||product||category||owner!==party)||date!==todayKarachi();
  return <Panel title={inline?kindLabels[kind]:undefined}><form data-unsaved={dirty||undefined} onSubmit={e=>{e.preventDefault();void state.save(build);}}>
    <fieldset className="form-grid" disabled={state.locked}>
      <DateField value={date} onChange={setDate}/>
      <Field label={inventory?'Quantity':'Amount (PKR)'} inputMode="decimal"
        required hint={kind==='ADJUSTMENT'?'Use a negative quantity to remove stock.':undefined} value={amount} onChange={e=>setAmount(e.target.value)}/>
      {inventory&&<Picker source="products" label="Product" value={product} onChange={setProduct}/>}
      {(supplier||customer)&&!billId&&!(opening&&inline&&party)&&<Picker source={supplier?'suppliers':'customers'} label={supplier?'Supplier':'Customer'} value={owner} onChange={setOwner} all/>}
      {correction&&<label className="ui-field">Change<select value={direction} onChange={e=>setDirection(e.target.value)}>
        <option value="INCREASE">The opening balance was too low</option><option value="DECREASE">The opening balance was too high</option></select></label>}
      {!inventory&&!opening&&!(correction&&accountId)&&<Picker source="accounts" label={kind==='TRANSFER'?'Source account':'Payment account'} value={account} onChange={setAccount}/>}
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
  return <section><PageHeader title={load.data?labelKind(load.data.kind)+' '+referenceFor(load.data):'Transaction'}
    actions={load.data&&<><Back to={transactionRoutes[load.data.kind]??'/'}/><PrintButton/></>}/>
    <Result load={load}>{row=><DetailContent key={[row.id,transactionStatus(row),row.outstanding,row.available,row.returns.length,row.refunds.length,row.lines[0]?.costCorrections.length].join()} row={row} reload={load.retry}/>}</Result>
  </section>;
}
function DetailContent({row,reload}: {row:Transaction;reload:()=>void}) {
  const isBill=row.kind==='PURCHASE',isReturn=row.kind==='SALE_RETURN'||row.kind==='PURCHASE_RETURN';
  const available=row.available!==null&&cents(row.available)>0n;
  const inventory=inventoryTypes.has(row.kind);
  const status=transactionStatus(row);
  const {reversible}=row;
  return <>
    <Document title={labelKind(row.kind)+' '+referenceFor(row)} issued={row.state==='DRAFT'||row.state==='CANCELLED'?undefined:row.issuedAs}>
      <div className="document-summary"><span>{row.partyName||row.category?.name||row.employee?.name||accountsOf(row)}</span><span>{showDay(row.date)}</span><Status>{status}</Status></div>
      {row.lines.length>0&&<Table rows={row.lines} columns={[
        {key:'name',label:'Product',render:r=>r.productName},{key:'quantity',label:'Quantity',render:r=>row.kind==='PURCHASE_RETURN'?Math.abs(r.quantity):r.quantity},
        ...(row.kind==='SALE_RETURN'?[{key:'damaged',label:'Of these, damaged',render:(r:Transaction['lines'][number])=>r.damagedQuantity??0}]:[]),
        ...(row.kind==='DAMAGE'?[{key:'cost',label:'Unit cost when recorded',render:(r:Transaction['lines'][number])=>r.unitCost===null?'Unknown':money(r.unitCost)},
          ...(row.lines.some(line=>line.costCorrections.length)?[{key:'corrected',label:'Cost supplied later',render:(r:Transaction['lines'][number])=>money(r.costCorrections.at(-1)?.correctedCost)}]:[])]:[]),
        ...(isBill&&row.returns.length?[{key:'returned',label:'Returned',render:(r:Transaction['lines'][number])=>r.returned}]:[]),
        ...(!inventory?[{key:'rate',label:'Unit rate',render:(r:Transaction['lines'][number])=>money(r.rate)},
          {key:'total',label:'Line total',render:(r:Transaction['lines'][number])=>money(r.total)}]:[]),
      ]}/>}
      {row.supplies.length>0&&<Table rows={row.supplies} columns={[
        {key:'name',label:row.kind==='PRODUCTION'?'Material used':isBill?'Material or service':'Material',render:r=>r.description},
        {key:'class',label:'Classification',render:r=>r.classification?classLabels[r.classification]:'Service or supply: '+(r.category?.name??'')},
        ...(row.kind==='MATERIAL_COUNT'?[{key:'book',label:'In the books',render:(r:Supply)=>measure(r.bookQuantity,r.unit)},{key:'counted',label:'Counted',render:(r:Supply)=>measure(r.countedQuantity,r.unit)}]:[]),
        {key:'quantity',label:row.kind==='MATERIAL_COUNT'?'Difference':'Quantity',render:r=>r.unit?measure(row.kind==='PURCHASE_RETURN'||row.kind==='PRODUCTION'?withoutSign(r.quantity):r.quantity,r.unit):'—'},
        ...(row.kind==='PRODUCTION'?[{key:'basis',label:'How known',render:(r:Supply)=>basisLabels[r.basis]}]:[]),
        ...(isBill&&row.returns.length?[{key:'returned',label:'Returned',render:(r:Supply)=>r.unit?measure(r.returned,r.unit):'—'}]:[]),
        ...(!inventory?[{key:'rate',label:'Rate',render:(r:Supply)=>r.unit?money(r.rate):'—'},{key:'total',label:'Line total',render:(r:Supply)=>money(r.total)}]:[]),
      ]}/>}
      {row.kind==='PRODUCTION'&&!row.supplies.length&&<p>Recorded before materials were tracked, so what was used is not known.</p>}
      <dl className="checks sales-totals">
        {(isBill||isReturn)&&<><div><dt>Subtotal</dt><dd>{money(row.subtotal)}</dd></div><div><dt>Discount</dt><dd>{money(row.discount)}</dd></div>
          <div><dt>Charges</dt><dd>{money(row.charges)}</dd></div></>}
        {!inventory&&<div><dt>Amount</dt><dd>{money(row.amount)}</dd></div>}
        {isBill&&row.state==='POSTED'&&!row.reversal&&!row.reversesId&&<div><dt>Outstanding</dt><dd>{money(row.outstanding??'0.00')}</dd></div>}
        {!isBill&&row.outstanding!==null&&!row.reversal&&!row.reversesId&&<div><dt>Outstanding</dt><dd>{money(row.outstanding)}</dd></div>}
        {row.available!==null&&!row.reversal&&!row.reversesId&&<div><dt>Unallocated</dt><dd>{money(row.available)}</dd></div>}
        {row.incoming&&<div><dt>Account credited</dt><dd>{row.incoming.name}</dd></div>}
        {row.outgoing&&<div><dt>Account debited</dt><dd>{row.outgoing.name}</dd></div>}
        {row.reference&&<div><dt>Reference</dt><dd>{row.reference}</dd></div>}
      </dl>
      {row.notes&&<p>{row.notes}</p>}
      {row.reversesId&&<ActionLink to={'/transactions/'+row.reversesId}>Original transaction</ActionLink>}
      {row.reversal&&<ActionLink to={'/transactions/'+row.reversal.id}>View reversal</ActionLink>}
      {row.billId&&<ActionLink to={'/transactions/'+row.billId}>View purchase bill</ActionLink>}
      {row.invoice&&<ActionLink to={'/sales/invoices/'+row.invoice.id}>Original invoice INV-{row.invoice.number}</ActionLink>}
      {row.source&&<ActionLink to={'/transactions/'+row.source.id}>{isReturn?'Original bill':'Refunded from'} {kindPrefix(row.source.kind)}-{row.source.number}</ActionLink>}
    </Document>
    {row.payments.length>0&&<Panel title="Bill payments"><Table rows={row.payments} rowHref={r=>'/transactions/'+r.id} columns={[
      {key:'reference',label:'Voucher',render:r=>'VCH-'+r.number},
      {key:'amount',label:'Amount',render:r=>money(r.amount)},{key:'type',label:'Type',render:r=>r.reversesId?'Reversal':'Payment'},
    ]}/></Panel>}
    <Allocations rows={row.allocations} side="target" done={reload}/>
    <Allocations rows={row.settlements} side="source" done={reload}/>
    <ChildTable title="Returns" rows={row.returns} prefix="PRN"/>
    <ChildTable title="Refunds" rows={row.refunds} prefix="RFD"/>
    {available&&<AllocateForm row={row} done={reload}/>}
    {available&&<EntryForm kind={row.customerId?'CUSTOMER_REFUND':'SUPPLIER_REFUND'} sourceId={row.id} inline done={reload}/>}
    {row.kind==='DAMAGE'&&!row.reversesId&&row.lines[0]?.unitCost===null&&<CostCorrection row={row} done={reload}/>}
    {row.acceptsReturn&&<ReturnForm purchase path={'/erp/transactions/'+row.id} lines={row.supplies.length?row.supplies.filter(line=>line.materialId).map(line=>({...line,productName:line.description})):row.lines} done={reload}/>}
    {isBill&&row.state==='DRAFT'&&<IssueForm verb="Receive purchase" saved="Purchase received." post={body=>resource('/erp/transactions/'+row.id+'/receive','POST',body)} done={reload}/>}
    {isBill&&row.acceptsPayment&&row.supplierId&&
      <EntryForm kind="SUPPLIER_PAYMENT" billId={row.id} party={row.supplierId} inline done={reload}/>}
    {reversible&&<ReversalForm label={row.state==='DRAFT'?'Cancel draft':isBill?'Reverse bill and return stock':'Reverse transaction'}
      note={row.allocations.some(item=>!item.releasedOn)?'What this settles will be outstanding again.':undefined}
      saved={row.state==='DRAFT'?'Draft cancelled.':isBill?'Bill reversed and stock returned.':'Transaction reversed.'}
      post={body=>resource('/erp/transactions/'+row.id+'/reverse','POST',body)} done={reload}/>}
  </>;
}
