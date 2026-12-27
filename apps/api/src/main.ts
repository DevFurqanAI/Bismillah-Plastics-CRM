import { createApp } from './app.js';
import { readEnvironment } from './config/environment.js';
import { readMfaKey } from './auth/mfa-crypto.js';
async function bootstrap() {
  const config = readEnvironment();
  // Without this key nobody can sign in, so a deployment missing it must fail
  // here rather than come up looking healthy.
  if (config.mode === 'production') readMfaKey();
  const app = await createApp();
  try { await app.listen(config.port, config.host); }
  catch (error) { await app.close(); throw error; }
}
bootstrap().catch(() => { console.error(JSON.stringify({ event: 'startup.failed', message: 'API startup failed. Check configuration and port availability.' })); process.exitCode = 1; });
