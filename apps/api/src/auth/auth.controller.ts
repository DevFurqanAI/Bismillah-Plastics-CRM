import { CurrentIdentity, Public, RequireAccess, type Identity } from './access.decorators.js';
import { Body, Controller, Get, Header, HttpCode, Post, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiRecord, ApiStandardErrors, ApiZodBody } from '../common/http/openapi.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import { SchemaPipe } from '../common/validation/schema.pipe.js';
import { AuthService, type Client } from './auth.service.js';
import { isNativeClient, readCredential, writeSessionCookie } from './session.js';
import { RECOVERY_PATTERN } from './recovery.js';
import { assertNewPassword } from './password.js';
const challengeSchema=z.strictObject({challenge:z.string().regex(/^[A-Za-z0-9_-]{43}$/)});
const verifySchema=challengeSchema.extend({code:z.string().regex(/^[0-9]{6}$/)});
const recoverySchema=challengeSchema.extend({code:z.string().trim().regex(RECOVERY_PATTERN)});
const generateSchema=z.strictObject({password:z.string().min(1).max(256).refine(p=>[...p].length<=128),code:z.string().regex(/^[0-9]{6}$/)});
const passwordChangeSchema = generateSchema.extend({
  nextPassword: z.string().refine(value => {
    try { assertNewPassword(value); return true; } catch { return false; }
  }, 'Use 15 to 128 characters.'),
}).refine(v => v.password !== v.nextPassword, {path: ['nextPassword'], message: 'Choose a different password.'});
const loginSchema = z.strictObject({ email: z.string().trim().toLowerCase().max(254).pipe(z.email()), password: z.string().min(1).max(256).refine(p => [...p].length <= 128) });
@ApiTags('Authentication')
@ApiStandardErrors()
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}
  @Public()
  @Post('login') @HttpCode(200) @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Validate password and issue a restricted MFA challenge' })
  @ApiZodBody(loginSchema, 'Native clients must also send the X-BP-Client: native header.')
  @ApiRecord('A challenge of kind "verify", or "enroll" with a one-time `setupKey` when no authenticator is enrolled yet. No session is issued until the challenge is verified.')
  async login(@Req() req: IncomingMessage, @Res({ passthrough: true }) res: ServerResponse, @Body(new SchemaPipe(loginSchema)) body: z.output<typeof loginSchema>) {
    const challenge = await this.auth.login(body.email, body.password, readCredential(req));
    if (!isNativeClient(req)) writeSessionCookie(res);
    return challenge;
  }
  @Public()
  @Post('mfa/verify') @HttpCode(200) @Header('Cache-Control','no-store')
  @ApiOperation({summary:'Complete enrollment or verify a TOTP challenge and issue a session'})
  @ApiZodBody(verifySchema)
  @ApiRecord('The signed-in account. Web clients receive the session as an HttpOnly cookie; native clients receive a `token` field to store in secure storage.')
  async verify(@Req() req:IncomingMessage,@Res({passthrough:true}) res:ServerResponse,@Body(new SchemaPipe(verifySchema)) body:z.output<typeof verifySchema>){
    const client:Client=isNativeClient(req)?'native':'web';
    const {token,...safe}=await this.auth.verify(body.challenge,body.code,client);
    if (client==='native') return {...safe,token};
    writeSessionCookie(res,token);return safe;
  }
  @Public()
  @Post('mfa/recover') @HttpCode(200) @Header('Cache-Control','no-store')
  @ApiOperation({summary:'Consume a recovery code and issue restricted replacement challenge'})
  @ApiZodBody(recoverySchema, 'Single-use. Returns an enroll challenge for a replacement authenticator.')
  @ApiRecord('An enroll challenge with a one-time `setupKey`. All existing sessions are revoked.')
  async recover(@Body(new SchemaPipe(recoverySchema)) body:z.output<typeof recoverySchema>){return this.auth.recover(body.challenge,body.code);}
  @RequireAccess({permissions:['account.read.self']})
  @ApiCookieAuth('session') @ApiBearerAuth('bearer') @Get('recovery') @Header('Cache-Control','no-store')
  @ApiOperation({summary:'Count unused recovery codes'})
  recoveryStatus(@CurrentIdentity() identity:Identity){return this.auth.recoveryStatus(identity.data.id);}
  @RequireAccess({permissions:['account.read.self']})
  @ApiCookieAuth('session') @ApiBearerAuth('bearer') @Post('recovery/generate') @HttpCode(200) @Header('Cache-Control','no-store')
  @ApiOperation({summary:'Reauthenticate, replace recovery codes and rotate sessions'})
  @ApiZodBody(generateSchema, 'Requires the current password and a fresh TOTP code.')
  @ApiRecord('The new recovery codes, shown once. All other sessions are revoked and the current one is rotated.')
  async generate(@CurrentIdentity() identity:Identity,@Req() req:IncomingMessage,@Res({passthrough:true}) res:ServerResponse,@Body(new SchemaPipe(generateSchema)) body:z.output<typeof generateSchema>){
    const {token,client,...safe}=await this.auth.generateRecovery(identity.data.id,readCredential(req),body.password,body.code);
    if (client==='native') return {...safe,token};
    writeSessionCookie(res,token);return safe;
  }
  @RequireAccess({permissions: ['account.read.self']})
  @ApiCookieAuth('session') @ApiBearerAuth('bearer') @Post('password/change') @HttpCode(204) @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Reauthenticate with password and MFA, then change password and rotate sessions' })
  @ApiZodBody(passwordChangeSchema, 'Revokes every session for the account, including this one; sign in again afterwards.')
  async changePassword(@CurrentIdentity() identity: Identity, @Req() req: IncomingMessage,
    @Res({passthrough: true}) res: ServerResponse, @Body(new SchemaPipe(passwordChangeSchema)) body: z.output<typeof passwordChangeSchema>) {
    await this.auth.changePassword(identity.data.id, readCredential(req), body.password, body.nextPassword, body.code);
    if (!isNativeClient(req)) writeSessionCookie(res);
  }
  @Public()
  @Post('mfa/cancel') @HttpCode(204) @Header('Cache-Control','no-store')
  @ApiOperation({summary:'Cancel a pending MFA challenge'})
  @ApiZodBody(challengeSchema)
  async cancel(@Body(new SchemaPipe(challengeSchema)) body:z.output<typeof challengeSchema>){await this.auth.cancel(body.challenge);}
  @RequireAccess({ permissions: ['account.read.self'] })
  @ApiCookieAuth('session') @ApiBearerAuth('bearer')
  @Get('me') @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Return current authenticated user' })
  me(@CurrentIdentity() identity: Identity) { return identity; }
  // Idempotent even for expired or missing credentials; CSRF checks still apply (web only).
  @Public()
  @Post('logout') @HttpCode(204) @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Revoke current session and clear its cookie' })
  async logout(@Req() req: IncomingMessage, @Res({ passthrough: true }) res: ServerResponse): Promise<void> {
    await this.auth.logout(readCredential(req));
    if (!isNativeClient(req)) writeSessionCookie(res);
  }
  @RequireAccess({ permissions: ['account.read.self'] })
  @ApiCookieAuth('session') @ApiBearerAuth('bearer')
  @Post('session/renew') @HttpCode(200) @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Native only: extend a native session before it expires, without re-authenticating' })
  renew(@Req() req: IncomingMessage) { return this.auth.renewSession(readCredential(req)); }
}
