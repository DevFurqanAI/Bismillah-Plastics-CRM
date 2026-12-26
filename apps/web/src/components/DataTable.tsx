import type { MouseEvent, ReactNode } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronsUpDown, ChevronUp } from 'lucide-react';
import { RecordLink } from '../app/record-navigation';
import { Button, EmptyState, LoadingState } from './ui';

export type Column<T,S extends string=string>={key:string;label:string;render:(row:T)=>ReactNode;sort?:S;align?:'end';compact?:boolean};
export type RowDestination<T>=(row:T)=>string|null|undefined;
// Right-alignment is inferred from the column key as a convenience. It is a
// guess, so any money column whose key is not listed should set align:'end'
// explicitly rather than rely on this.
const numericColumns=new Set(['amount','balance','charges','cogs','cost','costPrice','credit','debit','discount','due','gross','net','opening','outstanding','paid','price','qty','quantity','rate','received','sellingPrice','stock','subtotal','threshold','total','valuation','value']);
export function DataTable<T extends {id:string},S extends string=string>({columns,rows,loading=false,error,retry,sort,direction='asc',onSort,rowHref,rowLabel,onRowOpen,mobileCards=true,filtered=false,emptyTitle,emptyDescription,emptyAction}:{
 columns:Column<T,S>[];rows:T[];loading?:boolean;error?:string;retry?:()=>void;sort?:string;direction?:'asc'|'desc';onSort?:(sort:S)=>void;
 onRowOpen?:(row:T)=>(()=>void)|undefined;rowHref?:RowDestination<T>;rowLabel?:(row:T)=>string;mobileCards?:boolean;
 /** True when a search or filter is narrowing the list, so the empty state can
  * tell "nothing matches" apart from "nothing exists yet". */
 filtered?:boolean;emptyTitle?:string;emptyDescription?:string;emptyAction?:ReactNode;
}){
  if(loading)return <LoadingState label="Loading records…"/>;
  if(error)return <EmptyState error title="Couldn’t load records" description={error} action={retry&&<Button variant="secondary" onClick={retry}>Try again</Button>}/>;
  // Telling someone to change filters they have not set is confusing on a
  // first run, and offering "create one" when a filter is hiding rows is worse.
  if(!rows.length)return filtered
    ?<EmptyState title="No matching records" description="No records match the current search or filters. Clear them to see everything."/>
    :<EmptyState title={emptyTitle??'No records yet'} description={emptyDescription??'Records will appear here once they are created.'} action={emptyAction}/>;
  const isNumeric=(column:Column<T,S>)=>column.align==='end'||numericColumns.has(column.key);
  function activate(event:MouseEvent<HTMLTableRowElement>){
    if(event.button!==0||event.defaultPrevented||event.shiftKey||event.ctrlKey||event.metaKey||event.altKey)return;
    if((event.target as Element).closest('a,button,input,select,textarea,summary,label,[contenteditable],[data-row-ignore]'))return;
    if(window.getSelection()?.toString())return;
    event.currentTarget.querySelector<HTMLElement>('[data-record-focus]')?.click();
  }
  return <div className={`table-scroll ${mobileCards&&(rowHref||onRowOpen)?'table-mobile-cards':''}`} tabIndex={0} role="region" aria-label="Records table">
    <table className="business-table"><thead><tr>{columns.map(c=>{
      const Icon=c.sort!==sort?ChevronsUpDown:direction==='asc'?ChevronUp:ChevronDown;
      return <th key={c.key} scope="col" className={isNumeric(c)?'numeric':undefined} aria-sort={c.sort&&c.sort===sort?(direction==='asc'?'ascending':'descending'):undefined}>
        {c.sort&&onSort?<button type="button" className="table-sort" onClick={()=>onSort(c.sort!)}>{c.label}<Icon size={14}/></button>:c.label}</th>;
    })}</tr></thead><tbody>{rows.map(row=>{
      const path=rowHref?.(row);
      const perform=onRowOpen?.(row);
      return <tr key={row.id} className={path||perform?'record-row':undefined} onClick={path||perform?activate:undefined}>{columns.map((c,i)=>
        <td key={c.key} data-label={i>0?c.label:undefined} className={isNumeric(c)?'numeric':undefined}>{i===0&&path
          ?<RecordLink className="record-title" to={path} record={row.id} aria-label={rowLabel?.(row)}>{c.render(row)}<ChevronRight size={14} aria-hidden="true"/></RecordLink>
          :i===0&&perform?<button type="button" className="record-title" data-record-focus={row.id} onClick={perform}>{c.render(row)}<ChevronRight size={14}/></button>:c.render(row)}</td>)}</tr>;
    })}</tbody></table>
  </div>;
}
export function Pagination({page,pageSize,total,totalPages,onPage,onPageSize,disabled}:{page:number;pageSize:number;total:number;totalPages:number;onPage:(n:number)=>void;onPageSize:(n:number)=>void;disabled:boolean}){
 return <div className="table-pagination"><span aria-live="polite">{total?`Showing ${(page-1)*pageSize+1}–${Math.min(page*pageSize,total)} of ${total.toLocaleString()}`:'0 records'}</span>
   <label>Rows <select value={pageSize} disabled={disabled} onChange={e=>onPageSize(Number(e.target.value))}>{[10,20,50,100].map(n=><option key={n}>{n}</option>)}</select></label>
   <div className="record-actions"><Button variant="secondary" size="sm" disabled={disabled||page<=1} onClick={()=>onPage(page-1)}><ChevronLeft size={15}/> Previous</Button>
     <span>{page} / {Math.max(1,totalPages)}</span><Button variant="secondary" size="sm" disabled={disabled||page>=totalPages} onClick={()=>onPage(page+1)}>Next <ChevronRight size={15}/></Button></div>
 </div>;
}
