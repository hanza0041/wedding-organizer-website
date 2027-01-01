import { ensureHistorySchema } from '../core/change-history.mjs';
import { createHmac, timingSafeEqual, randomBytes, randomUUID, createHash } from 'node:crypto';
import { taskPlace, placeLabel, mapUrls, weddingPlace, isGoogleMapsUrl } from '../../public/js/locations.js';

export const bangkokDay = (now = new Date()) => now.toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
const localTime = date => date.toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour12: false });
const dateLabel = value => new Intl.DateTimeFormat('th-TH', { day: 'numeric', month: 'short', timeZone: 'Asia/Bangkok' }).format(new Date(`${value.slice(0, 10)}T12:00:00+07:00`));
const ownerName = (room, task) => task.assigneeName || (task.owner === 'both' ? 'ทั้งสองคน' : room[task.owner]);
// Wedding-day appointments often happen at the venue itself, so fall back when no separate place was set.
const placeFor = (room, task) => {
  const place = taskPlace(task);
  if (placeLabel(place) || isGoogleMapsUrl(place.mapUrl)) return place;
  return task.due.slice(0, 10) === room.weddingDate ? weddingPlace(room) : place;
};
const hash = value => createHash('sha256').update(value).digest('hex');
const baht = cents => (Math.max(0, cents || 0) / 100).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const invalid = (status, message) => { throw Object.assign(new Error(message), { status }); };

export function weeklySummary(room, tasks, now = new Date(), bills = []) {
  const start = bangkokDay(now);
  const endDate = new Date(`${start}T12:00:00+07:00`); endDate.setUTCDate(endDate.getUTCDate() + 6);
  const end = bangkokDay(endDate);
  const ordered = tasks.filter(t => !t.done).sort((a, b) => a.due.localeCompare(b.due) || (a.order || 0) - (b.order || 0));
  const overdue = ordered.filter(t => t.due.slice(0, 10) < start);
  const upcoming = ordered.filter(t => t.due.slice(0, 10) >= start && t.due.slice(0, 10) <= end);
  const lines = [`แผนงานแต่งของ ${room.bride} และ ${room.groom}`, `สรุป 7 วัน: ${dateLabel(start)} – ${dateLabel(end)} (เวลาไทย)`, ''];
  if (overdue.length) lines.push(`เลยกำหนด ${overdue.length} งาน — ควรติดตามก่อน`, ...overdue.slice(0, 5).map(t => `• ${t.title.slice(0, 120)} · ${ownerName(room, t)}`), '');
  lines.push(upcoming.length ? `งานใน 7 วันนี้ ${upcoming.length} งาน (เรียงตามวันและเวลา)` : 'ยังไม่มีงานที่ต้องทำใน 7 วันนี้');
  let shown = 0;
  for (const task of upcoming.slice(0, 20)) {
    const place = placeFor(room, task), location = placeLabel(place), map = mapUrls(place).search;
    const line = `${shown + 1}. ${dateLabel(task.due)} ${task.due.slice(11)} น. · ${task.title.slice(0, 120)} · ${ownerName(room, task)}${location ? ` · สถานที่: ${location.slice(0, 100)}` : ''}`;
    const mapLine = task.due.slice(0, 10) === start && map ? `\nGoogle Maps: ${map}` : '';
    if (lines.join('\n').length + line.length + mapLine.length > 4000) break;
    lines.push(line + mapLine); shown++;
  }
  if (upcoming.length > shown) lines.push(`อีก ${upcoming.length - shown} งาน ดูต่อในปฏิทิน`);
  if (!upcoming.length && !overdue.length) lines.push('งานที่ทำเสร็จแล้วจะไม่นำมาแจ้งเตือน');
  const late = bills.filter(b => b.due && b.due < start), soon = bills.filter(b => b.due >= start && b.due <= end);
  if (late.length || soon.length) {
    lines.push('', `ค่าใช้จ่ายถึงกำหนด · เหลือจ่ายรวม ${baht([...late, ...soon].reduce((n, b) => n + b.remainingCents, 0))} บาท`);
    for (const b of late.slice(0, 4)) lines.push(`• เลยกำหนด ${dateLabel(b.due)} · ${b.title.slice(0, 100)}${b.vendor ? ` · ${b.vendor.slice(0, 60)}` : ''} · เหลือ ${baht(b.remainingCents)} บาท`);
    for (const b of soon.slice(0, 4)) lines.push(`• ครบกำหนด ${dateLabel(b.due)} · ${b.title.slice(0, 100)}${b.vendor ? ` · ${b.vendor.slice(0, 60)}` : ''} · เหลือ ${baht(b.remainingCents)} บาท`);
    if (late.length + soon.length > 8) lines.push(`อีก ${late.length + soon.length - 8} รายการ ดูในงบประมาณ`);
  }
  return lines.join('\n').slice(0, 4400);
}

