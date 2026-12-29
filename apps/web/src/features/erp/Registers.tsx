import { useListState } from '../../app/list-state';
import { FilterBar,SearchInput } from '../../components/Filters';
import { ActionLink,useRecordNavigate } from '../../app/record-navigation';
import { useRef,useState } from 'react';
import { useParams } from 'react-router';
import { Button, ConfirmDialog, Field, Notice, PageHeader, Panel, Status } from '../../components/ui';
import { useAuth } from '../auth/AuthProvider';
import { todayKarachi } from '../sales/sales-model';
import { getRegister, getSettings, page, resource, type Account, type Employee, type Ref, type Register, type Settings } from './api';
import { apiQuery, listStatus } from '../../app/query-contract';
import { Back, DateField, Notes, Pager, Result, SaveStatus, Table, isoDay, showDay, money, useLoad, useSave } from './shared';
import { showMoment } from '../../app/dates';

const names = {accounts:'Accounts',employees:'Employees','expense-categories':'Expense categories'};
const singular = {accounts:'account',employees:'employee','expense-categories':'expense category'};
const pathFor = (register:Register)=>'/erp/registers/'+register;

export function RegisterList({register}: {register:Register}) {
  const [{search,status,page:number,size},set]=useListState({search:'',status:'active',page:1,size:20},{status:listStatus});
  const path=pathFor(register);
  const load=useLoad(s=>page<Ref & Partial<Account & Employee>>(path+apiQuery('/erp/registers',{search,status,page:number,pageSize:size}),s),[path,search,status,number,size].join('/'));
  return <section><PageHeader title={names[register]} actions={<>
    {register==='accounts'&&<><ActionLink to="/contributions">Contributions</ActionLink><ActionLink to="/withdrawals">Withdrawals</ActionLink></>}
    {register==='expense-categories'&&<ActionLink to="/expenses">Expenses</ActionLink>}
    <ActionLink variant="primary" to={'/'+register+'/new'}>Add {singular[register]}</ActionLink>
  </>}/><Panel><FilterBar active={!!search||status!=='active'} onClear={()=>set({search:'',status:'active',page:1})}>
    <SearchInput label="Search by name" value={search} onChange={search=>set({search,page:1})}/>
    <label className="ui-field">Status<select value={status} onChange={e=>set({status:e.target.value,page:1})}>
      <option value="active">Active</option><option value="inactive">Inactive</option><option value="all">All records</option>
    </select></label>
  </FilterBar><Result load={load}>{result=><><Table rows={result.data} rowHref={r=>'/'+register+'/'+r.id}
    filtered={!!search||status!=='active'} emptyTitle={'No '+names[register].toLowerCase()+' yet'}
    emptyDescription={'Add the first '+singular[register]+' to use it on transactions and reports.'}
    emptyAction={<ActionLink variant="primary" to={'/'+register+'/new'}>Add {singular[register]}</ActionLink>} columns={[
    {key:'name',label:'Name',render:r=>r.name},
    {key:'status',label:'Status',render:r=><Status tone={r.isActive?'success':'neutral'}>{r.isActive?'Active':'Inactive'}</Status>},
    ...(register==='accounts'?[{key:'type',label:'Type',render:(r:Partial<Account>)=>r.kind==='CASH'?'Cash':'Bank'},
      {key:'balance',label:'Current balance',render:(r:Partial<Account>)=>money(r.balance)},
      {key:'statement',label:'Statement',render:(r:Partial<Account>)=><ActionLink to={'/accounts/'+r.id+'/statement'}>View statement</ActionLink>}]:[]),
    ...(register==='employees'?[{key:'designation',label:'Designation',render:(r:Partial<Employee>)=>r.designation||'—'},
      {key:'phone',label:'Phone',render:(r:Partial<Employee>)=>r.phone||'—'}]:[]),
  ]}/><Pager meta={result.meta} change={(page,size)=>set({page,size})}/></>}</Result></Panel></section>;
}

