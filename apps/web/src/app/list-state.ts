import { useRef } from 'react';
import { useLocation,useSearchParams } from 'react-router';

type Value = string|number;
export function readListState<T extends Record<string,Value>>(params:URLSearchParams, defaults:T):T {
  return Object.fromEntries(Object.entries(defaults).map(([key,fallback])=>{
    const raw=params.get(key);
    if(raw===null)return [key,fallback];
    if(typeof fallback==='string')return [key,raw.slice(0,100)];
    const number=Number(raw);
    const valid=Number.isInteger(number)&&number>=1&&number<=100000&&(!/size$/i.test(key)||[10,20,50,100].includes(number));
    return [key,valid?number:fallback];
  })) as T;
}
export function useListState<T extends Record<string,Value>>(defaults:T) {
  const location=useLocation();
  const [params,setParams]=useSearchParams();
  const current=useRef(params);
  current.current=params;
  const state=readListState(params,defaults);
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
