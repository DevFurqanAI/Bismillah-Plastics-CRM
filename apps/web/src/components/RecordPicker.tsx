import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronDown, ChevronLeft, ChevronRight, Search, X } from 'lucide-react';
import { Button } from './ui';
import { getMaster, listMasters } from '../features/masters/master-api';
import { productLabel, variantText, type MasterKind, type Variant } from '../features/masters/master-model';
import { getRegister, page, resource, type Ref, type Register } from '../features/erp/api';
import { apiQuery } from '../app/query-contract';

import { classLabels, measure, type MaterialClass, type Unit } from '../features/materials/material-model';

export type PickerSource = MasterKind|Register|'materials';
export type Option = Ref & {classification?:MaterialClass;unit?:Unit;quantity?:string;size?:string;variant?:Variant|null;sellingPrice?:string;kind?:'BANK'|'CASH'};
const isMaster=(source:PickerSource):source is MasterKind=>source==='products'||source==='customers'||source==='suppliers';
const describe=(row:Option)=>row.classification?classLabels[row.classification]+' · '+measure(row.quantity,row.unit)+' on hand':[row.size,row.variant&&variantText(row.variant)].filter(Boolean).join(' · ') || (row.kind==='BANK'?'Bank account':row.kind==='CASH'?'Cash account':!row.isActive?'Inactive':'');
const detail=(source:PickerSource,id:string,signal:AbortSignal)=>isMaster(source)?getMaster(source,id,signal):source==='materials'?resource<Option>('/materials/'+encodeURIComponent(id),'GET',undefined,signal):getRegister<Option>(source,id,signal);

/// The server filters by one classification. Asking for several at once is only
/// needed on a bill, where the one that cannot be bought is left out here.
async function materials(classes:readonly MaterialClass[]|undefined,values:Record<string,string|number>,signal:AbortSignal) {
  const result=await page<Option>('/materials'+apiQuery('/materials',{...values,classification:classes?.length===1?classes[0]:undefined}),signal);
  return classes?{...result,data:result.data.filter(row=>classes.includes(row.classification!))}:result;
}

