import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32Encode(input: Buffer): string {
  let bits = 0, value = 0, result = '';
  for (const byte of input) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { bits -= 5; result += alphabet[(value >>> bits) & 31]; }
  }
  if (bits) result += alphabet[(value << (5-bits)) & 31];
  return result;
}
export function base32Decode(input: string): Buffer {
  if (!/^[A-Z2-7]{32}$/.test(input)) throw new Error('Invalid TOTP secret');
  let bits=0, value=0; const result:number[]=[];
  for(const c of input){value=(value<<5)|alphabet.indexOf(c);bits+=5;if(bits>=8){bits-=8;result.push((value>>>bits)&255);}}
  return Buffer.from(result);
}
export const newSecret = () => base32Encode(randomBytes(20));
export function readMfaKey(env: NodeJS.ProcessEnv = process.env): Buffer {
  const value=env.MFA_ENCRYPTION_KEY;
  if (!value || !/^[0-9a-fA-F]{64}$/.test(value)) throw new Error('MFA_ENCRYPTION_KEY must be a 32-byte hex key');
  return Buffer.from(value,'hex');
}
export function encryptSecret(secret:string,userId:string,key:Buffer):string {
  const iv=randomBytes(12), cipher=createCipheriv('aes-256-gcm',key,iv);
  cipher.setAAD(Buffer.from('bp:totp:v1:'+userId));
  const ciphertext=Buffer.concat([cipher.update(secret,'utf8'),cipher.final()]);
  return ['v1',iv.toString('hex'),cipher.getAuthTag().toString('hex'),ciphertext.toString('hex')].join(':');
}
export function decryptSecret(value:string,userId:string,key:Buffer):string {
  const [version,iv,tag,ciphertext,...extra]=value.split(':');
  if(version!=='v1'||extra.length||!/^([0-9a-f]{24})$/.test(iv??'')||!/^([0-9a-f]{32})$/.test(tag??'')||!/^([0-9a-f]{64})$/.test(ciphertext??'')) throw new Error('Invalid encrypted TOTP secret');
  const cipher=createDecipheriv('aes-256-gcm',key,Buffer.from(iv,'hex'));
  cipher.setAAD(Buffer.from('bp:totp:v1:'+userId));cipher.setAuthTag(Buffer.from(tag,'hex'));
  const secret=Buffer.concat([cipher.update(Buffer.from(ciphertext,'hex')),cipher.final()]).toString('utf8');
  base32Decode(secret); return secret;
}
// RFC 4226 dynamic truncation; RFC 6238 30-second counter, SHA-1 for authenticator compatibility.
export function totpAt(secret:string,step:bigint):string {
  const counter=Buffer.alloc(8);counter.writeBigUInt64BE(step);
  const hash=createHmac('sha1',base32Decode(secret)).update(counter).digest();
  const offset=hash[hash.length-1]&15;
  return String((hash.readUInt32BE(offset)&0x7fffffff)%1000000).padStart(6,'0');
}
export function matchTotp(secret:string,code:string,nowMs:number,last:bigint|null):bigint|null {
  if(!/^[0-9]{6}$/.test(code))return null;
  const current=BigInt(Math.floor(nowMs/30000));
  // Accept current and one neighboring step in either direction, never a previously accepted step.
  for(const step of [current,current-1n,current+1n]) {
    if(step<0n||(last!==null&&step<=last))continue;
    if(timingSafeEqual(Buffer.from(totpAt(secret,step)),Buffer.from(code)))return step;
  }
  return null;
}
