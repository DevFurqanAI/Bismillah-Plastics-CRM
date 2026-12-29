import type { ComponentPropsWithRef, InputHTMLAttributes, ReactNode, MouseEvent, FormEvent } from 'react';
import { useId, useState, useEffect, useRef, createContext, useContext } from 'react';
import { Link, type LinkProps } from 'react-router';
import { readDay, showDay } from '../app/dates';
import { AlertCircle, CalendarDays, CheckCircle2, Inbox, LoaderCircle, X } from 'lucide-react';

export function PageHeader({title,description,actions}:{title:string;description?:string;actions?:ReactNode}) {
  return <header className="page-heading"><div><h1>{title}</h1>{description&&<p>{description}</p>}</div>{actions&&<div className="page-actions">{actions}</div>}</header>;
}
export function Panel({title,children}:{title?:string;children:ReactNode}) {
  return <section className="card ui-panel">{title&&<h2>{title}</h2>}{children}</section>;
}
type Variant='primary'|'secondary'|'ghost'|'danger';
type Appearance={variant?:Variant;size?:'sm'|'md';iconOnly?:boolean;loading?:boolean};
export function buttonClass(variant:Variant,size:string,iconOnly:boolean,className:string) {
  return ['ui-button','ui-button-'+variant,'ui-button-'+size,iconOnly?'ui-icon-only':'',className].filter(Boolean).join(' ');
}
export function Button({variant='primary',size='md',iconOnly=false,loading=false,type='button',className='',children,disabled,...props}:ComponentPropsWithRef<'button'>&Appearance) {
  return <button {...props} type={type} disabled={disabled||loading} aria-busy={loading||undefined} className={buttonClass(variant,size,iconOnly,className)}>
    {loading&&<LoaderCircle size={16} className="ui-spinner"/>}{children}</button>;
}
export function LinkButton({variant='secondary',size='md',iconOnly=false,loading=false,disabled=false,className='',children,...props}:LinkProps&Appearance&{disabled?:boolean}) {
  if(disabled||loading)return <span aria-disabled="true" className={buttonClass(variant,size,iconOnly,className)}>{loading&&<LoaderCircle size={16} className="ui-spinner"/>}{children}</span>;
  return <Link {...props} className={buttonClass(variant,size,iconOnly,className)}>{children}</Link>;
}
export function Field({label,error,hint,id,...props}:InputHTMLAttributes<HTMLInputElement>&{label:string;error?:string;hint?:string}) {
  const generated=useId();const name=id??generated;
  return <div className="ui-field"><label htmlFor={name}>{label}</label><input {...props} id={name} onFocus={event=>{
    props.onFocus?.(event);
    // Typing replaces a figure. Left as it was, a 3 typed into a quantity of 1 became 13.
    const input=event.currentTarget;
    if(props.inputMode==='decimal'||props.inputMode==='numeric')requestAnimationFrame(()=>{if(document.activeElement===input)input.select();});
  }} aria-invalid={error?true:undefined}
    aria-describedby={[hint?`${name}-hint`:null,error?`${name}-error`:null].filter(Boolean).join(' ')||undefined}/>
    {hint&&<small id={`${name}-hint`}>{hint}</small>}{error&&<small id={`${name}-error`} className="bad">{error}</small>}</div>;
}
/// A date shown as "01 Jan 2027". The browser's own date box follows the computer's
/// region instead, so it is only used, unseen, for its calendar.
export function DateInput({label,value,onChange,min,max,required}:{label:string;value:string;onChange:(day:string)=>void;min?:string;max?:string;required?:boolean}) {
  const id=useId(),box=useRef<HTMLInputElement>(null),calendar=useRef<HTMLInputElement>(null);
  const [text,setText]=useState(()=>showDay(value));
  const day=readDay(text);
  // A date chosen elsewhere replaces the text; the one being typed does not.
  useEffect(()=>{setText(now=>(readDay(now)??'')===value?now:showDay(value));},[value]);
  const check=(typed:string)=>{
    const read=readDay(typed);
    return !typed.trim()?'':!read?'Enter a date like 01 Jan 2027.':max&&read>max?'Choose '+showDay(max)+' or earlier.':min&&read<min?'Choose '+showDay(min)+' or later.':'';
  };
  const error=check(text);
  useEffect(()=>box.current?.setCustomValidity(error),[error]);
  const [left,setLeft]=useState(true);
  function type(typed:string) {
    setText(typed);
    if(!check(typed)&&(readDay(typed)??'')!==value)onChange(readDay(typed)??'');
  }
  return <div className="ui-field"><label htmlFor={id}>{label}</label><div className="date-control">
    <input ref={box} id={id} value={text} required={required} placeholder="01 Jan 2027" autoComplete="off" maxLength={24} aria-invalid={left&&error?true:undefined} aria-describedby={left&&error?id+'-error':undefined}
      onChange={e=>type(e.target.value)} onFocus={()=>setLeft(false)} onBlur={()=>{setLeft(true);if(day&&!error)setText(showDay(day));}}/>
    <input ref={calendar} type="date" tabIndex={-1} aria-hidden="true" value={day??''} min={min} max={max} onChange={e=>type(showDay(e.target.value))}/>
    <Button variant="ghost" size="sm" iconOnly aria-label={'Open calendar for '+label.toLowerCase()} onClick={()=>calendar.current?.showPicker()}><CalendarDays size={16}/></Button>
  </div>{left&&error&&<small id={id+'-error'} className="bad">{error}</small>}</div>;
}
export type Tone='neutral'|'success'|'warning'|'danger'|'info';
export function Status({tone='neutral',children}:{tone?:Tone;children:ReactNode}) {return <span className={`ui-status ui-${tone}`}>{children}</span>;}
export function Notice({tone='info',children}:{tone?:Tone;children:ReactNode}) {return <div role={tone==='danger'?'alert':'status'} className={`ui-notice ui-${tone}`}>{children}</div>;}
export function EmptyState({title,description,action,error=false}:{title:string;description:string;action?:ReactNode;error?:boolean}) {
  return <div className="ui-empty" role={error?'alert':undefined}><span className={error?'ui-danger':'ui-success'}>{error?<AlertCircle size={22}/>:<Inbox size={22}/>}</span>
    <h2>{title}</h2><p>{description}</p>{action}</div>;
}
export function LoadingState({label='Loading…'}:{label?:string}) {
  return <div className="ui-loading" role="status" data-page-loading aria-label={label}><div className="visually-hidden">{label}</div>
    {[75,94,83,91,65].map(value=><div key={value} className="skeleton-row" aria-hidden="true" style={{width:value+'%'}}/>)}</div>;
}
export function Toast({message,onDismiss,tone='success'}:{message:string;onDismiss:()=>void;tone?:'success'|'danger'|'warning'}) {
  const dismiss=useRef(onDismiss);dismiss.current=onDismiss;
  useEffect(()=>{if(!message)return;const timer=setTimeout(()=>dismiss.current(),tone==='success'?4500:8000);return()=>clearTimeout(timer);},[message,tone]);
  return message?<div className={`ui-toast ui-${tone}`} role={tone==='danger'?'alert':'status'}>{tone==='success'?<CheckCircle2 size={19}/>:<AlertCircle size={19}/>}
    <span>{message}</span><Button variant="ghost" iconOnly aria-label="Dismiss notification" onClick={onDismiss}><X size={16}/></Button></div>:null;
}
type Message = {text:string;tone:'success'|'danger'|'warning'};
const ToastContext=createContext<(message:Message)=>void>(()=>{});
export const useNotification=()=>useContext(ToastContext);
export function ToastProvider({children}:{children:ReactNode}) {
  const [message,setMessage]=useState<Message>();
  return <ToastContext.Provider value={setMessage}>{children}
    {message&&<Toast message={message.text} tone={message.tone} onDismiss={()=>setMessage(undefined)}/>}
  </ToastContext.Provider>;
}
export function ConfirmDialog({title,children,open,onClose,busy=false}:{title:string;children:ReactNode;open:boolean;onClose:()=>void;busy?:boolean}) {
  const ref=useRef<HTMLDialogElement>(null);
  const titleId=useId();
  useEffect(()=>{const el=ref.current;if(open&&!el?.open)el?.showModal();if(!open&&el?.open)el.close();},[open]);
  function backdrop(event:MouseEvent<HTMLDialogElement>){if(event.target===event.currentTarget&&!busy)onClose();}
  function escape(event:FormEvent<HTMLDialogElement>){event.preventDefault();if(!busy)onClose();}
  return <dialog ref={ref} className="confirm-dialog" aria-labelledby={titleId} onClick={backdrop} onCancel={escape}>
    <div className="dialog-body"><header><h2 id={titleId}>{title}</h2><Button autoFocus variant="ghost" iconOnly aria-label="Close dialog" disabled={busy} onClick={onClose}><X size={18}/></Button></header>{children}</div>
  </dialog>;
}
