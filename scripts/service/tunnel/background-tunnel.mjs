import { spawn, spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function tunnelDetails(log, mode, hostname, basePath = '') {
  const base = mode === 'quick'
    ? log.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/i)?.[0]
    : hostname && hostname !== 'wedding.example.com' ? `https://${hostname}` : null;
  const suffix = String(basePath || '').trim().replace(/\/+$/, '');
  const url = base ? `${base}${suffix && suffix !== '/' ? (suffix.startsWith('/') ? suffix : `/${suffix}`) : ''}` : null;
  return { url, connected: /Registered tunnel connection/.test(log) };
}

const alive = pid => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
};

async function stopWorker(pid, directory) {
  if (!alive(pid)) return;
  // Ask the worker to close its own child handles, also on restricted Windows hosts.
  const request = join(directory, `stop-${pid}`);
  writeFileSync(request, 'stop');
  for (let attempt = 0; attempt < 50; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 100));
    if (!alive(pid)) {
      if (existsSync(request)) unlinkSync(request);
      return;
    }
  }
  if (process.platform === 'win32') {
    const result = spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    if (result.status !== 0 && alive(pid)) throw new Error(`Could not stop tunnel process ${pid}`);
  } else {
    // The worker owns a separate process group, including its server/cloudflared.
    try { process.kill(-pid, 'SIGTERM'); } catch (err) { if (err.code !== 'ESRCH') throw err; }
  }
}

export async function backgroundTunnel({ root, command, origin, hostname, basePath = '', sharePath = '', onConnected = null, log = console.log, timeout = 60000 }) {
  if (sharePath && !/^\/?#join=[A-Za-z0-9_-]+$/.test(sharePath)) throw new Error('SHARE_PATH must be /#join=<invite token>.');
  const shareUrl = url => url ? `${url.replace(/\/$/, '')}${sharePath ? `/${sharePath.replace(/^\//, '')}` : ''}` : 'Not available; check logs';
  const directory = join(root, '.cloudflared');
  const statePath = join(directory, 'background.json');
  const logPath = join(directory, 'background.log');
  const lockPath = join(directory, 'background.lock');
  mkdirSync(directory, { recursive: true });
  let lock;
  try { lock = openSync(lockPath, 'wx'); }
  catch (err) {
    if (err.code !== 'EEXIST') throw err;
    throw new Error(`Another tunnel command is running. If it was interrupted, remove ${lockPath} and retry.`);
  }
  try {
    let state;
    try { state = JSON.parse(readFileSync(statePath, 'utf8')); } catch (err) { if (err.code !== 'ENOENT') throw err; }
    const running = state && alive(state.pid);
    if (command === 'tunnel-stop') {
      if (running) await stopWorker(state.pid, directory);
      if (existsSync(statePath)) unlinkSync(statePath);
      log(running ? 'Tunnel stopped. An app started separately is still running.' : 'No background tunnel is running.');
      return;
    }
    if (command === 'tunnel-status') {
      log(running ? `Tunnel running (PID ${state.pid})\nURL: ${shareUrl(state.url)}\nLogs: ${logPath}` : 'No background tunnel is running.');
      return;
    }
    if (running) {
      if (state.mode !== command || state.origin !== origin) throw new Error('A different tunnel is already running. Run make tunnel-stop first.');
      log(`Tunnel already running (PID ${state.pid})\nURL: ${shareUrl(state.url)}\nStop: make tunnel-stop\nLogs: ${logPath}`);
      return state;
    }
    const descriptor = openSync(logPath, 'w');
    let child;
    try {
      child = spawn(process.execPath, [join(root, 'scripts/service/cli.mjs'), `${command}-worker`], {
        cwd: root, detached: true, windowsHide: true,
        stdio: ['ignore', descriptor, descriptor], env: process.env,
      });
      await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
    } finally { closeSync(descriptor); }
    child.unref();
    state = { pid: child.pid, mode: command, origin, url: null };
    try {
      writeFileSync(statePath, JSON.stringify(state));
      const deadline = Date.now() + timeout;
      while (Date.now() < deadline) {
        const output = readFileSync(logPath, 'utf8');
        const details = tunnelDetails(output, command, hostname, basePath);
        if (!alive(child.pid)) throw new Error(`Tunnel exited before connecting.\n${output.slice(-4000)}`);
        if (details.connected) {
          if (command === 'quick' && !details.url) throw new Error('Tunnel connected without a public URL.');
          state.url = details.url;
          writeFileSync(statePath, JSON.stringify(state));
          log(`Tunnel running in background (PID ${child.pid})\n${state.url ? `URL: ${shareUrl(state.url)}` : 'Connected. Set TUNNEL_HOSTNAME in .env to display the fixed URL.'}\nStop: make tunnel-stop\nLogs: ${logPath}`);
          // Share links on LINE are a convenience only; a failure here must never tear the tunnel down.
          if (onConnected && state.url) {
            try { await onConnected({ url: state.url, sharePath }); }
            catch (err) { log(`ส่งลิงก์ไป LINE ไม่สำเร็จ: ${err.message}`); }
          }
          return state;
        }
        await new Promise(resolve => setTimeout(resolve, 200));
      }
      throw new Error(`Tunnel did not connect within ${timeout / 1000}s. See ${logPath}`);
    } catch (err) {
      await stopWorker(child.pid, directory);
      if (existsSync(statePath)) unlinkSync(statePath);
      throw err;
    }
  } finally { closeSync(lock); unlinkSync(lockPath); }
}
