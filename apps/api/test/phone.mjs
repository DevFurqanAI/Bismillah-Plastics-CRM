import { spawn, spawnSync } from 'node:child_process';
import { join } from 'node:path';

const shell = process.platform === 'win32';
export const flutterMissing = spawnSync('flutter', ['--version'], { shell, stdio: 'ignore' }).status !== 0;
const mobile = join(process.env.BP_API_DIR ?? process.cwd(), '../mobile');
/// Runs one phase of apps/mobile/test/live_server_test.dart as the given native
/// session. Asynchronous: the server the phone talks to is in this process.
export const runPhone = (base, headers, phase) => new Promise((resolve, reject) => {
  let output = '';
  const child = spawn('flutter', ['test', '--no-pub', `--dart-define=API_BASE_URL=${base}`, 'test/live_server_test.dart'],
    { cwd: mobile, shell, env: { ...process.env, LIVE_PHASE: phase, LIVE_TOKEN: headers.Authorization.slice(7) } });
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk; });
  child.on('exit', code => code === 0 && output.includes('+1') ? resolve() : reject(new Error(`phase ${phase}:\n${output.slice(-3000)}`)));
});
