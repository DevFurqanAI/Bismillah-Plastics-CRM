import { version } from '../../package.json';
import { ToastProvider } from '../components/ui';
import { Navigate, useLocation } from 'react-router';
import { useState, useEffect } from 'react';
import type { FormEvent } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { otpauthUri } from '../features/auth/auth-api';
import { AuthProvider, useAuth } from '../features/auth/AuthProvider';
import { retainNavigationFor } from './record-navigation';
import { Workspace } from './Workspace';
import { ChangePassword } from '../features/auth/SecurityPage';
function Brand(){return <div className="brand"><img src="/brand/emblem.png" alt="Bismillah Plastics official emblem"/><div><strong>Bismillah Plastics</strong><small>Business management</small></div></div>}
function Login(){
 const {state,login,busy,message}=useAuth(); const [email,setEmail]=useState('');const [password,setPassword]=useState('');const [visible,setVisible]=useState(false);
 async function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();try{await login(email,password);}finally{setPassword('');setVisible(false);}}
 return <main className="auth-screen"><section className="login-panel"><Brand/><h1>Sign in</h1><p>Enter your authorized account credentials.</p><form onSubmit={submit} className="login-form"><label htmlFor="email">Email address</label><input id="email" type="email" autoComplete="username" required maxLength={254} value={email} onChange={e=>setEmail(e.target.value)} disabled={busy}/><label htmlFor="password">Password</label><div className="password-row"><input id="password" type={visible?'text':'password'} autoComplete="current-password" required maxLength={256} value={password} onChange={e=>setPassword(e.target.value)} disabled={busy}/><button type="button" className="secondary-button" aria-pressed={visible} onClick={()=>setVisible(v=>!v)}>{visible?'Hide':'Show'}</button></div>{state.kind==='guest'&&state.notice&&<p role="status">{state.notice}</p>}{message&&<p role="alert" className="bad">{message}</p>}<button disabled={busy} type="submit">{busy?'Signing in…':'Sign in'}</button></form><p className="notice">Authorized personnel only</p></section><p className="notice">Bismillah Plastics CRM · v{version}</p></main>;
}
function Mfa(){
 const {state,verify,recover,cancel,busy,message}=useAuth();const [code,setCode]=useState('');const [recovery,setRecovery]=useState(false);
 if(state.kind!=='mfa')return null;const {challenge,email}=state;const enroll=challenge.kind==='enroll';
 async function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();try{if(recovery&&!enroll)await recover(code);else await verify(code);}finally{setCode('');}}
 return <main className="auth-screen"><section className="login-panel"><Brand/><h1>{enroll?'Set up authenticator':'Verify your identity'}</h1>{enroll?<><p>Scan this with your authenticator app, then enter the 6-digit code it shows.</p>{challenge.setupKey&&<div className="mfa-qr"><QRCodeSVG value={otpauthUri(challenge.setupKey,email)} size={208} level="M" marginSize={4} title="Authenticator setup QR code"/></div>}<details className="mfa-manual"><summary>Can’t scan? Enter the key manually</summary><p>Add a time-based account named Bismillah Plastics CRM with this key:</p><p className="mfa-key"><code>{challenge.setupKey}</code></p></details><p className="notice">Never share this QR code or key. After signing in, generate recovery codes from Account security in case you lose your phone.</p></>:<p>{recovery?'Enter one unused recovery code. You will then need to enroll a replacement authenticator.':'Enter the current code from your authenticator app.'}</p>}<form onSubmit={submit} className="login-form"><label htmlFor="mfa-code">{recovery&&!enroll?'Recovery code':'Authenticator code'}</label><input id="mfa-code" inputMode={recovery&&!enroll?'text':'numeric'} autoComplete="one-time-code" pattern={recovery&&!enroll?undefined:'[0-9]{6}'} maxLength={recovery&&!enroll?35:6} required value={code} onChange={e=>setCode(e.target.value)} disabled={busy}/>{message&&<p role="alert" className="bad">{message}</p>}<button disabled={busy}>{busy?'Verifying…':'Verify code'}</button>{!enroll&&<button type="button" className="secondary-button" disabled={busy} onClick={()=>{setRecovery(v=>!v);setCode('');}}>{recovery?'Use authenticator instead':'Use recovery code'}</button>}<button type="button" className="secondary-button" disabled={busy} onClick={()=>void cancel()}>Start again</button></form><p className="notice">Challenge expires after five minutes.</p></section></main>;
}
function AuthRoutes(){const {state,message,busy,refresh,logout}=useAuth();const location=useLocation();
 useEffect(()=>{if(state.kind==='guest'||state.kind==='mfa')retainNavigationFor();},[state.kind]);
 if(state.kind==='checking')return <main className="auth-screen"><section className="login-panel"><Brand/><p role="status">Verifying session…</p></section></main>;
 if(state.kind==='logout-unconfirmed')return <main className="auth-screen"><section className="login-panel"><Brand/><h1>Sign-out not confirmed</h1><p role="alert">{message}</p><button disabled={busy} onClick={()=>void logout()}>{busy?'Signing out…':'Retry sign-out'}</button><p className="notice">Do not leave this device until sign-out succeeds. A browser refresh may restore a still-valid server session.</p></section></main>;
 if(state.kind==='unavailable')return <main className="auth-screen"><section className="login-panel"><Brand/><h1>Session unavailable</h1><p role="alert">{message}</p><div className="auth-actions"><button disabled={busy} onClick={()=>void refresh()}>Retry verification</button><button disabled={busy} className="secondary-button" onClick={()=>void logout()}>Retry sign-out</button></div></section></main>;
 if(state.kind==='mfa')return <Mfa key={state.challenge.challenge}/>;
 if(state.kind==='guest')return location.pathname==='/login'?<Login/>:<Navigate to="/login" replace/>;
 if(state.kind==='ready'&&state.session.identity.data.mustChangePassword)return <main className="auth-screen"><section className="login-panel"><Brand/><h1>Choose your password</h1><p>An administrator set your current password. Choose one only you know to continue, then sign in again with it.</p><ChangePassword/><button disabled={busy} className="secondary-button" onClick={()=>void logout()}>Sign out</button></section></main>;
 return location.pathname==='/login'?<Navigate to="/" replace/>:<Workspace/>;
}
export function AppError(){return <main className="auth-screen"><section className="login-panel"><Brand/><h1>Something went wrong</h1><p role="alert">This page stopped working. Nothing you saved is affected.</p><button onClick={()=>window.location.assign('/')}>Reload the workspace</button></section></main>;}
export function App(){return <AuthProvider><ToastProvider><AuthRoutes/></ToastProvider></AuthProvider>}
