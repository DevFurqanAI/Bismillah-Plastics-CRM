import { LossWarning, UnconfirmedNotice, UnconfirmedPage } from './Unconfirmed';
import { ActionLink, LeaveGuard, retainNavigationFor, useWorkspaceNavigation } from './record-navigation';
import { useEffect, useLayoutEffect,useRef, useState } from 'react';
import { Link, NavLink, Navigate, Route, Routes, useLocation, useParams } from 'react-router';
import { ArrowLeftRight, BarChart3, BookOpen, Boxes, Building2, ChartNoAxesCombined, ChevronDown, ChevronLeft, ChevronRight,
  Factory, Layers, LayoutDashboard, LogOut, Menu, Package, Plus, ReceiptText, Search, Settings, ShieldCheck, Truck, UserRound, Users, Wallet,
} from 'lucide-react';
import { Button, EmptyState, Notice, PageHeader, Panel } from '../components/ui';
import { useAuth } from '../features/auth/AuthProvider';
import { SecurityPage } from '../features/auth/SecurityPage';
import { MasterPage } from '../features/masters/MasterPages';
import { masterKinds } from '../features/masters/master-model';
import { listMasters } from '../features/masters/master-api';
import { MaterialPage } from '../features/materials/MaterialPages';
import { classLabels, type Material } from '../features/materials/material-model';
import { SalesPage } from '../features/sales/SalesPages';
import { Dashboard, Reports } from '../features/erp/Analytics';
import { Administration, RegisterEditor, RegisterList, SettingsPage } from '../features/erp/Registers';
import { Ledger } from '../features/erp/Ledger';
import { TransactionDetail, TransactionList, TransactionNew, transactionRoutes } from '../features/erp/Transactions';
import { page as listPage, type BusinessKind, type Register } from '../features/erp/api';
import { apiQuery } from './query-contract';
import { groups, navigation, pageLabel, parentPage, roleLabel } from './navigation';

const icons = {dashboard:LayoutDashboard,customers:Users,invoices:ReceiptText,payments:Wallet,ledger:BookOpen,
  suppliers:Truck,products:Package,materials:Layers,inventory:Boxes,production:Factory,accounts:Building2,expense:ReceiptText,
  transfer:ArrowLeftRight,reports:BarChart3,profit:ChartNoAxesCombined,settings:Settings,admin:ShieldCheck};
const transactionKinds:BusinessKind[]=['PURCHASE','SUPPLIER_PAYMENT','CUSTOMER_PAYMENT','PRODUCTION','EXPENSE','TRANSFER','ADJUSTMENT','DAMAGE','CONTRIBUTION','WITHDRAWAL',
  'SALE_RETURN','PURCHASE_RETURN','CUSTOMER_REFUND','SUPPLIER_REFUND','RECYCLING','MATERIAL_ADJUSTMENT','MATERIAL_DAMAGE','MATERIAL_COUNT'];
const registers:Register[]=['accounts','employees','expense-categories'];
function AccessDenied(){return <Panel><EmptyState title="Access denied" description="Your account does not have permission for this page." action={<Link to="/">Dashboard</Link>}/></Panel>;}
type Links=ReturnType<typeof navigation>;

type PaletteOption={key:string;path:string;label:string;caption:string;icon:keyof typeof icons};

