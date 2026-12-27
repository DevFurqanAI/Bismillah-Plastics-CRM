import { returnDistance,type Origin } from './history-state';
import { useLayoutEffect, useRef, type MouseEvent } from 'react';
import { Link, useBlocker, useLocation, useNavigate, useNavigationType, type LinkProps } from 'react-router';
import { ArrowLeft } from 'lucide-react';
import { Button, ConfirmDialog, LinkButton } from '../components/ui';

type Scroll = { y:number; tables:number[]; record?:string; sections:string[] };
const positions = new Map<string,Scroll>();
const entries = new Map<string,Origin>();
let owner: string | undefined;
const content = () => document.getElementById('workspace-content');
const tables = () => [...(content()?.querySelectorAll<HTMLElement>('.table-scroll') ?? [])];
const index = () => Number(window.history.state?.idx ?? 0);

export function retainNavigationFor(user?:string) {
  if (owner === user) return;
  owner = user;
  positions.clear();
  entries.clear();
}
function capture(key:string, record?:string) {
  const root = content();
  if (!root) return;
  positions.set(key, {y:window.scrollY, tables:tables().map(table=>table.scrollLeft), record:record ?? positions.get(key)?.record,
    sections:[...root.querySelectorAll<HTMLDetailsElement>('details[data-section][open]')].map(el=>el.dataset.section!)});
  if (positions.size > 150) positions.delete(positions.keys().next().value!);
}
export function useWorkspaceNavigation() {
  const location = useLocation();
  const action = useNavigationType();
  const previousPath = useRef('');
  useLayoutEffect(()=>{
    const path = location.pathname+location.search+location.hash;
    entries.set(location.key,{key:location.key,path,index:index()});
    if (entries.size > 150) entries.delete(entries.keys().next().value!);
    const snapshot = action==='POP' ? positions.get(location.key) : undefined;
    const pathChanged=previousPath.current!==location.pathname;
    previousPath.current=location.pathname;
    const root=content();
    if (!root) return;
    if (!snapshot && pathChanged) window.scrollTo(0,0);
    let waiting=Boolean(snapshot);
    let frame=0;
    function restore(){
      if (!snapshot || root?.querySelector('[data-page-loading]')) return;
      waiting=false;
      observer.disconnect();
      for (const element of root?.querySelectorAll<HTMLDetailsElement>('details[data-section]') ?? []) {
        element.open=snapshot.sections.includes(element.dataset.section!);
      }
      tables().forEach((table,i)=>{table.scrollLeft=snapshot.tables[i]??0;});
      const record=snapshot.record && [...(root?.querySelectorAll<HTMLElement>('[data-record-focus]')??[])].find(el=>el.dataset.recordFocus===snapshot.record);
      if (record) record.focus({preventScroll:true});
      window.scrollTo(0,snapshot.y);
      if (record) {
        const rect=record.getBoundingClientRect();
        if(rect.top < 70 || rect.bottom > window.innerHeight) {
          window.scrollBy({top:rect.top-(window.innerHeight-rect.height)/2,behavior:'instant'});
        }
      }
    }
    const observer=new MutationObserver(()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(restore);});
    if(snapshot){observer.observe(root,{childList:true,subtree:true,attributes:true,attributeFilter:['data-page-loading']});frame=requestAnimationFrame(restore);}
    const save=()=>{if(!waiting) capture(location.key);};
    window.addEventListener('scroll',save,{capture:true,passive:true});
    window.addEventListener('pagehide',save);
    return()=>{observer.disconnect();cancelAnimationFrame(frame);window.removeEventListener('scroll',save,true);window.removeEventListener('pagehide',save);};
  },[location.key, location.pathname, location.search, location.hash, action]);
  useLayoutEffect(()=>{
    const previous=window.history.scrollRestoration;
    window.history.scrollRestoration='manual';
    function beforeUnload(event:BeforeUnloadEvent){
      if(!hasUnsavedChanges())return;
      event.preventDefault();
    }
    window.addEventListener('beforeunload',beforeUnload);
    return()=>{window.history.scrollRestoration=previous;window.removeEventListener('beforeunload',beforeUnload);};
  },[]);
}
type RecordProps = LinkProps & {record?:string};
export function RecordLink({record,state,onClick,...props}:RecordProps) {
  const location=useLocation();
  const origin=entries.get(location.key) ?? {key:location.key,path:location.pathname+location.search+location.hash,index:index()};
  function track(event:MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    if(!event.defaultPrevented && event.button===0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) capture(location.key,record);
  }
  return <Link {...props} state={{...state,workspaceReturn:origin}} data-record-focus={record} onClick={track}/>;
}
/// True while leaving a form because it was saved.
let saved=false;
export function useRecordNavigate() {
  const location=useLocation();
  const navigate=useNavigate();
  return (to:string, options?:{notice?:string; replace?:boolean})=>{
    capture(location.key);
    saved=true;
    try {navigate(to,{replace:options?.replace,state:{notice:options?.notice,workspaceReturn:location.state?.workspaceReturn}});}
    finally {saved=false;}
  };
}
/// A form that is saving or awaiting its result has disabled its fields. There
/// is nothing left to lose there: the entry is in the submission journal.
const hasUnsavedChanges=()=>[...(content()?.querySelectorAll('form[data-unsaved="true"]')??[])].some(form=>!form.querySelector('fieldset:disabled'));
/// Asks before any in-app navigation, the browser's Back included, throws away
/// a half-filled form.
export function LeaveGuard() {
  const blocker=useBlocker(({currentLocation,nextLocation})=>!saved&&currentLocation.pathname!==nextLocation.pathname&&hasUnsavedChanges());
  return <ConfirmDialog title="Discard unsaved changes?" open={blocker.state==='blocked'} onClose={()=>blocker.reset?.()}>
    <p>Your changes on this form will be lost.</p><div className="form-actions">
      <Button variant="secondary" onClick={()=>blocker.reset?.()}>Keep editing</Button><Button variant="danger" onClick={()=>blocker.proceed?.()}>Discard changes</Button>
    </div>
  </ConfirmDialog>;
}
export function BackButton({to,label='Back'}:{to:string;label?:string}) {
  const location=useLocation();
  const navigate=useNavigate();
  const origin=location.state?.workspaceReturn as Origin|undefined;
  const distance=returnDistance(origin,origin && entries.get(origin.key),index());
  return distance>0?<Button variant="ghost" onClick={()=>navigate(-distance)}><ArrowLeft size={16}/>{label}</Button>
    :<LinkButton to={to} variant="ghost"><ArrowLeft size={16}/>{label}</LinkButton>;
}

export function ActionLink({variant='secondary',size='md',className='',...props}:RecordProps&{variant?:'primary'|'secondary'|'ghost'|'danger';size?:'sm'|'md'}) {
  return <RecordLink {...props} className={'ui-button ui-button-'+variant+' ui-button-'+size+' '+className}/>;
}
