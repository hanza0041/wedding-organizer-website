import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../server.mjs';
import {
  createSecurityGuard,
  detectSuspiciousPayload,
  detectSuspiciousUrl,
  loadSecurityConfig,
} from '../lib/core/security-guard.mjs';
import { isNotifyEnabled, resolveLineTargets, sendLineNotify } from '../scripts/service/line-notify.mjs';
import { buildIngressYaml, buildStartNotification, parseExtraRoutes } from '../scripts/service/service-manager.mjs';

async function startGuardedServer(securityOptions, extra = {}) {
  const app = createApp({
    dbPath: ':memory:',
    basePath: '/organizeWedding',
    scheduleNotifications: false,
    notificationOptions: { env: {} },
    calendarOptions: { env: {} },
    securityOptions: { incidentLogPath: null, ...securityOptions },
    ...extra,
  });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  const origin = `http://127.0.0.1:${app.address().port}`;
  return {
    app,
    origin,
    close: () => new Promise(resolve => { app.close(resolve); app.closeAllConnections(); }),
  };
}

test('loadSecurityConfig parses env overrides and rejects invalid numbers', () => {
  const cfg = loadSecurityConfig({
    SECURITY_GUARD_ENABLED: 'true',
    SECURITY_AUTO_SHUTDOWN: 'false',
    SECURITY_MAX_RPM_GLOBAL: '400',
    SECURITY_MAX_RPM_PER_IP: '90',
    SECURITY_ATTACK_STRIKES_TO_SHUTDOWN: '3',
    SECURITY_ALERT_COOLDOWN_SEC: 'invalid',
  });
  assert.equal(cfg.enabled, true);
  assert.equal(cfg.autoShutdown, false);
  assert.equal(cfg.maxRpmGlobal, 400);
  assert.equal(cfg.maxRpmPerIp, 90);
  assert.equal(cfg.attackStrikesToShutdown, 3);
  assert.equal(cfg.alertCooldownSec, 120);
});

test('detectSuspiciousUrl and detectSuspiciousPayload catch probes and allow normal Thai requests', () => {
  assert.equal(detectSuspiciousUrl('/organizeWedding/'), null);
  assert.equal(detectSuspiciousUrl('/organizeWedding/api/preview'), null);
  assert.equal(detectSuspiciousUrl('/organizeWedding/api/public/seats/abc?q=%E0%B8%AA%E0%B8%A1%E0%B8%8A%E0%B8%B2%E0%B8%A2'), null);

  assert.equal(detectSuspiciousUrl('/.env')?.kind, 'path-probe');
  assert.equal(detectSuspiciousUrl('/organizeWedding/../../etc/passwd')?.kind, 'path-probe');
  assert.equal(detectSuspiciousUrl('/wp-login.php')?.kind, 'path-probe');
  assert.equal(detectSuspiciousUrl('/data/wedding.sqlite')?.kind, 'path-probe');
  assert.equal(detectSuspiciousUrl('/organizeWedding/?x=<script>alert(1)</script>')?.kind, 'url-injection');
  assert.equal(detectSuspiciousUrl('/organizeWedding/?q=1%20UNION%20SELECT%20*')?.kind, 'url-injection');
  assert.equal(detectSuspiciousUrl('/%E0%A4%A')?.kind, 'malformed-url');
  assert.equal(detectSuspiciousUrl(`/${'a'.repeat(4200)}`)?.kind, 'oversized-url');

  assert.equal(detectSuspiciousPayload({ bride: 'มะลิ', groom: 'ต้น', notes: 'นัดคุยกับสถานที่ 14:00' }), null);
  assert.equal(detectSuspiciousPayload({ bride: '<script>alert(1)</script>' })?.kind, 'payload-injection');
  assert.equal(detectSuspiciousPayload({ note: '${jndi:ldap://evil.test/a}' })?.kind, 'payload-injection');
});

test('global DDoS flood locks down server, sends forced LINE alert, and invokes onShutdown', async () => {
  const alerts = [];
  const shutdowns = [];
  const srv = await startGuardedServer({
    config: { enabled: true, autoShutdown: true, maxRpmGlobal: 4, maxRpmPerIp: 20, attackStrikesToShutdown: 5 },
    notify: async (msg, opts) => { alerts.push({ msg, opts }); },
    onShutdown: info => { shutdowns.push(info); },
  });
  try {
    // 4 normal requests from different IPs succeed
    for (let i = 1; i <= 4; i++) {
      const r = await fetch(`${srv.origin}/organizeWedding/api/preview`, {
        headers: { 'CF-Connecting-IP': `198.51.100.${i}` },
      });
      assert.equal(r.status, 200);
    }
    // 5th request trips global DDoS threshold -> 503 lockdown + urgent alert + shutdown hook
    const blocked = await fetch(`${srv.origin}/organizeWedding/api/preview`, {
      headers: { 'CF-Connecting-IP': '198.51.100.5' },
    });
    assert.equal(blocked.status, 503);
    assert.equal(srv.app.securityGuard.isLockedDown(), true);

    // Subsequent requests (even /api/health) return 503 while locked down
    const after = await fetch(`${srv.origin}/api/health`);
    assert.equal(after.status, 503);

    // Wait briefly for async notify -> onShutdown chain
    await new Promise(r => setTimeout(r, 30));
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].opts?.force, true);
    assert.match(alerts[0].msg, /ปิดเซิร์ฟเวอร์อัตโนมัติ/);
    assert.match(alerts[0].msg, /DDoS/);
    assert.equal(shutdowns.length, 1);
  } finally {
    await srv.close();
  }
});

