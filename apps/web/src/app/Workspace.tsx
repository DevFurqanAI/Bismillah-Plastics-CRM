import { ActionLink, retainNavigationFor, useWorkspaceNavigation } from './record-navigation';
import { useEffect, useLayoutEffect,useRef, useState } from 'react';
import { Link, NavLink, Navigate, Route, Routes, useLocation, useParams } from 'react-router';
import { ArrowLeftRight, BarChart3, BookOpen, Boxes, Building2, ChartNoAxesCombined, ChevronDown, ChevronLeft, ChevronRight,
  Factory, LayoutDashboard, LogOut, Menu, Package, ReceiptText, Search, Settings, ShieldCheck, Truck, UserRound, Users, Wallet,
} from 'lucide-react';
import { Button, EmptyState, Notice, PageHeader, Panel } from '../components/ui';
import { useAuth } from '../features/auth/AuthProvider';
import { SecurityPage } from '../features/auth/SecurityPage';
import { MasterPage } from '../features/masters/MasterPages';
import { masterKinds } from '../features/masters/master-model';
import { SalesPage } from '../features/sales/SalesPages';
import { Dashboard, Reports } from '../features/erp/Analytics';
import { Administration, RegisterEditor, RegisterList, SettingsPage } from '../features/erp/Registers';
import { Ledger } from '../features/erp/Ledger';
import { TransactionDetail, TransactionList, TransactionNew, transactionRoutes } from '../features/erp/Transactions';
import { type BusinessKind, type Register } from '../features/erp/api';
import { groups, navigation, pageLabel, roleLabel } from './navigation';

const icons = {dashboard:LayoutDashboard,customers:Users,invoices:ReceiptText,payments:Wallet,ledger:BookOpen,
  suppliers:Truck,products:Package,inventory:Boxes,production:Factory,accounts:Building2,expense:ReceiptText,
  transfer:ArrowLeftRight,reports:BarChart3,profit:ChartNoAxesCombined,settings:Settings,admin:ShieldCheck};
const transactionKinds:BusinessKind[]=['PURCHASE','SUPPLIER_PAYMENT','CUSTOMER_PAYMENT','PRODUCTION','EXPENSE','TRANSFER','ADJUSTMENT','DAMAGE','CONTRIBUTION','WITHDRAWAL'];
const registers:Register[]=['accounts','employees','expense-categories'];
function AccessDenied(){return <Panel><EmptyState title="Access denied" description="Your account does not have permission for this page." action={<Link to="/">Dashboard</Link>}/></Panel>;}
type Links=ReturnType<typeof navigation>;

function Palette({links,onClose}: {links:Links;onClose:()=>void}) {
  const [search,setSearch]=useState('');
  const [active,setActive]=useState(0);
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const element=dialog.current;
    element?.showModal();
    return()=>{element?.close();};
  },[]);
  const options=links.filter(link=>(link.label+' '+link.group).toLowerCase().includes(search.trim().toLowerCase()));
  return <dialog ref={dialog} className="command-palette" aria-label="Search workspace pages" onCancel={e=>{e.preventDefault();onClose();}}
    onClick={e=>{if(e.target===e.currentTarget)onClose();}}>
    <div className="palette-inner">
      <div className="palette-input"><Search size={20}/><input autoFocus aria-label="Search pages" placeholder="Search pages…" value={search} onChange={e=>{setSearch(e.target.value);setActive(0);}} onKeyDown={e=>{
        if(!options.length)return;
        if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();setActive(i=>(i+(e.key==='ArrowDown'?1:-1)+options.length)%options.length);}
        if(e.key==='Enter'){e.preventDefault();dialog.current?.querySelectorAll<HTMLAnchorElement>('.palette-results a')[active]?.click();}
      }}/><kbd>Esc</kbd></div>
      <nav aria-label="Matching pages" className="palette-results">
        {options.map((link,i)=>{const Icon=icons[link.icon];return <Link className={active===i?'palette-active':undefined} key={link.path} to={link.path} onClick={onClose}><Icon size={17}/><span>{link.label}</span><small>{link.group}</small></Link>;})}
        {!options.length&&<p>No matching pages.</p>}
      </nav>
    </div>
  </dialog>;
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
  const [closed,setClosed]=useState<string[]>([]);
  const mobileButton=useRef<HTMLButtonElement>(null);
  const searchButton=useRef<HTMLButtonElement>(null);
  useEffect(()=>{setMenu(false);},[pathname]);
  useEffect(()=>{localStorage.setItem('bp-sidebar-compact',String(compact));},[compact]);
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
  const initials=identity.data.displayName.split(/\s+/).slice(0,2).map(word=>word[0]).join('');
  return <div className={'shell workspace-shell '+(compact?'compact-shell':'')}>
    <a className="skip-link" href="#workspace-content" onClick={e=>{e.preventDefault();document.getElementById('workspace-content')?.focus();}}>Skip to content</a>
    <aside id="workspace-navigation" className={'sidebar workspace-sidebar '+(menu?'is-open':'')}>
      <Link to="/" className="brand workspace-brand"><img src="/brand/emblem.png" alt=""/><span><strong>Bismillah Plastics</strong><small>Factory management</small></span></Link>
      <nav aria-label="Main navigation">
        {groups.map(group=>{
          const items=links.filter(link=>link.group===group);
          if(!items.length)return null;
          const expanded=!closed.includes(group)||items.some(link=>link.label===title)||compact;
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
          <nav aria-label="Breadcrumb" className="crumbs"><Link to="/">Workspace</Link><ChevronRight size={13}/><span aria-current="page">{title}</span></nav>
        </div>
        <div className="header-actions">
          <Button ref={searchButton} variant="secondary" className="search-trigger" aria-label="Search pages" onClick={()=>setPalette(true)}><Search size={16}/><span>Search pages</span><kbd>Ctrl K</kbd></Button>
          <details className="profile-menu"><summary aria-label="Account menu"><span className="avatar">{initials||'BP'}</span>
            <span className="profile-caption"><strong>{identity.data.displayName}</strong><small>{roleLabel(access.role)}</small></span><ChevronDown size={14}/></summary>
            <div className="profile-dropdown">
              <Link to="/account" onClick={e=>{e.currentTarget.closest('details')!.open=false;}}><UserRound size={16}/> My profile</Link>
              <Link to="/security" onClick={e=>{e.currentTarget.closest('details')!.open=false;}}><ShieldCheck size={16}/> Account security</Link>
              <button type="button" disabled={busy} onClick={()=>void logout()}><LogOut size={16}/>{busy?'Signing out…':'Sign out'}</button>
            </div>
          </details>
        </div>
      </header>
      <div className="content workspace-content" id="workspace-content" tabIndex={-1}>
        <div className="page-motion" key={pathname}>
        {message&&<Notice tone="danger">{message}</Notice>}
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
          <Route path="/security" element={<SecurityPage/>}/>
          <Route path="*" element={<Panel><EmptyState title="Page not found" description="This page does not exist." action={<Link to="/">Dashboard</Link>}/></Panel>}/>
        </Routes>
        </div>
      </div>
    </main>
    {palette&&<Palette links={links} onClose={()=>{setPalette(false);searchButton.current?.focus();}}/>}
  </div>;
}

function AccountStatement(){
  const {id}=useParams();
  return <Ledger key={id} scope="accounts" fixedId={id}/>;
}
