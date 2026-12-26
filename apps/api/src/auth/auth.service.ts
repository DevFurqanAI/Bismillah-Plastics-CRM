import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import { ApiError } from '../common/http/api-error.js';
import { hashPassword, verifyPassword } from './password.js';
import { LoginLimiter, newToken, tokenHash, SESSION_SECONDS, NATIVE_SESSION_SECONDS } from './session.js';
export type Client = 'web' | 'native';
const sessionSecondsFor = (client: Client) => client === 'native' ? NATIVE_SESSION_SECONDS : SESSION_SECONDS;
import { readMfaKey, newSecret, encryptSecret, decryptSecret, matchTotp } from './mfa-crypto.js';
import { newRecoveryCodes, recoveryHash } from './recovery.js';
const publicUser = { id: true, email: true, displayName: true, role: true, isActive: true } as const;
const invalidLogin = () => new ApiError('INVALID_CREDENTIALS', 'Invalid email or password.', 401);
const unauthorized = () => new ApiError('UNAUTHORIZED', 'Authentication required.', 401);
const invalidChallenge = () => new ApiError('INVALID_MFA', 'Code rejected or challenge expired. Retry or sign in again.', 401);
function key(){try{return readMfaKey();}catch{throw new ApiError('MFA_UNAVAILABLE','Multi-factor authentication is not configured on the server.',503);}}
@Injectable()
export class AuthService {
  private readonly limiter = new LoginLimiter();
  private readonly securityLimiter = new LoginLimiter();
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
        const fields={tokenHash:tokenHash(challenge),passwordStamp:tokenHash(current.passwordHash),pendingSecret,expiresAt,attempts:0,replacing:false};
        await tx.mfaChallenge.upsert({where:{userId:user.id},create:{userId:user.id,...fields},update:fields});
        return { kind:setupKey?'enroll' as const:'verify' as const,challenge,expiresAt,...(setupKey?{setupKey}: {}) };
      });
    } finally { release(); }
  }
  async verify(challenge:string,code:string,client:Client='web'){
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
      const replacing=pending.replacing;
      const ciphertext=replacing?pending.pendingSecret:(user.mfaSecret??pending.pendingSecret);
      if(!ciphertext||(replacing?user.mfaSecret===null:((user.mfaSecret===null)!==(pending.pendingSecret!==null))))return null;
      const secret=decryptSecret(ciphertext,user.id,encryptionKey);
      const step=matchTotp(secret,code,now.getTime(),replacing?null:user.mfaLastStep);
      // Return normally so failed-attempt increments are committed, not rolled back.
      if(step===null){await tx.mfaChallenge.update({where:{userId:user.id},data:{attempts:{increment:1}}});return null;}
      await tx.appUser.update({where:{id:user.id},data:{mfaSecret:ciphertext,mfaLastStep:step}});
      await tx.mfaChallenge.delete({where:{userId:user.id}});
      if(user.mfaSecret===null||replacing)await tx.authSession.deleteMany({where:{userId:user.id}});
      if(replacing)await tx.recoveryCode.deleteMany({where:{userId:user.id}});
      const token=newToken(),expiresAt=new Date(now.getTime()+sessionSecondsFor(client)*1000);
      await tx.authSession.create({data:{userId:user.id,tokenHash:tokenHash(token),expiresAt,mfaVerifiedAt:now,
        clientType:client==='native'?'NATIVE':'WEB'}});
      const {id,email,displayName,role,isActive}=user;
      return {token,data:{id,email,displayName,role,isActive},expiresAt};
    });
    if(!result)throw invalidChallenge();return result;
  }
  async recoveryStatus(userId:string){
    return {remaining:await this.database.requireClient().recoveryCode.count({where:{userId}})};
  }
  async generateRecovery(userId:string, sessionToken:string|undefined, password:string, code:string){
    if(!sessionToken)throw unauthorized();
    const release=this.securityLimiter.enter(userId);
    try{
      const db=this.database.requireClient(), encryptionKey=key();
      const snapshot=await db.appUser.findUnique({where:{id:userId},select:{passwordHash:true,isActive:true}});
      if(!snapshot?.isActive||!await verifyPassword(snapshot.passwordHash,password))throw invalidLogin();
      const result=await db.$transaction(async tx=>{
        await tx.$queryRaw`SELECT id FROM "public"."app_users" WHERE id = ${userId}::uuid FOR UPDATE`;
        const user=await tx.appUser.findUnique({where:{id:userId}}),now=new Date();
        const session=await tx.authSession.findFirst({where:{userId,tokenHash:tokenHash(sessionToken),expiresAt:{gt:now}}});
        if(!session||!user?.isActive||!user.mfaSecret||user.passwordHash!==snapshot.passwordHash)return null;
        const step=matchTotp(decryptSecret(user.mfaSecret,userId,encryptionKey),code,now.getTime(),user.mfaLastStep);
        if(step===null)return null;
        const codes=newRecoveryCodes();
        const client:Client=session.clientType==='NATIVE'?'native':'web';
        await tx.appUser.update({where:{id:userId},data:{mfaLastStep:step}});
        await tx.recoveryCode.deleteMany({where:{userId}});
        await tx.recoveryCode.createMany({data:codes.map(c=>({userId,codeHash:recoveryHash(userId,c)}))});
        await tx.mfaChallenge.deleteMany({where:{userId}});
        await tx.authSession.deleteMany({where:{userId}});
        const token=newToken(),expiresAt=new Date(now.getTime()+sessionSecondsFor(client)*1000);
        await tx.authSession.create({data:{userId,tokenHash:tokenHash(token),expiresAt,mfaVerifiedAt:now,clientType:session.clientType}});
        return {token,codes,remaining:codes.length,expiresAt,client};
      });
      if(!result)throw invalidChallenge();return result;
    }finally{release();}
  }
  async changePassword(userId: string, sessionToken: string | undefined, password: string, nextPassword: string, code: string) {
    if (!sessionToken) throw unauthorized();
    const release = this.securityLimiter.enter(userId);
    try {
      const db = this.database.requireClient();
      const encryptionKey = key();
      const snapshot = await db.appUser.findUnique({where: {id: userId}, select: {passwordHash: true, isActive: true}});
      if (!snapshot?.isActive || !await verifyPassword(snapshot.passwordHash, password)) throw invalidLogin();
      const passwordHash = await hashPassword(nextPassword);
      const success = await db.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM app_users WHERE id = ${userId}::uuid FOR UPDATE`;
        const now = new Date();
        const user = await tx.appUser.findUnique({where: {id: userId}});
        const session = await tx.authSession.findFirst({where: {userId, tokenHash: tokenHash(sessionToken), expiresAt: {gt: now}}});
        if (!session || !user?.isActive || !user.mfaSecret || user.passwordHash !== snapshot.passwordHash) return false;
        const step = matchTotp(decryptSecret(user.mfaSecret, userId, encryptionKey), code, now.getTime(), user.mfaLastStep);
        if (step === null) return false;
        await tx.appUser.update({where: {id: userId}, data: {passwordHash, mfaLastStep: step}});
        await tx.mfaChallenge.deleteMany({where: {userId}});
        await tx.authSession.deleteMany({where: {userId}});
        await tx.businessAudit.create({data: {actorId: userId, subjectId: userId, action: 'PASSWORD_CHANGE'}});
        return true;
      });
      if (!success) throw invalidChallenge();
    } finally {
      release();
    }
  }
  async recover(challenge:string,code:string){
    const db=this.database.requireClient(),encryptionKey=key(),hash=tokenHash(challenge);
    const candidate=await db.mfaChallenge.findUnique({where:{tokenHash:hash},select:{userId:true}});
    if(!candidate)throw invalidChallenge();
    const result=await db.$transaction(async tx=>{
      const userId=candidate.userId;
      await tx.$queryRaw`SELECT id FROM "public"."app_users" WHERE id = ${userId}::uuid FOR UPDATE`;
      const pending=await tx.mfaChallenge.findUnique({where:{userId}}),user=await tx.appUser.findUnique({where:{id:userId}}),now=new Date();
      if(!pending||pending.tokenHash!==hash||pending.replacing||pending.pendingSecret!==null||pending.expiresAt<=now||pending.attempts>=5||!user?.isActive||!user.mfaSecret||pending.passwordStamp!==tokenHash(user.passwordHash))return null;
      const deleted=await tx.recoveryCode.deleteMany({where:{userId,codeHash:recoveryHash(userId,code)}});
      if(deleted.count!==1){await tx.mfaChallenge.update({where:{userId},data:{attempts:{increment:1}}});return null;}
      const next=newToken(),setupKey=newSecret(),expiresAt=new Date(now.getTime()+300000);
      await tx.authSession.deleteMany({where:{userId}});
      await tx.mfaChallenge.update({where:{userId},data:{tokenHash:tokenHash(next),pendingSecret:encryptSecret(setupKey,userId,encryptionKey),replacing:true,expiresAt,attempts:0}});
      return {kind:'enroll' as const,challenge:next,expiresAt,setupKey};
    });
    if(!result)throw invalidChallenge();return result;
  }
  async cancel(challenge:string){
    const db=this.database.requireClient(),hash=tokenHash(challenge);
    const candidate=await db.mfaChallenge.findUnique({where:{tokenHash:hash},select:{userId:true}});
    if(!candidate)return;
    await db.$transaction(async tx=>{
      // Serialize cancellation with login, verification and recovery. A stale
      // cancellation must never delete a newer challenge for the same account.
      await tx.$queryRaw`SELECT id FROM "public"."app_users" WHERE id = ${candidate.userId}::uuid FOR UPDATE`;
      await tx.mfaChallenge.deleteMany({where:{userId:candidate.userId,tokenHash:hash}});
    });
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
  // Native sessions are long-lived but still bounded; the app calls this periodically
  // (while the token is still valid) instead of forcing password + MFA re-entry.
  async renewSession(token?: string) {
    if (!token) throw unauthorized();
    const db = this.database.requireClient();
    const hash = tokenHash(token);
    const session = await db.authSession.findFirst({
      where: {tokenHash: hash, clientType: 'NATIVE', expiresAt: {gt: new Date()}, user: {isActive: true, mfaSecret: {not: null}}},
    });
    if (!session) throw unauthorized();
    const expiresAt = new Date(Date.now() + NATIVE_SESSION_SECONDS * 1000);
    await db.authSession.update({where: {tokenHash: hash}, data: {expiresAt}});
    return {expiresAt};
  }
}
