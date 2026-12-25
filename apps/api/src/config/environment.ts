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

export function readEnvironment(env: NodeJS.ProcessEnv = process.env) {
  const mode = env.NODE_ENV ?? 'development';
  if (!['development', 'test', 'production'].includes(mode)) throw new Error('Invalid NODE_ENV');
  const databaseUrl = readDatabaseUrl(env);
  if (mode === 'production') throw new Error('Production deployment is not enabled in Stage A.4');
  return { databaseUrl, mode, host: '127.0.0.1', port: 4000,
    allowedOrigins: ['http://127.0.0.1:5173', 'http://127.0.0.1:4173'] } as const;
}