/// Searches records as well as pages.
///
/// There are only twenty pages and the sidebar lists all of them, so page
/// search alone solved a problem nobody had. The question actually asked many
/// times a day is "where is this customer / product / supplier", so the
/// palette queries those lists too, debounced, and falls back to pages.
function Palette({links,access,onClose}: {links:Links;access:{permissions:readonly string[]};onClose:()=>void}) {
  const [search,setSearch]=useState('');
  const [active,setActive]=useState(0);
  const [records,setRecords]=useState<PaletteOption[]>([]);
  const [searching,setSearching]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const element=dialog.current;
    element?.showModal();
    return()=>{element?.close();};
  },[]);

  const term=search.trim();
  useEffect(()=>{
    // Two characters keeps a single keystroke from querying four endpoints.
    if(term.length<2){setRecords([]);setSearching(false);return;}
    const controller=new AbortController();
    setSearching(true);
    const timer=setTimeout(()=>{
      const sources=([
        ['customers','customers.read','customers'],
        ['suppliers','suppliers.read','suppliers'],
        ['products','products.read','products'],
      ] as const).filter(([,permission])=>access.permissions.includes(permission));
      const materials=async():Promise<PaletteOption[]>=>{
        if(!access.permissions.includes('products.read'))return [];
        try{return (await listPage<Material>('/materials'+apiQuery('/materials',{page:1,pageSize:5,search:term}),controller.signal)).data.map(row=>
          ({key:'materials:'+row.id,path:'/materials/'+row.id,label:row.name,caption:classLabels[row.classification],icon:'materials'}));}
        catch{return [];}
      };
      void Promise.all([materials(),...sources.map(async ([kind,,icon])=>{
        try{
          const page=await listMasters(kind,{page:1,pageSize:5,search:term,status:'active',sort:'name',direction:'asc'},controller.signal);
          return page.data.map((row):PaletteOption=>({
            key:kind+':'+row.id,path:'/'+kind+'/'+row.id,label:row.name,
            caption:kind==='customers'?'Customer':kind==='suppliers'?'Supplier':'Product',icon,
          }));
        }catch{return [];}
      })]).then(groups=>{
        if(controller.signal.aborted)return;
        setRecords(groups.flat());
        setSearching(false);
      });
    },250);
    return()=>{controller.abort();clearTimeout(timer);};
  },[term,access]);

  const pages=links.filter(link=>(link.label+' '+link.group).toLowerCase().includes(term.toLowerCase()))
    .map((link):PaletteOption=>({key:'page:'+link.path,path:link.path,label:link.label,caption:link.group,icon:link.icon}));
  const options=[...records,...pages];

  return <dialog ref={dialog} className="command-palette" aria-label="Search records and pages" onCancel={e=>{e.preventDefault();onClose();}}
    onClick={e=>{if(e.target===e.currentTarget)onClose();}}>
    <div className="palette-inner">
      <div className="palette-input"><Search size={20}/><input autoFocus aria-label="Search records and pages" placeholder="Search customers, suppliers, products, materials or pages…" value={search} onChange={e=>{setSearch(e.target.value);setActive(0);}} onKeyDown={e=>{
        if(!options.length)return;
        if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();setActive(i=>(i+(e.key==='ArrowDown'?1:-1)+options.length)%options.length);}
        if(e.key==='Enter'){e.preventDefault();dialog.current?.querySelectorAll<HTMLAnchorElement>('.palette-results a')[active]?.click();}
      }}/><kbd>Esc</kbd></div>
      <nav aria-label="Matching records and pages" className="palette-results">
        {options.map((option,i)=>{const Icon=icons[option.icon];return <Link className={active===i?'palette-active':undefined} key={option.key} to={option.path} onClick={onClose}>
          <Icon size={17}/><span>{option.label}</span><small>{option.caption}</small></Link>;})}
        {!options.length&&<p>{searching?'Searching…':term.length<2?'Type at least two letters to search records.':'No matching records or pages.'}</p>}
      </nav>
    </div>
  </dialog>;
}

