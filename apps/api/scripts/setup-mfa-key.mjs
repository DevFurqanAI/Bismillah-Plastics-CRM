import { readFileSync, appendFileSync, existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { parseEnv } from 'node:util';
const path='.env';
if(!existsSync(path))throw new Error('Create the local .env first');
const original=readFileSync(path,'utf8');const parsed=parseEnv(original);
if(Object.hasOwn(parsed,'MFA_ENCRYPTION_KEY')){
 if(!/^[0-9a-fA-F]{64}$/.test(parsed.MFA_ENCRYPTION_KEY))throw new Error('Existing MFA key invalid. Do not replace it without a recovery plan.');
 console.log('MFA key already configured; unchanged.');
}else{
 appendFileSync(path,'\nMFA_ENCRYPTION_KEY='+randomBytes(32).toString('hex')+'\n',{mode:0o600});
 console.log('MFA key configured in local .env. Back it up securely before enrollment.');
}
