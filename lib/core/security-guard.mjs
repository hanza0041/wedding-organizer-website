import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clientIp } from './http.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export const DEFAULT_SECURITY_CONFIG = Object.freeze({
  enabled: true,
  autoShutdown: true,
  maxRpmGlobal: 600,
  maxRpmPerIp: 180,
  maxConcurrent: 60,
  attackStrikesToShutdown: 5,
  strikeWindowSec: 300,
  alertCooldownSec: 120,
  authFailLimitPerIp: 15,
  ipBanSec: 600,
});

function parseBool(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on', 'enabled'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off', 'disabled'].includes(normalized)) return false;
  return fallback;
}

function parsePositiveInt(value, fallback, min = 1, max = 100_000) {
  if (value === undefined || value === null || value === '') return fallback;
  const num = Number(value);
  if (!Number.isInteger(num) || num < min || num > max) return fallback;
  return num;
}

export function loadSecurityConfig(env = process.env) {
  const get = key => env[key];
  return {
    enabled: parseBool(get('SECURITY_GUARD_ENABLED'), DEFAULT_SECURITY_CONFIG.enabled),
    autoShutdown: parseBool(get('SECURITY_AUTO_SHUTDOWN'), DEFAULT_SECURITY_CONFIG.autoShutdown),
    maxRpmGlobal: parsePositiveInt(get('SECURITY_MAX_RPM_GLOBAL'), DEFAULT_SECURITY_CONFIG.maxRpmGlobal, 20),
    maxRpmPerIp: parsePositiveInt(get('SECURITY_MAX_RPM_PER_IP'), DEFAULT_SECURITY_CONFIG.maxRpmPerIp, 10),
    maxConcurrent: parsePositiveInt(get('SECURITY_MAX_CONCURRENT'), DEFAULT_SECURITY_CONFIG.maxConcurrent, 5, 2000),
    attackStrikesToShutdown: parsePositiveInt(
      get('SECURITY_ATTACK_STRIKES_TO_SHUTDOWN'),
      DEFAULT_SECURITY_CONFIG.attackStrikesToShutdown,
      1,
      100,
    ),
    strikeWindowSec: parsePositiveInt(get('SECURITY_STRIKE_WINDOW_SEC'), DEFAULT_SECURITY_CONFIG.strikeWindowSec, 30, 3600),
    alertCooldownSec: parsePositiveInt(get('SECURITY_ALERT_COOLDOWN_SEC'), DEFAULT_SECURITY_CONFIG.alertCooldownSec, 5, 3600),
    authFailLimitPerIp: parsePositiveInt(get('SECURITY_AUTH_FAIL_LIMIT'), DEFAULT_SECURITY_CONFIG.authFailLimitPerIp, 3, 200),
    ipBanSec: parsePositiveInt(get('SECURITY_IP_BAN_SEC'), DEFAULT_SECURITY_CONFIG.ipBanSec, 30, 86400),
  };
}

const SUSPICIOUS_PATH_RE =
  /(?:^|\/)\.\.(?:\/|$)|%2e%2e|%00|\0|\/(?:\.env|\.git|\.data|\.run|\.cloudflared|backups|exports|\.htaccess|wp-admin|wp-login|wp-includes|wp-content|phpmyadmin|pma|xmlrpc\.php|cgi-bin|etc\/passwd|proc\/self|actuator|boaform|vendor\/phpunit|server-status|aws\/credentials)|\.(?:php|asp|aspx|jsp|cgi|sql|sqlite|sqlite3|db|bak|old|ini|sh|env)$/i;

