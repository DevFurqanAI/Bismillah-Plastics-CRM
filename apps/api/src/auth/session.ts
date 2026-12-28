import { createHash, randomBytes } from 'node:crypto';
import { ApiError } from '../common/http/api-error.js';
import { readEnvironment } from '../config/environment.js';
import type { IncomingMessage, ServerResponse } from 'node:http';

export const SESSION_SECONDS = 8 * 60 * 60;
/// A native session lapses after 30 days without renewal, and never outlives
/// 90 days from the password and MFA check that created it.
export const NATIVE_SESSION_SECONDS = 30 * 24 * 60 * 60;
export const NATIVE_ABSOLUTE_SECONDS = 90 * 24 * 60 * 60;
/// The development cookie name, kept as a constant because the OpenAPI
/// document and the local test suite both refer to it by name. Production uses
/// its own name from configuration — see sessionCookieName.
export const COOKIE_NAME = 'bp_dev_session';
export const sessionCookieName = (): string => readEnvironment().cookieName;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
export const newToken = () => randomBytes(32).toString('base64url');
export function readSessionCookie(req: IncomingMessage): string | undefined {
  const name = sessionCookieName();
  const matches = (req.headers.cookie ?? '').split(';').map(v => v.trim()).filter(v => v.startsWith(name + '='));
  if (matches.length !== 1) return undefined;
  const token = matches[0].slice(name.length + 1);
  return TOKEN_PATTERN.test(token) ? token : undefined;
}
export function writeSessionCookie(res: ServerResponse, token?: string): void {
  // SameSite=Strict is kept in every mode. The web client is served from the
  // same origin as the API in production too — a platform rewrite forwards
  // /api to this server — so nothing here has to be relaxed to a weaker
  // SameSite to accommodate a split deployment.
  const { cookieName, secureCookie } = readEnvironment();
  const attributes = ['Path=/api/v1', 'HttpOnly', 'SameSite=Strict', `Max-Age=${token ? SESSION_SECONDS : 0}`];
  if (secureCookie) attributes.splice(2, 0, 'Secure');
  res.setHeader('Set-Cookie', `${cookieName}=${token ?? ''}; ${attributes.join('; ')}`);
}
export type Client = 'web' | 'native';
export type Credential = { token: string; client: Client };
const hasSessionCookie = (req: IncomingMessage): boolean =>
  (req.headers.cookie ?? '').split(';').some(value => value.trim().startsWith(sessionCookieName() + '='));
/// Native (Flutter) clients identify themselves with this header on every
/// request, including login. The header is only a claim: a request carrying a
/// browser session cookie is a browser request whatever it says, because the
/// cookie is the ambient credential the CSRF check exists to protect.
export const isNativeClient = (req: IncomingMessage): boolean => req.headers['x-bp-client'] === 'native' && !hasSessionCookie(req);
/// What the caller declares that it understands. `settlement`: returns, refunds,
/// allocations and inventory loss. `materials`: bills, production and stock of
/// materials. Released phone apps, and browser tabs left open across an
/// upgrade, do not name what came after them.
export const featuresOf = (req: IncomingMessage): Set<string> =>
  new Set(String(req.headers['x-bp-features'] ?? '').split(',').map(value => value.trim()));
export function readBearerToken(req: IncomingMessage): string | undefined {
  const header = req.headers.authorization;
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return undefined;
  const token = header.slice('Bearer '.length).trim();
  return TOKEN_PATTERN.test(token) ? token : undefined;
}
/// The one credential a request presents, tagged with the kind of session it
/// must belong to. Sending both kinds is refused rather than ranked: there is
/// no legitimate client that does it, and picking one would hide a mistake.
export function readCredential(req: IncomingMessage): Credential | undefined {
  const cookie = hasSessionCookie(req);
  if (cookie && req.headers.authorization !== undefined) {
    throw new ApiError('AMBIGUOUS_CREDENTIALS', 'Send either a session cookie or a bearer token, not both.', 400);
  }
  const token = cookie ? readSessionCookie(req) : readBearerToken(req);
  return token ? { token, client: cookie ? 'web' : 'native' } : undefined;
}
export function requireTrustedWrite(req: IncomingMessage): void {
  const origins: readonly string[] = readEnvironment().allowedOrigins;
  if (typeof req.headers.origin !== 'string' || !origins.includes(req.headers.origin) || req.headers['x-bp-request'] !== '1') {
    throw new ApiError('FORBIDDEN', 'Access denied.', 403);
  }
}
type Limits = readonly (readonly [key: string, max: number])[];
/// Counts attempts per key inside a fixed window.
///
/// Process-local by design: the API is deployed as a single instance. Running
/// several would multiply each limit by the instance count.
export class AttemptWindow {
  private start = 0;
  private readonly counts = new Map<string, number>();
  constructor(private readonly windowMs = 60_000) {}
  /// Refuses when any key has used up its limit. Records nothing.
  /// Keys are hashed so addresses and emails are not held in memory.
  check(limits: Limits, now = Date.now()): void {
    if (now - this.start >= this.windowMs || now < this.start) { this.start = now; this.counts.clear(); }
    if (this.counts.size > 50_000 || limits.some(([key, max]) => (this.counts.get(tokenHash(key)) ?? 0) >= max)) {
      throw new ApiError('RATE_LIMITED', 'Too many attempts. Try again shortly.', 429);
    }
  }
  /// Records one attempt against every key, or refuses without recording any.
  hit(limits: Limits, now = Date.now()): void {
    this.check(limits, now);
    for (const [name] of limits) { const key = tokenHash(name); this.counts.set(key, (this.counts.get(key) ?? 0) + 1); }
  }
}
/// Five tries a minute for one account from one address, ten for the account
/// from anywhere, thirty for the address across all accounts. There is no
/// global quota: one used to let a stranger lock everybody out of sign-in.
/// The same limits apply whether or not the account exists.
export const signInLimits = (email: string, address: string) =>
  [[`pair:${email}|${address}`, 5], [`account:${email}`, 10], [`address:${address}`, 30]] as const;