export function RegisterEditor({register,fresh=false}: {register:Register;fresh?:boolean}) {
  const {id=''}=useParams();
  return fresh?<EditorForm register={register}/>:<ExistingRegister key={register+id} register={register} id={id}/>;
}
function ExistingRegister({register,id}: {register:Register;id:string}) {
  const load=useLoad(s=>getRegister<Ref & Partial<Account & Employee>>(register,id,s),register+id);
  return <Result load={load}>{row=><EditorForm key={row.revision} register={register} row={row} reload={load.retry}/>}</Result>;
}
function EditorForm({register,row,reload}: {register:Register;row?:Ref & Partial<Account & Employee>;reload?:()=>void}) {
  const navigate=useRecordNavigate();
  const name=singular[register];
  const isAccount=register==='accounts';
  const isEmployee=register==='employees';
  const [values,setValues]=useState({
    name:row?.name??'',isActive:row?.isActive??true,kind:row?.kind??'CASH',details:row?.details??'',
    openingDate:row?.openingDate?isoDay(row.openingDate):todayKarachi(),openingBalance:row?.openingBalance??'0',
    phone:row?.phone??'',address:row?.address??'',designation:row?.designation??'',employmentType:row?.employmentType??'',
    joiningDate:row?.joiningDate?isoDay(row.joiningDate):todayKarachi(),notes:row?.notes??'',
  });
  const starting=useRef(JSON.stringify(values));
  const state=useSave((body:object)=>resource<Ref>(pathFor(register)+(row?'/'+row.id:''),row?'PATCH':'POST',body),saved=>{
    if(row){reload?.();return;}
    navigate('/'+register+'/'+saved.id,{replace:true});
  },!row,row?'Changes saved.':name.replace(/^./,c=>c.toUpperCase())+' created.');
  const assign=<K extends keyof typeof values>(field:K,value:(typeof values)[K])=>setValues(v=>({...v,[field]:value}));
  function payload() {
    const base={name:values.name,isActive:values.isActive,...(row?{revision:row.revision}:{requestId:crypto.randomUUID()})};
    if(isAccount)return {...base,details:values.details,...(row?{}:{kind:values.kind,openingDate:values.openingDate,openingBalance:values.openingBalance})};
    if(isEmployee)return {...base,phone:values.phone,address:values.address,designation:values.designation,
      employmentType:values.employmentType,joiningDate:values.joiningDate,notes:values.notes};
    return base;
  }
  return <section><PageHeader title={row?row.name:'New '+name} actions={<>
    <Back to={'/'+register}/>
    {row&&isAccount&&<ActionLink to={'/accounts/'+row.id+'/statement'}>Account statement</ActionLink>}
    {row&&isEmployee&&<ActionLink to={'/production?employee='+row.id}>Production history</ActionLink>}
  </>}/><Panel><form data-unsaved={starting.current!==JSON.stringify(values)||undefined} onSubmit={e=>{e.preventDefault();void state.save(payload);}}>
    <fieldset className="form-grid" disabled={state.locked}>
      <Field label="Name" required value={values.name} maxLength={isEmployee?160:120} onChange={e=>assign('name',e.target.value)}/>
      <label className="ui-field">Status<select value={values.isActive?'active':'inactive'} onChange={e=>assign('isActive',e.target.value==='active')}>
        <option value="active">Active</option><option value="inactive">Inactive</option></select></label>
      {isAccount&&<>
        <label className="ui-field">Account type<select value={values.kind} disabled={!!row} onChange={e=>assign('kind',e.target.value as Account['kind'])}>
          <option value="CASH">Cash</option><option value="BANK">Bank</option></select></label>
        <Field label="Banking details" value={values.details} maxLength={300} onChange={e=>assign('details',e.target.value)}/>
        {row?<dl className="checks"><div><dt>Opening date</dt><dd>{showDay(values.openingDate)}</dd></div><div><dt>Opening balance</dt><dd>{money(values.openingBalance)}</dd></div></dl>
          :<><DateField label="Opening date" value={values.openingDate} onChange={v=>assign('openingDate',v)}/>
            <Field label="Opening balance (PKR)" required inputMode="decimal" value={values.openingBalance} onChange={e=>assign('openingBalance',e.target.value)}/></>}
      </>}
      {isEmployee&&<>
        <Field label="Phone" type="tel" value={values.phone} maxLength={40} onChange={e=>assign('phone',e.target.value)}/>
        <Field label="Address" value={values.address} maxLength={300} onChange={e=>assign('address',e.target.value)}/>
        <DateField label="Joining date" value={values.joiningDate} onChange={v=>assign('joiningDate',v)}/>
        <Field label="Designation" value={values.designation} maxLength={120} onChange={e=>assign('designation',e.target.value)}/>
        <Field label="Employment type" value={values.employmentType} maxLength={80} onChange={e=>assign('employmentType',e.target.value)}/>
        <Notes value={values.notes} onChange={v=>assign('notes',v)}/>
      </>}
    </fieldset>
    <SaveStatus state={state}/><div className="form-actions"><Button type="submit" disabled={state.busy||state.needsReload}>
      {state.frozen?'Retry submission':row?'Save changes':'Create '+name}</Button></div>
  </form></Panel></section>;
}

