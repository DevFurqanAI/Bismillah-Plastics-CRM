import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { DatabaseService } from '../database/database.service.js';
import { ApiError } from '../common/http/api-error.js';
import { hashPassword, verifyPassword } from './password.js';
import { AttemptWindow, newToken, signInLimits, tokenHash, SESSION_SECONDS, NATIVE_ABSOLUTE_SECONDS, NATIVE_SESSION_SECONDS, type Client, type Credential } from './session.js';
const storedClient = (client: Client) => client === 'native' ? 'NATIVE' as const : 'WEB' as const;
const sessionSecondsFor = (client: Client) => client === 'native' ? NATIVE_SESSION_SECONDS : SESSION_SECONDS;
import { readMfaKey, newSecret, encryptSecret, decryptSecret, matchTotp } from './mfa-crypto.js';
import { newRecoveryCodes, recoveryHash } from './recovery.js';
const publicUser = { id: true, email: true, displayName: true, role: true, isActive: true, mustChangePassword: true } as const;
const invalidLogin = () => new ApiError('INVALID_CREDENTIALS', 'Invalid email or password.', 401);
const unauthorized = () => new ApiError('UNAUTHORIZED', 'Authentication required.', 401);
const invalidChallenge = () => new ApiError('INVALID_MFA', 'Code rejected or challenge expired. Retry or sign in again.', 401);
function key(){try{return readMfaKey();}catch{throw new ApiError('MFA_UNAVAILABLE','Multi-factor authentication is not configured on the server.',503);}}
/// Keeps sign-in and session events after the session row is gone. No address,
/// device name, token or code: only who, what and when.
type AuthEvent = 'SIGN_IN_WEB'|'SIGN_IN_PHONE'|'SIGN_OUT'|'SESSION_REVOKE'|'AUTHENTICATOR_ENROL'|'RECOVERY_CODES_CREATE'|'RECOVERY_CODE_USE'|'PASSWORD_CHANGE';
const record=(tx:Prisma.TransactionClient,userId:string,action:AuthEvent)=>tx.businessAudit.create({data:{actorId:userId,subjectId:userId,action}});
@Injectable()
export class AuthService {
  private readonly signIns = new AttemptWindow();
  private readonly reauthentications = new AttemptWindow();
  // Bounds code guessing by someone who already has the password and keeps
  // asking for fresh challenges.
  private readonly badCodes = new AttemptWindow(15 * 60_000);
  private dummyHash?: Promise<string>;
  constructor(private readonly database: DatabaseService) {}
  async login(email: string, password: string, oldToken?: string, address = '') {
    this.signIns.hit(signInLimits(email, address));
    const db = this.database.requireClient(); const encryptionKey=key();
    this.dummyHash ??= hashPassword(newToken()).catch(error => { this.dummyHash = undefined; throw error; });
    const dummy = await this.dummyHash;
    const user = await db.appUser.findUnique({ where: { email }, select: { id:true,isActive:true,passwordHash:true } });
    const valid = await verifyPassword(user?.passwordHash ?? dummy, password);
    if (!user || !user.isActive || !valid) throw invalidLogin();
    const challenge = newToken();
    // Expired credentials are useless to everyone, so sign-in sweeps them for
    // all accounts. Outside the transaction: it must not hold other users' rows.
    const past = {where: {expiresAt: {lte: new Date()}}};
    await db.authSession.deleteMany(past);
    await db.mfaChallenge.deleteMany(past);
    return await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "public"."app_users" WHERE id = ${user.id}::uuid FOR UPDATE`;
      const current = await tx.appUser.findUnique({where:{id:user.id}});
      if (!current?.isActive || current.passwordHash !== user.passwordHash) throw invalidLogin();
      const now=new Date(), expiresAt=new Date(now.getTime()+300000);
      if (oldToken) await tx.authSession.deleteMany({where:{tokenHash:tokenHash(oldToken)}});
      // One pending challenge per account. A fresh valid password replaces the previous one.
      const setupKey=current.mfaSecret===null?newSecret():undefined;
      const pendingSecret=setupKey?encryptSecret(setupKey,user.id,encryptionKey):null;
      const fields={tokenHash:tokenHash(challenge),passwordStamp:tokenHash(current.passwordHash),pendingSecret,expiresAt,attempts:0,replacing:false};
      await tx.mfaChallenge.upsert({where:{userId:user.id},create:{userId:user.id,...fields},update:fields});
      return { kind:setupKey?'enroll' as const:'verify' as const,challenge,expiresAt,...(setupKey?{setupKey}: {}) };
    });
  }
  async verify(challenge:string,code:string,client:Client='web'){
    const db=this.database.requireClient(), encryptionKey=key(), hash=tokenHash(challenge);
    const candidate=await db.mfaChallenge.findUnique({where:{tokenHash:hash},select:{userId:true}});
    if(!candidate)throw invalidChallenge();
    const guesses=[[candidate.userId,20]] as const;
    this.badCodes.check(guesses);
    let guessed=false;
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
      if(step===null){await tx.mfaChallenge.update({where:{userId:user.id},data:{attempts:{increment:1}}});guessed=true;return null;}
      await tx.appUser.update({where:{id:user.id},data:{mfaSecret:ciphertext,mfaLastStep:step}});
      await tx.mfaChallenge.delete({where:{userId:user.id}});
      if(user.mfaSecret===null||replacing)await tx.authSession.deleteMany({where:{userId:user.id}});
      if(replacing)await tx.recoveryCode.deleteMany({where:{userId:user.id}});
      const token=newToken(),expiresAt=new Date(now.getTime()+sessionSecondsFor(client)*1000);
      await tx.authSession.create({data:{userId:user.id,tokenHash:tokenHash(token),expiresAt,mfaVerifiedAt:now,
        clientType:storedClient(client)}});
      if(user.mfaSecret===null||replacing)await record(tx,user.id,'AUTHENTICATOR_ENROL');
      await record(tx,user.id,client==='native'?'SIGN_IN_PHONE':'SIGN_IN_WEB');
      const {id,email,displayName,role,isActive,mustChangePassword}=user;
      return {token,data:{id,email,displayName,role,isActive,mustChangePassword},expiresAt};
    });
    if(guessed)this.badCodes.hit(guesses);
    if(!result)throw invalidChallenge();return result;
  }
  async recoveryStatus(userId:string){
    return {remaining:await this.database.requireClient().recoveryCode.count({where:{userId}})};
  }
  async generateRecovery(userId:string, sessionToken:string|undefined, password:string, code:string){
    if(!sessionToken)throw unauthorized();
    this.reauthentications.hit([[userId,5]]);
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
      await record(tx,userId,'RECOVERY_CODES_CREATE');
      return {token,codes,remaining:codes.length,expiresAt,client};
    });
    if(!result)throw invalidChallenge();return result;
  }
  async changePassword(userId: string, sessionToken: string | undefined, password: string, nextPassword: string, code: string) {
    if (!sessionToken) throw unauthorized();
    this.reauthentications.hit([[userId, 5]]);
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
      await tx.appUser.update({where: {id: userId}, data: {passwordHash, mfaLastStep: step, mustChangePassword: false}});
      await tx.mfaChallenge.deleteMany({where: {userId}});
      await tx.authSession.deleteMany({where: {userId}});
      await record(tx, userId, 'PASSWORD_CHANGE');
      return true;
    });
    if (!success) throw invalidChallenge();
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
      await record(tx,userId,'RECOVERY_CODE_USE');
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
  async me(credential?: Credential) {
    if (!credential) throw unauthorized();
    const db = this.database.requireClient();key();
    const session = await db.authSession.findFirst({ where: { tokenHash: tokenHash(credential.token), clientType: storedClient(credential.client), expiresAt: { gt: new Date() }, user: { isActive: true,mfaSecret:{not:null} } }, select: { user: { select: publicUser }, expiresAt: true } });
    if (!session) throw unauthorized();
    return { data: session.user, expiresAt: session.expiresAt };
  }
  /// Refuses business data to a client too old to state it correctly.
  ///
  /// Earlier clients work out what an invoice owes as total less receipts, show
  /// kinds they do not know as expenses, and have no line for inventory loss.
  /// Those figures are right until the first record of a new kind exists, so
  /// they keep working until then and are asked to update afterwards.
  async requireCurrentApp(features: ReadonlySet<string>): Promise<void> {
    const settlement = features.has('settlement'), materials = features.has('materials');
    if (settlement && materials) return;
    const [{ used }] = await this.database.requireClient().$queryRaw<{ used: boolean }[]>`
      SELECT (NOT ${materials} AND EXISTS (SELECT 1 FROM materials)) OR (NOT ${settlement} AND (EXISTS (SELECT 1 FROM payment_allocations)
        OR EXISTS (SELECT 1 FROM business_transactions WHERE kind IN ('SALE_RETURN','PURCHASE_RETURN','CUSTOMER_REFUND','SUPPLIER_REFUND',
          'CUSTOMER_OPENING_CREDIT','SUPPLIER_OPENING_ADVANCE','ACCOUNT_OPENING_CORRECTION'))
        OR EXISTS (SELECT 1 FROM business_lines l JOIN business_transactions t ON t.id = l.transaction_id WHERE t.kind = 'DAMAGE' AND l.unit_cost IS NOT NULL)
        OR EXISTS (SELECT 1 FROM cost_corrections))) used`;
    if (used) throw new ApiError('APP_UPDATE_REQUIRED', 'This version would show wrong balances. In a browser, reload the page. On a phone, install the latest app.', 426);
  }
  async logout(token?: string): Promise<void> {
    if (!token) return;
    const where = {tokenHash: tokenHash(token)};
    await this.database.requireClient().$transaction(async tx => {
      const session = await tx.authSession.findUnique({where, select: {userId: true}});
      if (session && (await tx.authSession.deleteMany({where})).count) await record(tx, session.userId, 'SIGN_OUT');
    });
  }
  /// Extends a native session so the app need not ask for password and MFA
  /// daily. The credential itself is not rotated: a rotated token whose reply
  /// is lost would sign the user out. Instead its life is capped, counted from
  /// the MFA check, so no amount of renewing keeps one credential forever.
  async renewSession(credential?: Credential) {
    if (credential?.client !== 'native') throw unauthorized();
    const db = this.database.requireClient();
    const now = Date.now();
    const live = {tokenHash: tokenHash(credential.token), clientType: 'NATIVE' as const, expiresAt: {gt: new Date(now)},
      user: {isActive: true, mfaSecret: {not: null}}};
    const session = await db.authSession.findFirst({where: live, select: {mfaVerifiedAt: true}});
    if (!session) throw unauthorized();
    const absoluteExpiresAt = new Date(session.mfaVerifiedAt.getTime() + NATIVE_ABSOLUTE_SECONDS * 1000);
    const expiresAt = new Date(Math.min(now + NATIVE_SESSION_SECONDS * 1000, absoluteExpiresAt.getTime()));
    // Conditional, so a logout or revocation that lands in between wins.
    const {count} = await db.authSession.updateMany({where: live, data: {expiresAt}});
    if (count !== 1) throw unauthorized();
    return {expiresAt, absoluteExpiresAt};
  }
  /// The caller's own live sessions. Tokens and hashes never leave the server.
  async sessions(userId: string, credential?: Credential) {
    const rows = await this.database.requireClient().authSession.findMany({where: {userId, expiresAt: {gt: new Date()}},
      orderBy: [{createdAt: 'desc'}, {id: 'asc'}], select: {id: true, clientType: true, createdAt: true, expiresAt: true, tokenHash: true}});
    const current = credential && tokenHash(credential.token);
    return {data: rows.map(({tokenHash: hash, ...row}) => ({...row, current: hash === current}))};
  }
  /// Revokes one of the caller's sessions, or every one except the current.
  async revokeSessions(userId: string, credential?: Credential, id?: string) {
    if (!credential) throw unauthorized();
    const count = await this.database.requireClient().$transaction(async tx => {
      const {count} = await tx.authSession.deleteMany({where: id
        ? {userId, id} : {userId, tokenHash: {not: tokenHash(credential.token)}}});
      if (count) await record(tx, userId, 'SESSION_REVOKE');
      return count;
    });
    if (id && count === 0) throw new ApiError('NOT_FOUND', 'Record not found.', 404);
  }
}
