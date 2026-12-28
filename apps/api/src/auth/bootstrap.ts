import { z } from 'zod';
import type { PrismaClient } from '../generated/prisma/client.js';
import { assertNewPassword, hashPassword } from './password.js';
import { lockPosting } from '../erp/posting.js';

const identitySchema = z.strictObject({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  displayName: z.string().trim().min(2).max(100).refine(value => !/[\u0000-\u001f\u007f-\u009f]/u.test(value)),
});

export class BootstrapClosedError extends Error {
  constructor() { super('Initial administrator setup is closed because a user already exists.'); }
}

export class RecoveryTargetError extends Error {
  constructor() { super('No active Super Admin has that email. Nothing was changed.'); }
}

export function parseInitialIdentity(email: string, displayName: string) {
  const parsed = identitySchema.safeParse({ email, displayName });
  if (!parsed.success) throw new Error('Provide a valid email (up to 254 characters) and name (2–100 characters).');
  return parsed.data;
}

export function assertLocalDatabase(url: string, database: 'bp_crm_dev' | 'bp_crm_auth_test'): void {
  const parsed = new URL(url);
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol) ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname) ||
      parsed.pathname !== `/${database}` ||
      (parsed.searchParams.has('schema') && parsed.searchParams.get('schema') !== 'public')) {
    throw new Error(`This command requires the local ${database} database in the public schema.`);
  }
}

/// Validates a deliberately remote bootstrap target and returns its hostname.
///
/// assertLocalDatabase exists so nobody creates an administrator on a shared
/// database by accident, which is the right default and wrong for a deployment
/// that genuinely needs its first account. Opting out is explicit, keeps every
/// other protection — an interactive terminal, a typed password, and the
/// refusal to run when any account already exists — and returns the host so the
/// caller can make the operator confirm which database they are about to touch.
export function remoteBootstrapTarget(url: string): string {
  const parsed = new URL(url);
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol) || !parsed.hostname ||
      parsed.pathname.length < 2 ||
      (parsed.searchParams.has('schema') && parsed.searchParams.get('schema') !== 'public')) {
    throw new Error('This command requires a PostgreSQL database in the public schema.');
  }
  return parsed.hostname;
}

/// Lets a Super Admin whom nobody else can help back in. No HTTP route calls
/// it: whoever runs it already holds the database's own credentials.
///
/// The password it sets opens only the change-password step, and a new
/// authenticator has to be enrolled, so neither old factor stays usable.
export async function recoverSuperAdmin(client: PrismaClient, input: { email: string; password: string }) {
  assertNewPassword(input.password);
  const email = input.email.trim().toLowerCase();
  const passwordHash = await hashPassword(input.password);
  return client.$transaction(async tx => {
    await lockPosting(tx);
    const { count } = await tx.appUser.updateMany({ where: { email, role: 'SUPER_ADMIN', isActive: true },
      data: { passwordHash, mustChangePassword: true, mfaSecret: null, mfaLastStep: null } });
    if (count !== 1) throw new RecoveryTargetError();
    const { id } = await tx.appUser.findUniqueOrThrow({ where: { email }, select: { id: true } });
    await tx.recoveryCode.deleteMany({ where: { userId: id } });
    await tx.authSession.deleteMany({ where: { userId: id } });
    await tx.mfaChallenge.deleteMany({ where: { userId: id } });
    await tx.businessAudit.create({ data: { actorId: id, subjectId: id, action: 'USER_RECOVERED_OFFLINE' } });
    return { id };
  }, { maxWait: 5000, timeout: 15000 });
}

// Local bootstrap only: no HTTP route calls this service. Refuse if ANY account exists.
export async function bootstrapInitialAdmin(client: PrismaClient, input: { email: string; displayName: string; password: string }) {
  const identity = parseInitialIdentity(input.email, input.displayName);
  assertNewPassword(input.password);
  if (await client.appUser.count() !== 0) throw new BootstrapClosedError();
  const passwordHash = await hashPassword(input.password);
  return client.$transaction(async tx => {
    // Constant SQL (no user input). Serialize initial account creation across clients.
    await tx.$executeRaw`LOCK TABLE "public"."app_users" IN SHARE ROW EXCLUSIVE MODE`;
    if (await tx.appUser.count() !== 0) throw new BootstrapClosedError();
    return tx.appUser.create({
      data: { ...identity, passwordHash, role: 'SUPER_ADMIN', isActive: true },
      select: { id: true, email: true, displayName: true, role: true, isActive: true, createdAt: true },
    });
  }, { isolationLevel: 'ReadCommitted', maxWait: 5000, timeout: 10000 });
}