export function Picker({source,label,value,onChange,all=false,optional=false,disabled=false,classes,onResolved}:{
  source:PickerSource;label:string;value:string;onChange:(id:string,record?:Option)=>void;all?:boolean;optional?:boolean;disabled?:boolean;
  /// For materials: the classifications that may be chosen.
  classes?:readonly MaterialClass[];
  /// Told about a record that was selected by its id before the picker opened.
  onResolved?:(record:Option)=>void;
}) {
  const id=useId();
  const root=useRef<HTMLDivElement>(null);
  const input=useRef<HTMLInputElement>(null);
  const [open,setOpen]=useState(false);
  const [search,setSearch]=useState('');
  const [number,setNumber]=useState(1);
  const [attempt,retry]=useState(0);
  const [highlight,setHighlight]=useState(-1);
  const [selected,setSelected]=useState<{source:PickerSource;record:Option}>();
  const [lookupError,setLookupError]=useState('');
  const [result,setResult]=useState<{key:string;rows:Option[];pages:number;error?:string}>();
  const selection=selected?.source===source&&selected.record.id===value?selected.record:undefined;
  const status=all?'all':'active';
  const key=JSON.stringify([source,search,number,status,classes,attempt]);
  const current=result?.key===key?result:undefined;
  const rows=current?.rows??[];

  useEffect(()=>{
    if(!value||selection)return;
    setLookupError('');
    const abort=new AbortController();
    void detail(source,value,abort.signal).then(record=>{
      if(!abort.signal.aborted){setSelected({source,record});onResolved?.(record);}
    }).catch(e=>{if(!abort.signal.aborted)setLookupError(e instanceof Error?e.message:'Could not load selected record.');});
    return()=>abort.abort();
  },[source,value,selection,attempt]);

  useEffect(()=>{
    if(!open||disabled)return;
    const abort=new AbortController();
    const timeout=setTimeout(()=>{
      const searchValue=search.trim();
      const load=isMaster(source)?listMasters(source,{search:searchValue,status,sort:'name',direction:'asc',page:number,pageSize:20},abort.signal)
        :source==='materials'?materials(classes,{search:searchValue,status,page:number,pageSize:20},abort.signal)
        :page<Option>('/erp/registers/'+source+apiQuery('/erp/registers',{search:searchValue,status,page:number,pageSize:20}),abort.signal);
      void load.then(data=>{
        if(!abort.signal.aborted)setResult({key,rows:data.data,pages:data.meta.totalPages});
      }).catch(e=>{if(!abort.signal.aborted)setResult({key,rows:[],pages:0,error:e instanceof Error?e.message:'Could not search records.'});});
    },search?220:0);
    return()=>{clearTimeout(timeout);abort.abort();};
  },[open,disabled,key]);

  useEffect(()=>{
    if(!open)return;
    function outside(event:PointerEvent){if(!root.current?.contains(event.target as Node))setOpen(false);}
    document.addEventListener('pointerdown',outside);
    return()=>document.removeEventListener('pointerdown',outside);
  },[open]);
  useEffect(()=>{
    input.current?.setCustomValidity(value&&lookupError?'Choose another record or retry the selection.':!optional&&!value?'Select a '+label.toLowerCase()+'.':'');
  },[value,label,optional,lookupError]);
  useEffect(()=>{
    if(highlight>=0)document.getElementById(id+'-option-'+highlight)?.scrollIntoView({block:'nearest'});
  },[highlight,id]);

  function start() {
    if(disabled||open)return;
    setOpen(true);setSearch('');setNumber(1);setHighlight(-1);
  }
  function choose(row?:Option){
    if(row)setSelected({source,record:row});
    else setSelected(undefined);
    onChange(row?.id??'',row);
    setOpen(false);
    input.current?.focus();
  }
  function onKey(event:KeyboardEvent<HTMLInputElement>){
    if(event.key==='Escape'&&open){event.preventDefault();event.stopPropagation();setOpen(false);return;}
    if(event.key==='ArrowDown'||event.key==='ArrowUp'){
      event.preventDefault();
      if(!open){start();return;}
      if(rows.length){
        const step=event.key==='ArrowDown'?1:-1;
        setHighlight(i=>i<0?(step>0?0:rows.length-1):(i+step+rows.length)%rows.length);
      }
    }
    if(event.key==='Enter'&&open){
      event.preventDefault();
      const row=rows[Math.max(0,highlight)];
      if(row)choose(row);
    }
  }

  return <div className="record-picker ui-field" ref={root} onBlur={event=>{
    if(!event.currentTarget.contains(event.relatedTarget as Node|null))setOpen(false);
  }}>
    <label htmlFor={id}>{label}{!optional&&<span className="required-dot" aria-hidden="true"> *</span>}</label>
    <div className="combobox-control"><Search size={16} aria-hidden="true"/>
      <input ref={input} id={id} role="combobox" aria-expanded={open} aria-controls={open?id+'-list':undefined}
        aria-activedescendant={open&&rows[highlight]?id+'-option-'+highlight:undefined} aria-autocomplete="list" aria-haspopup="listbox"
        aria-required={!optional} aria-describedby={lookupError?id+'-lookup-error':undefined} disabled={disabled} autoComplete="off" maxLength={100}
        value={open?search:selection?productLabel(selection):''} placeholder={!open&&value?(lookupError?'Record unavailable':'Resolving selection…'):'Search by name'}
        onClick={start} onKeyDown={onKey} onChange={event=>{if(!open)start();setSearch(event.target.value);setNumber(1);setHighlight(-1);}}
        onInvalid={()=>{start();input.current?.focus();}}/>
      {optional&&value&&<Button variant="ghost" iconOnly size="sm" disabled={disabled} aria-label={'Clear '+label.toLowerCase()} onClick={()=>choose()}><X size={15}/></Button>}
      <Button variant="ghost" iconOnly size="sm" disabled={disabled} aria-label={(open?'Close ':'Open ')+label.toLowerCase()+' choices'}
        onClick={()=>{if(open)setOpen(false);else{start();input.current?.focus();}}}><ChevronDown size={15}/></Button>
    </div>
    {!!lookupError&&!open&&<small id={id+'-lookup-error'} className="bad">{lookupError} <button type="button" className="text-button" onClick={()=>retry(n=>n+1)}>Retry</button></small>}
    {open&&<div className="combobox-popover">
      <ul id={id+'-list'} role="listbox" aria-label={label+' results'} aria-busy={!current}>
        {rows.map((row,i)=><li key={row.id} id={id+'-option-'+i} role="option" aria-selected={row.id===value} className={highlight===i?'option-highlight':undefined}
          onPointerMove={()=>setHighlight(i)} onMouseDown={event=>event.preventDefault()} onClick={()=>choose(row)}>
          <span><strong>{row.name}</strong>{describe(row)&&<small>{describe(row)}</small>}</span>{row.id===value&&<Check size={16}/>}
        </li>)}
      </ul>
      {!current&&<p className="combobox-message" role="status">Searching…</p>}
      {current?.error&&<div className="combobox-message" role="alert">{current.error} <Button variant="secondary" size="sm" onClick={()=>{retry(n=>n+1);input.current?.focus();}}>Retry</Button></div>}
      {!!current&&!current.error&&!rows.length&&<p className="combobox-message" role="status">No matching records.</p>}
      {!!current&&current.pages>1&&<div className="combobox-pages">
        <Button iconOnly size="sm" variant="secondary" disabled={number===1} aria-label={'Previous '+label.toLowerCase()+' results'}
          onClick={()=>{setNumber(n=>n-1);setHighlight(-1);input.current?.focus();}}><ChevronLeft size={16}/></Button>
        <span>{number} of {current.pages}</span>
        <Button iconOnly size="sm" variant="secondary" disabled={number>=current.pages} aria-label={'Next '+label.toLowerCase()+' results'}
          onClick={()=>{setNumber(n=>n+1);setHighlight(-1);input.current?.focus();}}><ChevronRight size={16}/></Button>
      </div>}
    </div>}
  </div>;
}
