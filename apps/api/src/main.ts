import { createApp } from './app.js';
async function bootstrap() {
  const app = await createApp();
  await app.listen(4000, '127.0.0.1');
}
bootstrap().catch((error: unknown) => { console.error('API startup failed:', error); process.exitCode = 1; });
