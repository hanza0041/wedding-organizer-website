import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, extname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { topics, seedTasks, sources } from './lib/features/planning.mjs';
import { createFinance, financeCategories, contributors } from './lib/features/finance.mjs';
import { createNotifications } from './lib/integrations/notifications.mjs';
import { isGoogleMapsUrl } from './public/js/locations.js';
import { createAdvisor } from './lib/integrations/ai.mjs';
import { createRecords } from './lib/core/records.mjs';
import { createAccess } from './lib/core/access.mjs';
import { createMedia } from './lib/core/media.mjs';
import { createBackups } from './lib/integrations/backups.mjs';
import { createGoogleCalendar } from './lib/integrations/google-calendar.mjs';
import { createTaskWork } from './lib/features/task-work.mjs';
import { createGuestOps } from './lib/features/guest-ops.mjs';
import { createLineChat } from './lib/integrations/line-chat.mjs';
import { createQuestionInterpreter } from './lib/integrations/line-questions.mjs';
import { createWorkspaceApi } from './lib/routes/workspace-api.mjs';
import { canAccess } from './public/js/permissions.js';
import { clientIp, sendJsonWithEtag, normalizeBasePath } from './lib/core/http.mjs';
import { createSecurityGuard, loadSecurityConfig, defaultEmergencyShutdown, detectSuspiciousPayload } from './lib/core/security-guard.mjs';
import { fail } from './lib/core/errors.mjs';
import { sha256 } from './lib/core/validate.mjs';
import { createDbHelpers } from './lib/core/db.mjs';

const root = dirname(fileURLToPath(import.meta.url));
try { process.loadEnvFile(join(root, '.env')); } catch (err) { if (err.code !== 'ENOENT') throw err; }
const token = () => randomBytes(32).toString('base64url');
const hash = sha256;
function string(value, name, max = 200, allowEmpty = false) {
  if (typeof value !== 'string' || (!allowEmpty && !value.trim()) || value.length > max) fail(400, `${name}ไม่ถูกต้อง`);
  return value.trim();
}
function date(value, time = false) {
  if (typeof value !== 'string' || !(time ? /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/ : /^\d{4}-\d{2}-\d{2}$/).test(value)) fail(400, 'วันเวลาไม่ถูกต้อง');
  const parsed = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(+parsed) || parsed.toISOString().slice(0, 10) !== value.slice(0, 10) || (time && (Number(value.slice(11, 13)) > 23 || Number(value.slice(14)) > 59))) fail(400, 'วันเวลาไม่ถูกต้อง');
  return value;
}
const role = value => ['bride', 'groom', 'both'].includes(value) ? value : fail(400, 'ผู้รับผิดชอบไม่ถูกต้อง');
const topicId = value => topics.some(t => t.id === value) ? value : fail(400, 'ไม่พบหัวข้อนี้');
const taskOrder = value => Number.isInteger(value) && value >= 1 && value <= 10000 ? value : fail(400, 'ลำดับงานต้องเป็นเลข 1 ถึง 10000');
const reminder = value => value === undefined || value === null ? null : [0, 15, 30, 60, 1440].includes(value) ? value : fail(400, 'เลือกเวลาเตือนจากตัวเลือกที่กำหนด');
function mapUrl(value) {
  const result = string(value, 'ลิงก์ Google Maps', 2048, true);
  if (result && !isGoogleMapsUrl(result)) fail(400, 'กรุณาใช้ลิงก์ HTTPS ของ Google Maps หรือเว้นช่องลิงก์ไว้เพื่อค้นหาจากชื่อและที่อยู่');
  return result;
}

