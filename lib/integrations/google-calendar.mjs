import { ensureHistorySchema } from '../core/change-history.mjs';
import { randomBytes, createHash, createCipheriv, createDecipheriv } from 'node:crypto';
import { taskPlace, placeLabel } from '../../public/js/locations.js';
import { fail } from '../core/records.mjs';
export function createGoogleCalendar(db, { env = process.env, fetchImpl = fetch, now = () => new Date() } = {}) {
  ensureHistorySchema(db);
  db.exec(`CREATE TABLE IF NOT EXISTS google_connections(room TEXT PRIMARY KEY REFERENCES rooms(id),tokens TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 0,lastSynced TEXT,error TEXT);
    CREATE TABLE IF NOT EXISTS google_states(hash TEXT PRIMARY KEY,room TEXT NOT NULL,session TEXT NOT NULL,expires TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS google_events(room TEXT NOT NULL,task TEXT NOT NULL,event TEXT NOT NULL,fingerprint TEXT NOT NULL,PRIMARY KEY(room,task));`);
  const get = (sql, ...a) => db.prepare(sql).get(...a), all = (sql, ...a) => db.prepare(sql).all(...a), run = (sql, ...a) => db.prepare(sql).run(...a);
  const hash = text => createHash('sha256').update(text).digest('hex');
  const active = new Set(); const controller = new AbortController(); let timer, closed = false;
  const revisions = new Map();
  const revision = room => revisions.get(room) || 0;
  const invalidate = room => revisions.set(room, revision(room) + 1);
  function configured() { return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && (env.GOOGLE_REDIRECT_URI || env.PUBLIC_BASE_URL) && env.APP_SECRET?.length >= 32); }
  function redirect() { return env.GOOGLE_REDIRECT_URI || `${env.PUBLIC_BASE_URL.replace(/\/$/, '')}/api/calendar/callback`; }
  function encrypt(data) { const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', Buffer.from(hash(env.APP_SECRET), 'hex'), iv); const bytes = Buffer.concat([cipher.update(JSON.stringify(data)), cipher.final()]); return Buffer.concat([iv, cipher.getAuthTag(), bytes]).toString('base64'); }
  function decrypt(data) { const bytes = Buffer.from(data, 'base64'), decipher = createDecipheriv('aes-256-gcm', Buffer.from(hash(env.APP_SECRET), 'hex'), bytes.subarray(0, 12)); decipher.setAuthTag(bytes.subarray(12, 28)); return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString()); }
  async function request(url, options = {}) { return fetchImpl(url, { ...options, redirect: 'error', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]) }); }
  function status(room) { const row = get('SELECT enabled,lastSynced,error FROM google_connections WHERE room=?', room); return { configured: configured(), connected: Boolean(row), enabled: Boolean(row?.enabled), lastSynced: row?.lastSynced || null, error: row?.error || null, syncing: active.has(room), redirectUri: configured() ? redirect() : null }; }
  function authorize(s) {
    if (!configured()) fail(503, 'ตั้ง Google OAuth และ APP_SECRET ใน .env ก่อน');
    const state = randomBytes(24).toString('base64url');
    run('DELETE FROM google_states WHERE expires<?', now().toISOString());
    run('INSERT INTO google_states VALUES(?,?,?,?)', hash(state), s.room, s.token, new Date(+now() + 600000).toISOString());
    return 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, redirect_uri: redirect(), response_type: 'code', scope: 'https://www.googleapis.com/auth/calendar.events', access_type: 'offline', prompt: 'consent', state });
  }
  async function callback(s, code, state) {
    if (!configured() || typeof code !== 'string' || code.length > 4000 || typeof state !== 'string') fail(400, 'Google callback ไม่ถูกต้อง');
    const row = get('SELECT * FROM google_states WHERE hash=? AND room=? AND session=? AND expires>?', hash(state), s.room, s.token, now().toISOString());
    if (!row) fail(400, 'การเชื่อมต่อหมดอายุหรือไม่ได้เริ่มจากแผนนี้');
    run('DELETE FROM google_states WHERE hash=?', hash(state));
    invalidate(s.room);
    const version = revision(s.room);
    const response = await request('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: redirect(), grant_type: 'authorization_code' }) });
    if (!response.ok) fail(502, 'แลกสิทธิ์ Google ไม่สำเร็จ กรุณาเริ่มเชื่อมต่อใหม่');
    const tokens = await response.json(); if (!tokens.refresh_token || !tokens.access_token) fail(502, 'Google ไม่ได้ให้สิทธิ์ใช้งานต่อเนื่อง กรุณาเชื่อมต่อใหม่');
    if (closed || revision(s.room) !== version) fail(409, 'สถานะการเชื่อมต่อ Google เปลี่ยนแล้ว กรุณาเริ่มเชื่อมต่อใหม่');
    run('INSERT INTO google_connections(room,tokens) VALUES(?,?) ON CONFLICT(room) DO UPDATE SET tokens=excluded.tokens,enabled=0,error=NULL', s.room, encrypt({ refresh: tokens.refresh_token, access: tokens.access_token, expires: +now() + tokens.expires_in * 1000 }));
    invalidate(s.room);
    run("UPDATE google_events SET fingerprint='' WHERE room=?", s.room);
    return status(s.room);
  }
  async function accessToken(room, row) {
    let tokens; try { tokens = decrypt(row.tokens); } catch { fail(503, 'ถอดสิทธิ์ Google ไม่ได้ ตรวจ APP_SECRET เดิมหรือเชื่อมต่อใหม่'); }
    if (tokens.expires > +now() + 60000) return tokens.access;
    const response = await request('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ refresh_token: tokens.refresh, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, grant_type: 'refresh_token' }) });
    if (!response.ok) fail(502, 'Google หมดสิทธิ์เชื่อมต่อ กรุณาเชื่อมต่อใหม่');
    const result = await response.json(); if (!result.access_token) fail(502, 'Google ไม่ส่ง access token');
    if (closed) return null;
    tokens = { ...tokens, access: result.access_token, refresh: result.refresh_token || tokens.refresh, expires: +now() + result.expires_in * 1000 };
    const updated = run('UPDATE google_connections SET tokens=? WHERE room=? AND tokens=? AND enabled=1', encrypt(tokens), room, row.tokens);
    return updated.changes ? tokens.access : null;
  }
  async function sync(room) {
    if (closed || active.has(room) || !configured()) return;
    const row = get('SELECT * FROM google_connections WHERE room=? AND enabled=1', room); if (!row) return;
    const version = revision(room);
    const isCurrent = () => !closed && revision(room) === version && Boolean(get('SELECT room FROM google_connections WHERE room=? AND enabled=1', room));
    active.add(room);
    try {
      const token = await accessToken(room, row); if (!isCurrent() || !token) return;
      const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
      const base = 'https://www.googleapis.com/calendar/v3/calendars/' + encodeURIComponent(env.GOOGLE_CALENDAR_ID || 'primary') + '/events';
      const tasks = all('SELECT id,data FROM tasks WHERE room=? AND NOT EXISTS(SELECT 1 FROM record_trash x WHERE x.entity=tasks.id AND x.room=tasks.room)', room).map(t => ({ id: t.id, ...JSON.parse(t.data) })).filter(t => !t.done);
      const people = get("SELECT name FROM sqlite_master WHERE type='table' AND name='work_people'") ? all('SELECT id,name FROM work_people WHERE room=?', room) : [];
      for (const task of tasks) {
        if (!isCurrent()) return;
        const start = new Date(`${task.due}+07:00`), end = task.end ? new Date(`${task.end}+07:00`) : new Date(+start + 3600000);
        const assignee = people.find(p => p.id === task.assigneeId)?.name;
        const event = { summary: task.title, description: `จากแผนงานแต่ง ever after.\n${assignee ? `ผู้รับงาน: ${assignee}\n` : ''}${task.notes || ''}`, location: placeLabel(taskPlace(task)), start: { dateTime: start.toISOString(), timeZone: 'Asia/Bangkok' }, end: { dateTime: end.toISOString(), timeZone: 'Asia/Bangkok' }, reminders: { useDefault: false, overrides: Number.isInteger(task.reminderMinutes) ? [{ method: 'popup', minutes: task.reminderMinutes }] : [] } };
        const fingerprint = hash(JSON.stringify({ calendar: env.GOOGLE_CALENDAR_ID || 'primary', event })), previous = get('SELECT * FROM google_events WHERE room=? AND task=?', room, task.id);
        if (previous?.fingerprint === fingerprint) continue;
        const id = previous?.event || 'ea' + hash(`${room}:${task.id}`);
        let response = previous ? await request(`${base}/${id}?sendUpdates=none`, { method: 'PUT', headers, body: JSON.stringify(event) }) : null;
        if (!isCurrent()) return;
        if (!response || response.status === 404) response = await request(`${base}?sendUpdates=none`, { method: 'POST', headers, body: JSON.stringify({ ...event, id }) });
        if (!isCurrent()) return;
        if (response.status === 409) response = await request(`${base}/${id}?sendUpdates=none`, { method: 'PUT', headers, body: JSON.stringify(event) });
        if (!isCurrent()) return;
        if (!response.ok) fail(502, `Google Calendar บันทึกงานไม่สำเร็จ (${response.status})`);
        if (closed) return;
        run('INSERT INTO google_events VALUES(?,?,?,?) ON CONFLICT(room,task) DO UPDATE SET event=excluded.event,fingerprint=excluded.fingerprint', room, task.id, id, fingerprint);
      }
      for (const mapped of all('SELECT * FROM google_events WHERE room=?', room)) {
        if (!isCurrent()) return;
        if (tasks.some(t => t.id === mapped.task)) continue;
        const response = await request(`${base}/${mapped.event}?sendUpdates=none`, { method: 'DELETE', headers });
        if (!isCurrent()) return;
        if (!response.ok && ![404, 410].includes(response.status)) fail(502, 'Google Calendar ลบงานที่ยกเลิกไม่สำเร็จ');
        if (closed) return; run('DELETE FROM google_events WHERE room=? AND task=?', room, mapped.task);
      }
      run('UPDATE google_connections SET lastSynced=?,error=NULL WHERE room=?', now().toISOString(), room);
    } catch (e) { if (isCurrent()) run('UPDATE google_connections SET error=? WHERE room=?', e.status ? e.message : 'เชื่อมต่อ Google Calendar ไม่สำเร็จ กรุณาลองใหม่', room); }
    finally { active.delete(room); }
  }
  return { status, authorize, callback, sync,
    configure(room, enabled) { if (typeof enabled !== 'boolean') fail(400, 'สถานะไม่ถูกต้อง'); if (!get('SELECT room FROM google_connections WHERE room=?', room)) fail(400, 'เชื่อมต่อ Google ก่อน'); run('UPDATE google_connections SET enabled=? WHERE room=?', Number(enabled), room); invalidate(room); return status(room); },
    disconnect(room) { run('DELETE FROM google_connections WHERE room=?', room); invalidate(room); return status(room); },
    start() { timer = setInterval(() => { for (const r of all('SELECT room FROM google_connections WHERE enabled=1')) sync(r.room).catch(() => {}); }, 60000); timer.unref(); },
    stop() { closed = true; clearInterval(timer); controller.abort(); } };
}