const SUSPICIOUS_INJECTION_RE =
  /(?:<\s*script\b|javascript:|on(?:error|load|click|mouseover)\s*=|\$\{jndi:|union\s+(?:all\s+)?select\b|information_schema|(?:sleep|benchmark)\s*\(\s*\d|\b(?:or|and)\s+['"]?\d+['"]?\s*=\s*['"]?\d|;\s*(?:cat|curl|wget|bash|sh|powershell|cmd)\b)/i;

export function detectSuspiciousUrl(rawUrl) {
  const url = String(rawUrl || '');
  if (url.length > 4096) {
    return { kind: 'oversized-url', label: 'URL ยาวผิดปกติ (อาจเป็นการโจมตี Buffer/Flood)', detail: `${url.length} chars` };
  }
  let decoded = url;
  try {
    decoded = decodeURIComponent(url);
  } catch {
    return { kind: 'malformed-url', label: 'URL เข้ารหัสผิดปกติ (Malformed Encoding)', detail: url.slice(0, 120) };
  }
  const normalized = decoded.replaceAll('\\', '/');
  if (SUSPICIOUS_PATH_RE.test(normalized)) {
    return { kind: 'path-probe', label: 'พยายามสแกนไฟล์ลับหรือช่องโหว่ระบบ', detail: normalized.slice(0, 120) };
  }
  if (SUSPICIOUS_INJECTION_RE.test(normalized)) {
    return { kind: 'url-injection', label: 'พยายามยิงโค้ดโจมตีผ่าน URL (XSS/SQLi)', detail: normalized.slice(0, 120) };
  }
  return null;
}

export function detectSuspiciousPayload(payload, fields = ['name', 'note', 'notes', 'email', 'bride', 'groom', 'title', 'body']) {
  if (!payload || typeof payload !== 'object') return null;
  for (const field of fields) {
    const val = payload[field];
    if (typeof val === 'string' && SUSPICIOUS_INJECTION_RE.test(val)) {
      return {
        kind: 'payload-injection',
        label: 'พยายามยิงโค้ดโจมตีผ่านแบบฟอร์ม (XSS/SQLi)',
        detail: `${field}: ${val.slice(0, 80)}`,
      };
    }
  }
  return null;
}

function logIncident(logFile, entry) {
  if (!logFile) return;
  try {
    mkdirSync(dirname(logFile), { recursive: true });
    appendFileSync(logFile, `${JSON.stringify(entry)}\n`, 'utf8');
  } catch {
    // Ignore read-only filesystem errors (e.g. hardened Docker container)
  }
}

export function defaultEmergencyShutdown({ server = null } = {}) {
  try {
    const child = spawn(process.execPath, [join(root, 'scripts', 'service', 'service-manager.mjs'), 'stop', '--silent'], {
      cwd: root,
      detached: true,
      windowsHide: true,
      stdio: 'ignore',
    });
    child.unref();
  } catch {
    // Fallback to direct server shutdown below
  }
  if (server && typeof server.close === 'function') {
    try {
      server.closeIdleConnections?.();
      server.close(() => process.exit(0));
    } catch {
      // ignore close error
    }
  }
  const timer = setTimeout(() => {
    try { server?.closeAllConnections?.(); } catch {}
    process.exit(0);
  }, 3000);
  timer.unref();
}

export function createSecurityGuard({
  config = DEFAULT_SECURITY_CONFIG,
  notify = null,
  onShutdown = defaultEmergencyShutdown,
  now = () => Date.now(),
  incidentLogPath = join(root, '.run', 'security-incidents.jsonl'),
  serviceName = 'OrganizeWedding (ever after.)',
} = {}) {
  const cfg = { ...DEFAULT_SECURITY_CONFIG, ...config };
  let globalWindowStart = now();
  let globalCount = 0;
  let activeRequests = 0;
  const ipBuckets = new Map();
  const authFailBuckets = new Map();
  const bannedIps = new Map();
  const strikes = [];
  const lastAlertByKey = new Map();
  let lockedDown = false;
  let shutdownReason = null;

  function sendJson(res, status, message) {
    if (res.writableEnded || res.destroyed) return;
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(JSON.stringify({ error: message }));
  }

  function formatTime(ms) {
    return new Date(ms).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' });
  }

  function sendWarning(key, text, timestamp) {
    if (!notify) return;
    const last = lastAlertByKey.get(key) || 0;
    if (timestamp - last < cfg.alertCooldownSec * 1000) return;
    lastAlertByKey.set(key, timestamp);
    Promise.resolve(notify(text, { force: true })).catch(() => {});
  }

  function triggerShutdown({ label, ip, detail, timestamp }) {
    if (lockedDown) return;
    lockedDown = true;
    shutdownReason = { label, ip, detail, at: new Date(timestamp).toISOString() };
    logIncident(incidentLogPath, { level: 'shutdown', ...shutdownReason });

    const alertText = [
      `🚨 แจ้งเตือนความปลอดภัย [${serviceName}] — ปิดเซิร์ฟเวอร์อัตโนมัติ!`,
      `สาเหตุ: ${label}`,
      `IP ต้นทาง: ${ip}`,
      detail ? `รายละเอียด: ${detail}` : null,
      `เวลา: ${formatTime(timestamp)}`,
      '',
      'ระบบได้บล็อกคำขอทั้งหมด บันทึกฐานข้อมูลอย่างปลอดภัย และสั่งปิด Tunnel + เซิร์ฟเวอร์แล้ว',
      'เมื่อตรวจสอบเรียบร้อย สามารถเปิดใหม่ด้วยคำสั่ง: make start',
    ]
      .filter(Boolean)
      .join('\n');

    const notifyTask = notify
      ? Promise.race([
          Promise.resolve(notify(alertText, { force: true })).catch(() => {}),
          new Promise(resolve => setTimeout(resolve, 4000)),
        ])
      : Promise.resolve();

    Promise.resolve(notifyTask).finally(() => {
      try {
        onShutdown({ reason: label, ip, detail });
      } catch {
        // ignore shutdown hook error
      }
    });
  }

  function recordStrike({ ip, kind, label, detail, timestamp, banIp = false }) {
    const cutoff = timestamp - cfg.strikeWindowSec * 1000;
    while (strikes.length && strikes[0].at < cutoff) strikes.shift();
    strikes.push({ at: timestamp, ip, kind, detail });
    logIncident(incidentLogPath, { level: 'strike', at: new Date(timestamp).toISOString(), ip, kind, label, detail, strikes: strikes.length });

    if (banIp && ip && ip !== 'unknown') {
      if (bannedIps.size > 2000) {
        for (const [key, until] of bannedIps) if (until <= timestamp) bannedIps.delete(key);
      }
      bannedIps.set(ip, timestamp + cfg.ipBanSec * 1000);
    }

    if (cfg.autoShutdown && strikes.length >= cfg.attackStrikesToShutdown) {
      triggerShutdown({
        label: `${label} (ครบเกณฑ์ ${strikes.length}/${cfg.attackStrikesToShutdown} ครั้ง)`,
        ip,
        detail,
        timestamp,
      });
      return true;
    }

    sendWarning(
      `${kind}:${ip}`,
      [
        `⚠️ แจ้งเตือนความปลอดภัย [${serviceName}]`,
        `ประเภท: ${label}`,
        `IP ต้นทาง: ${ip}`,
        detail ? `รายละเอียด: ${detail}` : null,
        `ระดับเฝ้าระวัง: ${strikes.length}/${cfg.attackStrikesToShutdown} ครั้ง (ครบเกณฑ์จะปิดเซิร์ฟเวอร์อัตโนมัติ)`,
        `เวลา: ${formatTime(timestamp)}`,
      ]
        .filter(Boolean)
        .join('\n'),
      timestamp,
    );
    return false;
  }

  function isLocalHealthCheck(req) {
    const remote = req?.socket?.remoteAddress || '';
    const isLoopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
    if (!isLoopback) return false;
    if (req.headers?.['cf-connecting-ip'] || req.headers?.['x-forwarded-for']) return false;
    const rawPath = String(req.url || '').split('?')[0];
    return rawPath === '/api/health' || rawPath.endsWith('/api/health');
  }

  function check(req, res) {
    if (lockedDown) {
      sendJson(res, 503, 'ระบบถูกปิดชั่วคราวเพื่อความปลอดภัย');
      return false;
    }
    if (!cfg.enabled) return true;
    if (isLocalHealthCheck(req)) return true;

    const timestamp = now();
    const ip = clientIp(req);

    // 0. Temporarily banned IP check (stops repeat attackers cheaply without touching SQLite)
    const banUntil = bannedIps.get(ip);
    if (banUntil) {
      if (banUntil > timestamp) {
        const shutDown = recordStrike({
          ip,
          kind: 'banned-ip-retry',
          label: 'IP ที่ถูกบล็อกยังคงยิงคำขอเข้ามาต่อเนื่อง',
          detail: String(req.url || '').slice(0, 100),
          timestamp,
        });
        sendJson(res, shutDown ? 503 : 403, shutDown ? 'ระบบถูกปิดชั่วคราวเพื่อความปลอดภัย' : 'IP ของคุณถูกระงับชั่วคราวเพื่อความปลอดภัย');
        return false;
      }
      bannedIps.delete(ip);
    }

    // 1. Concurrent request flood / Slowloris check
    if (activeRequests >= cfg.maxConcurrent) {
      const detail = `Active ${activeRequests}/${cfg.maxConcurrent} concurrent requests`;
      const shutDown = recordStrike({
        ip,
        kind: 'concurrency-flood',
        label: 'ตรวจพบการเชื่อมต่อพร้อมกันหนาแน่นผิดปกติ (Connection Flood)',
        detail,
        timestamp,
      });
      sendJson(res, 503, shutDown ? 'ระบบถูกปิดชั่วคราวเพื่อความปลอดภัย' : 'เซิร์ฟเวอร์มีคำขอหนาแน่น กรุณารอสักครู่');
      return false;
    }

    // 2. Global DDoS check (requests per minute across all visitors)
    if (timestamp - globalWindowStart >= 60_000) {
      globalWindowStart = timestamp;
      globalCount = 0;
    }
    globalCount++;
    if (globalCount > cfg.maxRpmGlobal) {
      const detail = `Global ${globalCount} req/min (เกณฑ์ ${cfg.maxRpmGlobal})`;
      if (cfg.autoShutdown) {
        triggerShutdown({ label: 'ตรวจพบปริมาณคำขอผิดปกติระดับ DDoS', ip, detail, timestamp });
        sendJson(res, 503, 'ระบบถูกปิดชั่วคราวเพื่อความปลอดภัย');
        return false;
      }
      sendWarning(
        'ddos-global',
        `🚨 ตรวจพบปริมาณคำขอผิดปกติระดับ DDoS [${serviceName}]\n${detail}\nIP ล่าสุด: ${ip}\nเวลา: ${formatTime(timestamp)}`,
        timestamp,
      );
      sendJson(res, 429, 'มีผู้ใช้งานหนาแน่นผิดปกติ กรุณารอสักครู่');
      return false;
    }

    // 3. Per-IP flood check
    if (ipBuckets.size > 2000) {
      for (const [key, bucket] of ipBuckets) {
        if (bucket.until <= timestamp) ipBuckets.delete(key);
      }
    }
    const existing = ipBuckets.get(ip);
    const bucket = existing && existing.until > timestamp ? existing : { count: 0, until: timestamp + 60_000 };
    bucket.count++;
    ipBuckets.set(ip, bucket);

    if (bucket.count > cfg.maxRpmPerIp) {
      const detail = `${bucket.count} req/min จาก IP เดียว (เกณฑ์ ${cfg.maxRpmPerIp})`;
      if (cfg.autoShutdown && bucket.count >= cfg.maxRpmPerIp * 2) {
        triggerShutdown({ label: 'ตรวจพบการยิง Flood/DDoS รุนแรงจาก 1 IP', ip, detail, timestamp });
        sendJson(res, 503, 'ระบบถูกปิดชั่วคราวเพื่อความปลอดภัย');
        return false;
      }
      const shutDown = recordStrike({
        ip,
        kind: 'ip-flood',
        label: 'ตรวจพบคำขอถี่ผิดปกติ (Flood)',
        detail,
        timestamp,
      });
      sendJson(res, shutDown ? 503 : 429, shutDown ? 'ระบบถูกปิดชั่วคราวเพื่อความปลอดภัย' : 'ส่งคำขอถี่เกินไป กรุณารอสักครู่');
      return false;
    }

    // 4. Exploit / Scanner / Injection URL check
    const suspicious = detectSuspiciousUrl(req.url);
    if (suspicious) {
      const shutDown = recordStrike({
        ip,
        kind: suspicious.kind,
        label: suspicious.label,
        detail: suspicious.detail,
        timestamp,
        banIp: suspicious.kind === 'path-probe' || suspicious.kind === 'url-injection',
      });
      sendJson(res, shutDown ? 503 : 403, shutDown ? 'ระบบถูกปิดชั่วคราวเพื่อความปลอดภัย' : 'ไม่อนุญาตให้เข้าถึงเส้นทางนี้');
      return false;
    }

    activeRequests++;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      activeRequests = Math.max(0, activeRequests - 1);
    };
    res.once('finish', release);
    res.once('close', release);
    return true;
  }

  function reportThreat({ req, kind, label, detail, banIp = false }) {
    if (!cfg.enabled || lockedDown) return false;
    const timestamp = now();
    const ip = clientIp(req);
    return recordStrike({ ip, kind, label, detail, timestamp, banIp });
  }

  function reportAuthFailure(req, detail = '') {
    if (!cfg.enabled || lockedDown) return false;
    const timestamp = now();
    const ip = clientIp(req);
    if (authFailBuckets.size > 2000) {
      for (const [key, bucket] of authFailBuckets) {
        if (bucket.until <= timestamp) authFailBuckets.delete(key);
      }
    }
    const existing = authFailBuckets.get(ip);
    const bucket = existing && existing.until > timestamp
      ? existing
      : { count: 0, until: timestamp + cfg.strikeWindowSec * 1000 };
    bucket.count++;
    authFailBuckets.set(ip, bucket);
    if (bucket.count >= cfg.authFailLimitPerIp) {
      bucket.count = 0;
      return recordStrike({
        ip,
        kind: 'auth-bruteforce',
        label: 'พยายามสุ่มรหัสผ่านหรือลิงก์เชิญซ้ำหลายครั้ง (Brute Force)',
        detail: detail || `${cfg.authFailLimitPerIp} ครั้งใน ${cfg.strikeWindowSec} วินาที`,
        timestamp,
        banIp: true,
      });
    }
    return false;
  }

  return {
    config: cfg,
    check,
    reportThreat,
    reportAuthFailure,
    isLockedDown: () => lockedDown,
    getShutdownReason: () => shutdownReason,
    getStrikeCount: () => strikes.length,
    getStats: () => ({
      enabled: cfg.enabled,
      autoShutdown: cfg.autoShutdown,
      lockedDown,
      strikes: strikes.length,
      maxStrikes: cfg.attackStrikesToShutdown,
      activeRequests,
      bannedIps: bannedIps.size,
      globalRpm: globalCount,
    }),
  };
}