export function createApp({ dbPath = process.env.DB_PATH || resolve(root, process.env.DATA_DIR || 'data', 'wedding.sqlite'), basePath = '', notificationOptions = {}, scheduleNotifications = true, aiOptions = {}, backupOptions = {}, calendarOptions = {}, accessOptions = {}, lineChatOptions = {}, scheduleJobs = false, securityGuard = null, securityOptions = null } = {}) {
  const mount = normalizeBasePath(basePath);
  const cookiePath = `${mount}/`;
  const guard = securityGuard || createSecurityGuard(securityOptions ? securityOptions : { config: { enabled: false } });
  if (dbPath !== ':memory:') mkdirSync(dirname(resolve(dbPath)), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA wal_autocheckpoint=100; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS rooms(id TEXT PRIMARY KEY, invite TEXT UNIQUE NOT NULL, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, room TEXT NOT NULL REFERENCES rooms(id), role TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY, room TEXT NOT NULL REFERENCES rooms(id), data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY AUTOINCREMENT, room TEXT NOT NULL REFERENCES rooms(id), topic TEXT NOT NULL, role TEXT NOT NULL, body TEXT NOT NULL, created TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS decisions(room TEXT NOT NULL REFERENCES rooms(id), topic TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(room,topic));
    CREATE INDEX IF NOT EXISTS task_room ON tasks(room);
    CREATE INDEX IF NOT EXISTS message_room ON messages(room);`);
  const finance = createFinance(db);
  const notifications = createNotifications(db, notificationOptions);
  const advisor = createAdvisor(aiOptions);
  const access = createAccess(db, accessOptions), records = createRecords(db), media = createMedia(db);
  const taskWork = createTaskWork(db, records);
  const backups = createBackups(db, dbPath, {
    intervalMinutes: Number(process.env.BACKUP_INTERVAL_MINUTES || 0),
    keepHourly: Number(process.env.BACKUP_KEEP_HOURLY || 168),
    ...backupOptions,
  });
  const calendar = createGoogleCalendar(db, calendarOptions);
  const { get, all, run, atomic: transaction } = createDbHelpers(db);
  // Legacy task JSON is left byte-for-byte unchanged; missing fields get read-time defaults.
  function session(req) {
    const cookie = (req.headers.cookie || '').split(';').map(v => v.trim()).find(v => v.startsWith('wedding_session='))?.slice(16);
    const s = cookie && get('SELECT * FROM sessions WHERE token=?', hash(cookie));
    if (!s) fail(401, 'กรุณาเปิดพื้นที่ของเราหรือเข้าร่วมผ่านลิงก์เชิญ');
    return access.resolve(s);
  }
  function setSession(req, res, room, who) {
    const key = token();
    run('INSERT INTO sessions VALUES(?,?,?)', hash(key), room, who);
    const secure = req.headers['x-forwarded-proto'] === 'https' || req.socket.encrypted;
    res.setHeader('Set-Cookie', `wedding_session=${key}; Path=${cookiePath}; HttpOnly; SameSite=Lax; Max-Age=31536000${secure ? '; Secure' : ''}`);
    return hash(key);
  }
  let largeBodies = 0;
  async function body(req, limit = 20000) {
    if (limit > 20000 && largeBodies >= 2) fail(429, 'กำลังรับไฟล์อื่นอยู่ กรุณาลองใหม่ในสักครู่');
    if (limit > 20000) largeBodies++;
    try {
    const chunks = []; let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) {
        guard.reportThreat({ req, kind: 'oversized-payload', label: 'ส่งข้อมูลขนาดใหญ่ผิดปกติเข้า API', detail: `${String(req.url || '').slice(0, 100)} (> ${limit} bytes)` });
        fail(413, 'ข้อมูลยาวเกินไป');
      }
      chunks.push(chunk);
    }
    const data = Buffer.concat(chunks).toString('utf8');
    try {
      const parsed = JSON.parse(data || '{}');
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) fail(400, 'ข้อมูล JSON ไม่ถูกต้อง');
      const reqPath = String(req.url || '').split('?')[0];
      if (/(?:^|\/)api\/(?:start|join|public\/|account\/(?:login|register|recover))/.test(reqPath)) {
        const threat = detectSuspiciousPayload(parsed);
        if (threat) {
          const shutDown = guard.reportThreat({ req, kind: threat.kind, label: threat.label, detail: threat.detail, banIp: true });
          fail(shutDown ? 503 : 400, shutDown ? 'ระบบถูกปิดชั่วคราวเพื่อความปลอดภัย' : 'พบข้อความที่ไม่อนุญาตในแบบฟอร์ม');
        }
      }
      return parsed;
    } catch (err) {
      if (err?.status) throw err;
      fail(400, 'ข้อมูล JSON ไม่ถูกต้อง');
    }
    } finally { if (limit > 20000) largeBodies--; }
  }
  function state(s) {
    const room = JSON.parse(get('SELECT data FROM rooms WHERE id=?', s.room).data);
    const email = s.account ? get('SELECT email FROM accounts WHERE id=?', s.account)?.email || '' : '';
    const privateAccess = !s.access || s.access === 'owner';
    const financial = privateAccess ? finance.state(s.room) : { categories: financeCategories, contributors, expenses: [], payments: [], contributions: [], audit: [] };
    if (!privateAccess) room.budget = 0;
    const planning = canAccess(s.access || 'owner', 'tasks');
    return { room, role: s.role, access: s.access || 'owner', email, topics: planning ? topics : [], sources: planning ? sources : [], finance: financial, people: planning ? taskWork.people(s.room) : [],
      tasks: planning ? taskWork.decorate(s.room, taskWork.raw(s.room).map((t, i) => ({ id: t.id, version: t.version, order: i + 1, reminderMinutes: null, ...t.data }))) : [],
      notifications: privateAccess ? { ...notifications.status(s.room), chat: lineChat.status(s.room) } : { configured: false, enabled: false, connected: false },
      messages: privateAccess ? all('SELECT id,topic,role,body,created FROM messages WHERE room=? ORDER BY id', s.room) : [],
      decisions: privateAccess ? Object.fromEntries(all('SELECT topic,body FROM decisions WHERE room=?', s.room).map(d => [d.topic, d.body])) : {} };
  }
  const guestOps = createGuestOps(db, records);
  const lineChat = createLineChat(db, (room, includeFinance) => ({ room: JSON.parse(get('SELECT data FROM rooms WHERE id=?', room).data), tasks: taskWork.decorate(room, taskWork.raw(room).map(t => ({ id: t.id, ...t.data }))), people: taskWork.people(room), guests: records.list(room, 'guests'), tables: records.list(room, 'tables'), vendors: records.list(room, 'vendors'), timeline: records.list(room, 'timeline'), meals: guestOps.catering(room), ...(includeFinance ? { finance: finance.state(room) } : {}) }), { ...notificationOptions, interpreter: createQuestionInterpreter(aiOptions), onLeave: room => notifications.disconnect(room), ...lineChatOptions });
  const workspace = createWorkspaceApi({ db, records, access, media, backups, calendar, advisor, state, session, setSession, taskWork, guestOps, basePath: mount, backupKey: backupOptions.adminKey ?? process.env.BACKUP_ADMIN_KEY });
  const buckets = new Map();
  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
    if (!guard.check(req, res)) return;
    const json = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(data)); };
    let normalizedPath = '';
    try {
      const url = new URL(req.url, 'http://localhost');
      if (mount) {
        if (url.pathname === '/api/health') return json(200, { ok: true, service: 'everafter', basePath: mount, security: guard.getStats() });
        if (url.pathname === mount) {
          res.writeHead(308, { Location: `${mount}/${url.search}` });
          return res.end();
        }
        if (url.pathname.startsWith(`${mount}/`)) {
          url.pathname = url.pathname.slice(mount.length) || '/';
        } else if (url.pathname === '/' && (req.method === 'GET' || req.method === 'HEAD')) {
          res.writeHead(302, { Location: `${mount}/${url.search}` });
          return res.end();
        } else {
          fail(404, 'ไม่พบหน้านี้');
        }
      }
      const path = url.pathname;
      normalizedPath = path;
      if (path === '/api/health') return json(200, { ok: true, service: 'everafter', security: guard.getStats() });
      if (path === '/api/line/webhook' && req.method === 'POST') {
        const chunks = []; let size = 0;
        for await (const chunk of req) { size += chunk.length; if (size > 100000) fail(413, 'ข้อมูล LINE ยาวเกินไป'); chunks.push(chunk); }
        const events = notifications.webhook(Buffer.concat(chunks), req.headers['x-line-signature']);
        json(200, { ok: true });
        void lineChat.receive(events).catch(() => {});
        return;
      }
      if (path === '/api/preview' && req.method === 'GET') {
        const d = new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' }) + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + 180);
        const weddingDate = d.toISOString().slice(0, 10);
        return json(200, { room: { bride: 'เรา', groom: 'เธอ', weddingDate, venue: '', budget: 0 }, role: 'bride', topics, sources, tasks: seedTasks(weddingDate).map((t, i) => ({ id: `preview-${i}`, ...t })), messages: [], decisions: {}, googleLogin: access.googleConfigured(), finance: { categories: financeCategories, contributors, expenses: [], payments: [], contributions: [], audit: [] } });
      }
      if (!path.startsWith('/api/')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') fail(405, 'Method not allowed');
        const files = {
          '/': 'index.html',
          '/invitation-bridge.js': 'invitation-bridge.js',
          '/qr-reader.js': '../node_modules/jsqr/dist/jsQR.js',
          '/styles/main.css': 'styles/main.css',
          '/styles/semantic.css': 'styles/semantic.css',
          '/assets/garden.svg': 'assets/garden.svg',
          '/assets/favicon.svg': 'assets/favicon.svg',
          '/js/app.js': 'js/app.js',
          '/js/ui-helpers.js': 'js/ui-helpers.js',
          '/js/public-pages.js': 'js/public-pages.js',
          '/js/workspace.js': 'js/workspace.js',
          '/js/operations.js': 'js/operations.js',
          '/js/guest-tools.js': 'js/guest-tools.js',
          '/js/guest-utils.js': 'js/guest-utils.js',
          '/js/guest-summary.js': 'js/guest-summary.js',
          '/js/navigation.js': 'js/navigation.js',
          '/js/permissions.js': 'js/permissions.js',
          '/js/semantic-ui.js': 'js/semantic-ui.js',
          '/js/table-picker.js': 'js/table-picker.js',
          '/js/seating-views.js': 'js/seating-views.js',
          '/js/task-filter.js': 'js/task-filter.js',
          '/js/calendar.js': 'js/calendar.js',
          '/js/locations.js': 'js/locations.js',
        };
        if (!Object.hasOwn(files, path)) fail(404, 'ไม่พบหน้านี้');
        const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
        const bytes = req.method === 'HEAD' ? undefined : readFileSync(join(root, 'public', files[path]));
        res.writeHead(200, { 'Content-Type': `${types[extname(files[path])]}; charset=utf-8`, 'Cache-Control': 'no-cache' });
        return res.end(bytes);
      }
      if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(req.method)) fail(405, 'Method not allowed');
      if (req.method !== 'GET') {
        if (!req.headers['content-type']?.startsWith('application/json')) fail(415, 'ต้องส่งข้อมูล JSON');
        // JSON-only writes reject cross-site forms. Origin check also protects same-site subdomains.
        if (req.headers.origin) {
          let host; try { host = new URL(req.headers.origin).host; } catch {
            guard.reportThreat({ req, kind: 'cross-origin-write', label: 'Origin header ผิดปกติ', detail: String(req.headers.origin).slice(0, 100) });
            fail(403, 'Origin ไม่ถูกต้อง');
          }
          if (host !== req.headers.host) {
            guard.reportThreat({ req, kind: 'cross-origin-write', label: 'พยายามส่งคำขอปลอมข้ามเว็บไซต์ (CSRF/Cross-Origin)', detail: `Origin: ${req.headers.origin}` });
            fail(403, 'ไม่อนุญาตคำขอข้ามเว็บไซต์');
          }
        }
        const key = clientIp(req);
        const now = Date.now();
        const bucket = buckets.get(key);
        if (bucket && bucket.until > now) { if (++bucket.count > 180) fail(429, 'ลองใหม่อีกสักครู่'); }
        else { if (buckets.size > 10000) buckets.clear(); buckets.set(key, { count: 1, until: now + 60000 }); }
      }
      const xjson = (status, data) => { json(status, data); return true; };
      if (await workspace.publicRoute(req, res, url, xjson, body)) return;
      if (path === '/api/start' && req.method === 'POST') {
        const b = await body(req);
        const weddingDate = date(b.weddingDate);
        const who = role(b.role || 'bride');
        if (who === 'both') fail(400, 'เลือกเจ้าบ่าวหรือเจ้าสาว');
        const id = randomUUID();
        transaction(() => {
          run('INSERT INTO rooms VALUES(?,?,?)', id, token(), JSON.stringify({ bride: string(b.bride, 'ชื่อเจ้าสาว', 60), groom: string(b.groom, 'ชื่อเจ้าบ่าว', 60), weddingDate, venue: '', budget: 0, created: new Date().toISOString() }));
          for (const task of seedTasks(weddingDate, new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' }))) run('INSERT INTO tasks VALUES(?,?,?)', randomUUID(), id, JSON.stringify(task));
          setSession(req, res, id, who);
        });
        return json(201, { ok: true });
      }
      if (path === '/api/join' && req.method === 'POST') {
        const b = await body(req);
        const invite = string(b.invite, 'ลิงก์เชิญ', 100);
        const room = get('SELECT id FROM rooms WHERE invite=?', invite);
        if (!room) fail(404, 'ลิงก์เชิญไม่ถูกต้องหรือถูกเปลี่ยนแล้ว');
        const who = role(b.role);
        if (who === 'both') fail(400, 'เลือกเจ้าบ่าวหรือเจ้าสาว');
        setSession(req, res, room.id, who);
        return json(200, { ok: true });
      }
      const s = session(req);
      if (await workspace.route(req, res, url, s, xjson, body)) return;
      if (path.startsWith('/api/tasks')) access.requireAccess(s, 'tasks', req.method !== 'GET');
      else if (path !== '/api/state') access.requireAccess(s, 'private');
      if (path === '/api/ai/status' && req.method === 'GET') return json(200, await advisor.status());
      if (path === '/api/ai/advice' && req.method === 'POST') {
        const data = await body(req), controller = new AbortController();
        if (data.parentId) {
          const history = workspace.history(s.room), index = history.findIndex(h => h.id === data.parentId);
          if (index < 0) fail(404, 'ไม่พบคำแนะนำเดิมในแผนนี้');
          data.history = history.slice(Math.max(0, index - 2), index + 1).reverse().flatMap(h => [{ role: 'user', content: h.question }, { role: 'assistant', content: h.answer }]);
        } else delete data.history;
        const cancel = () => { if (!res.writableEnded) controller.abort(); };
        res.once('close', cancel);
        try {
          const answer = await advisor.advice(s.room, { ...state(s), ...records.state(s.room) }, data, controller.signal);
          access.requireAccess(session(req), 'private');
          if (!res.destroyed) return json(200, { ...answer, id: workspace.saveAdvice(s.room, data.question, answer) });
          return;
        }
        finally { res.off('close', cancel); }
      }
      if (path === '/api/notifications/chat' && req.method === 'GET') return json(200, lineChat.status(s.room));
      if (path === '/api/notifications/chat' && req.method === 'PATCH') return json(200, lineChat.configure(s.room, await body(req)));
      if (path === '/api/notifications' && req.method === 'GET') return json(200, { ...notifications.status(s.room), chat: lineChat.status(s.room) });
      if (path === '/api/notifications' && req.method === 'PATCH') return json(200, notifications.configure(s.room, await body(req)));
      if (path === '/api/notifications' && req.method === 'DELETE') { await body(req); lineChat.disconnect(s.room); return json(200, notifications.disconnect(s.room)); }
      if (path === '/api/notifications/pair' && req.method === 'POST') { await body(req); return json(201, notifications.pair(s.room)); }
      if (path === '/api/notifications/test' && req.method === 'POST') { await body(req); return json(200, await notifications.sendTest(s.room)); }
      if (path.startsWith('/api/finance/')) {
        const result = finance.route(path, req.method, await body(req), s);
        return json(result.status, result.data);
      }
      if (path === '/api/state' && req.method === 'GET') return sendJsonWithEtag(req, res, 200, state(s));
      if (path === '/api/invite' && req.method === 'GET') return json(200, { invite: get('SELECT invite FROM rooms WHERE id=?', s.room).invite });
      if (path === '/api/invite' && req.method === 'POST') { await body(req); const invite = token(); run('UPDATE rooms SET invite=? WHERE id=?', invite, s.room); return json(200, { invite }); }
      if (path === '/api/room' && req.method === 'PATCH') {
        const b = await body(req);
        const room = JSON.parse(get('SELECT data FROM rooms WHERE id=?', s.room).data);
        for (const field of ['bride', 'groom', 'venue']) if (field in b) room[field] = string(b[field], { bride: 'ชื่อเจ้าสาว', groom: 'ชื่อเจ้าบ่าว', venue: 'สถานที่' }[field], field === 'venue' ? 200 : 60, field === 'venue');
        if ('venueAddress' in b) room.venueAddress = string(b.venueAddress, 'ที่อยู่สถานที่จัดงาน', 500, true);
        if ('venueMapUrl' in b) room.venueMapUrl = mapUrl(b.venueMapUrl);
        if ('budget' in b) { if (!Number.isFinite(b.budget) || b.budget < 0 || b.budget > 1e10) fail(400, 'งบประมาณไม่ถูกต้อง'); room.budget = b.budget; }
        if ('weddingDate' in b) {
          const next = date(b.weddingDate);
          if (b.reschedule && next !== room.weddingDate) {
            const offset = Math.round((new Date(next) - new Date(room.weddingDate)) / 86400000);
            records.atomic(() => {
              for (const t of taskWork.raw(s.room)) {
                const task = { ...t.data };
                if (task.done) continue;
                const d = new Date(task.due.slice(0, 10) + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + offset);
                task.due = d.toISOString().slice(0, 10) + task.due.slice(10);
                if (task.end) { const end = new Date(task.end.slice(0, 10) + 'T12:00:00Z'); end.setUTCDate(end.getUTCDate() + offset); task.end = end.toISOString().slice(0, 10) + task.end.slice(10); }
                taskWork.write(s.room, t.id, task, s, t.version);
              }
              for (const row of all("SELECT id,data,version FROM extra_records WHERE room=? AND kind='timeline' AND NOT EXISTS(SELECT 1 FROM record_trash x WHERE x.entity=extra_records.id AND x.room=extra_records.room)", s.room)) {
                const entry = JSON.parse(row.data); if (entry.status === 'done') continue;
                for (const field of ['start', 'end']) { const d = new Date(entry[field].slice(0, 10) + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + offset); entry[field] = d.toISOString().slice(0, 10) + entry[field].slice(10); }
                run('UPDATE extra_records SET data=?,version=version+1 WHERE id=? AND room=?', JSON.stringify(entry), row.id, s.room);
                records.history.record(s.room, 'timeline', row.id, 'updated', { data: JSON.parse(row.data), version: row.version }, { data: entry, version: row.version + 1 }, s);
              }
              room.weddingDate = next;
              run('UPDATE rooms SET data=? WHERE id=?', JSON.stringify(room), s.room);
            });
            return json(200, { ok: true });
          }
          room.weddingDate = next;
        }
        run('UPDATE rooms SET data=? WHERE id=?', JSON.stringify(room), s.room);
        return json(200, { ok: true });
      }
      if (path === '/api/tasks' && req.method === 'POST') {
        const b = await body(req);
        const id = randomUUID();
        const data = { title: string(b.title, 'ชื่องาน'), topic: topicId(b.topic), owner: role(b.owner), due: date(b.due, true), notes: string(b.notes || '', 'บันทึก', 3000, true), done: false };
        const highest = get("SELECT COALESCE(MAX(json_extract(data,'$.order')),0) AS n FROM tasks WHERE room=? AND NOT EXISTS(SELECT 1 FROM record_trash x WHERE x.entity=tasks.id AND x.room=tasks.room)", s.room).n;
        const count = taskWork.raw(s.room).length;
        data.order = taskOrder(b.order ?? Math.max(highest, count) + 1);
        data.reminderMinutes = reminder(b.reminderMinutes);
        data.location = string(b.location ?? '', 'ชื่อสถานที่', 200, true);
        data.locationAddress = string(b.locationAddress ?? '', 'ที่อยู่', 500, true);
        data.mapUrl = mapUrl(b.mapUrl ?? '');
        if ('end' in b && b.end) { data.end = date(b.end, true); if (data.end <= data.due) fail(400, 'เวลาจบต้องอยู่หลังเวลาเริ่ม'); }
        if ('dependsOn' in b) data.dependsOn = b.dependsOn; if ('assigneeId' in b) data.assigneeId = b.assigneeId;
        taskWork.write(s.room, id, data, s);
        return json(201, { id });
      }
      if (path.startsWith('/api/tasks/')) {
        const id = path.slice(11);
        const b = ['PATCH', 'DELETE'].includes(req.method) ? await body(req) : null;
        const task = taskWork.find(s.room, id);
        if (!task) fail(404, 'ไม่พบงานนี้');
        if (req.method === 'DELETE') { taskWork.remove(s.room, id, s); return json(200, { ok: true }); }
        if (req.method === 'PATCH') {
          const data = { ...task.data };
          if ('title' in b) data.title = string(b.title, 'ชื่องาน');
          if ('topic' in b) data.topic = topicId(b.topic);
          if ('owner' in b) data.owner = role(b.owner);
          if ('due' in b) data.due = date(b.due, true);
          if ('notes' in b) data.notes = string(b.notes, 'บันทึก', 3000, true);
          if ('order' in b) data.order = taskOrder(b.order);
          if ('reminderMinutes' in b) data.reminderMinutes = reminder(b.reminderMinutes);
          if ('location' in b) data.location = string(b.location, 'ชื่อสถานที่', 200, true);
          if ('locationAddress' in b) data.locationAddress = string(b.locationAddress, 'ที่อยู่', 500, true);
          if ('mapUrl' in b) data.mapUrl = mapUrl(b.mapUrl);
          if ('end' in b) { if (b.end) data.end = date(b.end, true); else delete data.end; }
          if (data.end && data.end <= data.due) fail(400, 'เวลาจบต้องอยู่หลังเวลาเริ่ม');
          if ('done' in b) { if (typeof b.done !== 'boolean') fail(400, 'สถานะไม่ถูกต้อง'); data.done = b.done; }
          if ('dependsOn' in b) data.dependsOn = b.dependsOn; if ('assigneeId' in b) data.assigneeId = b.assigneeId;
          taskWork.write(s.room, id, data, s, b.version);
          return json(200, { ok: true });
        }
      }
      if (path === '/api/messages' && req.method === 'POST') {
        const b = await body(req);
        run('INSERT INTO messages(room,topic,role,body,created) VALUES(?,?,?,?,?)', s.room, topicId(b.topic), s.role, string(b.body, 'ข้อความ', 4000), new Date().toISOString());
        return json(201, { ok: true });
      }
      if (path === '/api/decisions' && req.method === 'POST') {
        const b = await body(req);
        run('INSERT INTO decisions VALUES(?,?,?) ON CONFLICT(room,topic) DO UPDATE SET body=excluded.body', s.room, topicId(b.topic), string(b.body, 'ข้อสรุป', 3000, true));
        return json(200, { ok: true });
      }
      if (path === '/api/export' && req.method === 'GET') { res.setHeader('Content-Disposition', 'attachment; filename="our-wedding.json"'); return json(200, state(s)); }
      fail(404, 'ไม่พบข้อมูลนี้');
    } catch (err) {
      if (err?.status && [401, 403, 404].includes(err.status) && ['/api/join', '/api/account/login', '/api/account/recover', '/api/backups'].some(p => normalizedPath.startsWith(p))) {
        guard.reportAuthFailure(req, `${req.method} ${normalizedPath} (${err.status})`);
      }
      if (!err.status) console.error(err);
      if (!res.destroyed) json(err.status || 500, { error: err.status ? err.message : 'บันทึกไม่สำเร็จ กรุณาลองอีกครั้ง' });
    }
  });
  server.headersTimeout = 15_000;
  server.keepAliveTimeout = 10_000;
  server.maxHeadersCount = 64;
  server.securityGuard = guard;
  if (scheduleNotifications) server.on('listening', () => notifications.start());
  if (scheduleJobs) server.on('listening', () => { if (process.env.BACKUP_AUTO === 'true') backups.start(); calendar.start(); });
  server.on('close', () => { lineChat.stop(); notifications.stop(); backups.stop(); calendar.stop(); db.close(); });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { sendLineNotify } = await import('./scripts/service/line-notify.mjs');
  const secConfig = loadSecurityConfig(process.env);
  let server;
  server = createApp({
    scheduleJobs: true,
    basePath: process.env.APP_BASE_PATH || '',
    securityOptions: {
      config: secConfig,
      notify: (msg, opts) => sendLineNotify(msg, opts),
      onShutdown: () => defaultEmergencyShutdown({ server }),
    },
  });
  const port = Number(process.env.PORT || 3001);
  const mount = normalizeBasePath(process.env.APP_BASE_PATH || '');
  server.listen(port, process.env.HOST || '127.0.0.1', () => {
    console.log(`Our Ever After is ready at http://${process.env.HOST || '127.0.0.1'}:${port}${mount}/`);
    console.log(`Security guard: ${secConfig.enabled ? `ON (auto-shutdown: ${secConfig.autoShutdown ? 'ON' : 'OFF'}, global: ${secConfig.maxRpmGlobal} rpm, per-IP: ${secConfig.maxRpmPerIp} rpm, strikes: ${secConfig.attackStrikesToShutdown})` : 'OFF'}`);
  });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
    const force = setTimeout(() => { server.closeAllConnections(); process.exit(0); }, 5000);
    force.unref();
    server.close(() => { clearTimeout(force); process.exit(0); });
    server.closeIdleConnections();
  });
}
