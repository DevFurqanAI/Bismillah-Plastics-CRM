import { useRef } from 'react';
import { useLocation,useSearchParams } from 'react-router';

type Value = string|number;
/// A permitted vocabulary (an enum) or shape (a pattern) for one string key.
export type Rule = readonly string[]|RegExp;
export type Rules<T> = {readonly [K in keyof T]?:Rule};
const permitted=(rule:Rule|undefined,text:string)=>!rule||(rule instanceof RegExp?rule.test(text):rule.includes(text));
/// Reads list state from the address bar, falling back to the default whenever
/// a value is absent or unusable.
///
/// `rules` matters for anything that ends up in a request: these endpoints
/// validate with strict schemas, so forwarding `?status=whatever` from a stale
/// bookmark produced a 400 for the whole page. An unrecognised value is not an
/// error to report — the address bar is not a form — so it falls back silently
/// to the default, exactly as a missing one does.
export function readListState<T extends Record<string,Value>>(params:URLSearchParams, defaults:T, rules?:Rules<T>):T {
  return Object.fromEntries(Object.entries(defaults).map(([key,fallback])=>{
    const raw=params.get(key);
    if(raw===null)return [key,fallback];
    if(typeof fallback==='string'){
      const text=raw.slice(0,100);
      return [key,permitted(rules?.[key],text)?text:fallback];
    }
    const number=Number(raw);
    const valid=Number.isInteger(number)&&number>=1&&number<=100000&&(!/size$/i.test(key)||[10,20,50,100].includes(number));
    return [key,valid?number:fallback];
  })) as T;
}
export function useListState<T extends Record<string,Value>>(defaults:T, rules?:Rules<T>) {
  const location=useLocation();
  const [params,setParams]=useSearchParams();
  const current=useRef(params);
  current.current=params;
  const state=readListState(params,defaults,rules);
  function set(patch:Partial<T>) {
    const next=new URLSearchParams(current.current);
    for(const [key,value] of Object.entries(patch)) {
      if(value===undefined||value===''||value===defaults[key]) next.delete(key);
      else next.set(key,String(value));
    }
    if(String(next)===String(current.current))return;
    current.current=next;
    setParams(next,{replace:true,preventScrollReset:true,state:location.state});
  }
  return [state,set] as const;
}
