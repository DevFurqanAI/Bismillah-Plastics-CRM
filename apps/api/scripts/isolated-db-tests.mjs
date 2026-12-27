// Runs the live PostgreSQL test files against private, throwaway clusters.
//
// Each worker gets its own freshly initialised PostgreSQL cluster on a loopback
// port, migrates it from empty, runs its share of the files and deletes it. No
// existing database is contacted, so .env and .env.auth-test are irrelevant
// here and the files can run side by side instead of one at a time.
//
//   npm run test:db:isolated                 every *-database test file
//   npm run test:db:isolated -- sales erp    only files whose name contains one
//
// Needs the PostgreSQL server binaries. Set PG_BIN when they are not on PATH or
// in the default Windows location.
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const api = join(dirname(fileURLToPath(import.meta.url)), '..');
const exe = process.platform === 'win32' ? '.exe' : '';
const windowsRoot = 'C:/Program Files/PostgreSQL';
const candidates = [process.env.PG_BIN,
  ...(process.platform === 'win32' && existsSync(windowsRoot)
    ? readdirSync(windowsRoot).sort((a, b) => Number(b) - Number(a)).map(v => join(windowsRoot, v, 'bin')) : []),
  '/usr/lib/postgresql/18/bin', '/usr/lib/postgresql/17/bin', '/usr/local/bin', '/usr/bin'].filter(Boolean);
const bin = candidates.find(path => existsSync(join(path, 'initdb' + exe)));
if (!bin) throw new Error('PostgreSQL server binaries not found. Set PG_BIN to the folder containing initdb.');

function run(command, args, options = {}) {
  return new Promise(resolve => {
    let output = '';
    const child = spawn(command, args, { windowsHide: true, ...options, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    child.on('error', error => resolve({ code: 1, output: output + error.message }));
    // 'exit', not 'close': pg_ctl leaves the server holding the inherited pipes.
    child.on('exit', code => setTimeout(() => resolve({ code, output }), 50));
  });
}
async function must(command, args, options) {
  const result = await run(command, args, options);
  if (result.code !== 0) throw new Error(`${command} failed:\n${result.output}`);
  return result;
}
const freePort = () => new Promise((resolve, reject) => {
  const server = createServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
});

const filters = process.argv.slice(2);
const files = readdirSync(join(api, 'test'))
  .filter(name => name.endsWith('-database.test.mjs'))
  .filter(name => !filters.length || filters.some(filter => name.includes(filter)))
  // Biggest first, so no long file is left running alone at the end.
  .sort((a, b) => statSync(join(api, 'test', b)).size - statSync(join(api, 'test', a)).size);
if (!files.length) throw new Error('No matching database test files.');
const workers = Math.min(files.length, Math.max(1, Math.min(4, Math.floor(availableParallelism() / 2))));

const root = mkdtempSync(join(tmpdir(), 'bp-crm-db-'));
const running = new Set();
let failed = 0;
const env = { ...process.env, NO_COLOR: '1' };
delete env.DATABASE_URL;
const urlFor = port => `postgresql://bp_test:local@127.0.0.1:${port}/bp_crm_auth_test?schema=public`;
async function start(data, log) {
  const port = await freePort();
  // fsync off is safe only because the cluster is thrown away.
  await must(join(bin, 'pg_ctl' + exe), ['-D', data, '-w', '-l', log, '-o',
    `-p ${port} -c listen_addresses=127.0.0.1 -c fsync=off -c full_page_writes=off -c synchronous_commit=off`, 'start']);
  running.add(data);
  return port;
}
async function stop(data, mode) {
  await run(join(bin, 'pg_ctl' + exe), ['-D', data, '-m', mode, '-w', 'stop']);
  running.delete(data);
}
try {
  // Initialise and migrate once, then copy: those are the slow parts.
  const template = join(root, 'template');
  await must(join(bin, 'initdb' + exe), ['-D', template, '-U', 'bp_test', '-A', 'trust', '-E', 'UTF8', '--locale=C', '--no-sync']);
  const templatePort = await start(template, join(root, 'template.log'));
  await must(join(bin, 'createdb' + exe), ['-h', '127.0.0.1', '-p', String(templatePort), '-U', 'bp_test', 'bp_crm_auth_test']);
  const config = join(root, 'migrate.config.mjs');
  writeFileSync(config, `export default ${JSON.stringify({ schema: join(api, 'prisma/schema.prisma'),
    migrations: { path: join(api, 'prisma/migrations') }, datasource: { url: urlFor(templatePort) } })};\n`);
  await must(process.execPath, [join(api, '../../node_modules/prisma/build/index.js'), 'migrate', 'deploy', '--config', config], { cwd: api, env });
  await stop(template, 'fast');
  const queue = [...files];
  await Promise.all(Array.from({ length: workers }, async (_, index) => {
    const home = join(root, 'w' + index), data = join(home, 'data');
    mkdirSync(home);
    cpSync(template, data, { recursive: true });
    const port = await start(data, join(home, 'log'));
    // The tests read .env.auth-test from their working directory.
    writeFileSync(join(home, '.env.auth-test'), `DATABASE_URL="${urlFor(port)}"\n`);
    for (let file = queue.shift(); file; file = queue.shift()) {
      const begin = Date.now();
      const result = await run(process.execPath, ['--test', '--test-reporter=spec', join(api, 'test', file)],
        { cwd: home, env: { ...env, BP_API_DIR: api, PG_BIN: bin, BP_TEST_CLUSTER_PORT: String(port) } });
      const lines = result.output.split('\n').filter(line => !line.startsWith('{'));
      console.log(`${result.code === 0 ? 'PASS' : 'FAIL'} ${file} (${((Date.now() - begin) / 1000).toFixed(1)}s)`);
      if (result.code !== 0) { failed++; console.log(lines.join('\n')); }
      else console.log(lines.filter(line => /^[✔﹣]/u.test(line)).map(line => '  ' + line).join('\n'));
    }
  }));
} finally {
  await Promise.all([...running].map(data => stop(data, 'immediate')));
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
console.log(failed ? `${failed} of ${files.length} files failed` : `All ${files.length} files passed`);
process.exitCode = failed ? 1 : 0;
