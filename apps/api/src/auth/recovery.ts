import { randomBytes, createHash } from 'node:crypto';
// 128 bits per code. Hashes are domain-separated and bound to the account.
export const RECOVERY_COUNT = 10;
export const RECOVERY_PATTERN = /^[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{8}){3}$/;
export function recoveryHash(userId:string, code:string):string {
  if(!RECOVERY_PATTERN.test(code)) throw new Error('Invalid recovery code format');
  return createHash('sha256').update('bp:recovery:v1:'+userId+':'+code.toLowerCase().replace(/-/g,'')).digest('hex');
}
export function newRecoveryCodes():string[] {
  const codes=new Set<string>();
  while(codes.size<RECOVERY_COUNT){const hex=randomBytes(16).toString('hex');codes.add(hex.match(/.{8}/g)!.join('-'));}
  return [...codes];
}
