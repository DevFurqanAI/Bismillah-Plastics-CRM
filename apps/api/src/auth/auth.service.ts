import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import { ApiError } from '../common/http/api-error.js';
import { hashPassword, verifyPassword } from './password.js';
import { LoginLimiter, newToken, tokenHash, SESSION_SECONDS } from './session.js';
import { readMfaKey, newSecret, encryptSecret, decryptSecret, matchTotp } from './mfa-crypto.js';
const publicUser = { id: true, email: true, displayName: true, role: true, isActive: true } as const;
const invalidLogin = () => new ApiError('INVALID_CREDENTIALS', 'Invalid email or password.', 401);
const unauthorized = () => new ApiError('UNAUTHORIZED', 'Authentication required.', 401);
const invalidChallenge = () => new ApiError('INVALID_MFA', 'Code rejected or challenge expired. Retry or sign in again.', 401);
function key(){try{return readMfaKey();}catch{throw new ApiError('MFA_UNAVAILABLE','Multi-factor authentication is not configured on the server.',503);}}
@Injectable()
export class AuthService {
  private readonly limiter = new LoginLimiter();
  private dummyHash?: Promise<string>;
  constructor(private readonly database: DatabaseService) {}
  async login(email: string, password: string, oldToken?: string) {
    const release = this.limiter.enter(email);
    try {
      const db = this.database.requireClient(); const encryptionKey=key();
      this.dummyHash ??= hashPassword(newToken()).catch(error => { this.dummyHash = undefined; throw error; });
      const dummy = await this.dummyHash;
      const user = await db.appUser.findUnique({ where: { email }, select: { id:true,isActive:true,passwordHash:true } });
      const valid = await verifyPassword(user?.passwordHash ?? dummy, password);
      if (!user || !user.isActive || !valid) throw invalidLogin();
      const challenge = newToken();
      return await db.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM "public"."app_users" WHERE id = ${user.id}::uuid FOR UPDATE`;
        const current = await tx.appUser.findUnique({where:{id:user.id}});
        if (!current?.isActive || current.passwordHash !== user.passwordHash) throw invalidLogin();
        const now=new Date(), expiresAt=new Date(now.getTime()+300000);
        if (oldToken) await tx.authSession.deleteMany({where:{tokenHash:tokenHash(oldToken)}});
        await tx.authSession.deleteMany({where:{userId:user.id,expiresAt:{lte:now}}});
        // One pending challenge per account. A fresh valid password replaces the previous one.
        const setupKey=current.mfaSecret===null?newSecret():undefined;
        const pendingSecret=setupKey?encryptSecret(setupKey,user.id,encryptionKey):null;
        const fields={tokenHash:tokenHash(challenge),passwordStamp:tokenHash(current.passwordHash),pendingSecret,expiresAt,attempts:0};
        await tx.mfaChallenge.upsert({where:{userId:user.id},create:{userId:user.id,...fields},update:fields});
        return { kind:setupKey?'enroll' as const:'verify' as const,challenge,expiresAt,...(setupKey?{setupKey}: {}) };
      });
    } finally { release(); }
  }
  async verify(challenge:string,code:string){
    const db=this.database.requireClient(), encryptionKey=key(), hash=tokenHash(challenge);
    const candidate=await db.mfaChallenge.findUnique({where:{tokenHash:hash},select:{userId:true}});
    if(!candidate)throw invalidChallenge();
    const result=await db.$transaction(async tx=>{
      // All challenge and replay-state changes for an account are serialized by this row lock.
      await tx.$queryRaw`SELECT id FROM "public"."app_users" WHERE id = ${candidate.userId}::uuid FOR UPDATE`;
      const pending=await tx.mfaChallenge.findUnique({where:{userId:candidate.userId}});
      const user=await tx.appUser.findUnique({where:{id:candidate.userId}});
      const now=new Date();
      if(!pending||pending.tokenHash!==hash||!user?.isActive||pending.passwordStamp!==tokenHash(user.passwordHash)||pending.expiresAt<=now||pending.attempts>=5)return null;
      const ciphertext=user.mfaSecret??pending.pendingSecret;
      if(!ciphertext||((user.mfaSecret===null)!==(pending.pendingSecret!==null)))return null;
      const secret=decryptSecret(ciphertext,user.id,encryptionKey);
      const step=matchTotp(secret,code,now.getTime(),user.mfaLastStep);
      // Return normally so failed-attempt increments are committed, not rolled back.
      if(step===null){await tx.mfaChallenge.update({where:{userId:user.id},data:{attempts:{increment:1}}});return null;}
      await tx.appUser.update({where:{id:user.id},data:{mfaSecret:ciphertext,mfaLastStep:step}});
      await tx.mfaChallenge.delete({where:{userId:user.id}});
      if(user.mfaSecret===null)await tx.authSession.deleteMany({where:{userId:user.id}});
      const token=newToken(),expiresAt=new Date(now.getTime()+SESSION_SECONDS*1000);
      await tx.authSession.create({data:{userId:user.id,tokenHash:tokenHash(token),expiresAt,mfaVerifiedAt:now}});
      const {id,email,displayName,role,isActive}=user;
      return {token,data:{id,email,displayName,role,isActive},expiresAt};
    });
    if(!result)throw invalidChallenge();return result;
  }
  async cancel(challenge:string){
    await this.database.requireClient().mfaChallenge.deleteMany({where:{tokenHash:tokenHash(challenge)}});
  }
  async me(token?: string) {
    if (!token) throw unauthorized();
    const db = this.database.requireClient();key();
    const session = await db.authSession.findFirst({ where: { tokenHash: tokenHash(token), expiresAt: { gt: new Date() }, user: { isActive: true,mfaSecret:{not:null} } }, select: { user: { select: publicUser }, expiresAt: true } });
    if (!session) throw unauthorized();
    return { data: session.user, expiresAt: session.expiresAt };
  }
  async logout(token?: string): Promise<void> {
    if (token) await this.database.requireClient().authSession.deleteMany({ where: { tokenHash: tokenHash(token) } });
  }
}