test('scanner probes ban offending IP, alert once within cooldown, and auto-shutdown at strike threshold', async () => {
  const alerts = [];
  const shutdowns = [];
  const srv = await startGuardedServer({
    config: {
      enabled: true,
      autoShutdown: true,
      maxRpmGlobal: 200,
      maxRpmPerIp: 100,
      attackStrikesToShutdown: 3,
      alertCooldownSec: 120,
      ipBanSec: 600,
    },
    notify: async (msg, opts) => { alerts.push({ msg, opts }); },
    onShutdown: info => { shutdowns.push(info); },
  });
  try {
    // Strike 1: scanner hits /.env -> 403 + IP banned + warning alert
    const r1 = await fetch(`${srv.origin}/.env`, { headers: { 'CF-Connecting-IP': '203.0.113.42' } });
    assert.equal(r1.status, 403);
    assert.equal(srv.app.securityGuard.getStrikeCount(), 1);

    // Strike 2: same banned IP tries normal URL -> still blocked 403 + strike 2
    const r2 = await fetch(`${srv.origin}/organizeWedding/api/preview`, { headers: { 'CF-Connecting-IP': '203.0.113.42' } });
    assert.equal(r2.status, 403);
    assert.equal(srv.app.securityGuard.getStrikeCount(), 2);

    // Different normal user can still use the app before strike threshold is reached
    const okUser = await fetch(`${srv.origin}/organizeWedding/api/preview`, { headers: { 'CF-Connecting-IP': '203.0.113.99' } });
    assert.equal(okUser.status, 200);

    // Strike 3: another exploit probe hits threshold -> 503 + shutdown + emergency alert
    const r3 = await fetch(`${srv.origin}/organizeWedding/wp-admin/install.php`, { headers: { 'CF-Connecting-IP': '203.0.113.77' } });
    assert.equal(r3.status, 503);
    assert.equal(srv.app.securityGuard.isLockedDown(), true);

    await new Promise(r => setTimeout(r, 30));
    assert.equal(shutdowns.length, 1);
    assert.ok(alerts.some(a => a.msg.includes('ปิดเซิร์ฟเวอร์อัตโนมัติ')));
  } finally {
    await srv.close();
  }
});

test('per-IP flood triggers 429 first and immediate auto-shutdown at 2x threshold', async () => {
  const shutdowns = [];
  const srv = await startGuardedServer({
    config: { enabled: true, autoShutdown: true, maxRpmGlobal: 500, maxRpmPerIp: 3, attackStrikesToShutdown: 10 },
    notify: async () => {},
    onShutdown: info => { shutdowns.push(info); },
  });
  try {
    const ip = '198.51.100.88';
    for (let i = 0; i < 3; i++) {
      assert.equal((await fetch(`${srv.origin}/organizeWedding/api/preview`, { headers: { 'CF-Connecting-IP': ip } })).status, 200);
    }
    // 4th and 5th hit 429 (flood)
    assert.equal((await fetch(`${srv.origin}/organizeWedding/api/preview`, { headers: { 'CF-Connecting-IP': ip } })).status, 429);
    assert.equal((await fetch(`${srv.origin}/organizeWedding/api/preview`, { headers: { 'CF-Connecting-IP': ip } })).status, 429);
    // 6th hits 2x maxRpmPerIp -> immediate 503 lockdown + shutdown
    assert.equal((await fetch(`${srv.origin}/organizeWedding/api/preview`, { headers: { 'CF-Connecting-IP': ip } })).status, 503);
    await new Promise(r => setTimeout(r, 30));
    assert.equal(shutdowns.length, 1);
  } finally {
    await srv.close();
  }
});