export function SettingsPage() {
  const load=useLoad(getSettings,'settings');
  return <section><PageHeader title="Settings" actions={<><ActionLink to="/account">My profile</ActionLink><ActionLink to="/security">Account security</ActionLink></>}/>
    <Result load={load}>{settings=><SettingsForm key={settings.revision} settings={settings} reload={load.retry}/>}</Result></section>;
}
function SettingsForm({settings,reload}: {settings:Settings;reload:()=>void}) {
  const [values,setValues]=useState(settings);
  const state=useSave(body=>resource('/erp/settings','PATCH',body),reload,false,'Business settings saved.');
  const update=(key:keyof Settings,value:string)=>setValues(v=>({...v,[key]:value}));
  return <Panel title="Document branding"><form data-unsaved={JSON.stringify(values)!==JSON.stringify(settings)||undefined}
    onSubmit={e=>{e.preventDefault();void state.save(()=>values);}}>
    <fieldset className="form-grid" disabled={state.locked}>
      <Field label="Business name" value={values.name} required maxLength={160} onChange={e=>update('name',e.target.value)}/>
      <Field label="Phone" type="tel" value={values.phone} maxLength={40} onChange={e=>update('phone',e.target.value)}/>
      <Field label="Email" type="email" value={values.email} maxLength={254} onChange={e=>update('email',e.target.value)}/>
      <Field label="Address" value={values.address} maxLength={300} onChange={e=>update('address',e.target.value)}/>
      <Notes label="Document footer" value={values.invoiceFooter} onChange={v=>update('invoiceFooter',v)}/>
    </fieldset>
    <SaveStatus state={state}/><div className="form-actions"><Button type="submit" disabled={state.locked}>Save business settings</Button></div>
  </form></Panel>;
}

type User = {id:string;displayName:string;email:string;role:'OWNER'|'SUPER_ADMIN';isActive:boolean;mustChangePassword:boolean};
type Audit = {id:string;actorId:string;subjectId:string;action:string;createdAt:string;actorName:string|null;subjectName:string|null};
export function Administration() {
  const {state:auth}=useAuth();
  const self=auth.kind==='ready'?auth.session.identity.data.id:null;
  const [{page:number,size,auditPage,auditSize},set]=useListState({page:1,size:20,auditPage:1,auditSize:20});
  const [adding,setAdding]=useState(false),[editing,setEditing]=useState<User>(),[message,setMessage]=useState('');
  const users=useLoad(s=>page<User>('/erp/users'+apiQuery('/erp/users',{page:number,pageSize:size}),s),number+'/'+size);
  const audit=useLoad(s=>page<Audit>('/erp/audit'+apiQuery('/erp/audit',{page:auditPage,pageSize:auditSize}),s),auditPage+'/'+auditSize);
  const done=()=>{setEditing(undefined);setAdding(false);setMessage('Account change saved.');users.retry();audit.retry();};
  return <section><PageHeader title="Administration" actions={<Button onClick={()=>{setAdding(!adding);setEditing(undefined);}}>{adding?'Close form':'Add user'}</Button>}/>
    {message&&<Notice tone="success">{message}</Notice>}
    {adding&&<UserForm done={done}/>}
    {editing&&<UserForm key={editing.id} user={editing} done={done}/>}
    <Panel title="User accounts"><p>Select a user to change their role or access. Your own account is managed from <ActionLink size="sm" variant="ghost" to="/security">Account security</ActionLink>.</p>
    <Result load={users}>{result=><><Table rows={result.data} onRowOpen={r=>r.id===self?undefined:()=>{setEditing(r);setAdding(false);}} columns={[
      {key:'name',label:'Name',render:r=>r.displayName},{key:'email',label:'Email',render:r=>r.email},
      {key:'role',label:'Role',render:r=>r.role==='OWNER'?'Owner':'Super Admin'},
      {key:'status',label:'Status',render:r=><>{r.id===self&&<Status tone="info">You</Status>}
        <Status tone={r.isActive?'success':'neutral'}>{r.isActive?'Active':'Inactive'}</Status>{r.mustChangePassword&&<Status tone="warning">Temporary password</Status>}</>},
    ]}/><Pager meta={result.meta} change={(page,size)=>set({page,size})}/></>}</Result></Panel>
    <Panel title="Audit history"><Result load={audit}>{result=><><Table rows={result.data} columns={[
      {key:'action',label:'Action',render:r=>r.action.toLowerCase().replaceAll('_',' ').replace(/^./,c=>c.toUpperCase())},
      {key:'date',label:'Date (Pakistan)',render:r=>showMoment(r.createdAt)},
      // A null name means the record it referred to no longer exists. Saying
      // so beats printing the identifier it used to have.
      {key:'actor',label:'Changed by',render:r=>r.actorName??'Account removed'},
      {key:'subject',label:'Record',render:r=>r.subjectName??'No longer exists'},
    ]}/><Pager meta={result.meta} change={(auditPage,auditSize)=>set({auditPage,auditSize})}/></>}</Result></Panel>
  </section>;
}
function UserForm({user,done}: {user?:User;done:()=>void}) {
  const [name,setName]=useState(''),[email,setEmail]=useState(''),[password,setPassword]=useState('');
  const [role,setRole]=useState<User['role']>(user?.role??'OWNER'),[active,setActive]=useState(user?.isActive??true);
  const state=useSave(body=>resource('/erp/users'+(user?'/'+user.id:''),user?'PATCH':'POST',body),done,false,user?'Access updated.':'User created.');
  const dirty=user?role!==user.role||active!==user.isActive:Boolean(name||email||password);
  return <>
    <Panel title={user?'Manage '+user.displayName:'Create authorized user'}><form data-unsaved={dirty||undefined} onSubmit={e=>{e.preventDefault();void state.save(()=>
    user?{role,isActive:active}:{role,email,displayName:name,password});}}>
    <fieldset className="form-grid" disabled={state.locked}>
      {user?<label className="ui-field">Status<select value={active?'active':'inactive'} onChange={e=>setActive(e.target.value==='active')}>
        <option value="active">Active</option><option value="inactive">Inactive</option></select></label>:<>
        <Field label="Name" value={name} maxLength={100} required onChange={e=>setName(e.target.value)}/>
        <Field label="Email" type="email" value={email} maxLength={254} required onChange={e=>setEmail(e.target.value)}/>
        <Field label="Temporary password" hint="Give it to them directly. They must replace it at first sign-in." type="password" autoComplete="new-password" value={password} required minLength={15} maxLength={128} onChange={e=>setPassword(e.target.value)}/>
      </>}
      <label className="ui-field">Role<select value={role} onChange={e=>setRole(e.target.value as User['role'])}>
        <option value="OWNER">Owner</option><option value="SUPER_ADMIN">Super Admin</option></select></label>
    </fieldset>
    {user&&<p>Saving access changes revokes this user’s current sessions.</p>}
    <SaveStatus state={state}/><div className="form-actions"><Button type="submit" disabled={state.locked}>{user?'Save access':'Create user'}</Button></div>
  </form></Panel>
    {user&&<AccountRecovery user={user} done={done}/>}
  </>;
}

