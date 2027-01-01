#!/usr/bin/env node

import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, open, readFile, unlink, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadEnv, sendLineNotify } from './line-notify.mjs';

const script = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(script), '..', '..');
const runtime = path.join(root, '.run');
const metaPath = path.join(runtime, 'tunnel.meta.json');
const id = createHash('sha256').update(root).digest('hex').slice(0, 16);
const endpoint = name => process.platform === 'win32'
  ? `\\\\.\\pipe\\organize-wedding-${id}-${name}`
  : path.join(runtime, `${name}.sock`);

export function normalizeDomain(raw) {
  return (raw || 'goosehat.com').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
}

export function normalizePath(raw) {
  const cleaned = (raw ?? '/organizeWedding').trim().replace(/\/+$/, '');
  if (!cleaned || cleaned === '/') return '';
  return cleaned.startsWith('/') ? cleaned : `/${cleaned}`;
}

export function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function isApexDomain(domain) {
  return domain.split('.').length === 2;
}

/**
 * Parse comma-separated sibling routes sharing the same Cloudflare tunnel/domain.
 * Example: "/invite_wedding=http://127.0.0.1:5173"
 */
export function parseExtraRoutes(raw) {
  const result = [];
  for (const item of String(raw || '').split(',')) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const routePath = normalizePath(trimmed.slice(0, eq));
    const service = trimmed.slice(eq + 1).trim();
    if (!routePath || !/^https?:\/\/[a-z0-9._:-]+$/i.test(service)) continue;
    result.push({ path: routePath, service });
  }
  return result;
}

