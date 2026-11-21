import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertLocalApp, openQuickTunnel } from './quick-tunnel.mjs';
import { backgroundTunnel } from './background-tunnel.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
try { process.loadEnvFile(join(root, '.env')); } catch (err) { if (err.code !== 'ENOENT') throw err; }
const requestedCommand = process.argv[2] || 'help';
const command = requestedCommand.replace(/-worker$/, '');
const worker = requestedCommand.endsWith('-worker');
const port = Number(process.env.PORT || 3001);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be an integer between 1 and 65535');
const host = process.env.HOST || '127.0.0.1';
const origin = `http://${host === '0.0.0.0' ? '127.0.0.1' : host === '::' ? '[::1]' : host.includes(':') ? `[${host}]` : host}:${port}`;
const config = resolve(root, process.env.CF_CONFIG || '.cloudflared/config.yml');
const children = new Set();
let closing = false;
function stop(code = 0) {
  if (closing) return; closing = true;
  for (const child of children) child.kill('SIGTERM');
  setTimeout(() => process.exit(code), 500);
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop());
if (worker) {
  const request = join(root, '.cloudflared', `stop-${process.pid}`);
  setInterval(() => {
    if (existsSync(request)) { unlinkSync(request); stop(); }
  }, 100).unref();
}
function start(executable, args, env = process.env) {
  const child = spawn(executable, args, { cwd: root, stdio: 'inherit', env, windowsHide: true });
  children.add(child);
  child.on('error', err => { console.error(`${executable}: ${err.message}. Install cloudflared if it is missing (see README.md).`); stop(1); });
  child.on('exit', code => { children.delete(child); if (!closing) stop(code || 0); });
  return child;
}
async function ready(child) {
  for (let count = 0; count < 100; count++) {
    if (child.exitCode !== null || closing) throw new Error('Server stopped before becoming ready');
    try { const r = await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(500) }); if (r.ok) return; } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('Server was not ready in time');
}
const required = name => { if (!process.env[name]) throw new Error(`Set ${name} in .env first (see README.md).`); return process.env[name]; };

