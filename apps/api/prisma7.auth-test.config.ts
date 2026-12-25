import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { defineConfig } from 'prisma/config';

// Explicit separate file; never fall back to the development application's URL.
const url = parseEnv(readFileSync('.env.auth-test', 'utf8')).DATABASE_URL;
if (!url) throw new Error('DATABASE_URL missing in .env.auth-test');
const parsed = new URL(url);
if (!['postgres:', 'postgresql:'].includes(parsed.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname) || parsed.pathname !== '/bp_crm_auth_test' || (parsed.searchParams.has('schema') && parsed.searchParams.get('schema') !== 'public')) {
  throw new Error('Authentication test migrations require local bp_crm_auth_test / public.');
}
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url },
});