/// Warns before a session lapses.
///
/// Web sessions are a fixed eight hours and genuinely cannot be extended:
/// `POST /auth/session/renew` accepts native sessions only, by design. So this
/// offers no "extend" or "check" action — re-checking the session would have
/// torn down the very form the warning is telling someone to finish. All it
/// can honestly do is give them time to save and say that signing in again is
/// the only remedy.
function SessionWarning({expiresAt}: {expiresAt:string}) {
  const [remaining,setRemaining]=useState(()=>Date.parse(expiresAt)-Date.now());
  const [dismissed,setDismissed]=useState('');
  useEffect(()=>{
    setDismissed('');
    const timer=setInterval(()=>setRemaining(Date.parse(expiresAt)-Date.now()),30000);
    setRemaining(Date.parse(expiresAt)-Date.now());
    return()=>clearInterval(timer);
  },[expiresAt]);
  if(!Number.isFinite(remaining)||dismissed===expiresAt)return null;
  const minutes=Math.floor(remaining/60000);
  if(minutes>15)return null;
  return <Notice tone={minutes<=5?'danger':'warning'}>
    {minutes<=0
      ?'Your session has expired. Sign in again before saving anything further — this session cannot be extended.'
      :`Your session ends in ${minutes} minute${minutes===1?'':'s'} and cannot be extended. Save what you are working on, then sign in again.`}
    {' '}
    <Button variant="ghost" size="sm" onClick={()=>setDismissed(expiresAt)}>Dismiss</Button>
  </Notice>;
}

/// Create the most common records without first navigating to their list.
function QuickCreate({access}: {access:{permissions:readonly string[]}}) {
  const [open,setOpen]=useState(false);
  const container=useRef<HTMLDetailsElement>(null);
  useEffect(()=>{
    if(!open)return;
    function pointer(event:PointerEvent){if(!container.current?.contains(event.target as Node))setOpen(false);}
    function key(event:KeyboardEvent){if(event.key==='Escape')setOpen(false);}
    document.addEventListener('pointerdown',pointer);
    document.addEventListener('keydown',key);
    return()=>{document.removeEventListener('pointerdown',pointer);document.removeEventListener('keydown',key);};
  },[open]);

  const items=([
    ['/sales/new','New invoice','sales.write'],
    ['/customer-payments/new','Record customer payment','erp.write'],
    ['/purchases/new','New purchase bill','erp.write'],
    ['/expenses/new','Record expense','erp.write'],
    ['/customers/new','Add customer','customers.write'],
    ['/production/new','Record production','erp.write'],
    ['/products/new','Add product','products.write'],
    ['/materials/new','Add material','products.write'],
  ] as const).filter(([,,permission])=>access.permissions.includes(permission));
  if(!items.length)return null;

  return <details ref={container} className="profile-menu quick-create" open={open}
    onToggle={e=>setOpen((e.currentTarget as HTMLDetailsElement).open)}>
    <summary aria-label="Create a record" onClick={e=>{e.preventDefault();setOpen(v=>!v);}}>
      <Plus size={16}/><span className="profile-caption"><strong>New</strong></span><ChevronDown size={14}/>
    </summary>
    <div className="profile-dropdown">
      {items.map(([path,label])=><Link key={path} to={path} onClick={()=>setOpen(false)}>{label}</Link>)}
    </div>
  </details>;
}

/// A bare <details> stays open when the user clicks elsewhere, which left the
/// account menu hanging over the page. This closes it on an outside click, on
/// Escape and whenever one of its own items is chosen.
function ProfileMenu({initials,name,role,busy,onSignOut}: {
  initials:string;name:string;role:string;busy:boolean;onSignOut:()=>void;
}) {
  const [open,setOpen]=useState(false);
  const container=useRef<HTMLDetailsElement>(null);
  const summary=useRef<HTMLElement>(null);
  useEffect(()=>{
    if(!open)return;
    function pointer(event:PointerEvent){
      if(!container.current?.contains(event.target as Node))setOpen(false);
    }
    function key(event:KeyboardEvent){
      if(event.key==='Escape'){setOpen(false);summary.current?.focus();}
    }
    document.addEventListener('pointerdown',pointer);
    document.addEventListener('keydown',key);
    return()=>{document.removeEventListener('pointerdown',pointer);document.removeEventListener('keydown',key);};
  },[open]);
  return <details ref={container} className="profile-menu" open={open}
    onToggle={e=>setOpen((e.currentTarget as HTMLDetailsElement).open)}>
    <summary ref={summary} aria-label="Account menu" onClick={e=>{e.preventDefault();setOpen(v=>!v);}}>
      <span className="avatar">{initials||'BP'}</span>
      <span className="profile-caption"><strong>{name}</strong><small>{role}</small></span><ChevronDown size={14}/>
    </summary>
    <div className="profile-dropdown">
      <Link to="/account" onClick={()=>setOpen(false)}><UserRound size={16}/> My profile</Link>
      <Link to="/security" onClick={()=>setOpen(false)}><ShieldCheck size={16}/> Account security</Link>
      <button type="button" disabled={busy} onClick={()=>{setOpen(false);onSignOut();}}><LogOut size={16}/>{busy?'Signing out…':'Sign out'}</button>
    </div>
  </details>;
}

