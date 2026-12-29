import { BackButton } from '../../app/record-navigation';
export { Picker } from '../../components/RecordPicker';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Printer, Download } from 'lucide-react';
import { Button, DateInput, Field, Notice, Panel, useNotification } from '../../components/ui';
import { DataTable, Pagination, type Column, type RowDestination } from '../../components/DataTable';
import { BusinessError } from '../masters/master-api';
import { keptOnDevice, provesUnsaved } from '../../app/submissions';
import { formatPkr } from '../masters/master-model';
import { todayKarachi } from '../sales/sales-model';
import { getSettings, type BusinessKind, type IssuedAs, type Meta } from './api';

import { errorText, useLoad, Result } from '../../app/data';
export { errorText, useLoad, Result };
export { showDay } from '../../app/dates';
export const isoDay = (s: string) => s.slice(0,10);
export const money = (s: string | null | undefined) => s == null ? 'Unavailable' : formatPkr(s);
export const kindLabels: Record<BusinessKind, string> = {
  PURCHASE: 'Purchase bill', SUPPLIER_PAYMENT: 'Supplier payment', CUSTOMER_PAYMENT: 'Customer payment',
  SUPPLIER_OPENING: 'Opening payable', CUSTOMER_OPENING: 'Opening receivable', PRODUCTION: 'Production',
  ADJUSTMENT: 'Stock adjustment', DAMAGE: 'Damaged stock', EXPENSE: 'Expense', CONTRIBUTION: 'Owner contribution',
  WITHDRAWAL: 'Owner withdrawal', TRANSFER: 'Account transfer',
  SALE_RETURN: 'Sales return', PURCHASE_RETURN: 'Purchase return', CUSTOMER_REFUND: 'Customer refund', SUPPLIER_REFUND: 'Supplier refund',
  CUSTOMER_OPENING_CREDIT: 'Opening customer credit', SUPPLIER_OPENING_ADVANCE: 'Opening supplier advance',
  ACCOUNT_OPENING_CORRECTION: 'Opening balance correction', RECYCLING: 'Recycling',
  MATERIAL_ADJUSTMENT: 'Material adjustment', MATERIAL_DAMAGE: 'Material damage', MATERIAL_COUNT: 'Material count',
};
const prefixes: Record<string, string> = {INVOICE: 'INV', PURCHASE: 'BILL', CUSTOMER_PAYMENT: 'REC', SUPPLIER_PAYMENT: 'VCH', SALE_RETURN: 'SRN', PURCHASE_RETURN: 'PRN',
  CUSTOMER_REFUND: 'RFD', SUPPLIER_REFUND: 'RFD'};
export const kindPrefix = (kind: string) => prefixes[kind] ?? 'TXN';
export const labelKind = (kind: string) => kindLabels[kind as BusinessKind] ?? kind.toLowerCase().replaceAll('_', ' ').replace(/^./, c => c.toUpperCase());

