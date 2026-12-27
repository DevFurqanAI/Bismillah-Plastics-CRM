import { createParamDecorator, SetMetadata, type ExecutionContext } from '@nestjs/common';
import { ApiError } from '../common/http/api-error.js';
import type { IncomingMessage } from 'node:http';
import type { AuthService } from './auth.service.js';
import type { Permission, Role } from './access-policy.js';

export const ACCESS = Symbol('access-policy');
export type AccessPolicy = { kind: 'public' } | { kind: 'authenticated'; temporaryPassword?: boolean; roles?: readonly Role[]; permissions?: readonly Permission[] };
export type Identity = Awaited<ReturnType<AuthService['me']>>;
export type AuthenticatedRequest = IncomingMessage & { identity?: Identity };
// Method-only, one policy per handler. Never inherit a public class policy.
export const Public = () => SetMetadata(ACCESS, { kind: 'public' } satisfies AccessPolicy);
/// `temporaryPassword` marks the few routes an account may still use while it
/// holds a password somebody else chose.
export const RequireAccess = (policy: { temporaryPassword?: boolean; roles?: readonly Role[]; permissions?: readonly Permission[] }) =>
  SetMetadata(ACCESS, { ...policy, kind: 'authenticated' } satisfies AccessPolicy);
export const CurrentIdentity = createParamDecorator((_data: unknown, ctx: ExecutionContext): Identity => {
  const identity = ctx.switchToHttp().getRequest<AuthenticatedRequest>().identity;
  if (!identity) throw new ApiError('UNAUTHORIZED', 'Authentication required.', 401);
  return identity;
});
