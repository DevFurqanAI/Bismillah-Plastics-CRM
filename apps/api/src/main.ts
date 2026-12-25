import { createApp } from './app.js';
import { readEnvironment } from './config/environment.js';
async function bootstrap() {
  const config = readEnvironment();
  const app = await createApp();
  try { await app.listen(config.port, config.host); }
  catch (error) { await app.close(); throw error; }
}
bootstrap().catch(() => { console.error(JSON.stringify({ event: 'startup.failed', message: 'API startup failed. Check configuration and port availability.' })); process.exitCode = 1; });