export function readCoupleShareInfo(env = {}, dbFile = null) {
  let sharePath = String(process.env.SHARE_PATH ?? env.SHARE_PATH ?? '').trim();
  const dbPath = dbFile || process.env.DB_PATH || env.DB_PATH || path.resolve(root, process.env.DATA_DIR || env.DATA_DIR || 'data', 'wedding.sqlite');
  let coupleLabel = '';
  let eventToken = '';
  if (dbPath && dbPath !== ':memory:' && existsSync(dbPath)) {
    try {
      const db = new DatabaseSync(dbPath);
      try {
        db.exec('PRAGMA busy_timeout=3000; PRAGMA query_only=ON;');
        let room = null;
        if (sharePath) {
          const invite = sharePath.replace(/^\/?#join=/, '').trim();
          if (invite) {
            room = db.prepare('SELECT id, invite, data FROM rooms WHERE invite=?').get(invite);
          }
        }
        if (!room) {
          room = db.prepare(
            "SELECT r.id, r.invite, r.data FROM rooms r JOIN notification_settings n ON n.room=r.id WHERE n.target IS NOT NULL AND trim(n.target) != '' LIMIT 1",
          ).get();
          if (room?.invite && !sharePath) sharePath = `/#join=${room.invite}`;
        }
        if (room) {
          const data = JSON.parse(room.data || '{}');
          if (data.bride && data.groom) coupleLabel = `${data.bride} & ${data.groom}`;
          const ev = db.prepare('SELECT data, token FROM event_settings WHERE room=?').get(room.id);
          if (ev && JSON.parse(ev.data || '{}').published && ev.token) eventToken = ev.token;
        }
      } finally {
        db.close();
      }
    } catch {
      // ignore read-only lookup failure
    }
  }
  return { sharePath, coupleLabel, eventToken };
}

export function buildStartNotification({ url, sharePath = '', eventToken = '', coupleLabel = '', isLocal = false, now = new Date() }) {
  const base = String(url || '').replace(/\/+$/, '');
  const cleanJoin = String(sharePath || '').replace(/^\/+/, '');
  const header = isLocal
    ? `✅ เปิดระบบวางแผนงานแต่ง (Local) แล้ว!${coupleLabel ? ` (${coupleLabel})` : ''}`
    : `✅ เปิดระบบวางแผนงานแต่งแล้ว!${coupleLabel ? ` (${coupleLabel})` : ''}`;
  const lines = [header, `แผนงาน: ${base}`];
  if (cleanJoin) {
    lines.push(`เข้าแผนเจ้าบ่าว-เจ้าสาว${coupleLabel ? ` (${coupleLabel})` : ''}: ${base}/${cleanJoin}`);
  }
  if (eventToken && !isLocal) {
    lines.push(`หน้าเชิญแขก: ${base}/#event=${eventToken}`);
  }
  lines.push(`เวลา: ${now.toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' })}`);
  return lines.join('\n');
}

export function buildIngressYaml({ tunnelId, credentialsFile, domain, urlPath, port, extraRoutes = [] }) {
  const hostnames = isApexDomain(domain) ? [domain, `www.${domain}`] : [domain];
  const routes = [{ path: urlPath, service: `http://127.0.0.1:${port}` }];
  for (const extra of extraRoutes) {
    if (!routes.some(r => r.path === extra.path)) routes.push(extra);
  }
  const ingressLines = [];
  for (const route of routes) {
    const pathRule = route.path ? `\n    path: ^${escapeRegex(route.path)}(/.*)?$` : '';
    for (const host of hostnames) {
      ingressLines.push(`  - hostname: ${host}${pathRule}\n    service: ${route.service}`);
    }
  }
  return [
    `tunnel: ${tunnelId}`,
    `credentials-file: ${JSON.stringify(credentialsFile)}`,
    'ingress:',
    ...ingressLines,
    '  - service: http_status:404',
    '',
  ].join('\n');
}

async function getCloudflareSettings() {
  const env = await loadEnv();
  const domain = normalizeDomain(process.env.CLOUDFLARE_DOMAIN || env.CLOUDFLARE_DOMAIN || process.env.TUNNEL_HOSTNAME || env.TUNNEL_HOSTNAME || 'goosehat.com');
  const rawPath = process.env.CLOUDFLARE_PATH ?? env.CLOUDFLARE_PATH ?? process.env.APP_BASE_PATH ?? env.APP_BASE_PATH ?? '/organizeWedding';
  const urlPath = normalizePath(rawPath);
  const tunnelName = (process.env.CLOUDFLARE_TUNNEL_NAME || env.CLOUDFLARE_TUNNEL_NAME || 'wedding').trim();
  const tunnelMode = (process.env.CLOUDFLARE_TUNNEL_MODE || env.CLOUDFLARE_TUNNEL_MODE || 'auto').trim().toLowerCase();
  const tunnelToken = (process.env.CLOUDFLARE_TUNNEL_TOKEN || env.CLOUDFLARE_TUNNEL_TOKEN || '').trim();
  const extraRoutes = parseExtraRoutes(process.env.CLOUDFLARE_EXTRA_ROUTES ?? env.CLOUDFLARE_EXTRA_ROUTES ?? '');
  return { domain, urlPath, tunnelName, tunnelMode, tunnelToken, extraRoutes, hasExplicitTunnelName: Boolean(process.env.CLOUDFLARE_TUNNEL_NAME || env.CLOUDFLARE_TUNNEL_NAME) };
}

function isDeletedTunnel(item) {
  return Boolean(item?.deleted_at) && !String(item.deleted_at).startsWith('0001-01-01');
}

function findLocalNamedTunnel(tunnelName) {
  const cfDir = path.join(os.homedir(), '.cloudflared');
  if (!existsSync(path.join(cfDir, 'cert.pem'))) return null;
  try {
    const out = execFileSync('cloudflared', ['tunnel', 'list', '--output', 'json'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 8000,
    });
    const start = out.indexOf('[');
    const end = out.lastIndexOf(']');
    if (start === -1 || end === -1) return null;
    const tunnels = JSON.parse(out.slice(start, end + 1));
    if (!Array.isArray(tunnels)) return null;
    const match = tunnels.find(item => item.name === tunnelName && !isDeletedTunnel(item));
    if (!match?.id) return null;
    const credentialsFile = path.join(cfDir, `${match.id}.json`);
    if (!existsSync(credentialsFile)) return null;
    return { tunnelId: match.id, credentialsFile };
  } catch {
    return null;
  }
}

async function resolveTunnelPlan(forceQuick = false) {
  const { domain, urlPath, tunnelName, tunnelMode, tunnelToken, extraRoutes, hasExplicitTunnelName } = await getCloudflareSettings();
  if (forceQuick) {
    return { mode: 'quick', domain, urlPath, tunnelName, extraRoutes };
  }
  const makeNamed = local => ({
    mode: 'named',
    domain,
    urlPath,
    tunnelName,
    tunnelId: local.tunnelId,
    credentialsFile: local.credentialsFile,
    extraRoutes,
    url: `https://${domain}${urlPath}`,
  });
  const makeToken = () => ({
    mode: 'token',
    domain,
    urlPath,
    tunnelName,
    token: tunnelToken,
    extraRoutes,
    url: `https://${domain}${urlPath}`,
  });

  if (tunnelMode === 'token' && tunnelToken) return makeToken();
  if (tunnelMode === 'named') {
    const local = findLocalNamedTunnel(tunnelName);
    if (local) return makeNamed(local);
  }
  // Auto mode: prefer explicit local named tunnel (for shared domain e.g. wedding on goosehat.com), else token, else local named, else quick.
  if (hasExplicitTunnelName) {
    const local = findLocalNamedTunnel(tunnelName);
    if (local) return makeNamed(local);
  }
  if (tunnelToken) return makeToken();
  const local = findLocalNamedTunnel(tunnelName);
  if (local) return makeNamed(local);
  return { mode: 'quick', domain, urlPath, tunnelName, extraRoutes, missingSetup: true };
}

async function readTunnelMeta() {
  try {
    return JSON.parse(await readFile(metaPath, 'utf8'));
  } catch {
    return null;
  }
}

function request(name, command = 'status') {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(endpoint(name));
    socket.setTimeout(command === 'stop' ? 10000 : 2000, () => socket.destroy(new Error('Service response timed out')));
    socket.on('connect', () => socket.write(command));
    socket.once('data', data => { resolve(data.toString()); socket.end(); });
    socket.on('error', reject);
  });
}