export function Workspace(){
  const {state,busy,message,logout,refresh}=useAuth();
  const {pathname}=useLocation();
  const user=state.kind==='ready'?state.session.identity.data.id:undefined;
  useLayoutEffect(()=>{if(user)retainNavigationFor(user);},[user]);
  useWorkspaceNavigation();
  const [menu,setMenu]=useState(false);
  const [palette,setPalette]=useState(false);
  const [compact,setCompact]=useState(()=>localStorage.getItem('bp-sidebar-compact')==='true');
  // Collapsed groups persist like the compact setting does; rebuilding the
  // sidebar on every reload was needless work for the user.
  const [closed,setClosed]=useState<string[]>(()=>{
    try{const saved:unknown=JSON.parse(localStorage.getItem('bp-sidebar-closed')??'[]');
      return Array.isArray(saved)?saved.filter((g):g is string=>typeof g==='string'):[];}
    catch{return [];}
  });
  const mobileButton=useRef<HTMLButtonElement>(null);
  const searchButton=useRef<HTMLButtonElement>(null);
  useEffect(()=>{setMenu(false);},[pathname]);
  useEffect(()=>{localStorage.setItem('bp-sidebar-compact',String(compact));},[compact]);
  useEffect(()=>{localStorage.setItem('bp-sidebar-closed',JSON.stringify(closed));},[closed]);
  useEffect(()=>{
    function listener(e:KeyboardEvent){
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();setPalette(open=>!open);}
      if(e.key==='Escape'&&menu){setMenu(false);mobileButton.current?.focus();}
    }
    window.addEventListener('keydown',listener);
    return()=>window.removeEventListener('keydown',listener);
  },[menu]);
  if(state.kind!=='ready')return null;
  const {identity,access}=state.session;
  const links=navigation(access);
  const business=access.permissions.includes('erp.read');
  const isAdmin=access.role==='SUPER_ADMIN'&&access.permissions.includes('users.read');
  const title=pageLabel(pathname,access);
  const parent=parentPage(pathname,access);
  const initials=identity.data.displayName.split(/\s+/).slice(0,2).map(word=>word[0]).join('');
  return <div className={'shell workspace-shell '+(compact?'compact-shell':'')}>
    <a className="skip-link" href="#workspace-content" onClick={e=>{e.preventDefault();document.getElementById('workspace-content')?.focus();}}>Skip to content</a>
    <aside id="workspace-navigation" className={'sidebar workspace-sidebar '+(menu?'is-open':'')}>
      <Link to="/" className="brand workspace-brand"><img src="/brand/emblem.png" alt=""/><span><strong>Bismillah Plastics</strong><small>Factory management</small></span></Link>
      <nav aria-label="Main navigation">
        {groups.map(group=>{
          const items=links.filter(link=>link.group===group);
          if(!items.length)return null;
          // Match on the path, not the page title: sub-pages such as Invoice
          // receipts or Expense categories have their own label, so a title
          // comparison left the group collapsed and hid where the user was.
          const holdsCurrent=items.some(link=>link.path==='/'?pathname==='/':pathname===link.path||pathname.startsWith(link.path+'/'));
          const expanded=!closed.includes(group)||holdsCurrent||compact;
          return <div className="nav-group" key={group}>
            {group!=='Overview'&&<button className="nav-group-toggle" type="button" aria-expanded={expanded} onClick={()=>setClosed(v=>v.includes(group)?v.filter(g=>g!==group):[...v,group])}>
              {group}<ChevronDown size={13}/></button>}
            {expanded&&items.map(link=>{const Icon=icons[link.icon];return <NavLink key={link.path} end={link.path==='/'} to={link.path} title={link.label} aria-label={link.label}><Icon size={17}/><span>{link.label}</span></NavLink>;})}
          </div>;
        })}
      </nav>
      <footer><Button variant="secondary" className="sidebar-collapse" aria-label={compact?'Expand sidebar':'Collapse sidebar'} onClick={()=>setCompact(v=>!v)}>
        {compact?<ChevronRight size={16}/>:<><ChevronLeft size={16}/> Collapse sidebar</>}
      </Button></footer>
    </aside>
    {menu&&<button className="mobile-scrim" aria-label="Close menu" onClick={()=>{setMenu(false);mobileButton.current?.focus();}}/>}
    <main className="workspace-main">
      <header className="topbar workspace-topbar">
        <div className="workspace-header-left">
          <Button ref={mobileButton} className="mobile-menu" variant="secondary" aria-label={menu?'Close navigation':'Open navigation'} aria-expanded={menu}
            aria-controls="workspace-navigation" onClick={()=>setMenu(v=>!v)}><Menu size={18}/></Button>
          <nav aria-label="Breadcrumb" className="crumbs"><Link to="/">Workspace</Link><ChevronRight size={13}/>
            {parent&&<><Link to={parent.path}>{parent.label}</Link><ChevronRight size={13}/></>}
            <span aria-current="page">{title}</span></nav>
        </div>
        <div className="header-actions">
          <QuickCreate access={access}/>
          <Button ref={searchButton} variant="secondary" className="search-trigger" aria-label="Search records and pages" onClick={()=>setPalette(true)}><Search size={16}/><span>Search</span><kbd>Ctrl K</kbd></Button>
          <ProfileMenu initials={initials} name={identity.data.displayName} role={roleLabel(access.role)} busy={busy} onSignOut={()=>void logout()}/>
        </div>
      </header>
      <div className="content workspace-content" id="workspace-content" tabIndex={-1}>
        <div className="page-motion" key={pathname}>
        {message&&<Notice tone="danger">{message}</Notice>}
        <LossWarning/>{pathname!=='/unconfirmed'&&<UnconfirmedNotice/>}
        <SessionWarning expiresAt={identity.expiresAt}/>
        <Routes>
          <Route path="/" element={business?<Dashboard/>:<AccessDenied/>}/>
          {masterKinds.flatMap(kind=>[
            <Route key={kind} path={'/'+kind} element={<MasterPage kind={kind} mode="list"/>}/>,
            <Route key={kind+'new'} path={'/'+kind+'/new'} element={<MasterPage kind={kind} mode="new"/>}/>,
            <Route key={kind+'view'} path={'/'+kind+'/:id'} element={<MasterPage kind={kind} mode="view"/>}/>,
            <Route key={kind+'edit'} path={'/'+kind+'/:id/edit'} element={<MasterPage kind={kind} mode="edit"/>}/>,
          ])}
          {([
            ['/sales','invoices'],['/sales/new','new'],['/sales/invoices/:id','invoice'],['/sales/prices','prices'],
            ['/sales/receipts','receipts'],['/sales/receipts/:id','receipt'],['/finished-stock','stock'],
            ['/finished-stock/opening','opening'],['/finished-stock/:id/movements','movements'],
          ] as const).map(([route,mode])=><Route key={route} path={route} element={
            access.permissions.includes(route.startsWith('/sales')?'sales.read':'stock.read')?<SalesPage key={mode} mode={mode}/>:<AccessDenied/>}/>)}
          {([
            ['/materials','list'],['/materials/new','new'],['/materials/opening','opening'],['/materials/report','report'],
            ['/materials/:id','view'],['/materials/:id/edit','edit'],['/materials/:id/movements','movements'],
          ] as const).map(([route,mode])=><Route key={route} path={route} element={access.permissions.includes('products.read')?<MaterialPage key={mode} mode={mode}/>:<AccessDenied/>}/>)}
          <Route path="/sales/ledger" element={<Navigate to="/customer-ledgers" replace/>}/>
          <Route path="/customer-ledgers" element={business?<Ledger key="customers" scope="customers"/>:<AccessDenied/>}/>
          <Route path="/supplier-ledgers" element={business?<Ledger key="suppliers" scope="suppliers"/>:<AccessDenied/>}/>
          <Route path="/accounts/:id/statement" element={business?<AccountStatement/>:<AccessDenied/>}/>
          {transactionKinds.flatMap(kind=>[
            <Route key={kind} path={transactionRoutes[kind]} element={business?<TransactionList key={kind} kind={kind}/>:<AccessDenied/>}/>,
            <Route key={kind+'new'} path={transactionRoutes[kind]+'/new'} element={business?<TransactionNew key={kind} kind={kind}/>:<AccessDenied/>}/>,
          ])}
          <Route path="/transactions/:id" element={business?<TransactionDetail/>:<AccessDenied/>}/>
          {registers.flatMap(register=>[
            <Route key={register} path={'/'+register} element={business?<RegisterList key={register} register={register}/>:<AccessDenied/>}/>,
            <Route key={register+'new'} path={'/'+register+'/new'} element={business?<RegisterEditor key={register+'new'} register={register} fresh/>:<AccessDenied/>}/>,
            <Route key={register+'edit'} path={'/'+register+'/:id'} element={business?<RegisterEditor key={register+'edit'} register={register}/>:<AccessDenied/>}/>,
          ])}
          <Route path="/reports" element={business?<Reports key="reports"/>:<AccessDenied/>}/>
          <Route path="/profit-loss" element={business?<Reports key="profit" profit/>:<AccessDenied/>}/>
          <Route path="/settings" element={business?<SettingsPage/>:<AccessDenied/>}/>
          <Route path="/administration" element={isAdmin?<Administration/>:<AccessDenied/>}/>
          <Route path="/account" element={<section><PageHeader title="My profile" actions={<ActionLink to="/security">Account security</ActionLink>}/>
            <Panel><dl className="checks"><div><dt>Name</dt><dd>{identity.data.displayName}</dd></div><div><dt>Email</dt><dd>{identity.data.email}</dd></div>
              <div><dt>Role</dt><dd>{roleLabel(access.role)}</dd></div><div><dt>Session expires (Pakistan)</dt><dd>{new Date(identity.expiresAt).toLocaleString('en-PK',{timeZone:'Asia/Karachi'})}</dd></div></dl>
              <Button onClick={()=>void refresh()} disabled={busy}>Verify session</Button></Panel></section>}/>
          <Route path="/unconfirmed" element={<UnconfirmedPage/>}/>
          <Route path="/security" element={<SecurityPage/>}/>
          <Route path="*" element={<Panel><EmptyState title="Page not found" description="This page does not exist." action={<Link to="/">Dashboard</Link>}/></Panel>}/>
        </Routes>
        </div>
      </div>
    </main>
    <LeaveGuard/>
    {palette&&<Palette links={links} access={access} onClose={()=>{setPalette(false);searchButton.current?.focus();}}/>}
  </div>;
}

function AccountStatement(){
  const {id}=useParams();
  return <Ledger key={id} scope="accounts" fixedId={id}/>;
}
