#!/usr/bin/env node

import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..', '..');
const envPath = path.join(root, '.env');

/** Read KEY=VALUE pairs from .env (missing file is fine). */
export async function loadEnv(file = envPath) {
  try {
    const content = await readFile(file, 'utf8');
    const env = {};
    for (const raw of content.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq === -1) continue;
      const key = line.slice(0, eq).trim();
      const value = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
      env[key] = value;
    }
    return env;
  } catch {
    return {};
  }
}

/** Update or append a single KEY=VALUE line in .env without touching other keys. */
export async function setEnvKey(key, value, file = envPath) {
  let content = '';
  try {
    content = await readFile(file, 'utf8');
  } catch {
    content = '';
  }
  const line = `${key}=${value}`;
  const pattern = new RegExp(`^\\s*${key}\\s*=.*$`, 'm');
  const next = pattern.test(content)
    ? content.replace(pattern, line)
    : `${content}${content && !content.endsWith('\n') ? '\n' : ''}${line}\n`;
  await writeFile(file, next, 'utf8');
}

export function isNotifyEnabled(env = {}) {
  const raw = String(env.LINE_NOTIFY_ENABLED ?? process.env.LINE_NOTIFY_ENABLED ?? 'true').trim().toLowerCase();
  return !['0', 'false', 'off', 'no', 'disabled'].includes(raw);
}

/**
 * Resolve LINE push targets:
 * 1. Explicit LINE_TO or LINE_USER_ID in env
 * 2. Connected room targets stored in wedding.sqlite (read-only)
 * 3. Empty array => fallback to OA broadcast
 */
export function resolveLineTargets(env = {}, dbFile = null) {
  const explicit = String(env.LINE_TO ?? process.env.LINE_TO ?? env.LINE_USER_ID ?? process.env.LINE_USER_ID ?? '').trim();
  if (explicit) {
    return explicit.split(',').map(v => v.trim()).filter(Boolean);
  }
  const dbPath = dbFile || process.env.DB_PATH || env.DB_PATH || path.resolve(root, process.env.DATA_DIR || env.DATA_DIR || 'data', 'wedding.sqlite');
  if (!dbPath || dbPath === ':memory:' || !existsSync(dbPath)) return [];
  try {
    const db = new DatabaseSync(dbPath);
    try {
      db.exec('PRAGMA busy_timeout=3000; PRAGMA query_only=ON;');
      const rows = db.prepare("SELECT DISTINCT target FROM notification_settings WHERE target IS NOT NULL AND trim(target) != ''").all();
      return rows.map(r => String(r.target).trim()).filter(Boolean);
    } finally {
      db.close();
    }
  } catch {
    return [];
  }
}

/**
 * Send a LINE message via LINE Messaging API.
 * - Uses push API when LINE_TO / LINE_USER_ID or paired DB rooms exist, otherwise broadcast API.
 * - Respects LINE_NOTIFY_ENABLED unless { force: true } (used for urgent security alerts).
 * Returns true when at least one message succeeded, false otherwise.
 */
export async function sendLineNotify(message, { force = false, env: envOverride = null, dbPath = null, fetchImpl = fetch, log = console.log } = {}) {
  const env = envOverride ?? await loadEnv();
  if (!force && !isNotifyEnabled(env)) {
    log('🔕 LINE notification ปิดอยู่ (รัน "make notify-start" เพื่อเปิดใช้งาน)');
    return false;
  }

  const token = (envOverride ? env.LINE_CHANNEL_ACCESS_TOKEN : (process.env.LINE_CHANNEL_ACCESS_TOKEN || env.LINE_CHANNEL_ACCESS_TOKEN) || '').trim();
  if (!token || token === 'your_line_channel_access_token_here') {
    log('⚠️  LINE_CHANNEL_ACCESS_TOKEN not set (add it to .env), skipping notification');
    return false;
  }

  const targets = resolveLineTargets(env, dbPath);
  const text = String(message).slice(0, 5000);

  if (!targets.length) {
    try {
      const res = await fetchImpl('https://api.line.me/v2/bot/message/broadcast', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ messages: [{ type: 'text', text }] }),
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        log('✅ LINE notification sent (broadcast)');
        return true;
      }
      const detail = await res.text().catch(() => '');
      log(`❌ LINE notification failed: HTTP ${res.status}${detail ? ` — ${detail}` : ''}`);
      return false;
    } catch (error) {
      log(`❌ LINE notification error: ${error.message}`);
      return false;
    }
  }

  let sent = 0;
  const failures = [];
  for (const to of targets) {
    try {
      const res = await fetchImpl('https://api.line.me/v2/bot/message/push', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ to, messages: [{ type: 'text', text }] }),
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        sent++;
      } else {
        const detail = await res.text().catch(() => '');
        failures.push(`HTTP ${res.status}${detail ? ` — ${detail}` : ''}`);
      }
    } catch (error) {
      failures.push(error.message);
    }
  }
  if (sent > 0) {
    log(`✅ LINE notification sent (push ${sent}/${targets.length})`);
    return true;
  }
  log(`❌ LINE notification failed: ${failures.join('; ')}`);
  return false;
}

