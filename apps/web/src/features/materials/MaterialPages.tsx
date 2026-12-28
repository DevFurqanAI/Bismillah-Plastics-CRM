import { useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { useListState } from '../../app/list-state';
import { apiQuery, businessDate, listStatus, materialStock, recordSort, sortDirection } from '../../app/query-contract';
import { ActionLink, useRecordNavigate } from '../../app/record-navigation';
import { wholeList } from '../../app/whole-list';
import { DateFilter, FilterBar, SearchInput } from '../../components/Filters';
import { Button, ConfirmDialog, Field, Notice, PageHeader, Panel, Status } from '../../components/ui';
import { page, resource } from '../erp/api';
import { Back, DateField, ExportButtons, Notes, Pager, Picker, PrintButton, Result, SaveStatus, Table, exportRows, isoDay, labelKind, useLoad, useSave, type ExportFormat } from '../erp/shared';
import { todayKarachi } from '../sales/sales-model';
import { amount, amountText, classLabels, isLow, materialClasses, measure, positiveAmount, unitLabels, units, type Material, type MaterialClass, type Unit } from './material-model';

type Movement = {id:string;transactionId:string|null;date:string;kind:string;quantity:string;notes:string;actorName:string|null};
type ReportRow = {id:string;name:string;classification:MaterialClass;unit:Unit;opening:string;purchased:string;returned:string;recycled:string;used:string;damaged:string;adjusted:string;closing:string};
const getMaterial = (id:string,signal?:AbortSignal)=>resource<Material>('/materials/'+encodeURIComponent(id),'GET',undefined,signal);
const thing = (kind:string)=>kind==='DAMAGE'?'Damaged':kind==='COUNT'?'Physical count':kind==='CONSUMPTION'?'Used in production':kind==='SCRAP_USED'?'Used in recycling':kind==='RECYCLED'?'Made by recycling':kind==='OPENING'?'Opening stock':labelKind(kind);

export function MaterialPage({mode}: {mode:'list'|'new'|'view'|'edit'|'opening'|'movements'|'report'}) {
  const {id=''}=useParams();
  if(mode==='new')return <MaterialForm/>;
  if(mode==='opening')return <Opening/>;
  if(mode==='report')return <Report/>;
  if(mode==='movements')return <Movements key={id} id={id}/>;
  if(mode==='view'||mode==='edit')return <Loaded key={id+mode} id={id} edit={mode==='edit'}/>;
  return <MaterialList/>;
}
function ClassFilter({value,onChange}: {value:string;onChange:(value:string)=>void}) {
  return <label className="ui-field">Classification<select value={value} onChange={e=>onChange(e.target.value)}><option value="">All</option>
    {materialClasses.map(kind=><option key={kind} value={kind}>{classLabels[kind]}</option>)}</select></label>;
}
function useExport(name:string) {
  const [busy,setBusy]=useState(false),[failed,setFailed]=useState(false);
  async function run(format:ExportFormat,headers:string[],rows:()=>Promise<(string|number|null)[][]>) {
    setBusy(true);setFailed(false);
    try {await exportRows(format,name,headers,await rows());} catch {setFailed(true);} finally {setBusy(false);}
  }
  return {busy,run,problem:failed&&<Notice tone="danger">Could not export the filtered records. Try again.</Notice>};
}

function MaterialList() {
  const [{search,status,classification,stock,sort,direction,page:number,size},set]=useListState({search:'',status:'active',classification:'',stock:'',sort:'name',direction:'asc',page:1,size:20},
    {status:listStatus,classification:materialClasses,stock:materialStock,sort:recordSort,direction:sortDirection});
  const filters={search,status,classification,stock,sort,direction};
  const load=useLoad(s=>page<Material>('/materials'+apiQuery('/materials',{...filters,page:number,pageSize:size}),s),JSON.stringify([filters,number,size]));
  const filtered=!!(search||classification||stock||status!=='active'),out=useExport('materials');
  const download=(format:ExportFormat)=>void out.run(format,['Material','Classification','On hand','Unit','Low-stock threshold','Status'],async()=>
    (await wholeList(next=>page<Material>('/materials'+apiQuery('/materials',{...filters,page:next,pageSize:100})))).map(r=>[r.name,classLabels[r.classification],measure(r.quantity),unitLabels[r.unit],r.lowStockThreshold&&measure(r.lowStockThreshold),r.isActive?'Active':'Inactive']));
  return <section><PageHeader title="Materials" description="Dana, scrap, colour and other things bought or recycled. Finished products are under Inventory." actions={<>
    <ActionLink to="/recycling">Recycling</ActionLink><ActionLink to="/materials/report">Stock report</ActionLink><ActionLink to="/material-counts">Counts</ActionLink>
    <ActionLink to="/material-adjustments">Adjustments</ActionLink><ActionLink to="/material-damage">Damage</ActionLink><ActionLink to="/materials/opening">Opening stock</ActionLink>
    <ActionLink variant="primary" to="/materials/new">+ Add material</ActionLink></>}/>
    <Panel><FilterBar active={filtered} onClear={()=>set({search:'',status:'active',classification:'',stock:'',page:1})}>
      <SearchInput placeholder="Name, classification or notes…" value={search} onChange={search=>set({search,page:1})}/>
      <ClassFilter value={classification} onChange={classification=>set({classification,page:1})}/>
      <label className="ui-field">Stock<select value={stock} onChange={e=>set({stock:e.target.value,page:1})}><option value="">All</option><option value="low">Low stock</option></select></label>
      <label className="ui-field">Status<select value={status} onChange={e=>set({status:e.target.value,page:1})}><option value="active">Active</option><option value="inactive">Inactive</option><option value="all">All records</option></select></label>
      <ExportButtons disabled={!load.data?.meta.total} busy={out.busy} download={download}/></FilterBar>{out.problem}
      <Result load={load}>{result=><><Table rows={result.data} rowHref={r=>'/materials/'+r.id} sort={sort} direction={direction==='desc'?'desc':'asc'}
        onSort={column=>set({sort:column,direction:column===sort&&direction==='asc'?'desc':'asc',page:1})} filtered={filtered} emptyTitle="No materials yet"
        emptyDescription="Add the dana, scrap and colour the factory uses, then record opening stock or a purchase." emptyAction={<ActionLink variant="primary" to="/materials/new">Add material</ActionLink>} columns={[
        {key:'name',label:'Material',sort:'name',render:r=>r.name},{key:'class',label:'Classification',render:r=>classLabels[r.classification]},
        {key:'quantity',label:'On hand',render:r=>measure(r.quantity,r.unit)},{key:'threshold',label:'Low-stock threshold',render:r=>measure(r.lowStockThreshold,r.unit)},
        {key:'status',label:'Status',render:r=><Status tone={!r.isActive?'neutral':isLow(r)?'warning':'success'}>{!r.isActive?'Inactive':isLow(r)?'Low stock':'Active'}</Status>},
        {key:'history',label:'History',render:r=><ActionLink size="sm" to={'/materials/'+r.id+'/movements'} record={r.id}>Movements</ActionLink>},
      ]}/><Pager meta={result.meta} change={(page,size)=>set({page,size})}/></>}</Result></Panel></section>;
}

function Loaded({id,edit}: {id:string;edit:boolean}) {
  const load=useLoad(s=>getMaterial(id,s),id);
  return edit?<Result load={load}>{row=><MaterialForm key={row.revision} row={row}/>}</Result>:<Result load={load}>{row=><Detail row={row} reload={load.retry}/>}</Result>;
}
function Detail({row,reload}: {row:Material;reload:()=>void}) {
  const [open,setOpen]=useState(false),verb=row.isActive?'Deactivate':'Reactivate';
  const state=useSave(body=>resource('/materials/'+row.id+'/status','PATCH',body),()=>{setOpen(false);reload();},false,row.isActive?'Material deactivated.':'Material reactivated.');
  const facts=[['Classification',classLabels[row.classification]],['Unit',unitLabels[row.unit]],['On hand',measure(row.quantity,row.unit)],['Low-stock threshold',measure(row.lowStockThreshold,row.unit)],
    ['Description',row.notes||'—'],['Created (Pakistan)',new Date(row.createdAt).toLocaleString('en-PK',{timeZone:'Asia/Karachi'})],['Updated (Pakistan)',new Date(row.updatedAt).toLocaleString('en-PK',{timeZone:'Asia/Karachi'})]];
  return <section><PageHeader title={row.name} description="Material details" actions={<><Back to="/materials"/><ActionLink variant="primary" to={'/materials/'+row.id+'/edit'}>Edit material</ActionLink></>}/>
    <Panel><div className="record-actions"><ActionLink to={'/materials/'+row.id+'/movements'}>Stock history</ActionLink>
      {row.isActive&&<><ActionLink to={'/material-counts/new?material='+row.id}>Record a count</ActionLink><ActionLink to={'/material-adjustments/new?material='+row.id}>Adjust stock</ActionLink>
        <ActionLink to={'/material-damage/new?material='+row.id}>Record damage</ActionLink><ActionLink to={'/materials/opening?material='+row.id}>Opening stock</ActionLink></>}
      <ActionLink to={'/purchases?material='+row.id}>Purchases</ActionLink></div>
      <Status tone={!row.isActive?'neutral':isLow(row)?'warning':'success'}>{!row.isActive?'Inactive':isLow(row)?'Low stock':'Active'}</Status>
      <dl className="master-details">{facts.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></Panel>
    <Panel title="Record status"><p>Deactivation keeps the material and its history. It can no longer be bought or used.</p>
      <Button variant={row.isActive?'danger':'secondary'} onClick={()=>setOpen(true)}>{verb}</Button>
      <ConfirmDialog title={verb+' '+row.name} open={open} busy={state.busy} onClose={()=>setOpen(false)}><SaveStatus state={state}/>
        <div className="form-actions"><Button variant="secondary" disabled={state.busy} onClick={()=>setOpen(false)}>Cancel</Button>
          <Button variant={row.isActive?'danger':'primary'} disabled={state.locked} onClick={()=>void state.save(()=>({revision:row.revision,isActive:!row.isActive}))}>Confirm</Button></div></ConfirmDialog></Panel>
  </section>;
}

function MaterialForm({row}: {row?:Material}) {
  const navigate=useRecordNavigate();
  const first={name:row?.name??'',classification:row?.classification??'' as MaterialClass|'',unit:row?.unit??'KG' as Unit,notes:row?.notes??'',threshold:row?.lowStockThreshold?measure(row.lowStockThreshold):''};
  const [draft,setDraft]=useState(first),set=(changes:Partial<typeof first>)=>setDraft({...draft,...changes});
  const state=useSave(body=>resource<Material>('/materials'+(row?'/'+row.id:''),row?'PATCH':'POST',body),saved=>navigate('/materials/'+saved.id,{replace:true}),!row,row?'Changes saved.':'Material created.');
  function build() {
    if(!draft.classification)throw new Error('Choose what sort of material this is.');
    return {...(row?{revision:row.revision}:{requestId:crypto.randomUUID()}),name:draft.name.trim(),classification:draft.classification,unit:draft.unit,notes:draft.notes,
      lowStockThreshold:draft.threshold.trim()?amountText(amount(draft.threshold,draft.unit)):null};
  }
  const back=row?'/materials/'+row.id:'/materials';
  return <section><PageHeader title={row?'Edit material':'Add material'} actions={<Back to={back}/>}/><Panel>
    <form data-unsaved={JSON.stringify(draft)!==JSON.stringify(first)||undefined} onSubmit={e=>{e.preventDefault();void state.save(build);}}>
      <fieldset disabled={state.locked}><div className="form-grid"><Field label="Name" required maxLength={160} value={draft.name} onChange={e=>set({name:e.target.value})}/>
        <label className="ui-field">Classification<select required value={draft.classification} onChange={e=>set({classification:e.target.value as MaterialClass})}><option value="" disabled>Choose…</option>
          {materialClasses.map(kind=><option key={kind} value={kind}>{classLabels[kind]}</option>)}</select></label>
        <label className="ui-field">Unit<select value={draft.unit} onChange={e=>set({unit:e.target.value as Unit})}>{units.map(unit=><option key={unit} value={unit}>{unitLabels[unit]}</option>)}</select></label>
        <Field label={'Low-stock threshold ('+unitLabels[draft.unit]+')'} inputMode="decimal" value={draft.threshold} onChange={e=>set({threshold:e.target.value})}/></div>
        <label className="ui-field">Description<textarea rows={4} maxLength={1000} value={draft.notes} onChange={e=>set({notes:e.target.value})}/></label></fieldset>
      <small>The unit and classification are fixed once the material has been bought or used. Units are never converted, so choose the one it is weighed or counted in.</small>
      <SaveStatus state={state}/><div className="form-actions"><Button type="submit" disabled={state.busy||state.needsReload}>{state.busy?'Saving…':state.frozen&&!row?'Retry submission':row?'Save changes':'Create material'}</Button><Back to={back} label="Cancel"/></div>
    </form></Panel></section>;
}

function Opening() {
  const navigate=useRecordNavigate(),[params]=useSearchParams(),given=params.get('material')??'';
  const [id,setId]=useState(given),[unit,setUnit]=useState<Unit>(),[value,setValue]=useState(''),[date,setDate]=useState(todayKarachi),[notes,setNotes]=useState('');
  const state=useSave(body=>resource<{materialId:string}>('/materials/opening','POST',body),r=>navigate('/materials/'+r.materialId+'/movements',{replace:true}),true,'Opening stock recorded.');
  const dirty=Boolean(id!==given||value||notes)||date!==todayKarachi();
  return <section><PageHeader title="Record opening material stock" actions={<Back to="/materials"/>}/><Panel><form data-unsaved={dirty||undefined} onSubmit={e=>{e.preventDefault();
    void state.save(()=>({requestId:crypto.randomUUID(),materialId:id,quantity:amountText(positiveAmount(value,unit)),date,notes}));}}>
    <fieldset className="form-grid" disabled={state.locked}><Picker source="materials" label="Material" value={id} onChange={(id,row)=>{setId(id);setUnit(row?.unit);}} onResolved={row=>setUnit(row.unit)}/>
      <DateField value={date} onChange={setDate}/><Field label={'Quantity counted'+(unit?' ('+unitLabels[unit]+')':'')} inputMode="decimal" required value={value} onChange={e=>setValue(e.target.value)}/>
      <Notes value={notes} onChange={setNotes}/></fieldset>
    <SaveStatus state={state}/><div className="form-actions"><Button type="submit" disabled={state.busy}>{state.frozen?'Retry submission':'Record stock'}</Button></div>
  </form></Panel></section>;
}

function Movements({id}: {id:string}) {
  const [{from,to,page:number,size},set]=useListState({from:'',to:'',page:1,size:20},{from:businessDate,to:businessDate});
  const material=useLoad(s=>getMaterial(id,s),id),unit=material.data?.unit,path='/materials/'+encodeURIComponent(id)+'/movements';
  const load=useLoad(s=>page<Movement>(path+apiQuery('/materials/movements',{from,to,page:number,pageSize:size}),s),[id,from,to,number,size].join('/'));
  const out=useExport('material-movements');
  const download=(format:ExportFormat)=>void out.run(format,['Date','Movement','Quantity','Unit','Notes','Recorded by'],async()=>
    (await wholeList(next=>page<Movement>(path+apiQuery('/materials/movements',{from,to,page:next,pageSize:100})))).map(r=>[isoDay(r.date),thing(r.kind),measure(r.quantity),unit?unitLabels[unit]:null,r.notes,r.actorName]));
  return <section><PageHeader title={material.data?material.data.name+' movements':'Material movements'} description={material.data?measure(material.data.quantity,unit)+' on hand':undefined} actions={<Back to="/materials" label="Materials"/>}/>
    <Panel><FilterBar active={!!(from||to)} onClear={()=>set({from:'',to:'',page:1})}><DateFilter from={from} to={to} onChange={(from,to)=>set({from,to,page:1})}/>
      <ExportButtons disabled={!load.data?.meta.total||!unit} busy={out.busy} download={download}/></FilterBar>{out.problem}
      <Result load={load}>{result=><><Table rows={result.data} rowHref={r=>r.transactionId?'/transactions/'+r.transactionId:undefined} rowLabel={r=>thing(r.kind)+' on '+isoDay(r.date)}
        emptyTitle="No movements" emptyDescription="Purchases, recycling, production, counts and corrections of this material will be listed here." columns={[
        {key:'date',label:'Date',render:r=>isoDay(r.date)},{key:'kind',label:'Movement',render:r=>thing(r.kind)},{key:'qty',label:'Quantity',render:r=>measure(r.quantity,unit)},
        {key:'notes',label:'Notes',render:r=>r.notes||'—'},{key:'actor',label:'Recorded by',render:r=>r.actorName??'Account removed'},
      ]}/><Pager meta={result.meta} change={(page,size)=>set({page,size})}/></>}</Result></Panel></section>;
}

function Report() {
  const [{search,classification,from,to,page:number,size},set]=useListState({search:'',classification:'',from:'',to:'',page:1,size:50},{classification:materialClasses,from:businessDate,to:businessDate});
  const filters={search,classification,from,to};
  const load=useLoad(s=>page<ReportRow>('/materials/report'+apiQuery('/materials/report',{...filters,page:number,pageSize:size}),s),JSON.stringify([filters,number,size]));
  const out=useExport('material-stock-report'),columns=[['opening','Opening'],['purchased','Purchased'],['returned','Returned'],['recycled','Recycled'],['used','Used'],['damaged','Damaged'],['adjusted','Adjusted'],['closing','Closing']] as const;
  const download=(format:ExportFormat)=>void out.run(format,['Material','Classification','Unit',...columns.map(([,label])=>label)],async()=>
    (await wholeList(next=>page<ReportRow>('/materials/report'+apiQuery('/materials/report',{...filters,page:next,pageSize:100})))).map(r=>[r.name,classLabels[r.classification],unitLabels[r.unit],...columns.map(([key])=>measure(r[key]))]));
  return <section><PageHeader title="Material stock report" description="Each material in its own unit. Quantities used in production are usually the workers’ estimates." actions={<><Back to="/materials" label="Materials"/><PrintButton/></>}/>
    <Panel><FilterBar active={!!(search||classification||from||to)} onClear={()=>set({search:'',classification:'',from:'',to:'',page:1})}>
      <SearchInput placeholder="Name or classification…" value={search} onChange={search=>set({search,page:1})}/><ClassFilter value={classification} onChange={classification=>set({classification,page:1})}/>
      <DateFilter from={from} to={to} onChange={(from,to)=>set({from,to,page:1})}/><ExportButtons disabled={!load.data?.meta.total} busy={out.busy} download={download}/></FilterBar>{out.problem}
      <Result load={load}>{result=><><Table rows={result.data} rowHref={r=>'/materials/'+r.id+'/movements'} filtered={!!(search||classification)} emptyTitle="No materials yet" columns={[
        {key:'name',label:'Material',render:r=>r.name},{key:'class',label:'Classification',render:r=>classLabels[r.classification]},
        ...columns.map(([key,label])=>({key,label,render:(r:ReportRow)=>measure(r[key],key==='opening'||key==='closing'?r.unit:undefined)})),
      ]}/><Pager meta={result.meta} change={(page,size)=>set({page,size})}/></>}</Result></Panel></section>;
}
