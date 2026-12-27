export type Role = 'SUPER_ADMIN' | 'OWNER';
export type Identity = { data: { id: string; email: string; displayName: string; role: Role; isActive: true; mustChangePassword?: true }; expiresAt: string };
export type Access = { role: Role; permissions: string[] };
export class AuthError extends Error {
  readonly status: number; readonly code: string;
  constructor(status: number, message: string, code = '') { super(message); this.status = status; this.code = code; }
}
const record = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const role = (x: unknown): x is Role => x === 'SUPER_ADMIN' || x === 'OWNER';
export function parseIdentity(x: unknown): Identity {
  if (!record(x) || !record(x.data) || typeof x.expiresAt !== 'string' || !Number.isFinite(Date.parse(x.expiresAt))) throw new AuthError(0, 'Unexpected session response.');
  const u = x.data;
  if (typeof u.id !== 'string' || typeof u.email !== 'string' || typeof u.displayName !== 'string' || !role(u.role) || u.isActive !== true) throw new AuthError(0, 'Unexpected account response.');
  return { data: { id:u.id, email:u.email, displayName:u.displayName, role:u.role, isActive:true, ...(u.mustChangePassword === true ? {mustChangePassword:true as const} : {}) }, expiresAt:x.expiresAt };
}
export function parseAccess(x: unknown): Access {
  if (!record(x) || !record(x.data) || !role(x.data.role) || !Array.isArray(x.data.permissions) || !x.data.permissions.every(p => typeof p === 'string')) throw new AuthError(0, 'Unexpected permissions response.');
  return { role:x.data.role, permissions:x.data.permissions as string[] };
}
export async function request(path: string, body?: object): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch('/api/v1' + path, { method: body === undefined ? 'GET' : 'POST', credentials:'same-origin', cache:'no-store', signal:controller.signal, headers: { Accept:'application/json', ...(body === undefined ? {} : {'Content-Type':'application/json','X-BP-Request':'1'}) }, ...(body === undefined ? {} : {body:JSON.stringify(body)}) });
    if (!response.ok) {
      const failure: unknown = await response.json().catch(() => null);
      const code = record(failure) && record(failure.error) && typeof failure.error.code === 'string' ? failure.error.code : '';
      throw new AuthError(response.status, response.status === 401 ? 'Authentication required.' : response.status === 429 ? 'Too many attempts. Try again shortly.' : response.status === 403 ? 'Access denied.' : response.status === 400 ? 'Check the entered details.' : 'The service could not complete the request.', code);
    }
    return response.status === 204 ? undefined : await response.json();
  } catch (error) { if (error instanceof AuthError) throw error; throw new AuthError(0, 'Cannot reach the CRM service. Check the connection and retry.'); }
  finally { clearTimeout(timeout); }
}
export async function loadSession() {
  const identity = parseIdentity(await request('/auth/me'));
  // The server allows nothing but the change itself until it is made.
  if (identity.data.mustChangePassword) return { identity, access: { role: identity.data.role, permissions: [] } as Access };
  const access = parseAccess(await request('/access/me'));
  if (identity.data.role !== access.role) throw new AuthError(0,'Account access changed. Please retry.');
  return { identity, access };
}

export type Challenge={kind:'enroll'|'verify';challenge:string;expiresAt:string;setupKey?:string};
export function parseChallenge(x:unknown):Challenge{
 if(!record(x)||(x.kind!=='enroll'&&x.kind!=='verify')||typeof x.challenge!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(x.challenge)||typeof x.expiresAt!=='string'||!Number.isFinite(Date.parse(x.expiresAt)))throw new AuthError(0,'Unexpected verification challenge.');
 if(x.kind==='enroll'&&(typeof x.setupKey!=='string'||!/^[A-Z2-7]{32}$/.test(x.setupKey)))throw new AuthError(0,'Invalid enrollment response.');
 if(x.kind==='verify'&&x.setupKey!==undefined)throw new AuthError(0,'Unexpected enrollment key.');
 return {kind:x.kind,challenge:x.challenge,expiresAt:x.expiresAt,...(typeof x.setupKey==='string'?{setupKey:x.setupKey}:{})};
}

/// The URI an authenticator app scans. The app lists the entry as
/// "Bismillah Plastics CRM (email)". Mirrors `otpauthUri` in the mobile client;
/// parameters match the server's TOTP implementation.
/// Contains the secret: render it locally, never send or log it.
export function otpauthUri(setupKey:string,email:string):string{
 const issuer='Bismillah Plastics CRM';
 return `otpauth://totp/${encodeURIComponent(`${issuer}:${email}`)}?secret=${setupKey}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

const recoveryPattern=/^[0-9a-f]{8}(?:-[0-9a-f]{8}){3}$/;
export function parseRecoveryStatus(x:unknown):number{
 if(!record(x)||typeof x.remaining!=='number'||!Number.isInteger(x.remaining)||x.remaining<0||x.remaining>10)throw new AuthError(0,'Unexpected recovery status.');return x.remaining;
}
export function parseRecoveryCodes(x:unknown):string[]{
 if(!record(x)||!Array.isArray(x.codes)||x.codes.length!==10||!x.codes.every(c=>typeof c==='string'&&recoveryPattern.test(c))||new Set(x.codes).size!==10||x.remaining!==10)throw new AuthError(0,'Unexpected recovery codes response.');return x.codes as string[];
}
