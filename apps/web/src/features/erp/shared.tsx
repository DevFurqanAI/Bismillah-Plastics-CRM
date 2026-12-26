import { BackButton } from '../../app/record-navigation';
export { Picker } from '../../components/RecordPicker';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Printer, Download } from 'lucide-react';
import { Button, EmptyState, Field, LoadingState, Notice, Panel, useNotification } from '../../components/ui';
import { DataTable, Pagination, type Column, type RowDestination } from '../../components/DataTable';
import { BusinessError } from '../masters/master-api';
import { formatPkr } from '../masters/master-model';
import { todayKarachi } from '../sales/sales-model';
import { getSettings, type BusinessKind, type Meta } from './api';

export const errorText = (e: unknown) => e instanceof Error ? e.message : 'Unexpected error.';
export const isoDay = (s: string) => s.slice(0,10);
export const money = (s: string | null | undefined) => s == null ? 'Unavailable' : formatPkr(s);
export const kindLabels: Record<BusinessKind, string> = {
  PURCHASE: 'Purchase bill', SUPPLIER_PAYMENT: 'Supplier payment', CUSTOMER_PAYMENT: 'Customer payment',
  SUPPLIER_OPENING: 'Opening payable', CUSTOMER_OPENING: 'Opening receivable', PRODUCTION: 'Production',
  ADJUSTMENT: 'Stock adjustment', DAMAGE: 'Damaged stock', EXPENSE: 'Expense', CONTRIBUTION: 'Owner contribution',
  WITHDRAWAL: 'Owner withdrawal', TRANSFER: 'Account transfer',
};
export const labelKind = (kind: string) => kindLabels[kind as BusinessKind] ?? kind.toLowerCase().replaceAll('_', ' ').replace(/^./, c => c.toUpperCase());

export function useLoad<T>(load: (signal: AbortSignal) => Promise<T>, key: string) {
  const [state, setState] = useState<{key: string; data?: T; error?: string}>({key: ''});
  const [attempt, setAttempt] = useState(0);
  const version = JSON.stringify([key, attempt]);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal).then(data => {
      if (!controller.signal.aborted) setState({key: version, data});
    }).catch(e => {if (!controller.signal.aborted) setState({key: version, error: errorText(e)});});
    return () => controller.abort();
  }, [version]);
  return {data: state.key === version ? state.data : undefined, error: state.key === version ? state.error : undefined,
    loading: state.key !== version, retry: () => setAttempt(n => n + 1)};
}
export function Result<T>({load, children}: {load: ReturnType<typeof useLoad<T>>; children: (data: T) => ReactNode}) {
  if (load.loading) return <LoadingState/>;
  if (load.error !== undefined) return <EmptyState error title="Couldn’t load this view" description={load.error} action={<Button variant="secondary" onClick={load.retry}>Try again</Button>}/>;
  return load.data === undefined ? null : <>{children(load.data)}</>;
}

export function useSave<T>(submit: (body: object) => Promise<T>, done: (value: T) => void, idempotent = true) {
  const notify=useNotification();
  const lock = useRef(false);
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
      done(result);
      notify({text:'Changes saved.',tone:'success'});
    } catch (e) {
      setMessage(errorText(e));
      if (e instanceof BusinessError) {
        setFields(e.fields);
        if (e.status >= 400 && e.status < 500 && e.code !== 'REQUEST_REUSED' && e.code !== 'TRANSACTION_CONFLICT') freeze(undefined);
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
    {state.frozen && !state.busy && <Notice tone="warning">{state.needsReload ? 'Save could not be confirmed. Check the record before submitting again.' : 'Save could not be confirmed. Retry the same submission with the button below.'}</Notice>}</>;
}

export function Table<T extends {id:string},S extends string=string>({columns,rows,rowHref,rowLabel,onRowOpen,sort,onSort,direction}:{
  columns:Column<T,S>[];rows:T[];rowHref?:RowDestination<T>;rowLabel?:(row:T)=>string;onRowOpen?:(row:T)=>(()=>void)|undefined;sort?:string;onSort?:(key:S)=>void;direction?:'asc'|'desc';
}) {
  return <DataTable columns={columns} rows={rows} rowHref={rowHref} rowLabel={rowLabel} onRowOpen={onRowOpen} sort={sort} onSort={onSort} direction={direction}/>;
}
export function Pager({meta,change}:{meta:Meta;change:(page:number,size:number)=>void}) {
  const last=Math.max(1,meta.totalPages);
  useEffect(()=>{if(meta.page>last)change(last,meta.pageSize);},[meta.page,last,meta.pageSize]);
  return <Pagination {...meta} disabled={meta.page>last} onPage={p=>change(p,meta.pageSize)} onPageSize={size=>change(1,size)}/>;
}
export function DateField({value,onChange,label='Business date'}: {value: string; onChange: (day: string) => void; label?: string}) {
  return <Field label={label} type="date" required max={todayKarachi()} value={value} onChange={e=>onChange(e.target.value)}/>;
}
export function Notes({value,onChange,label='Notes',required=false}: {value: string; onChange: (v: string) => void; label?: string; required?: boolean}) {
  return <label className="ui-field">{label}<textarea rows={3} required={required} maxLength={500} value={value} onChange={e=>onChange(e.target.value)}/></label>;
}
export function PrintButton({label='Print'}: {label?: string}) {
  return <Button variant="secondary" onClick={()=>window.print()}><Printer size={16}/>{label}</Button>;
}
export function Document({title, children}: {title: string; children: ReactNode}) {
  const settings = useLoad(getSettings, 'document-brand');
  return <div className="invoice-print"><Panel>
    <div className="invoice-brand"><img src="/brand/emblem.png" alt=""/><div><h2>{settings.data?.name ?? 'Bismillah Plastics'}</h2><p>{title}</p></div></div>
    {settings.data && <div className="document-contact">{[settings.data.address,settings.data.phone,settings.data.email].filter(Boolean).join(' · ')}</div>}
    {children}
    {settings.data?.invoiceFooter && <p className="document-footer">{settings.data.invoiceFooter}</p>}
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
