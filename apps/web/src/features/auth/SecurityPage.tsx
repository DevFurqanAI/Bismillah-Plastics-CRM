import { Button, Field, Notice, Panel, PageHeader } from '../../components/ui';
import { useEffect,useRef,useState } from 'react';
import type { FormEvent } from 'react';
import { request,parseRecoveryStatus } from './auth-api';
import { useAuth } from './AuthProvider';
export function SecurityPage(){
 const {refresh,generateRecovery,busy:authBusy}=useAuth();const [remaining,setRemaining]=useState<number|null>(null),[codes,setCodes]=useState<string[]>([]),[password,setPassword]=useState(''),[code,setCode]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState('');const running=useRef(false);
 async function load(){try{setRemaining(parseRecoveryStatus(await request('/auth/recovery')));}catch{setMessage('Could not retrieve recovery status. Retry.');}}
 useEffect(()=>{void load();},[]);
 async function generate(e:FormEvent<HTMLFormElement>){e.preventDefault();if(running.current)return;running.current=true;setBusy(true);setMessage('');
 try{const fresh=await generateRecovery(password,code);setCodes(fresh);setRemaining(10);}
 catch{setMessage('Could not confirm generation. Check your password, use a fresh authenticator code, and retry. Any earlier codes may have been replaced if the response was lost.');void load();}
 finally{setPassword('');setCode('');setBusy(false);running.current=false;}}
 function download(){const url=URL.createObjectURL(new Blob(['Bismillah Plastics CRM - private single-use recovery codes\n'+codes.join('\n')+'\n'],{type:'text/plain'}));const a=document.createElement('a');a.href=url;a.download='bismillah-recovery-codes.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 return <section><PageHeader title="Account security" description="Manage your password, authenticator and recovery codes."/><div className="card"><h2>Authenticator</h2><p>Required at every new login. To replace it, sign out, sign in with your password, choose a recovery code and enroll a new authenticator. Keep the old entry until replacement succeeds.</p></div><div className="card"><h2>Recovery codes</h2><p>{remaining===null?'Availability not confirmed.':`${remaining} unused codes`}</p>{message&&<p role="alert" className="bad">{message}</p>}{codes.length>0?<><p>Save these codes now in a secure location before leaving this page or switching tabs. They are displayed only once. Do not commit or share them.</p><pre className="mfa-key">{codes.join('\n')}</pre><div className="auth-actions"><button onClick={download}>Download codes</button><button className="secondary-button" onClick={()=>{setCodes([]);void refresh();}}>I have saved my codes</button></div></>:<><p>Generating codes replaces all previous codes and signs out other sessions. Use a fresh authenticator code, not the code used to sign in.</p><form className="login-form" onSubmit={generate}><label htmlFor="recovery-password">Current password</label><input id="recovery-password" type="password" autoComplete="current-password" required maxLength={256} value={password} onChange={e=>setPassword(e.target.value)} disabled={busy||authBusy}/><label htmlFor="recovery-totp">Authenticator code</label><input id="recovery-totp" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required maxLength={6} value={code} onChange={e=>setCode(e.target.value)} disabled={busy||authBusy}/><button disabled={busy||authBusy}>{busy?'Generating…':'Generate new recovery codes'}</button></form><button className="secondary-button" onClick={()=>void load()} disabled={busy||authBusy}>Refresh count</button></>}</div></section>;
}

function ChangePassword() {
  const {logout}=useAuth();
  const [password,setPassword]=useState('');
  const [nextPassword,setNextPassword]=useState('');
  const [code,setCode]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const lock=useRef(false);
  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current) return;
    lock.current=true;
    setBusy(true);
    setError('');
    try {
      await request('/auth/password/change',{password,nextPassword,code});
      await logout();
    } catch {
      setError('Password change could not be confirmed. Check your current password and use a fresh authenticator code.');
    } finally {
      setPassword('');setNextPassword('');setCode('');setBusy(false);lock.current=false;
    }
  }
  return <Panel title="Change password"><p>Changing your password signs out all sessions.</p>
    <form onSubmit={save}><fieldset className="form-grid" disabled={busy}>
      <Field label="Current password" type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} required maxLength={256}/>
      <Field label="New password" type="password" autoComplete="new-password" value={nextPassword} onChange={e=>setNextPassword(e.target.value)} required minLength={15} maxLength={128}/>
      <Field label="Fresh authenticator code" value={code} onChange={e=>setCode(e.target.value)} autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required/>
    </fieldset>{error&&<Notice tone="danger">{error}</Notice>}
    <div className="form-actions"><Button type="submit" disabled={busy}>{busy?'Changing password…':'Change password'}</Button></div></form>
  </Panel>;
}