async function status(name) {
  try { return await request(name); } catch (error) {
    if (['ENOENT', 'ECONNREFUSED'].includes(error.code)) return null;
    throw error;
  }
}

async function probeLocalHealth(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function stopService(name) {
  if (!(await status(name))) {
    console.log(`${name}: already stopped`);
    return false;
  }
  try {
    console.log(`${name}: ${await request(name, 'stop')}`);
  } catch {
    console.log(`${name}: stopped`);
  }
  if (name === 'tunnel') {
    await unlink(metaPath).catch(() => {});
  }
  return true;
}

function detectConflictingTunnels(tunnelId, urlPath, ownConfigPath) {
  if (!tunnelId || !urlPath) return [];
  const conflicts = [];
  try {
    let lines = [];
    if (process.platform === 'win32') {
      const out = execFileSync('powershell', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process -Filter \"Name='cloudflared.exe'\" | Select-Object -ExpandProperty CommandLine"], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 4000,
        windowsHide: true,
      });
      lines = out.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    } else {
      const out = execFileSync('ps', ['-eo', 'args='], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 4000 });
      lines = out.split(/\r?\n/).filter(l => /\bcloudflared\b/.test(l));
    }
    const ownNorm = path.resolve(ownConfigPath).toLowerCase();
    for (const cmd of lines) {
      const m = cmd.match(/--config\s+(?:"([^"]+)"|'([^']+)'|(\S+))/i);
      const cfg = m?.[1] || m?.[2] || m?.[3];
      if (!cfg) continue;
      if (path.resolve(cfg).toLowerCase() === ownNorm) continue;
      if (!existsSync(cfg)) continue;
      const content = readFileSync(cfg, 'utf8');
      if (content.includes(tunnelId) && !content.includes(urlPath)) {
        conflicts.push(cfg);
      }
    }
  } catch {
    // Best-effort check only
  }
  return conflicts;
}

