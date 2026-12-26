import { createHash, randomBytes } from 'node:crypto';
import { ApiError } from '../common/http/api-error.js';
import { readEnvironment } from '../config/environment.js';
import type { IncomingMessage, ServerResponse } from 'node:http';

export const SESSION_SECONDS = 8 * 60 * 60;
export const NATIVE_SESSION_SECONDS = 30 * 24 * 60 * 60;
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
// Native (Flutter) clients self-identify with this header on every request, including login.
// They carry no ambient browser credential, so they are not subject to the CSRF threat model
// the Origin/custom-header check defends against, and are exempt from it entirely.
export const isNativeClient = (req: IncomingMessage): boolean => req.headers['x-bp-client'] === 'native';
export function readBearerToken(req: IncomingMessage): string | undefined {
  const header = req.headers.authorization;
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return undefined;
  const token = header.slice('Bearer '.length).trim();
  return TOKEN_PATTERN.test(token) ? token : undefined;
}
// Cookie first (web), falling back to a bearer token (native). A request should only ever
// present one of the two, but a cookie takes precedence if somehow both are sent.
export const readCredential = (req: IncomingMessage): string | undefined => readSessionCookie(req) ?? readBearerToken(req);
export function requireTrustedWrite(req: IncomingMessage): void {
  const origins: readonly string[] = readEnvironment().allowedOrigins;
  if (typeof req.headers.origin !== 'string' || !origins.includes(req.headers.origin) || req.headers['x-bp-request'] !== '1') {
    throw new ApiError('FORBIDDEN', 'Access denied.', 403);
  }
}
export class LoginLimiter {
  private start = 0;
  private total = 0;
  private active = 0;
  private readonly counts = new Map<string, number>();
  enter(email: string, now = Date.now()): () => void {
    if (now - this.start >= 60_000 || now < this.start) { this.start = now; this.total = 0; this.counts.clear(); }
    const key = tokenHash(email);
    const count = this.counts.get(key) ?? 0;
    if (this.total >= 20 || count >= 5 || this.active >= 2) throw new ApiError('RATE_LIMITED', 'Too many login attempts. Try again shortly.', 429);
    this.total++; this.active++; this.counts.set(key, count + 1);
    let released = false;
    return () => { if (!released) { released = true; this.active--; } };
  }
}
