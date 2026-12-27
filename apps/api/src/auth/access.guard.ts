import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiError } from '../common/http/api-error.js';
import { ACCESS, type AccessPolicy, type AuthenticatedRequest } from './access.decorators.js';
import { hasPermissions, permissionsFor } from './access-policy.js';
import { AuthService } from './auth.service.js';
import { isNativeClient, readCredential, requireTrustedWrite, understandsSettlement } from './session.js';

@Injectable()
export class AccessGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly auth: AuthService) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (ctx.getType() !== 'http') throw new ApiError('FORBIDDEN', 'Access denied.', 403);
    const policy = this.reflector.get<AccessPolicy>(ACCESS, ctx.getHandler());
    const request = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    const response = ctx.switchToHttp().getResponse<{ setHeader(name: string, value: string): void }>();
    // Apply CSRF checks even on explicitly public controller writes (login/logout).
    // Only a native request without a browser session cookie is exempt: it carries
    // no ambient credential for another site to ride on.
    if (!isNativeClient(request) && !['GET', 'HEAD', 'OPTIONS'].includes(request.method ?? '')) requireTrustedWrite(request);
    if (policy?.kind === 'public') return true;
    response.setHeader('Cache-Control', 'no-store');
    const identity = await this.auth.me(readCredential(request));
    // An unclassified route is denied even to a valid Super Admin.
    if (policy?.kind !== 'authenticated' || permissionsFor(identity.data.role).length === 0 ||
        (policy.roles !== undefined && !policy.roles.includes(identity.data.role)) ||
        (policy.permissions !== undefined && !hasPermissions(identity.data.role, policy.permissions))) {
      throw new ApiError('FORBIDDEN', 'Access denied.', 403);
    }
    if (identity.data.mustChangePassword && !policy.temporaryPassword) {
      throw new ApiError('PASSWORD_CHANGE_REQUIRED', 'Choose your own password before continuing.', 403);
    }
    // Signing in, account security and user administration stay available.
    const business = policy.permissions?.some(name => !name.startsWith('account.') && !name.startsWith('users.'));
    if (business && !understandsSettlement(request)) await this.auth.requireCurrentApp();
    request.identity = identity;
    return true;
  }
}
