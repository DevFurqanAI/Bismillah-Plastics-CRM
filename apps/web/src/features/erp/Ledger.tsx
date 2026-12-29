import { request } from '../masters/master-api';
import { useState } from 'react';
import { useListState } from '../../app/list-state';
import { DateFilter,FilterBar } from '../../components/Filters';
import { Button, Notice, PageHeader, Panel } from '../../components/ui';
import { type Page } from './api';
import { apiQuery, businessDate, recordId } from '../../app/query-contract';
import { EntryForm } from './Transactions';
import { PartyPosition } from './Settlement';
import { wholeList } from '../../app/whole-list';
import { Back, Document, Pager, Picker, PrintButton, Result, Table, ExportButtons, exportRows, type ExportFormat, showDay, labelKind, money, useLoad } from './shared';

type Entry = {id:string; date:string; kind:string; reference:string; notes:string; amount:string; balance:string};
type LedgerResponse = Page<Entry> & {name:string; balance:string; opening:string};
const getLedger = async (path:string,signal?:AbortSignal) => {
  return await request(path,'GET',undefined,signal) as LedgerResponse;
};
const captions = {customers:'Customer ledger',suppliers:'Supplier ledger',accounts:'Account statement'};
function sourceLink(row:Entry) {
  const id=row.id.split(':')[0];
  if(row.kind==='OPENING')return null;
  if(row.kind==='INVOICE')return '/sales/invoices/'+id;
  if(row.kind==='CUSTOMER_RECEIPT'||row.kind==='RECEIPT_REVERSAL')return '/sales/receipts/'+id;
  return '/transactions/'+id;
}
function split(value:string) {return value.startsWith('-')?['0.00',value.slice(1)]:[value,'0.00'];}
/// Spells out what the closing balance means, because the sign reads the
/// opposite way on a customer, a supplier and an account.
function balanceMeaning(scope:'customers'|'suppliers'|'accounts',balance:string) {
  const amount=Number(balance);
  if(!Number.isFinite(amount)||amount===0)return 'This ledger is settled in full.';
  const owed=amount>0;
  if(scope==='customers')return owed?'The customer owes this amount.':'The customer is in credit by this amount.';
  if(scope==='suppliers')return owed?'This amount is payable to the supplier.':'An advance is held with the supplier.';
  return owed?'Funds available in this account.':'This account is overdrawn.';
}
export function Ledger({scope,fixedId}: {scope:'customers'|'suppliers'|'accounts';fixedId?:string}) {
  const [{party:selected},set]=useListState({party:'',page:1},{party:recordId});
  const setSelected=(party:string)=>set({party,page:1});
  const id=fixedId??selected;
  return <section><PageHeader title={captions[scope]} actions={scope==='accounts'?<Back to="/accounts" label="Accounts"/>:<Back to={scope==='customers'?'/customers':'/suppliers'}/>}/>
    {!fixedId&&<Panel><Picker source={scope} label={scope==='customers'?'Customer':scope==='suppliers'?'Supplier':'Account'} value={selected} onChange={setSelected} all optional/></Panel>}
    {id&&<LedgerRecords key={scope+id} scope={scope} id={id}/>}
  </section>;
}
function LedgerRecords({scope,id}: {scope:'customers'|'suppliers'|'accounts';id:string}) {
  const [{from,to,page:number,size},set]=useListState({from:'',to:'',page:1,size:20},{from:businessDate,to:businessDate});
  const [opening,setOpening]=useState(false),[owing,setOwing]=useState(true),[exporting,setExporting]=useState(false),[exportError,setExportError]=useState(false);
  const path='/erp/ledgers/'+scope+'/'+id;
  const load=useLoad(s=>getLedger(path+apiQuery('/erp/ledgers',{from,to,page:number,pageSize:size}),s),[path,from,to,number,size].join('/'));
  const account=scope==='accounts';
  const headers=['Date','Entry','Reference',account?'Money in':'Debit',account?'Money out':'Credit','Balance','Notes'];
  async function download(format:ExportFormat) {
    setExporting(true);setExportError(false);
    try {
      const rows=await wholeList<Entry>(p=>getLedger(path+apiQuery('/erp/ledgers',{from,to,page:p,pageSize:100})));
      await exportRows(format,scope+'-statement',headers,rows.map(r=>[showDay(r.date),labelKind(r.kind),r.reference,...split(r.amount),r.balance,r.notes]));
    }catch{setExportError(true);}finally{setExporting(false);}
  }
  return <>
    <Panel><FilterBar active={!!(from||to)} onClear={()=>set({from:'',to:'',page:1})}>
      <DateFilter from={from} to={to} onChange={(from,to)=>set({from,to,page:1})}/>
      <PrintButton label="Print or save page as PDF"/>
      <ExportButtons disabled={!load.data?.meta.total} busy={exporting} download={format=>void download(format)}/>
      <Button variant="secondary" onClick={()=>setOpening(!opening)}>{opening?'Close opening balance form':account?'Correct opening balance':'Record opening balance'}</Button>
    </FilterBar>{exportError&&<Notice tone="danger">The export failed. Try again.</Notice>}</Panel>
    {opening&&!account&&<Panel><label className="ui-field">When you started using this system<select value={owing?'owing':'credit'} onChange={e=>setOwing(e.target.value==='owing')}>
      <option value="owing">{scope==='customers'?'The customer owed us money':'We owed the supplier money'}</option>
      <option value="credit">{scope==='customers'?'We held credit for the customer':'We had paid the supplier in advance'}</option></select></label></Panel>}
    {opening&&<EntryForm key={String(owing)} inline {...(account?{kind:'ACCOUNT_OPENING_CORRECTION' as const,accountId:id}
      :{party:id,kind:scope==='customers'?owing?'CUSTOMER_OPENING' as const:'CUSTOMER_OPENING_CREDIT' as const:owing?'SUPPLIER_OPENING' as const:'SUPPLIER_OPENING_ADVANCE' as const})}
      done={()=>{setOpening(false);load.retry();}}/>}
    <Result load={load}>{result=><><Document title={captions[scope]+' · '+result.name}>
      <div className="document-summary"><span>{from?showDay(from):'From first entry'} to {to?showDay(to):'today'}</span><span>Page {result.meta.page} of {Math.max(1,result.meta.totalPages)}</span></div>
      <dl className="checks sales-totals"><div><dt>Balance before range</dt><dd>{money(result.opening)}</dd></div>
        <div><dt>Balance through end date</dt><dd>{money(result.balance)}</dd></div></dl>
      {/* The same figure means opposite things per ledger, so say which. */}
      <p className="ledger-meaning">{balanceMeaning(scope,result.balance)}</p>
      <Table rows={result.data.map(r=>({...r,id:r.id+':'+r.kind}))} rowHref={sourceLink} rowLabel={r=>r.reference||labelKind(r.kind)}
        filtered={!!(from||to)} emptyTitle="No entries" emptyDescription={account?'This account has no postings yet.':'This ledger has no postings yet. Record an opening balance or a transaction to start it.'} columns={[
        {key:'ref',label:headers[2],render:r=>r.reference||labelKind(r.kind)},
        {key:'date',label:headers[0],render:r=>showDay(r.date)},{key:'kind',label:headers[1],render:r=>labelKind(r.kind)},{key:'debit',label:headers[3],render:r=>money(split(r.amount)[0])},
        {key:'credit',label:headers[4],render:r=>money(split(r.amount)[1])},{key:'balance',label:headers[5],render:r=>money(r.balance)},
        {key:'notes',label:headers[6],render:r=>r.notes||'—'},
      ]}/>
    </Document><div className="no-print"><Pager meta={result.meta} change={(page,size)=>set({page,size})}/></div>
      {!account&&<PartyPosition key={result.balance+result.meta.total} scope={scope} id={id}/>}</>}</Result>
  </>;
}