/// `saved` is the confirmation the toast shows. It defaults to the generic
/// wording, but callers should name what happened — "Changes saved." after
/// reversing a bill tells nobody that the bill was reversed.
export function useSave<T>(submit: (body: object) => Promise<T>, done: (value: T) => void, idempotent = true, saved = 'Changes saved.') {
  const notify=useNotification();
  const lock = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {mounted.current = true; return () => {mounted.current = false;};}, []);
  const [frozen, freeze] = useState<object>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [fields, setFields] = useState<Record<string,string>>({});
  useEffect(() => {
    if (!frozen) return;
    const warn = (e: BeforeUnloadEvent) => {e.preventDefault(); e.returnValue = '';};
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [frozen]);
  async function save(build: () => object) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage('');
    setFields({});
    try {
      const body = frozen ?? build();
      if (idempotent) freeze(body);
      const result = await submit(body);
      freeze(undefined);
      // Someone who has moved on is told it was saved, not taken back to it.
      if (mounted.current) done(result);
      notify({text:saved,tone:'success'});
    } catch (e) {
      setMessage(errorText(e));
      if (e instanceof BusinessError) {
        setFields(e.fields);
        if (idempotent ? provesUnsaved(e, Boolean(frozen)) : e.status >= 400 && e.status < 500) freeze(undefined);
        else if (!idempotent) freeze({});
      }
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  return {busy, frozen, message, fields, save, locked: busy || Boolean(frozen), needsReload: !idempotent && Boolean(frozen)};
}
export function SaveStatus({state}: {state: {message: string; fields: Record<string,string>; frozen?: object; busy: boolean; needsReload?: boolean}}) {
  return <>{state.message && <Notice tone="danger">{state.message}{Object.keys(state.fields).length > 0 && <ul className="field-errors">
    {Object.entries(state.fields).map(([key,value]) => <li key={key}>{key.replace(/([a-z])([A-Z])/g,'$1 $2')}: {value}</li>)}</ul>}</Notice>}
    {state.frozen && !state.busy && <Notice tone="warning">{state.needsReload ? 'Save could not be confirmed. Check the record before submitting again.' : keptOnDevice() ? 'Save could not be confirmed. Retry the same submission with the button below, or leave it and finish it later from Unconfirmed entries.'
      : 'Save could not be confirmed, and this browser refused to store the entry. Keep this page open and retry with the button below. If the page closes, look for the entry in the CRM before entering it again.'}</Notice>}</>;
}

export function Table<T extends {id:string},S extends string=string>({columns,rows,rowHref,rowLabel,onRowOpen,sort,onSort,direction,filtered,emptyTitle,emptyDescription,emptyAction}:{
  columns:Column<T,S>[];rows:T[];rowHref?:RowDestination<T>;rowLabel?:(row:T)=>string;onRowOpen?:(row:T)=>(()=>void)|undefined;sort?:string;onSort?:(key:S)=>void;direction?:'asc'|'desc';
  filtered?:boolean;emptyTitle?:string;emptyDescription?:string;emptyAction?:ReactNode;
}) {
  return <DataTable columns={columns} rows={rows} rowHref={rowHref} rowLabel={rowLabel} onRowOpen={onRowOpen} sort={sort} onSort={onSort} direction={direction}
    filtered={filtered} emptyTitle={emptyTitle} emptyDescription={emptyDescription} emptyAction={emptyAction}/>;
}
export function Pager({meta,change}:{meta:Meta;change:(page:number,size:number)=>void}) {
  const last=Math.max(1,meta.totalPages);
  useEffect(()=>{if(meta.page>last)change(last,meta.pageSize);},[meta.page,last,meta.pageSize]);
  return <Pagination {...meta} disabled={meta.page>last} onPage={p=>change(p,meta.pageSize)} onPageSize={size=>change(1,size)}/>;
}
export function DateField({value,onChange,label='Business date'}: {value: string; onChange: (day: string) => void; label?: string}) {
  return <DateInput label={label} required max={todayKarachi()} value={value} onChange={onChange}/>;
}
export function Notes({value,onChange,label='Notes',required=false}: {value: string; onChange: (v: string) => void; label?: string; required?: boolean}) {
  return <label className="ui-field">{label}<textarea rows={3} required={required} maxLength={500} value={value} onChange={e=>onChange(e.target.value)}/></label>;
}
export function PrintButton({label='Print or save as PDF'}: {label?: string}) {
  return <Button variant="secondary" onClick={()=>window.print()}><Printer size={16}/>{label}</Button>;
}
/// `issued` is what the document was issued with. Null means it was never
/// kept, which the document then says; leave it out for drafts and reports.
export function Document({title, children, issued}: {title: string; children: ReactNode; issued?: IssuedAs}) {
  const settings = useLoad(getSettings, 'document-brand');
  const now = settings.data;
  const brand = issued ? issued.business : now && {...now, footer: now.invoiceFooter};
  const party = issued?.party;
  return <div className="invoice-print"><Panel>
    <div className="invoice-brand"><img src="/brand/emblem.png" alt=""/><div><h2>{brand?.name ?? 'Bismillah Plastics'}</h2><p>{title}</p></div></div>
    {brand && <div className="document-contact">{[brand.address,brand.phone,brand.email].filter(Boolean).join(' · ')}</div>}
    {party && [party.address,party.city,party.phone,party.email].some(Boolean) && <p className="document-party">{party.name}: {[party.address,party.city,party.phone,party.email].filter(Boolean).join(' · ')}</p>}
    {children}
    {brand?.footer && <p className="document-footer">{brand.footer}</p>}
    {issued === null && <p className="document-footer">Business details shown are current. Those at the time of issue were not recorded.</p>}
  </Panel></div>;
}
export const Back = BackButton;
export function exportCsv(filename: string, headers: string[], rows: (string|number|null)[][]) {
  const cell = (x: string|number|null) => {
    let text = String(x ?? '');
    if (typeof x === 'string' && /^\s*[=+\-@\t\r\n]/.test(x) && !/^-?\d+(?:\.\d+)?$/.test(x)) text = "'" + text;
    return '"' + text.replaceAll('"','""') + '"';
  };
  const data = [headers, ...rows].map(row => row.map(cell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\ufeff',data], {type:'text/csv;charset=utf-8'}));
  const a = document.createElement('a');
  a.href = url; a.download = filename + '.csv'; a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

export type ExportFormat = 'csv' | 'xlsx';
export async function exportRows(format: ExportFormat, filename: string, headers: string[], rows: (string|number|null)[][]) {
  if (format === 'csv') {
    exportCsv(filename, headers, rows);
    return;
  }
  const {default: writeExcelFile} = await import('write-excel-file/browser');
  const header = headers.map(value=>({value,fontWeight:'bold' as const,backgroundColor:'#E9F8EF'}));
  // Keep PKR strings exact, and write user-entered strings as cells, with no formula type.
  const cells = rows.map(row=>row.map(value=>value==null ? null : {value}));
  await writeExcelFile([header,...cells]).toFile(filename+'.xlsx');
}
export function ExportButtons({disabled,busy,download}: {disabled: boolean;busy: boolean;download: (format: ExportFormat)=>void}) {
  return <div className="record-actions"><Button variant="secondary" disabled={disabled||busy} onClick={()=>download('csv')}><Download size={15}/> CSV</Button>
    <Button variant="secondary" disabled={disabled||busy} onClick={()=>download('xlsx')}><Download size={15}/> Excel</Button>{busy&&<small role="status">Preparing export…</small>}</div>;
}
