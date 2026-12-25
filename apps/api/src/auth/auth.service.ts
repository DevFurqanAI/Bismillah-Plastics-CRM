import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import { ApiError } from '../common/http/api-error.js';
import { hashPassword, verifyPassword } from './password.js';
import { LoginLimiter, newToken, tokenHash, SESSION_SECONDS } from './session.js';

const publicUser = { id: true, email: true, displayName: true, role: true, isActive: true } as const;
const invalidLogin = () => new ApiError('INVALID_CREDENTIALS', 'Invalid email or password.', 401);
const unauthorized = () => new ApiError('UNAUTHORIZED', 'Authentication required.', 401);
@Injectable()
export class AuthService {
  private readonly limiter = new LoginLimiter();
  private dummyHash?: Promise<string>;
  constructor(private readonly database: DatabaseService) {}
  async login(email: string, password: string, oldToken?: string) {
    const release = this.limiter.enter(email);
    try {
      const db = this.database.requireClient();
      this.dummyHash ??= hashPassword(newToken()).catch(error => { this.dummyHash = undefined; throw error; });
      const dummy = await this.dummyHash;
      const user = await db.appUser.findUnique({ where: { email }, select: { ...publicUser, passwordHash: true } });
      const valid = await verifyPassword(user?.passwordHash ?? dummy, password);
      if (!user || !user.isActive || !valid) throw invalidLogin();
      const token = newToken();
      const now = new Date();
      const expiresAt = new Date(now.getTime() + SESSION_SECONDS * 1000);
      const data = await db.$transaction(async tx => {
        // Lock the account to serialize issuance with future account changes.
        await tx.$queryRaw`SELECT id FROM "public"."app_users" WHERE id = ${user.id}::uuid FOR UPDATE`;
        const current = await tx.appUser.findUnique({ where: { id: user.id }, select: { ...publicUser, passwordHash: true } });
        if (!current?.isActive || current.passwordHash !== user.passwordHash) throw invalidLogin();
        if (oldToken) await tx.authSession.deleteMany({ where: { tokenHash: tokenHash(oldToken) } });
        await tx.authSession.deleteMany({ where: { userId: user.id, expiresAt: { lte: now } } });
        await tx.authSession.create({ data: { userId: user.id, tokenHash: tokenHash(token), expiresAt } });
        const { passwordHash: _secret, ...safe } = current;
        return safe;
      });
      return { token, data, expiresAt };
    } finally { release(); }
  }
  async me(token?: string) {
    if (!token) throw unauthorized();
    const db = this.database.requireClient();
    const session = await db.authSession.findFirst({ where: { tokenHash: tokenHash(token), expiresAt: { gt: new Date() }, user: { isActive: true } }, select: { user: { select: publicUser }, expiresAt: true } });
    if (!session) throw unauthorized();
    return { data: session.user, expiresAt: session.expiresAt };
  }
  async logout(token?: string): Promise<void> {
    if (token) await this.database.requireClient().authSession.deleteMany({ where: { tokenHash: tokenHash(token) } });
  }
}