async function printStatus(defaultPort) {
  const { urlPath } = await getCloudflareSettings();
  const app = await status('app');
  const tunnel = await status('tunnel');
  const meta = tunnel ? await readTunnelMeta() : null;
  const activePort = Number(app || defaultPort);
  const health = await probeLocalHealth(activePort);

  if (app) {
    console.log(`app:      running on http://127.0.0.1:${app}${urlPath}/`);
  } else if (health?.service === 'everafter') {
    console.log(`app:      running externally (Docker/foreground) on http://127.0.0.1:${activePort}${urlPath}/`);
  } else {
    console.log('app:      stopped');
  }

  if (!tunnel) {
    console.log('tunnel:   stopped');
  } else if (meta?.url) {
    const extra = meta.extraRoutes?.length ? ` (+${meta.extraRoutes.map(r => r.path).join(', ')})` : '';
    console.log(`tunnel:   running (${meta.mode}) -> ${meta.url}${extra} (port ${tunnel})`);
  } else {
    console.log(`tunnel:   running (proxying port ${tunnel})`);
  }

  if (health?.security) {
    const sec = health.security;
    console.log(`security: ${sec.enabled ? `ON (auto-shutdown: ${sec.autoShutdown ? 'ON' : 'OFF'}, strikes: ${sec.strikes}/${sec.maxStrikes}, banned IPs: ${sec.bannedIps}, lockedDown: ${sec.lockedDown})` : 'OFF'}`);
  }

  if (meta?.mode === 'named' && meta?.tunnelId) {
    const conflicts = detectConflictingTunnels(meta.tunnelId, meta.urlPath || urlPath, path.join(runtime, 'cloudflared.yml'));
    if (conflicts.length) {
      console.log(`\n⚠️  WARNING: พบ cloudflared อีกตัวกำลังใช้ Tunnel เดียวกันแต่ไม่มีเส้นทาง ${meta.urlPath || urlPath}:`);
      for (const cfg of conflicts) console.log(`   - ${cfg}`);
      console.log('   จะทำให้หน้าเว็บค้างหรือสุ่มขึ้น 404 (และ Cloudflare จะ cache 404 ไว้ 3 นาที) — ให้สั่ง make tunnel-stop ที่โปรเจกต์นั้นก่อนครับ');
    }
  }
}