async function printNotifyStatus() {
  const env = await loadEnv();
  const enabled = isNotifyEnabled(env);
  const token = (process.env.LINE_CHANNEL_ACCESS_TOKEN || env.LINE_CHANNEL_ACCESS_TOKEN || '').trim();
  const targets = resolveLineTargets(env);
  const to = targets[0] || '';

  console.log(`LINE notification: ${enabled ? 'ON (เปิดใช้งาน)' : 'OFF (ปิดชั่วคราว — แจ้งเตือนฉุกเฉินด้านความปลอดภัยยังทำงาน)'}`);

  if (!token || token === 'your_line_channel_access_token_here') {
    console.log(`Delivery mode:     ${targets.length ? `push (${targets.length} เป้าหมาย)` : 'broadcast (ผู้ติดตาม OA ทั้งหมด)'}`);
    console.log('Bot connection:    missing LINE_CHANNEL_ACCESS_TOKEN in .env');
    return;
  }

  let groupName = '';
  if (to.startsWith('C')) {
    try {
      const g = await fetch(`https://api.line.me/v2/bot/group/${encodeURIComponent(to)}/summary`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(5000),
      });
      if (g.ok) {
        const info = await g.json();
        groupName = info.groupName || '';
      }
    } catch {
      // ignore group summary lookup failure
    }
  }

  console.log(
    `Delivery mode:     ${
      targets.length
        ? groupName
          ? `push -> ห้อง "${groupName}" (${to.slice(0, 6)}...${targets.length > 1 ? ` +อีก ${targets.length - 1}` : ''})`
          : `push (${to.slice(0, 6)}...${targets.length > 1 ? ` +อีก ${targets.length - 1}` : ''})`
        : 'broadcast (ผู้ติดตาม OA ทั้งหมด)'
    }`,
  );

  try {
    const res = await fetch('https://api.line.me/v2/bot/info', {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) {
      const info = await res.json();
      console.log(`Bot connection:    OK — ${info.displayName} (${info.basicId})`);
    } else {
      console.log(`Bot connection:    ERROR (HTTP ${res.status})`);
    }
  } catch (error) {
    console.log(`Bot connection:    ERROR (${error.message})`);
  }
}

const runDirectly = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (runDirectly) {
  const args = process.argv.slice(2);
  const cmd = (args[0] || '').toLowerCase();

  if (cmd === 'start' || cmd === 'on') {
    await setEnvKey('LINE_NOTIFY_ENABLED', 'true');
    console.log('🔔 เปิดใช้งาน LINE notification แล้ว (จะแจ้งเตือนตอน make start และ make stop)');
  } else if (cmd === 'stop' || cmd === 'off') {
    await setEnvKey('LINE_NOTIFY_ENABLED', 'false');
    console.log('🔕 ปิดใช้งาน LINE notification แล้ว (รัน "make notify-start" เมื่อต้องการเปิดอีกครั้ง; การแจ้งเตือนความปลอดภัยฉุกเฉินยังทำงาน)');
  } else if (cmd === 'status') {
    await printNotifyStatus();
  } else {
    if (cmd === 'send') args.shift();
    const message = args.join(' ').trim();
    if (!message) {
      console.error('Usage: node scripts/service/line-notify.mjs start|stop|status|"message"');
      process.exit(1);
    }
    const ok = await sendLineNotify(message, { force: true });
    process.exit(ok ? 0 : 1);
  }
}
