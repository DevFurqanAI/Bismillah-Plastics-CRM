import { useListState } from '../../app/list-state';
import { Pencil } from 'lucide-react';
import { FilterBar, SearchInput, VariantFilter } from '../../components/Filters';
import { ActionLink,BackButton,useRecordNavigate } from '../../app/record-navigation';
import { useEffect,useState,useRef } from 'react';
import type { FormEvent } from 'react';
import { useParams,useLocation,useSearchParams } from 'react-router';
import { Button,ConfirmDialog,Field,LoadingState,Notice,PageHeader,Panel,Status,EmptyState,Toast } from '../../components/ui';
import { DataTable,Pagination,type Column } from '../../components/DataTable';
import { useAuth } from '../auth/AuthProvider';
import { createMaster } from './create-master';
import { provesUnsaved } from '../../app/submissions';
import { SaveStatus } from '../erp/shared';
import { BusinessError,getMaster,listMasters,setMasterStatus,updateMaster } from './master-api';
import { draftFrom,draftPayload,formatPkr,labels,singular,validateDraft,variantLabels,variantText,type Draft,type ListQuery,type MasterKind,type MasterRecord } from './master-model';
import { errorText,useLoad } from '../../app/data';
const base=(kind:MasterKind)=>'/'+kind;
const date=(s:string)=>new Date(s).toLocaleString('en-PK',{timeZone:'Asia/Karachi'});
function useRights(kind:MasterKind){const {state}=useAuth();return {read:state.kind==='ready'&&state.session.access.permissions.includes(kind+'.read'),write:state.kind==='ready'&&state.session.access.permissions.includes(kind+'.write')};}
export function MasterPage({kind,mode}:{kind:MasterKind;mode:'list'|'new'|'view'|'edit'}){
 const rights=useRights(kind);const {id}=useParams();
 if(!rights.read||(mode==='new'||mode==='edit')&&!rights.write)return <Panel><EmptyState title="Access denied" description="You do not have permission for this page." action={<ActionLink to="/">Return to dashboard</ActionLink>}/></Panel>;
 if(mode==='list')return <MasterIndex key={kind} kind={kind} canWrite={rights.write}/>;
 if(mode==='new')return <NewMaster key={kind+'-new'} kind={kind}/>;
 if(!id)return <Panel><EmptyState title="Record not found" description="No record identifier was supplied." action={<BackButton to={base(kind)}/>}/></Panel>;
 return <LoadedMaster key={kind+id+mode} kind={kind} id={id} edit={mode==='edit'} canWrite={rights.write}/>;
}
/// A new record, or for a product its other variant: the shared details are
/// carried over, while prices, cost and stock are its own.
function NewMaster({kind}:{kind:MasterKind}){
 const [params]=useSearchParams();const like=kind==='products'?params.get('like')??'':'';
 const load=useLoad<MasterRecord|null>(s=>like?getMaster(kind,like,s):Promise.resolve(null),kind+'/'+like);
 if(load.error!==undefined)return <Panel><Notice tone="danger">{load.error}</Notice><Button onClick={load.retry}>Retry</Button></Panel>;
 if(like&&!load.data)return <Panel><LoadingState/></Panel>;
 const row=load.data;
 return <MasterForm kind={kind} start={row?{...draftFrom(),name:row.name,size:row.size??'',notes:row.notes,variant:row.variant==='PURE'?'RECYCLED':row.variant==='RECYCLED'?'PURE':''}:undefined}/>;
}
function readQuery(params:URLSearchParams):ListQuery{
 const status=params.get('status'),sort=params.get('sort'),direction=params.get('direction'),variant=params.get('variant')??'',page=Number(params.get('page')),size=Number(params.get('pageSize'));
 return {variant:['PURE','RECYCLED','NONE'].includes(variant)?variant:undefined,search:(params.get('search')??'').slice(0,100),status:status==='all'||status==='inactive'?status:'active',sort:sort==='updatedAt'?sort:'name',direction:direction==='desc'?'desc':'asc',page:Number.isSafeInteger(page)&&page>=1&&page<=100000?page:1,pageSize:[10,20,50,100].includes(size)?size:20};
}
function MasterIndex({kind,canWrite}:{kind:MasterKind;canWrite:boolean}){
 const [values,apply]=useListState({variant:'',search:'',status:'active',sort:'name',direction:'asc',page:1,pageSize:20});
 const q=readQuery(new URLSearchParams(Object.entries(values).map(([k,v])=>[k,String(v)])));
 const key=JSON.stringify(q);
 const load=useLoad(s=>listMasters(kind,q,s),kind+'/'+key);
 const result=load.data??null;
 useEffect(()=>{if(result&&result.meta.page>Math.max(1,result.meta.totalPages))apply({page:Math.max(1,result.meta.totalPages)});},[result]);
 const columns:Column<MasterRecord,ListQuery['sort']>[]=[{key:'name',label:'Name',sort:'name',render:r=>r.name},...(kind==='products'?[{key:'size',label:'Size',render:(r:MasterRecord)=>r.size||'—'},{key:'variant',label:'Made from',render:(r:MasterRecord)=>variantText(r.variant)},{key:'sellingPrice',label:'Selling price',render:(r:MasterRecord)=>formatPkr(r.sellingPrice??'0')},{key:'stock',label:'Stock',render:(r:MasterRecord)=>r.stock?.quantity??0}]:[{key:'contact',label:'Contact',render:(r:MasterRecord)=>r.contactName||'—'},{key:'phone',label:'Phone',render:(r:MasterRecord)=>r.phone||'—'},{key:'city',label:'City',render:(r:MasterRecord)=>r.city||'—'}]),{key:'status',label:'Status',render:r=><Status tone={r.isActive?'success':'neutral'}>{r.isActive?'Active':'Inactive'}</Status>},{key:'updatedAt',label:'Updated',sort:'updatedAt',render:r=>date(r.updatedAt)},...(canWrite?[{key:'actions',label:'Actions',render:(r:MasterRecord)=><ActionLink size="sm" variant="ghost" to={`${base(kind)}/${r.id}/edit`} record={r.id} aria-label={'Edit '+r.name}><Pencil size={15}/> Edit</ActionLink>}]:[])];
 return <section><PageHeader title={labels[kind]} description={kind==='products'?'Manage products, prices and stock thresholds.':'Manage contact details and business records.'} actions={canWrite&&<ActionLink variant="primary" to={base(kind)+'/new'}>+ Add {singular[kind].toLowerCase()}</ActionLink>}/><Panel><FilterBar active={!!q.search||!!q.variant||q.status!=='active'||q.sort!=='name'||q.direction!=='asc'} onClear={()=>apply({variant:'',search:'',status:'active',sort:'name',direction:'asc',page:1})}><SearchInput label="Search" value={q.search} placeholder={kind==='products'?'Name or capacity, such as 5L…':'Search name, contact or city…'} onChange={search=>apply({search,page:1})}/>{kind==='products'&&<VariantFilter value={q.variant??''} onChange={variant=>apply({variant,page:1})}/>}<label className="ui-field">Status<select value={q.status} onChange={e=>apply({status:e.target.value as ListQuery['status'],page:1})}><option value="active">Active</option><option value="inactive">Inactive</option><option value="all">All records</option></select></label></FilterBar><DataTable rowHref={r=>base(kind)+'/'+r.id} columns={columns} rows={result?.data??[]} loading={load.loading} error={load.error} retry={load.retry} sort={q.sort} direction={q.direction} onSort={sort=>apply({sort,direction:q.sort===sort&&q.direction==='asc'?'desc':'asc',page:1})} filtered={!!q.search||!!q.variant||q.status!=='active'} emptyTitle={'No '+labels[kind].toLowerCase()+' yet'} emptyDescription={'Add your first '+singular[kind].toLowerCase()+' to use it on invoices, bills and reports.'} emptyAction={canWrite&&<ActionLink variant="primary" to={base(kind)+'/new'}>Add {singular[kind].toLowerCase()}</ActionLink>}/>{result&&<Pagination {...result.meta} disabled={load.loading} onPage={page=>apply({page})} onPageSize={pageSize=>apply({pageSize,page:1})}/>}</Panel></section>;
}
function LoadedMaster({kind,id,edit,canWrite}:{kind:MasterKind;id:string;edit:boolean;canWrite:boolean}){
 const load=useLoad(s=>getMaster(kind,id,s),kind+'/'+id);
 // The detail view writes back the record it just activated or deactivated, so
 // it needs an override on top of what was fetched. The parent keys this
 // component on kind+id+mode, so the override cannot outlive its record.
 const [override,setOverride]=useState<MasterRecord|null>(null);
 const row=override??load.data??null;
 if(load.error!==undefined)return <Panel><Notice tone="danger">{load.error}</Notice><div className="record-actions"><Button onClick={load.retry}>Retry</Button><BackButton to={base(kind)}/></div></Panel>;
 if(!row)return <Panel><LoadingState/></Panel>;
 return edit?<MasterForm key={row.id+row.revision} kind={kind} row={row}/>:<MasterDetail kind={kind} row={row} canWrite={canWrite} setRow={setOverride}/>;
}
function MasterForm({kind,row,start}:{kind:MasterKind;row?:MasterRecord;start?:Draft}){
 const navigate=useRecordNavigate();const [draft,setDraft]=useState(()=>start??draftFrom(row));const [errors,setErrors]=useState<Record<string,string>>({});const [message,setMessage]=useState('');const [busy,setBusy]=useState(false);const [uncertain,setUncertain]=useState(false);const lock=useRef(false);const mounted=useRef(true);
 // A new record whose result is unknown. It is sent again exactly as it was, so the form stays locked.
 const [frozen,freeze]=useState<object&{requestId:string}>();const locked=busy||uncertain||Boolean(frozen);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 function set(key:keyof Draft,value:string){setDraft(d=>({...d,[key]:value}));setErrors(e=>({...e,[key]:''}));}
 async function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();if(lock.current||uncertain)return;const validation=validateDraft(kind,draft);setErrors(validation);if(Object.keys(validation).length){setMessage('Please correct the highlighted fields.');return;}lock.current=true;setBusy(true);setMessage('');const payload=draftPayload(kind,draft);const creation=frozen??{...payload,requestId:crypto.randomUUID()};try{const saved=row?await updateMaster(kind,row.id,{...payload,revision:row.revision}):await createMaster(kind,creation);if(mounted.current)navigate(`${base(kind)}/${saved.id}`,{replace:true,notice:row?'Changes saved.':'Record created.'});}catch(e){if(mounted.current){setMessage(errorText(e));if(e instanceof BusinessError){setErrors(e.fields);if(!row)freeze(provesUnsaved(e,Boolean(frozen))?undefined:creation);else if(e.status===0||e.code==='STALE_RECORD')setUncertain(true);}}}finally{lock.current=false;if(mounted.current)setBusy(false);}}
 const field=(key:keyof Draft,label:string,maxLength:number,required=false,type='text',hint?:string)=><Field label={label} value={draft[key]} maxLength={maxLength} required={required} type={type} hint={hint} error={errors[key]} onChange={e=>set(key,e.target.value)}/>;
 return <section><PageHeader title={`${row?'Edit':'Add'} ${singular[kind].toLowerCase()}`} description="Fields marked required must be completed." actions={<BackButton to={row?`${base(kind)}/${row.id}`:base(kind)}/>}/><Panel><form onSubmit={submit} noValidate data-unsaved={JSON.stringify(draft)!==JSON.stringify(draftFrom(row))||undefined}><fieldset disabled={locked} className="master-form"><div className="form-grid">{field('name','Name (required)',160,true)}{kind==='products'?<>{field('size','Size or capacity',80,false,'text','Such as 5L.')}<label className="ui-field">Made from<select value={draft.variant} onChange={e=>set('variant',e.target.value)}><option value="">Not set</option>{Object.entries(variantLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select>{errors.variant?<small className="bad">{errors.variant}</small>:<small>Needed before production. Pure and recycled cans are separate products.</small>}</label>{field('sellingPrice','Selling price (PKR)',15,true)}{field('costPrice','Direct unit cost (PKR)',15,false,'text','Leave blank when no reliable cost is known.')}{field('lowStockThreshold','Low-stock threshold',10)}</>:<>{field('contactName','Contact person',120)}{field('phone','Phone',40,false,'tel')}{field('email','Email',254,false,'email')}{field('city','City',100)}{field('address','Address',300)}</>}</div><label className="ui-field">Notes<textarea rows={4} maxLength={1000} value={draft.notes} onChange={e=>set('notes',e.target.value)}/>{errors.notes&&<small className="bad">{errors.notes}</small>}</label></fieldset><SaveStatus state={{message,fields:{},frozen,busy}}/>{uncertain&&<Notice tone="warning">Reload or check the saved record before attempting another change. Return to the record or list and verify its current values.</Notice>}<div className="form-actions"><Button type="submit" disabled={busy||uncertain}>{busy?'Saving…':row?'Save changes':'Create record'}</Button><BackButton to={row?`${base(kind)}/${row.id}`:base(kind)} label={uncertain?'Check records':'Cancel'}/></div></form></Panel></section>;
}
function MasterDetail({kind,row,canWrite,setRow}:{kind:MasterKind;row:MasterRecord;canWrite:boolean;setRow:(r:MasterRecord)=>void}){
 const location=useLocation();const [notice,setNotice]=useState(typeof location.state?.notice==='string'?location.state.notice:'');const [confirm,setConfirm]=useState(false);const [busy,setBusy]=useState(false);const [error,setError]=useState('');const [uncertain,setUncertain]=useState(false);const lock=useRef(false);const mounted=useRef(true);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 async function change(){if(lock.current||uncertain)return;lock.current=true;setBusy(true);setError('');try{const updated=await setMasterStatus(kind,row.id,row.revision,!row.isActive);if(mounted.current){setRow(updated);setConfirm(false);setNotice(updated.isActive?'Record reactivated.':'Record deactivated.');}}catch(e){if(mounted.current){setError(errorText(e));if(e instanceof BusinessError&&(e.status===0||e.status===409))setUncertain(true);}}finally{lock.current=false;if(mounted.current)setBusy(false);}}
 const fields=[['Name',row.name],...(kind==='products'?[['Size',row.size],['Made from',variantText(row.variant)],['Selling price',formatPkr(row.sellingPrice??'0')],['Direct unit cost',row.costPrice ? formatPkr(row.costPrice) : 'Unknown'],['Current quantity',String(row.stock?.quantity??0)],['Low-stock threshold',row.lowStockThreshold?.toString()]]:[['Contact person',row.contactName],['Phone',row.phone],['Email',row.email],['City',row.city],['Address',row.address]]),['Notes',row.notes],['Created (Pakistan)',date(row.createdAt)],['Updated (Pakistan)',date(row.updatedAt)]];
 return <section><PageHeader title={row.name} description={`${singular[kind]} details`} actions={<><BackButton to={base(kind)}/>{canWrite&&<ActionLink variant="primary" to={`${base(kind)}/${row.id}/edit`}>Edit record</ActionLink>}</>}/><Panel><div className="record-actions">
 {kind==='products'?<ActionLink to={`/finished-stock/${row.id}/movements`}>Stock history</ActionLink>:<ActionLink to={`/${kind==='customers'?'customer-ledgers':'supplier-ledgers'}?party=${row.id}`}>Statement and opening balance</ActionLink>}
 {kind==='products'&&<ActionLink to={`/production?product=${row.id}`}>Production history</ActionLink>}
 {kind==='products'&&canWrite&&row.variant&&<ActionLink to={`/products/new?like=${row.id}`}>Add the {row.variant==='PURE'?'recycled':'pure'} version</ActionLink>}
 {kind==='customers'&&<ActionLink to={`/sales?party=${row.id}`}>Sales history</ActionLink>}
 {kind==='suppliers'&&<ActionLink to={`/purchases?party=${row.id}`}>Purchase history</ActionLink>}
 </div><Status tone={row.isActive?'success':'neutral'}>{row.isActive?'Active':'Inactive'}</Status><dl className="master-details">{fields.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value||'—'}</dd></div>)}</dl></Panel>{canWrite&&<Panel title="Record status"><p>Deactivation keeps the record available for historical references. No data is deleted.</p>{error&&<Notice tone="danger">{error}</Notice>}{uncertain?<Button variant="secondary" onClick={()=>window.location.reload()}>Reload record</Button>:<Button variant={row.isActive?'danger':'secondary'} onClick={()=>setConfirm(true)}>{row.isActive?'Deactivate':'Reactivate'}</Button>}
 <ConfirmDialog title={(row.isActive?'Deactivate ':'Reactivate ')+row.name} open={confirm} busy={busy} onClose={()=>setConfirm(false)}>
   <p>{row.isActive?'This record will be hidden from active selection lists.':'This record will be available in active selection lists.'}</p>
   {error&&<Notice tone="danger">{error}</Notice>}
   <div className="form-actions"><Button variant="secondary" disabled={busy} onClick={()=>setConfirm(false)}>Cancel</Button>
   <Button variant={row.isActive?'danger':'primary'} disabled={busy||uncertain} onClick={()=>void change()}>{busy?'Updating…':'Confirm'}</Button></div>
 </ConfirmDialog></Panel>}{notice&&<Toast message={notice} onDismiss={()=>setNotice('')}/>}</section>;
}