export function createNotifications(db, { env = process.env, fetchImpl = fetch, now = () => new Date() } = {}) {
  ensureHistorySchema(db);
  const deliveriesSchema = `CREATE TABLE IF NOT EXISTS notification_deliveries (
    id TEXT PRIMARY KEY, room TEXT NOT NULL REFERENCES rooms(id), kind TEXT NOT NULL,
    event_key TEXT NOT NULL, target TEXT NOT NULL, payload TEXT NOT NULL,
    retry_key TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
    created TEXT NOT NULL, expires TEXT NOT NULL, attempted TEXT, sent TEXT, error TEXT,
    UNIQUE(room,kind,event_key,target));`;
  db.exec(`CREATE TABLE IF NOT EXISTS notification_settings (
    room TEXT PRIMARY KEY REFERENCES rooms(id), enabled INTEGER NOT NULL DEFAULT 0,
    target TEXT UNIQUE, target_type TEXT, pair_hash TEXT, pair_expires TEXT);
    ${deliveriesSchema}`);
  // Preserve delivery history and retry keys when upgrading to per-recipient deduplication.
  const sql = db.prepare("SELECT sql FROM sqlite_master WHERE name='notification_deliveries'").get().sql;
  if (!sql.replace(/\s/g, '').includes('UNIQUE(room,kind,event_key,target)')) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(`ALTER TABLE notification_deliveries RENAME TO notification_deliveries_legacy;
        ${deliveriesSchema}
        INSERT INTO notification_deliveries SELECT * FROM notification_deliveries_legacy ORDER BY rowid;
        DROP TABLE notification_deliveries_legacy; COMMIT;`);
    } catch (err) { db.exec('ROLLBACK'); throw err; }
  }
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const ready = () => Boolean(env.LINE_CHANNEL_ACCESS_TOKEN && env.LINE_CHANNEL_SECRET);
  const settings = room => get('SELECT * FROM notification_settings WHERE room=?', room);
  let timer, closed = false, active = false;
  function status(room) {
    const s = settings(room);
    const last = get('SELECT status,sent,error FROM notification_deliveries WHERE room=? ORDER BY rowid DESC LIMIT 1', room);
    const sent = get('SELECT sent FROM notification_deliveries WHERE room=? AND sent IS NOT NULL ORDER BY sent DESC LIMIT 1', room);
    return { configured: ready(), enabled: Boolean(s?.enabled), connected: Boolean(s?.target), targetType: s?.target_type || null,
      pairingPending: Boolean(s?.pair_hash && s.pair_expires > now().toISOString()),
      time: '08:00', timeZone: 'Asia/Bangkok', days: 7, lastSent: sent?.sent || null, lastError: last?.error || null,
      webhookUrl: env.PUBLIC_BASE_URL ? `${env.PUBLIC_BASE_URL.replace(/\/$/, '')}/api/line/webhook` : null };
  }
  function configure(room, data) {
    if (typeof data.enabled !== 'boolean') invalid(400, 'กรุณาเลือกเปิดหรือปิดการแจ้งเตือน');
    const s = settings(room);
    if (data.enabled && (!ready() || !s?.target)) invalid(400, 'เชื่อมต่อ LINE ให้เสร็จก่อนเปิดสรุปประจำวัน');
    run('INSERT INTO notification_settings(room,enabled) VALUES(?,?) ON CONFLICT(room) DO UPDATE SET enabled=excluded.enabled', room, Number(data.enabled));
    return status(room);
  }
  function pair(room) {
    if (!ready()) invalid(503, 'ยังไม่ได้ตั้งค่าบัญชี LINE ของแอป กรุณาทำตามคู่มือ LINE ก่อน');
    const code = randomBytes(12).toString('hex');
    const expires = new Date(+now() + 10 * 60000).toISOString();
    run('INSERT INTO notification_settings(room,pair_hash,pair_expires) VALUES(?,?,?) ON CONFLICT(room) DO UPDATE SET pair_hash=excluded.pair_hash,pair_expires=excluded.pair_expires', room, hash(code), expires);
    return { message: `เชื่อมต่อ ${code}`, expires };
  }
  function disconnect(room) {
    run('DELETE FROM notification_settings WHERE room=?', room);
    run("UPDATE notification_deliveries SET status='cancelled' WHERE room=? AND status='pending'", room);
    return status(room);
  }
  function webhook(raw, signature) {
    if (!env.LINE_CHANNEL_SECRET) invalid(503, 'ยังไม่ได้ตั้งค่า LINE');
    const expected = createHmac('sha256', env.LINE_CHANNEL_SECRET).update(raw).digest();
    const actual = Buffer.from(signature || '', 'base64');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) invalid(401, 'ลายเซ็น LINE ไม่ถูกต้อง');
    let payload;
    try { payload = JSON.parse(raw.toString('utf8')); } catch { invalid(400, 'ข้อมูล LINE ไม่ถูกต้อง'); }
    if (!payload || !Array.isArray(payload.events) || payload.events.length > 100) invalid(400, 'ข้อมูล LINE ไม่ถูกต้อง');
    for (const event of payload.events) {
      if (!event || event.type !== 'message' || event.message?.type !== 'text' || typeof event.message.text !== 'string') continue;
      const match = event.message.text.trim().match(/^(?:เชื่อมต่อ|connect)\s+([a-f0-9]{24})$/i);
      if (!match) continue;
      const s = get('SELECT * FROM notification_settings WHERE pair_hash=? AND pair_expires>?', hash(match[1].toLowerCase()), now().toISOString());
      if (!s) continue;
      const source = event.source;
      const target = source?.type === 'group' ? source.groupId : source?.type === 'room' ? source.roomId : source?.type === 'user' ? source.userId : null;
      if (!target || !/^[UCR][a-f0-9]{32}$/i.test(target)) continue;
      if (get('SELECT room FROM notification_settings WHERE target=? AND room<>?', target, s.room)) continue;
      run('UPDATE notification_settings SET target=?,target_type=?,pair_hash=NULL,pair_expires=NULL,enabled=0 WHERE room=?', target, source.type, s.room);
      run("UPDATE notification_deliveries SET status='cancelled' WHERE room=? AND status='pending'", s.room);
    }
    return payload.events;
  }
  const tasks = room => {
    const people = get("SELECT name FROM sqlite_master WHERE type='table' AND name='work_people'") ? all('SELECT id,name FROM work_people WHERE room=?', room) : [];
    return all('SELECT id,data FROM tasks WHERE room=? AND NOT EXISTS(SELECT 1 FROM record_trash x WHERE x.entity=tasks.id AND x.room=tasks.room) ORDER BY rowid', room).map(t => { const data = JSON.parse(t.data); return { id: t.id, ...data, assigneeName: people.find(p => p.id === data.assigneeId)?.name || '' }; });
  };
  const bills = room => {
    if (!get("SELECT name FROM sqlite_master WHERE type='table' AND name='expenses'")) return [];
    return all(`SELECT e.id,e.title,e.vendor,e.due,e.amountCents,COALESCE((SELECT SUM(p.amountCents) FROM payments p WHERE p.expense=e.id AND p.room=e.room),0) AS paidCents
      FROM expenses e WHERE e.room=? AND e.due<>'' ORDER BY e.due,e.rowid`, room)
      .map(b => ({ ...b, remainingCents: b.amountCents - b.paidCents })).filter(b => b.remainingCents > 0);
  };
  function queue(room, kind, key, text, expires) {
    const s = settings(room);
    if (!s?.target) return;
    const link = env.PUBLIC_BASE_URL && /^https:\/\//.test(env.PUBLIC_BASE_URL) ? `\nเปิดแผนงาน: ${env.PUBLIC_BASE_URL.slice(0, 300)}` : '';
    run('INSERT OR IGNORE INTO notification_deliveries(id,room,kind,event_key,target,payload,retry_key,created,expires) VALUES(?,?,?,?,?,?,?,?,?)', randomUUID(), room, kind, key, s.target,
      JSON.stringify({ to: s.target, messages: [{ type: 'text', text: text + link }], notificationDisabled: false }), randomUUID(), now().toISOString(), expires);
    // Resume the original request after reconnecting the same group; keep its retry key/body.
    run("UPDATE notification_deliveries SET status='pending' WHERE room=? AND kind=? AND event_key=? AND target=? AND status='cancelled' AND expires>?", room, kind, key, s.target, now().toISOString());
  }
  async function deliver(job) {
    const time = now().toISOString();
    const claim = run("UPDATE notification_deliveries SET attempted=? WHERE id=? AND status='pending' AND (attempted IS NULL OR attempted<?)", time, job.id, new Date(+now() - 60000).toISOString());
    if (!claim.changes) return;
    try {
      const response = await fetchImpl('https://api.line.me/v2/bot/message/push', { method: 'POST',
        headers: { Authorization: `Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}`, 'Content-Type': 'application/json', 'X-Line-Retry-Key': job.retry_key },
        body: job.payload, signal: AbortSignal.timeout(10000) });
      if (closed) return;
      if (response.ok || (response.status === 409 && response.headers.get('x-line-accepted-request-id'))) {
        run("UPDATE notification_deliveries SET status='sent',sent=?,error=NULL WHERE id=? AND status='pending'", time, job.id);
      } else {
        const error = response.status === 429 ? 'โควตา LINE เต็มหรือส่งถี่เกินไป ระบบจะลองใหม่' : response.status === 401 || response.status === 403 ? 'กรุณาตรวจ Channel access token และสิทธิ์ของบัญชี LINE' : `LINE รับข้อความไม่สำเร็จ (รหัส ${response.status})`;
        run('UPDATE notification_deliveries SET status=?,error=? WHERE id=? AND status=?', response.status === 429 || response.status >= 500 ? 'pending' : 'failed', error, job.id, 'pending');
      }
    } catch {
      if (!closed) run("UPDATE notification_deliveries SET error=? WHERE id=? AND status='pending'", 'เชื่อมต่อ LINE ไม่สำเร็จ ระบบจะลองใหม่', job.id);
    }
  }
  async function tick() {
    if (closed || active || !ready()) return;
    active = true;
    try {
      const day = bangkokDay(now());
      for (const s of all('SELECT * FROM notification_settings WHERE enabled=1 AND target IS NOT NULL')) {
        const roomRow = get('SELECT data FROM rooms WHERE id=?', s.room);
        if (!roomRow) continue;
        const room = JSON.parse(roomRow.data), items = tasks(s.room);
        if (localTime(now()) >= '08:00:00') {
          const tomorrow = new Date(`${day}T00:00:00+07:00`); tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
          queue(s.room, 'digest', day, weeklySummary(room, items, now(), bills(s.room)), tomorrow.toISOString());
        }
        if (localTime(now()) >= '09:00:00') for (const b of bills(s.room)) if (b.due === day) queue(s.room, 'bill', `${b.id}|${b.due}`, `ค่าใช้จ่ายครบกำหนดวันนี้\n${b.title}${b.vendor ? ` · ${b.vendor}` : ''}\nยังต้องจ่าย ${baht(b.remainingCents)} บาท · บันทึกการจ่ายในเว็บได้เลย`, new Date(new Date(`${day}T23:59:00+07:00`).getTime() + 3600000).toISOString());
        for (const task of items) {
          const due = new Date(`${task.due}+07:00`);
          if (task.done || !Number.isInteger(task.reminderMinutes) || task.reminderMinutes < 0 || +now() < +due - task.reminderMinutes * 60000 || +now() > +due + 60000) continue;
          const place = placeFor(room, task), location = placeLabel(place), map = mapUrls(place).search;
          queue(s.room, 'task', `${task.id}|${task.due}|${task.reminderMinutes}`, `เตือนงานตามเวลาที่ตั้งไว้\n${task.title}\n${dateLabel(task.due)} ${task.due.slice(11)} น. (เวลาไทย)\nผู้รับผิดชอบ: ${ownerName(room, task)}${location ? `\nสถานที่: ${location}` : ''}${map ? `\nGoogle Maps: ${map}` : ''}`, new Date(Math.min(+due + 60000, +now() + 23 * 3600000)).toISOString());
        }
      }
      for (const job of all(`SELECT d.* FROM notification_deliveries d
        JOIN notification_settings s ON s.room=d.room AND s.enabled=1 AND s.target=d.target
        WHERE d.status='pending' AND d.expires>? AND (d.attempted IS NULL OR d.attempted<?)
        ORDER BY d.attempted IS NOT NULL,d.rowid LIMIT 30`, now().toISOString(), new Date(+now() - 60000).toISOString())) {
        if (closed) break;
        const s = settings(job.room);
        if (!s?.enabled || s.target !== job.target) continue;
        if (job.kind === 'task') {
          const [id, due, minutes] = job.event_key.split('|');
          const current = tasks(job.room).find(t => t.id === id);
          if (!current || current.done || current.due !== due || current.reminderMinutes !== Number(minutes)) {
            run("UPDATE notification_deliveries SET status='cancelled' WHERE id=?", job.id); continue;
          }
        }
        await deliver(job);
      }
      run("UPDATE notification_deliveries SET status='expired' WHERE status='pending' AND expires<=?", now().toISOString());
    } finally { active = false; }
  }
  async function sendTest(room) {
    if (!ready() || !settings(room)?.target) invalid(400, 'เชื่อมต่อ LINE ก่อนส่งข้อความทดสอบ');
    if (get("SELECT id FROM notification_deliveries WHERE room=? AND kind='test' AND created>?", room, new Date(+now() - 60000).toISOString())) invalid(429, 'รอ 1 นาทีก่อนส่งทดสอบอีกครั้ง');
    const key = randomUUID();
    const r = JSON.parse(get('SELECT data FROM rooms WHERE id=?', room).data);
    queue(room, 'test', key, `ข้อความทดสอบ\n${weeklySummary(r, tasks(room), now(), bills(room))}`, new Date(+now() + 3600000).toISOString());
    const job = get("SELECT * FROM notification_deliveries WHERE room=? AND kind='test' AND event_key=?", room, key);
    await deliver(job);
    if (!closed && get('SELECT status FROM notification_deliveries WHERE id=?', job.id)?.status !== 'sent') invalid(502, status(room).lastError || 'LINE ยังไม่รับข้อความ กรุณาลองใหม่');
    return status(room);
  }
  return { status, configure, pair, disconnect, webhook, tick, sendTest,
    start() { if (!ready() || timer) return; timer = setInterval(() => tick().catch(() => console.error('LINE scheduler could not complete its check.')), 30000); timer.unref(); tick().catch(() => console.error('LINE scheduler could not complete its check.')); },
    stop() { closed = true; clearInterval(timer); } };
}