/// Recovery actions for someone else's account.
///
/// Neither is offered for your own account — the server refuses it, because
/// changing your own password or authenticator goes through Account security,
/// which demands a current code. The administration list already prevents
/// selecting your own row, so this is never reachable for yourself.
function AccountRecovery({user,done}: {user:User;done:()=>void}) {
  const [password,setPassword]=useState('');
  const [confirming,setConfirming]=useState(false);
  const reset=useSave(body=>resource('/erp/users/'+user.id+'/password','POST',body),()=>{setPassword('');done();},false,'Temporary password set.');
  const authenticator=useSave(()=>resource('/erp/users/'+user.id+'/authenticator/reset','POST',{}),()=>{setConfirming(false);done();},false,'Authenticator cleared.');
  return <Panel title="Recover this account">
    <p>Use these when {user.displayName} cannot sign in. Both sign the account out everywhere and are recorded in the audit history.</p>
    <form data-unsaved={password!==''||undefined} onSubmit={e=>{e.preventDefault();void reset.save(()=>({password}));}}>
      <fieldset className="form-grid" disabled={reset.locked}>
        <Field label="Temporary password" type="password" autoComplete="new-password" required minLength={15} maxLength={128}
          hint="Give it to them directly. They must replace it when they next sign in." value={password} onChange={e=>setPassword(e.target.value)}/>
      </fieldset>
      <SaveStatus state={reset}/>
      <div className="form-actions"><Button type="submit" disabled={reset.locked}>Set temporary password</Button></div>
    </form>
    <h2>Lost authenticator</h2>
    <p>Clearing it makes {user.displayName} enrol a new authenticator at their next sign-in. Their existing recovery codes stop working, because those belong to the enrolment being replaced.</p>
    <SaveStatus state={authenticator}/>
    <div className="form-actions"><Button variant="danger" disabled={authenticator.locked} onClick={()=>setConfirming(true)}>Reset authenticator</Button></div>
    <ConfirmDialog title={'Reset the authenticator for '+user.displayName+'?'} open={confirming} busy={authenticator.locked} onClose={()=>setConfirming(false)}>
      <p>They will need to enrol a new one at their next sign-in, and their recovery codes will stop working. Do this only when they have lost access to both.</p>
      <div className="form-actions">
        <Button variant="secondary" disabled={authenticator.locked} onClick={()=>setConfirming(false)}>Cancel</Button>
        <Button variant="danger" disabled={authenticator.locked} onClick={()=>void authenticator.save(()=>({}))}>Reset authenticator</Button>
      </div>
    </ConfirmDialog>
  </Panel>;
}
