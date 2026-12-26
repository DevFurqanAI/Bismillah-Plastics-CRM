export function readDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const value = env.DATABASE_URL?.trim();
  if (!value) return undefined;
  let url: URL;
  try { url = new URL(value); }
  catch { throw new Error('Invalid DATABASE_URL configuration'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || !url.username || !url.password || url.pathname.length < 2 || url.password === 'REPLACE_WITH_ENCODED_PASSWORD') {
    throw new Error('Invalid DATABASE_URL configuration');
  }
  return value;
}

/// The browser origins allowed to make authenticated writes.
///
/// Parsed strictly and never defaulted in production: this list is what the
/// CSRF check in session.ts compares the Origin header against, so a wildcard
/// or a stray entry here is the whole defence gone. Values must be absolute
/// https origins with no path, because a path would never match an Origin
/// header and would silently lock the client out instead.
export function readAllowedOrigins(value: string | undefined): readonly string[] {
  const entries = (value ?? '').split(',').map(entry => entry.trim()).filter(Boolean);
  if (entries.length === 0) throw new Error('ALLOWED_ORIGINS is required in production');
  return entries.map(entry => {
    if (entry === '*') throw new Error('ALLOWED_ORIGINS cannot be a wildcard');
    let url: URL;
    try { url = new URL(entry); }
    catch { throw new Error('Invalid ALLOWED_ORIGINS entry'); }
    if (url.protocol !== 'https:') throw new Error('ALLOWED_ORIGINS must use https');
    if (url.pathname !== '/' || url.search || url.hash) throw new Error('ALLOWED_ORIGINS must be bare origins');
    return url.origin;
  });
}

function readPort(value: string | undefined): number {
  if (value === undefined || value.trim() === '') return 4000;
  const port = Number(value.trim());
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT configuration');
  return port;
}

export function readEnvironment(env: NodeJS.ProcessEnv = process.env) {
  const mode = env.NODE_ENV ?? 'development';
  if (!['development', 'test', 'production'].includes(mode)) throw new Error('Invalid NODE_ENV');
  const databaseUrl = readDatabaseUrl(env);

  // Development and test keep their established loopback values so the local
  // workflow and the test suite are unaffected by the production path existing.
  if (mode !== 'production') {
    return { databaseUrl, mode, host: '127.0.0.1', port: 4000,
      allowedOrigins: ['http://127.0.0.1:5173', 'http://127.0.0.1:4173'],
      secureCookie: false, cookieName: 'bp_dev_session' } as const;
  }

  // Production states everything explicitly. Nothing here falls back to a
  // development value, because a deployment that silently trusts a loopback
  // origin or ships a cookie without Secure is worse than one that refuses to
  // start and says why.
  if (!databaseUrl) throw new Error('DATABASE_URL is required in production');
  return { databaseUrl, mode, host: env.HOST?.trim() || '0.0.0.0', port: readPort(env.PORT),
    allowedOrigins: readAllowedOrigins(env.ALLOWED_ORIGINS),
    // Served only over TLS, so the cookie carries Secure and a name that cannot
    // be confused with a development one.
    secureCookie: true, cookieName: 'bp_session' } as const;
}
