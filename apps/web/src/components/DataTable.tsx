import type { ReactNode } from 'react';
import { Button, EmptyState, LoadingState, Notice } from './ui';
export type Column<T>={key:string;label:string;render:(row:T)=>ReactNode;sort?:'name'|'code'|'updatedAt'};
export function DataTable<T extends {id:string}>({columns,rows,loading,error,retry,sort,direction,onSort}:{columns:Column<T>[];rows:T[];loading:boolean;error:string;retry:()=>void;sort:string;direction:'asc'|'desc';onSort:(sort:'name'|'code'|'updatedAt')=>void}){
 if(loading)return <LoadingState label="Loading records…"/>;
 if(error)return <><Notice tone="danger">{error}</Notice><Button variant="secondary" onClick={retry}>Retry</Button></>;
 if(!rows.length)return <EmptyState title="No records found" description="Try changing your search or filters, or add a new record."/>;
 return <div className="table-scroll" tabIndex={0} role="region" aria-label="Records table"><table className="business-table"><thead><tr>{columns.map(c=><th key={c.key} scope="col" aria-sort={c.sort===sort?(direction==='asc'?'ascending':'descending'):undefined}>{c.sort?<button type="button" className="table-sort" onClick={()=>onSort(c.sort!)}>{c.label}{c.sort===sort?(direction==='asc'?' ↑':' ↓'):' ↕'}</button>:c.label}</th>)}</tr></thead><tbody>{rows.map(row=><tr key={row.id}>{columns.map(c=><td key={c.key}>{c.render(row)}</td>)}</tr>)}</tbody></table></div>;
}
export function Pagination({page,pageSize,total,totalPages,onPage,onPageSize,disabled}:{page:number;pageSize:number;total:number;totalPages:number;onPage:(n:number)=>void;onPageSize:(n:number)=>void;disabled:boolean}){
 return <div className="table-pagination"><span aria-live="polite">{total?`${(page-1)*pageSize+1}–${Math.min(page*pageSize,total)} of ${total}`:'0 records'}</span><label>Rows <select value={pageSize} disabled={disabled} onChange={e=>onPageSize(Number(e.target.value))}>{[10,20,50,100].map(n=><option key={n}>{n}</option>)}</select></label><div className="record-actions"><Button variant="secondary" disabled={disabled||page<=1} onClick={()=>onPage(page-1)}>Previous</Button><span>Page {page} of {Math.max(1,totalPages)}</span><Button variant="secondary" disabled={disabled||page>=totalPages} onClick={()=>onPage(page+1)}>Next</Button></div></div>;
}
