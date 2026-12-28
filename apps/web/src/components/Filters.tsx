import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Search, X } from 'lucide-react';
import { dayBefore, todayKarachi } from '../features/sales/sales-model';
import { Button, Field } from './ui';

/// Pure and recycled cans are stocked, priced and sold separately.
export function VariantFilter({value,onChange}: {value:string;onChange:(value:string)=>void}) {
  return <label className="ui-field">Made from<select value={value} onChange={e=>onChange(e.target.value)}>
    <option value="">All</option><option value="PURE">Pure dana</option><option value="RECYCLED">Recycled dana</option><option value="NONE">Not set</option></select></label>;
}
export function SearchInput({value,onChange,label='Search',placeholder='Search records…'}:{
  value:string;onChange:(text:string)=>void;label?:string;placeholder?:string;
}) {
  const id=useId();
  const [draft,setDraft]=useState(value);
  const update=useRef(onChange);
  update.current=onChange;
  useEffect(()=>{setDraft(value);},[value]);
  useEffect(()=>{
    if(draft===value)return;
    const timeout=setTimeout(()=>update.current(draft.trim()),250);
    return()=>clearTimeout(timeout);
  },[draft,value]);
  return <div className="ui-field search-field"><label htmlFor={id}>{label}</label><div className="search-control"><Search size={16} aria-hidden="true"/>
    <input id={id} value={draft} placeholder={placeholder} maxLength={100} onChange={e=>setDraft(e.target.value)}
      onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();onChange(draft.trim());}}}/>
    {draft&&<Button variant="ghost" size="sm" iconOnly aria-label={'Clear '+label.toLowerCase()} onClick={()=>{setDraft('');onChange('');}}><X size={16}/></Button>}
  </div></div>;
}
export function FilterBar({children,active,onClear}:{children:ReactNode;active?:boolean;onClear?:()=>void}) {
  return <div className="table-filters">{children}{active&&onClear&&<Button variant="ghost" size="sm" onClick={onClear}><X size={14}/> Clear filters</Button>}</div>;
}
export function DateFilter({from,to,onChange}:{from:string;to:string;onChange:(from:string,to:string)=>void}) {
  const today=todayKarachi(),yesterday=dayBefore(today);
  // Calendar periods throughout: a rolling seven-day window sat oddly beside
  // "This month", and the mobile app uses calendar weeks, so the two clients
  // now mean the same thing by each preset.
  const start=new Date(today+'T00:00:00Z');
  const weekday=(start.getUTCDay()+6)%7; // Monday = 0
  start.setUTCDate(start.getUTCDate()-weekday);
  const week=start.toISOString().slice(0,10);
  const month=today.slice(0,7)+'-01';
  const year=today.slice(0,4)+'-01-01';
  const preset=from===today&&to===today?'today':from===yesterday&&to===yesterday?'yesterday':from===week&&to===today?'week':from===month&&to===today?'month'
    :from===year&&to===today?'year':from||to?'custom':'';
  return <div className="date-filter">
    <label className="ui-field">Date range<select value={preset} onChange={e=>{
      const option=e.target.value;
      if(option==='today')onChange(today,today);
      if(option==='yesterday')onChange(yesterday,yesterday);
      if(option==='week')onChange(week,today);
      if(option==='month')onChange(month,today);
      if(option==='year')onChange(year,today);
      if(!option)onChange('','');
    }}><option value="">All dates</option><option value="today">Today</option><option value="yesterday">Yesterday</option><option value="week">This week</option><option value="month">This month</option>
      <option value="year">This year</option>
      {preset==='custom'&&<option value="custom">Custom range</option>}
    </select></label>
    <Field label="From" type="date" max={to||today} value={from} onChange={e=>onChange(e.target.value,to&&to<e.target.value?'':to)}/>
    <Field label="Through" type="date" min={from||undefined} max={today} value={to} onChange={e=>onChange(from&&from>e.target.value?'':from,e.target.value)}/>
  </div>;
}

export function AmountFilter({min,max,onChange}:{min:string;max:string;onChange:(min:string,max:string)=>void}) {
  const valid=(value:string)=>/^\d{0,12}(?:\.\d{0,2})?$/.test(value);
  const reversed=min!==''&&max!==''&&Number(min)>Number(max);
  return <details className="filter-details" data-section="amount" open={min||max?true:undefined}>
    <summary>Amount {min||max?<span className="ui-status ui-info">Active</span>:null}</summary>
    <div className="form-grid">
      <Field label="Minimum PKR" inputMode="decimal" value={min} onChange={e=>{if(valid(e.target.value))onChange(e.target.value,max);}}/>
      <Field label="Maximum PKR" inputMode="decimal" value={max} error={reversed?'Enter at least the minimum.':undefined}
        onChange={e=>{if(valid(e.target.value))onChange(min,e.target.value);}}/>
    </div>
  </details>;
}
