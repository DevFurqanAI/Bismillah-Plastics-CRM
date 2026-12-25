import { CurrentIdentity, Public, RequireAccess, type Identity } from './access.decorators.js';
import { Body, Controller, Get, Header, HttpCode, Post, Req, Res } from '@nestjs/common';
import { ApiBody, ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import { SchemaPipe } from '../common/validation/schema.pipe.js';
import { AuthService } from './auth.service.js';
import { readSessionCookie, requireTrustedWrite, writeSessionCookie } from './session.js';
import { RECOVERY_PATTERN } from './recovery.js';
const challengeSchema=z.strictObject({challenge:z.string().regex(/^[A-Za-z0-9_-]{43}$/)});
const verifySchema=challengeSchema.extend({code:z.string().regex(/^[0-9]{6}$/)});
const recoverySchema=challengeSchema.extend({code:z.string().trim().regex(RECOVERY_PATTERN)});
const generateSchema=z.strictObject({password:z.string().min(1).max(256).refine(p=>[...p].length<=128),code:z.string().regex(/^[0-9]{6}$/)});
const loginSchema = z.strictObject({ email: z.string().trim().toLowerCase().max(254).pipe(z.email()), password: z.string().min(1).max(256).refine(p => [...p].length <= 128) });
@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}
  @Public()
  @Post('login') @HttpCode(200) @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Validate password and issue a restricted MFA challenge' })
  @ApiBody({ schema: { type: 'object', required: ['email','password'], properties: { email: { type: 'string', format: 'email' }, password: { type: 'string', format: 'password' } } } })
  async login(@Req() req: IncomingMessage, @Res({ passthrough: true }) res: ServerResponse, @Body(new SchemaPipe(loginSchema)) body: z.output<typeof loginSchema>) {
    requireTrustedWrite(req);
    const challenge = await this.auth.login(body.email, body.password, readSessionCookie(req));
    writeSessionCookie(res);
    return challenge;
  }
  @Public()
  @Post('mfa/verify') @HttpCode(200) @Header('Cache-Control','no-store')
  @ApiOperation({summary:'Complete enrollment or verify a TOTP challenge and issue a session'})
  @ApiBody({schema:{type:'object',required:['challenge','code'],properties:{challenge:{type:'string'},code:{type:'string'}}}})
  async verify(@Req() req:IncomingMessage,@Res({passthrough:true}) res:ServerResponse,@Body(new SchemaPipe(verifySchema)) body:z.output<typeof verifySchema>){
    requireTrustedWrite(req);const {token,...safe}=await this.auth.verify(body.challenge,body.code);writeSessionCookie(res,token);return safe;
  }
  @Public()
  @Post('mfa/recover') @HttpCode(200) @Header('Cache-Control','no-store')
  @ApiOperation({summary:'Consume a recovery code and issue restricted replacement challenge'})
  async recover(@Body(new SchemaPipe(recoverySchema)) body:z.output<typeof recoverySchema>){return this.auth.recover(body.challenge,body.code);}
  @RequireAccess({permissions:['account.read.self']})
  @ApiCookieAuth('session') @Get('recovery') @Header('Cache-Control','no-store')
  @ApiOperation({summary:'Count unused recovery codes'})
  recoveryStatus(@CurrentIdentity() identity:Identity){return this.auth.recoveryStatus(identity.data.id);}
  @RequireAccess({permissions:['account.read.self']})
  @ApiCookieAuth('session') @Post('recovery/generate') @HttpCode(200) @Header('Cache-Control','no-store')
  @ApiOperation({summary:'Reauthenticate, replace recovery codes and rotate sessions'})
  async generate(@CurrentIdentity() identity:Identity,@Req() req:IncomingMessage,@Res({passthrough:true}) res:ServerResponse,@Body(new SchemaPipe(generateSchema)) body:z.output<typeof generateSchema>){
    const {token,...safe}=await this.auth.generateRecovery(identity.data.id,readSessionCookie(req),body.password,body.code);writeSessionCookie(res,token);return safe;
  }
  @Public()
  @Post('mfa/cancel') @HttpCode(204) @Header('Cache-Control','no-store')
  @ApiOperation({summary:'Cancel a pending MFA challenge'})
  async cancel(@Body(new SchemaPipe(challengeSchema)) body:z.output<typeof challengeSchema>){await this.auth.cancel(body.challenge);}
  @RequireAccess({ permissions: ['account.read.self'] })
  @ApiCookieAuth('session')
  @Get('me') @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Return current authenticated user' })
  me(@CurrentIdentity() identity: Identity) { return identity; }
  // Idempotent even for expired or missing cookies; CSRF checks still apply.
  @Public()
  @Post('logout') @HttpCode(204) @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Revoke current session and clear its cookie' })
  async logout(@Req() req: IncomingMessage, @Res({ passthrough: true }) res: ServerResponse): Promise<void> {
    requireTrustedWrite(req);
    await this.auth.logout(readSessionCookie(req));
    writeSessionCookie(res);
  }
}