try {
  if (['quick', 'named', 'tunnel-stop', 'tunnel-status'].includes(command) && !worker) {
    const hostname = process.env.TUNNEL_HOSTNAME || (existsSync(config)
      ? readFileSync(config, 'utf8').match(/^\s*-?\s*hostname:\s*["']?([a-z0-9.-]+)/im)?.[1] : undefined);
    const sharePath = process.env.SHARE_PATH || '';
    await backgroundTunnel({ root, command, origin, hostname, sharePath,
      onConnected: async ({ url }) => {
        const { sendShareToLine } = await import('./share-line.mjs');
        await sendShareToLine({ url, sharePath, dbPath: process.env.DB_PATH || resolve(root, process.env.DATA_DIR || 'data', 'wedding.sqlite') });
      } });
  } else if (command === 'help') {
    console.log('Docker Compose lifecycle (Docker Desktop + Node.js 24+):\nmake env            Create .env if missing; preserve existing settings\nmake start          Build and start app in background; create .env if missing\nmake stop           Stop containers; preserve shared database files\nmake logs           Follow last 100 log lines from app and tunnel\n');
    console.log(`ever after. — shared wedding planner\n\nmake server         Run local server (Node.js 24+)\nmake dev            Watch files and restart server\nmake test           Test persistence, sharing and API access\nmake share          Background Quick Tunnel + URL; start the app first; sends link to the connected LINE group\nmake tunnel         Background fixed URL tunnel; start server if needed\nmake tunnel-status  Show background tunnel status and URL\nmake tunnel-stop    Stop background tunnel and its owned server\n\nOptional locally-managed setup:\nmake tunnel-login   Authenticate cloudflared\nmake tunnel-create  Create TUNNEL_NAME from .env\nmake tunnel-config  Write config from TUNNEL_ID, TUNNEL_HOSTNAME, TUNNEL_CREDENTIALS\nmake tunnel-dns     Route TUNNEL_HOSTNAME to TUNNEL_ID\n\nConfigure .env and read README.md for a permanent URL.\nNo make? Run node scripts/run.mjs <command> instead.`);
    console.log('\nFinance & Docker:\nmake backup         Snapshot the local SQLite database\nmake docker-up      Start app + shared SQLite data directory\nmake docker-backup  Save Docker database snapshot to backups/\nmake docker-down    Stop containers, preserve shared database files\nmake docker-tunnel  Docker app + fixed-hostname tunnel\nmake docker-check   Test backup and container recreation in an isolated project');
  } else if (command === 'configure') {
    const tunnel = required('TUNNEL_ID');
    const hostname = required('TUNNEL_HOSTNAME');
    const credentials = resolve(root, required('TUNNEL_CREDENTIALS'));
    if (!/^[a-f\d-]{36}$/i.test(tunnel)) throw new Error('TUNNEL_ID must be your tunnel UUID.');
    if (!/^(?=.{1,253}$)[a-z\d](?:[a-z\d.-]*[a-z\d])?\.[a-z]{2,}$/i.test(hostname) || hostname === 'wedding.example.com') throw new Error('Set TUNNEL_HOSTNAME to a hostname in your Cloudflare domain.');
    if (!existsSync(credentials)) throw new Error('TUNNEL_CREDENTIALS file does not exist. Use the path printed by cloudflared tunnel create.');
    if (existsSync(config)) throw new Error(`Config already exists: ${config}. Edit it directly to preserve your settings.`);
    mkdirSync(dirname(config), { recursive: true });
    writeFileSync(config, `tunnel: ${JSON.stringify(tunnel)}\ncredentials-file: ${JSON.stringify(credentials)}\ningress:\n  - hostname: ${JSON.stringify(hostname)}\n    service: ${origin}\n  - service: http_status:404\n`);
    console.log(`Wrote ${config}. Next: make tunnel-dns, then make tunnel.`);
  } else if (command === 'create') {
    start('cloudflared', ['tunnel', 'create', required('TUNNEL_NAME')]);
  } else if (command === 'dns') {
    start('cloudflared', ['tunnel', 'route', 'dns', required('TUNNEL_ID'), required('TUNNEL_HOSTNAME')]);
  } else if (command === 'quick') {
    await openQuickTunnel({ origin, env: process.env, start });
  } else if (['server', 'named'].includes(command)) {
    const env = { ...process.env };
    if (command === 'named' && !env.CLOUDFLARE_TUNNEL_TOKEN && !existsSync(config)) throw new Error('Set CLOUDFLARE_TUNNEL_TOKEN in .env or run make tunnel-config first.');
    let existingApp = false;
    if (command === 'named') {
      try {
        await assertLocalApp({ origin });
        existingApp = true;
      } catch {}
    }
    // Do not attach to an unknown process or expose a different app using the port.
    if (!existingApp) {
      try {
        await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(500) });
        throw new Error(`Port ${port} already has a server. Stop it before running make ${command}.`);
      } catch (err) { if (err.message.includes('already has')) throw err; }
      const server = start(process.execPath, [join(root, 'server.mjs')]);
      await ready(server);
    }
    console.log(`Local: ${origin}${worker ? ' — background tunnel worker.' : ' — press Ctrl+C to stop all started processes.'}`);
    if (command === 'named') {
      if (env.CLOUDFLARE_TUNNEL_TOKEN) {
        // cloudflared reads TUNNEL_TOKEN from the environment; secrets never enter command arguments.
        env.TUNNEL_TOKEN = env.CLOUDFLARE_TUNNEL_TOKEN;
        start('cloudflared', ['tunnel', '--no-autoupdate', 'run'], env);
      } else start('cloudflared', ['tunnel', '--no-autoupdate', '--config', config, 'run']);
    }
  } else throw new Error(`Unknown command: ${command}`);
} catch (err) { console.error(err.message); stop(1); }