async function start(name, port, mode = 'auto') {
  const { urlPath } = await getCloudflareSettings();
  const current = await status(name);
  if (current) {
    if (Number(current) !== port) throw new Error(`${name} already uses port ${current}; run make stop first`);
    if (name === 'tunnel') {
      const meta = await readTunnelMeta();
      const desiredPlan = await resolveTunnelPlan(mode === 'quick');
      if (meta && (meta.mode !== desiredPlan.mode || meta.urlPath !== desiredPlan.urlPath || JSON.stringify(meta.extraRoutes || []) !== JSON.stringify(desiredPlan.extraRoutes || []))) {
        await stopService('tunnel');
      } else {
        console.log(`${name} already running on port ${port}`);
        return { started: false, external: false };
      }
    } else {
      console.log(`${name} already running on port ${port}`);
      return { started: false, external: false };
    }
  }

  if (name === 'app') {
    const existing = await probeLocalHealth(port);
    if (existing?.service === 'everafter') {
      console.log(`app already running externally on http://127.0.0.1:${port}${urlPath}/ (reusing it to keep SQLite safe)`);
      return { started: false, external: true };
    }
    if (existing) {
      throw new Error(`Port ${port} is already used by another service. Stop it or pick another PORT.`);
    }
  }

  await mkdir(runtime, { recursive: true });
  if (process.platform !== 'win32') await unlink(endpoint(name)).catch(() => {});
  const logPath = path.join(runtime, `${name}.log`);
  const log = await open(logPath, 'w');
  const child = spawn(process.execPath, [script, 'worker', String(port), name, mode], {
    cwd: root, detached: true, windowsHide: true, stdio: ['ignore', log.fd, log.fd],
  });
  let launchError;
  child.on('error', error => { launchError = error; });
  child.unref();
  await log.close();
  for (let attempt = 0; attempt < 150; attempt++) {
    if (launchError) throw launchError;
    if (await status(name)) {
      console.log(`${name} started: ${name === 'app' ? `http://127.0.0.1:${port}${urlPath}/` : logPath}`);
      return { started: true, external: false };
    }
    if (child.exitCode !== null) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const detail = await readFile(logPath, 'utf8').catch(() => '');
  throw new Error(`Could not start ${name}. See ${logPath}\n${detail}`);
}

async function worker(port, service, modeArg) {
  let close;
  if (service === 'app') {
    const { urlPath } = await getCloudflareSettings();
    const env = { ...process.env, PORT: String(port), HOST: process.env.HOST || '127.0.0.1', APP_BASE_PATH: urlPath };
    const child = spawn(process.execPath, [path.join(root, 'server.mjs')], {
      cwd: root, windowsHide: true, stdio: 'inherit', env,
    });
    await new Promise((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
    let stopping = false;
    child.once('exit', (code, signal) => {
      if (!stopping) {
        console.error(`server.mjs exited (code=${code}, signal=${signal})`);
        process.exit(code ?? 0);
      }
    });
    // Wait until /api/health responds before announcing IPC readiness
    let healthy = false;
    for (let attempt = 0; attempt < 100; attempt++) {
      if (child.exitCode !== null) throw new Error('server.mjs exited before becoming ready');
      if (await probeLocalHealth(port)) { healthy = true; break; }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    if (!healthy) {
      child.kill('SIGTERM');
      throw new Error(`server.mjs did not respond on http://127.0.0.1:${port}/api/health`);
    }
    close = () => new Promise(resolve => {
      stopping = true;
      if (child.exitCode !== null) return resolve();
      const force = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} resolve(); }, 5000);
      force.unref();
      child.once('exit', () => { clearTimeout(force); resolve(); });
      child.kill('SIGTERM');
    });
  } else {
    const plan = await resolveTunnelPlan(modeArg === 'quick');
    let args;
    let spawnEnv = process.env;

    if (plan.mode === 'token') {
      args = ['tunnel', '--no-autoupdate', 'run'];
      spawnEnv = { ...process.env, TUNNEL_TOKEN: plan.token };
    } else if (plan.mode === 'named') {
      const configPath = path.join(runtime, 'cloudflared.yml');
      const yaml = buildIngressYaml({
        tunnelId: plan.tunnelId,
        credentialsFile: plan.credentialsFile,
        domain: plan.domain,
        urlPath: plan.urlPath,
        port,
        extraRoutes: plan.extraRoutes,
      });
      await writeFile(configPath, yaml, 'utf8');
      args = ['tunnel', '--config', configPath, '--no-autoupdate', 'run'];
    } else {
      args = ['tunnel', '--url', `http://127.0.0.1:${port}`, '--no-autoupdate'];
    }

    await writeFile(
      metaPath,
      JSON.stringify({
        mode: plan.mode,
        tunnelId: plan.tunnelId || null,
        domain: plan.domain,
        urlPath: plan.urlPath,
        extraRoutes: plan.extraRoutes || [],
        url: plan.url || null,
        missingSetup: Boolean(plan.missingSetup),
        port,
      }),
      'utf8',
    );

    const child = spawn('cloudflared', args, {
      cwd: root, windowsHide: true, stdio: 'inherit', env: spawnEnv,
    });
    await new Promise((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
    let stopping = false;
    child.once('exit', (code, signal) => {
      if (!stopping) {
        console.error(`cloudflared exited unexpectedly (code=${code}, signal=${signal})`);
        process.exit(code ?? 1);
      }
    });
    close = () => new Promise(resolve => {
      stopping = true;
      if (child.exitCode !== null) return resolve();
      const force = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} resolve(); }, 4000);
      force.unref();
      child.once('exit', () => { clearTimeout(force); resolve(); });
      child.kill();
    });
  }

  const server = net.createServer(socket => {
    socket.once('data', async data => {
      if (data.toString() !== 'stop') { socket.end(String(port)); return; }
      server.close();
      await close();
      socket.end('stopped');
    });
    socket.on('error', () => {});
  });
  server.on('error', async error => { console.error(error); await close(); process.exit(1); });
  server.listen(endpoint(service));
}

const runDirectly = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (runDirectly) {
  const [action, portArg, service = 'app', modeArg = 'auto'] = process.argv.slice(2);
  const env = await loadEnv();
  const port = Number(portArg || process.env.PORT || env.PORT || 3001);
  try {
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be between 1 and 65535');
    if (action === 'worker') {
      await worker(port, service, modeArg);
    } else if (action === 'start') {
      const silent = process.argv.includes('--silent');
      const res = await start('app', port);
      const { urlPath } = await getCloudflareSettings();
      if (!silent && res.started) {
        const shareInfo = readCoupleShareInfo(env);
        await sendLineNotify(buildStartNotification({
          url: `http://127.0.0.1:${port}${urlPath}`,
          ...shareInfo,
          isLocal: true,
        }));
      }
    } else if (action === 'tunnel' || action === 'quick') {
      const mode = action === 'quick' ? 'quick' : 'auto';
      await start('app', port);
      await start('tunnel', port, mode);
      const logPath = path.join(runtime, 'tunnel.log');
      const meta = await readTunnelMeta();
      const urlPath = meta?.urlPath ?? '';
      let url = meta?.url || null;
      let registered = false;

      for (let attempt = 0; attempt < 150; attempt++) {
        const log = await readFile(logPath, 'utf8').catch(() => '');
        if (!url) {
          const origin = log.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)?.[0] || null;
          if (origin) url = `${origin}${urlPath}`;
        }
        registered ||= log.includes('Registered tunnel connection');
        if (url && registered) break;
        if (!(await status('tunnel'))) throw new Error(`Tunnel exited. See ${logPath}\n${log}`);
        await new Promise(resolve => setTimeout(resolve, 200));
      }

      if (url && meta && !meta.url) {
        await writeFile(metaPath, JSON.stringify({ ...meta, url }), 'utf8').catch(() => {});
      }

      if (url) {
        const probeUrl = url.endsWith('/') ? url : `${url}/`;
        for (let attempt = 0; attempt < 25; attempt++) {
          try {
            const res = await fetch(probeUrl, { method: 'HEAD', signal: AbortSignal.timeout(3000) });
            if (res.ok) break;
          } catch {
            // DNS / edge propagation may take several seconds
          }
          await new Promise(resolve => setTimeout(resolve, 1000));
        }
      }

      const finalUrl = url || `Tunnel URL found in ${logPath}`;
      console.log(url ? `Public URL: ${url}` : `Tunnel is starting. Check ${logPath} for the public URL.`);
      if (meta?.mode === 'named' && isApexDomain(meta.domain)) {
        console.log(`Alias URL:  https://www.${meta.domain}${urlPath}`);
      }
      if (meta?.extraRoutes?.length) {
        console.log(`Shared routes: ${meta.extraRoutes.map(r => `https://${meta.domain}${r.path} -> ${r.service}`).join(', ')}`);
      }
      if (meta?.mode === 'named' && meta?.tunnelId) {
        const conflicts = detectConflictingTunnels(meta.tunnelId, meta.urlPath || urlPath, path.join(runtime, 'cloudflared.yml'));
        if (conflicts.length) {
          console.log(`\n⚠️  WARNING: พบ cloudflared อีกตัวกำลังใช้ Tunnel เดียวกันแต่ไม่มีเส้นทาง ${meta.urlPath || urlPath}:`);
          for (const cfg of conflicts) console.log(`   - ${cfg}`);
          console.log('   กรุณาปิด Tunnel ตัวนั้น (make tunnel-stop ในโฟลเดอร์นั้น) เพื่อไม่ให้หน้าเว็บค้างหรือติด 404');
        }
      }
      if (meta?.missingSetup) {
        console.log(
          `\nℹ️  ยังไม่ได้ผูกโดเมน ${meta.domain} บนเครื่องนี้ (กำลังเปิดลิงก์ชั่วคราวให้แทน)\n` +
          `   รัน "make cf-setup" ครั้งเดียวเพื่อเชื่อม https://${meta.domain}${urlPath} ถาวร` +
          ` หรือใส่ CLOUDFLARE_TUNNEL_TOKEN ใน .env`,
        );
      }

      const shareInfo = readCoupleShareInfo(env);
      await sendLineNotify(buildStartNotification({
        url: finalUrl,
        ...shareInfo,
      }));
    } else if (action === 'stop') {
      const silent = process.argv.includes('--silent');
      const hadTunnel = Boolean(await status('tunnel'));
      const hadApp = Boolean(await status('app'));
      const prevMeta = hadTunnel ? await readTunnelMeta() : null;
      const { domain, urlPath } = await getCloudflareSettings();
      const stoppedUrl = prevMeta?.url || `https://${domain}${urlPath}`;

      await stopService('tunnel');
      await stopService('app');

      if (!silent && (hadTunnel || hadApp)) {
        await sendLineNotify(
          `🛑 ปิดระบบวางแผนงานแต่ง (OrganizeWedding) แล้ว\n🔗 ${stoppedUrl}\n\nเวลา: ${new Date().toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' })}`,
        );
      }
    } else if (action === 'stop-app') {
      await stopService('app');
    } else if (action === 'stop-tunnel') {
      const silent = process.argv.includes('--silent');
      const prevMeta = await readTunnelMeta();
      const stopped = await stopService('tunnel');
      if (!silent && stopped) {
        const { domain, urlPath } = await getCloudflareSettings();
        await sendLineNotify(
          `🛑 ปิด Cloudflare Tunnel ของ OrganizeWedding แล้ว\n🔗 ${prevMeta?.url || `https://${domain}${urlPath}`}\nเวลา: ${new Date().toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' })}`,
        );
      }
    } else if (action === 'status') {
      await printStatus(port);
    } else {
      throw new Error('Usage: node scripts/service/service-manager.mjs start|stop|stop-app|stop-tunnel|status|tunnel|quick [port]');
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
