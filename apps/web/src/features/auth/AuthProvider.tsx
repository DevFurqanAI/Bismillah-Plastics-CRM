import { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import type { ReactNode } from 'react';
import { AuthError, loadSession, request, parseChallenge, parseRecoveryCodes, type Challenge } from './auth-api';
type Session = Awaited<ReturnType<typeof loadSession>>;
type State = { kind:'checking'|'guest'|'unavailable'|'logout-unconfirmed' } | { kind:'ready'; session:Session } | {kind:'mfa'; challenge:Challenge};
type Context = { state:State; busy:boolean; message:string; refresh:()=>Promise<void>; login:(email:string,password:string)=>Promise<void>; logout:()=>Promise<void>; verify:(code:string)=>Promise<void>; recover:(code:string)=>Promise<void>; generateRecovery:(password:string,code:string)=>Promise<string[]>; cancel:()=>Promise<void> };
const AuthContext = createContext<Context|null>(null);
export function useAuth() { const value=useContext(AuthContext); if (!value) throw new Error('Missing AuthProvider'); return value; }
export function AuthProvider({children}:{children:ReactNode}) {
  const [state,setState]=useState<State>({kind:'checking'});
  const [busy,setBusy]=useState(false); const [message,setMessage]=useState('');
  const running=useRef(false); const generation=useRef(0);
  const refresh=useCallback(async()=>{
    if(running.current) return;
    running.current=true; const id=++generation.current;
    setState({kind:'checking'}); setMessage('');
    try { const session=await loadSession(); if(id===generation.current) setState({kind:'ready',session}); }
    catch(e){ if(id===generation.current) {setState({kind:e instanceof AuthError && e.status===401?'guest':'unavailable'}); if(!(e instanceof AuthError && e.status===401)) setMessage('Unable to verify your session. Check the API and retry.');} }
    finally {running.current=false;}
  },[]);
  useEffect(()=>{void refresh();},[refresh]);
  useEffect(()=>{
    if(state.kind!=='ready') return;
    const expire=()=>{if(Date.now()>=Date.parse(state.session.identity.expiresAt)) void refresh();};
    const timer=window.setInterval(expire,1000);
    const focus=()=>{if(document.visibilityState==='visible') void refresh();};
    document.addEventListener('visibilitychange',focus);
    return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',focus);};
  },[state,refresh]);
  async function login(email:string,password:string){
    if(running.current)return; running.current=true;setBusy(true);setMessage('');
    try {const challenge=parseChallenge(await request('/auth/login',{email:email.trim(),password}));setState({kind:'mfa',challenge});}
    catch(e){setState({kind:'guest'});setMessage(e instanceof AuthError && e.status===401?'Invalid email or password.':e instanceof Error?e.message:'Sign-in failed.');}
    finally{running.current=false;setBusy(false);}
  }
  async function verify(code:string){
    if(running.current||state.kind!=='mfa')return;running.current=true;setBusy(true);setMessage('');let issued=false;
    try{await request('/auth/mfa/verify',{challenge:state.challenge.challenge,code});issued=true;setState({kind:'ready',session:await loadSession()});}
    catch(e){if(issued){setState({kind:'unavailable'});setMessage('Verification succeeded but session retrieval failed. Retry verification.');}else{setMessage(e instanceof AuthError&&e.status===401?'Code rejected or challenge expired. Try a fresh code or start again.':e instanceof Error?e.message:'Verification failed.');}}
    finally{running.current=false;setBusy(false);}
  }
  async function generateRecovery(password:string,code:string){
    if(running.current||state.kind!=='ready')throw new AuthError(0,'Another authentication operation is running.');
    running.current=true;setBusy(true);
    try{
      const response=await request('/auth/recovery/generate',{password,code});const codes=parseRecoveryCodes(response);
      // Update the session expiry without unmounting the one-time code display.
      if(typeof response==='object'&&response!==null&&'expiresAt' in response&&typeof response.expiresAt==='string'&&Number.isFinite(Date.parse(response.expiresAt))){
        const expiresAt=response.expiresAt;setState(previous=>previous.kind==='ready'?{kind:'ready',session:{...previous.session,identity:{...previous.session.identity,expiresAt}}}:previous);
      }
      return codes;
    }finally{running.current=false;setBusy(false);}
  }
  async function recover(code:string){
    if(running.current||state.kind!=='mfa'||state.challenge.kind!=='verify')return;running.current=true;setBusy(true);setMessage('');
    try{const challenge=parseChallenge(await request('/auth/mfa/recover',{challenge:state.challenge.challenge,code:code.trim()}));if(challenge.kind!=='enroll')throw new AuthError(0,'Unexpected recovery response.');setState({kind:'mfa',challenge});}
    catch(e){setMessage(e instanceof AuthError&&e.status===401?'Recovery code rejected or challenge expired.':'Recovery could not be completed. Start again if necessary.');}
    finally{running.current=false;setBusy(false);}
  }
  async function cancel(){
    if(running.current||state.kind!=='mfa')return;running.current=true;setBusy(true);setMessage('');
    try{await request('/auth/mfa/cancel',{challenge:state.challenge.challenge});setState({kind:'guest'});}
    catch{setMessage('Could not cancel the challenge. Retry or close this tab; the challenge expires in five minutes.');}
    finally{running.current=false;setBusy(false);}
  }
  async function logout(){
    if(running.current)return;running.current=true;setBusy(true);setMessage('');
    try{await request('/auth/logout',{});setState({kind:'guest'});}
    catch{setState({kind:'logout-unconfirmed'});setMessage('Sign-out could not be confirmed. Retry sign-out before leaving this device.');}
    finally{running.current=false;setBusy(false);}
  }
  return <AuthContext.Provider value={{state,busy,message,refresh,login,logout,verify,recover,generateRecovery,cancel}}>{children}</AuthContext.Provider>;
}
