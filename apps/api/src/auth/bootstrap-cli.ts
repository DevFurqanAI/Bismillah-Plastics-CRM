import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { readDatabaseUrl } from '../config/environment.js';
import { createDatabaseClient } from '../database/database.service.js';
import { assertLocalDatabase, BootstrapClosedError, bootstrapInitialAdmin, parseInitialIdentity, remoteBootstrapTarget } from './bootstrap.js';
import { assertNewPassword } from './password.js';

class SafeInputError extends Error {}

async function main(): Promise<void> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('Run this command in an interactive terminal, not through a pipe.');
  if (process.env.NODE_ENV === 'production') throw new Error('Production setup is not enabled.');
  const url = readDatabaseUrl();
  if (!url) throw new Error('DATABASE_URL is required.');
  // Deliberate deployments opt in; everything else must be the local database.
  const remote = process.env.BOOTSTRAP_ALLOW_REMOTE === '1';
  const host = remote ? remoteBootstrapTarget(url) : (assertLocalDatabase(url, 'bp_crm_dev'), '127.0.0.1');
  const client = createDatabaseClient(url);
  let muted = false;
  const output = new Writable({ write(chunk, _encoding, callback) {
    if (!muted) process.stdout.write(chunk);
    callback();
  } });
  const rl = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
  const controller = new AbortController();
  rl.on('SIGINT', () => controller.abort());
  rl.on('close', () => controller.abort());
  const ask = (prompt: string) => rl.question(prompt, { signal: controller.signal });
  async function secret(prompt: string) {
    process.stdout.write(prompt);
    muted = true;
    try { return await ask(''); }
    finally { muted = false; process.stdout.write('\n'); }
  }
  try {
    if (remote) {
      // Typing the host back is the only check that catches the real mistake:
      // a correctly formed URL pointing at the wrong database.
      console.log(`This will create the first account on a REMOTE database at ${host}.`);
      const confirmed = await ask('Type the host to confirm: ');
      if (confirmed.trim() !== host) throw new SafeInputError('Host did not match. No account was created.');
    }
    if (await client.appUser.count() !== 0) throw new BootstrapClosedError();
    console.log('Initial Super Admin setup. Account setup is not available through HTTP.');
    const email = await ask('Email: ');
    const displayName = await ask('Display name: ');
    let identity: ReturnType<typeof parseInitialIdentity>;
    try { identity = parseInitialIdentity(email, displayName); } catch { throw new SafeInputError('Provide a valid email and display name.'); }
    const password = await secret('Password (15–128 characters, hidden): ');
    try { assertNewPassword(password); } catch { throw new SafeInputError('Password must contain 15–128 characters without control characters.'); }
    const confirmation = await secret('Confirm password (hidden): ');
    if (password !== confirmation) throw new SafeInputError('Passwords do not match. No account was created.');
    if (controller.signal.aborted) throw new Error('Setup cancelled.');
    const result = await bootstrapInitialAdmin(client, { ...identity, password });
    console.log(`Super Admin created. Account ID: ${result.id}`);
  } finally {
    rl.close();
    await client.$disconnect();
  }
}

// Avoid printing database URLs, SQL, password hashes, input data, or stack traces.
main().catch(error => {
  if (error instanceof BootstrapClosedError || error instanceof SafeInputError) console.error(error.message);
  else console.error('Setup did not report success. Check configuration, migration, terminal input and password policy; then retry. A retry cannot create another account if one exists.');
  process.exitCode = 1;
});