test('brute-force invite guesses and XSS payloads record strikes and ban attacker', async () => {
  const srv = await startGuardedServer({
    config: { enabled: true, autoShutdown: false, maxRpmGlobal: 500, maxRpmPerIp: 100, authFailLimitPerIp: 3, attackStrikesToShutdown: 5 },
    notify: async () => {},
    onShutdown: () => {},
  });
  try {
    const attacker = '203.0.113.55';
    for (let i = 0; i < 3; i++) {
      const r = await fetch(`${srv.origin}/organizeWedding/api/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': attacker },
        body: JSON.stringify({ invite: `bad-token-${i}`, role: 'groom' }),
      });
      assert.equal(r.status, 404);
    }
    assert.equal(srv.app.securityGuard.getStrikeCount(), 1);
    // Attacker IP is now banned on next request
    const banned = await fetch(`${srv.origin}/organizeWedding/api/preview`, { headers: { 'CF-Connecting-IP': attacker } });
    assert.equal(banned.status, 403);

    // Payload injection on /api/start records another strike
    const inj = await fetch(`${srv.origin}/organizeWedding/api/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.56' },
      body: JSON.stringify({ bride: '<script>alert(1)</script>', groom: 'ต้น', weddingDate: '2027-02-13' }),
    });
    assert.equal(inj.status, 400);
    assert.ok(srv.app.securityGuard.getStrikeCount() >= 3);
  } finally {
    await srv.close();
  }
});

test('sendLineNotify respects LINE_NOTIFY_ENABLED, allows forced security alerts, and resolves DB targets', async () => {
  assert.equal(isNotifyEnabled({ LINE_NOTIFY_ENABLED: 'false' }), false);
  assert.equal(isNotifyEnabled({ LINE_NOTIFY_ENABLED: 'true' }), true);

  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return { ok: true, status: 200, text: async () => '' };
  };

  // Skipped when disabled and not forced
  const skipped = await sendLineNotify('hello', {
    env: { LINE_NOTIFY_ENABLED: 'false', LINE_CHANNEL_ACCESS_TOKEN: 'tok', LINE_TO: 'C123' },
    fetchImpl: fakeFetch,
    log: () => {},
  });
  assert.equal(skipped, false);
  assert.equal(calls.length, 0);

  // Sent when forced (emergency security alert) even if disabled
  const forced = await sendLineNotify('🚨 DDoS', {
    force: true,
    env: { LINE_NOTIFY_ENABLED: 'false', LINE_CHANNEL_ACCESS_TOKEN: 'tok', LINE_TO: 'C123' },
    fetchImpl: fakeFetch,
    log: () => {},
  });
  assert.equal(forced, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.line.me/v2/bot/message/push');
  assert.equal(calls[0].body.to, 'C123');

  // Resolves targets from SQLite when LINE_TO is unset
  const dir = mkdtempSync(join(tmpdir(), 'everafter-notify-'));
  const dbFile = join(dir, 'wedding.sqlite');
  try {
    const db = new DatabaseSync(dbFile);
    try {
      db.exec("CREATE TABLE notification_settings(room TEXT PRIMARY KEY, target TEXT); INSERT INTO notification_settings VALUES('r1', 'C999');");
    } finally {
      db.close();
    }
    assert.deepEqual(resolveLineTargets({ LINE_TO: '' }, dbFile), ['C999']);
  } finally {
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
  }
});

test('parseExtraRoutes and buildIngressYaml configure multi-path routing on shared goosehat.com domain', () => {
  const extras = parseExtraRoutes('/invite_wedding=http://127.0.0.1:5173, invalid-entry');
  assert.deepEqual(extras, [{ path: '/invite_wedding', service: 'http://127.0.0.1:5173' }]);

  const yaml = buildIngressYaml({
    tunnelId: '18d77c90-4719-402c-8224-e5d1b80deda8',
    credentialsFile: 'C:\\Users\\Goose\\.cloudflared\\18d77c90.json',
    domain: 'goosehat.com',
    urlPath: '/organizeWedding',
    port: 3001,
    extraRoutes: extras,
  });
  assert.match(yaml, /path: \^\/organizeWedding\(\/\.\*\)\?\$/);
  assert.match(yaml, /service: http:\/\/127\.0\.0\.1:3001/);
  assert.match(yaml, /path: \^\/invite_wedding\(\/\.\*\)\?\$/);
  assert.match(yaml, /service: http:\/\/127\.0\.0\.1:5173/);
  assert.match(yaml, /hostname: www\.goosehat\.com/);
  assert.match(yaml, /service: http_status:404/);
});

test('buildStartNotification includes couple join and event paths and omits security system banner', () => {
  const text = buildStartNotification({
    url: 'https://goosehat.com/organizeWedding/',
    sharePath: '/#join=inv-jubby-harn',
    eventToken: 'ev-123',
    coupleLabel: 'Jubby & Harn',
    now: new Date('2026-12-27T18:00:00Z'),
  });
  assert.match(text, /แผนงาน: https:\/\/goosehat\.com\/organizeWedding\n/);
  assert.match(text, /เข้าแผนเจ้าบ่าว-เจ้าสาว \(Jubby & Harn\): https:\/\/goosehat\.com\/organizeWedding\/#join=inv-jubby-harn/);
  assert.match(text, /หน้าเชิญแขก: https:\/\/goosehat\.com\/organizeWedding\/#event=ev-123/);
  assert.doesNotMatch(text, /ระบบป้องกัน|DDoS/);
});
