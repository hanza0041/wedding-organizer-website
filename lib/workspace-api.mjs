import { randomUUID } from 'node:crypto';
import { fail, text, integer } from './records.mjs';
import { tasksOverlap } from '../public/calendar.js';
import { createGuestOps } from './guest-ops.mjs';
import { guestColumns, csvFile } from './guest-csv.mjs';
import { createOperationsApi } from './operations-api.mjs';
import { createDocuments } from './documents.mjs';
import { canAccess } from '../public/permissions.js';
export function createWorkspaceApi({ db, records, access, media, backups, calendar, advisor, state, session, setSession, taskWork, backupKey }) {
  const guests = createGuestOps(db, records);
  const operations = createOperationsApi({ db, records, access, taskWork, media, backups, state });
  const documents = createDocuments({ records, guestOps: guests, state, readiness: operations.readiness });
  db.exec(`CREATE TABLE IF NOT EXISTS ai_history(id TEXT PRIMARY KEY,room TEXT NOT NULL REFERENCES rooms(id),question TEXT NOT NULL,answer TEXT NOT NULL,model TEXT NOT NULL,created TEXT NOT NULL,kind TEXT NOT NULL,proposal TEXT,applied INTEGER NOT NULL DEFAULT 0);`);
  const get = (sql, ...a) => db.prepare(sql).get(...a), all = (sql, ...a) => db.prepare(sql).all(...a), run = (sql, ...a) => db.prepare(sql).run(...a);
  const owner = s => access.requireAccess(s, 'private');
  const checkBackup = (s, req) => { owner(s); if (!backupKey || req.headers['x-backup-key'] !== backupKey) fail(403, 'ใส่ BACKUP_ADMIN_KEY ของเครื่องนี้ก่อนเข้าถึงข้อมูลสำรองทั้งเครื่อง'); };
  const origin = req => `${req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${req.headers.host}`;
  const qr = async value => (await import('qrcode')).default.toString(value, { type: 'svg', errorCorrectionLevel: 'M', margin: 2 });
  function conflictList(room) {
    const tasks = state({ room, role: 'bride', access: 'owner' }).tasks.filter(t => !t.done);
    const result = [];
    for (let i = 0; i < tasks.length; i++) for (let j = i + 1; j < tasks.length; j++) {
      const a = tasks[i], b = tasks[j];
      if (tasksOverlap(a, b)) result.push({ first: a.id, second: b.id, titles: [a.title, b.title] });
    }
    return result;
  }
  function history(room) { return all('SELECT id,question,answer,model,created,kind,proposal,applied FROM ai_history WHERE room=? ORDER BY created DESC,rowid DESC LIMIT 50', room).map(h => ({ ...h, proposal: h.proposal ? JSON.parse(h.proposal) : null })); }
  function saveAdvice(room, question, result, kind = 'advice', proposal = null) {
    const id = randomUUID(); run('INSERT INTO ai_history VALUES(?,?,?,?,?,?,?,?,0)', id, room, question.slice(0, 2000), result.answer, result.model, new Date().toISOString(), kind, proposal ? JSON.stringify(proposal) : null); return id;
  }
  async function publicRoute(req, res, url, json, body) {
    if (await operations.publicRoute(req, res, url, json, body)) return true;
    const parts = url.pathname.split('/').filter(Boolean);
    if (url.pathname === '/api/members/join' && req.method === 'POST') {
      let existing;
      try { existing = session(req); } catch (e) { if (e.status !== 401) throw e; }
      const invite = access.redeem(text((await body(req)).token, 'ลิงก์สมาชิก', 100, false));
      if (existing?.account) access.attach({ room: invite.room, access: invite.access, role: 'bride' }, { account: existing.account });
      const key = setSession(req, res, invite.room, 'bride'); access.setSession(key, existing?.account || null, invite.access); return json(200, { ok: true });
    }
    if (parts[1] === 'account' && ['login', 'recover'].includes(parts[2]) && req.method === 'POST') {
      if (parts.length !== 3) fail(404, 'ไม่พบคำสั่งบัญชีนี้');
      const b = await body(req);
      if (parts[2] === 'recover') return json(200, await access.recover(b));
      const login = await access.login(b); if (login.rooms) return json(200, login);
      const session = setSession(req, res, login.room, login.role); access.setSession(session, login.account, login.access); return json(200, { ok: true });
    }
    if (parts[1] !== 'public') return false;
    const [,, kind, token, action] = parts;
    if (!token || !(parts.length === 4 || parts.length === 5 && (kind === 'event' ? ['qr', 'photos'] : ['rsvp', 'checkin', 'qr']).includes(action) || kind === 'event' && parts.length === 6 && action === 'file')) fail(404, 'ไม่พบหน้าหรือคำสั่งนี้');
    if (kind === 'event') {
      const event = records.publicEvent(token);
      if (req.method === 'GET' && !action) return json(200, { event: event.event, photos: event.event.photosEnabled ? media.list(event.roomId, true) : [] });
      if (action === 'qr' && req.method === 'GET') { res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' }); res.end(await qr(`${origin(req)}/#event=${token}`)); return true; }
      if (action === 'photos' && req.method === 'POST') { if (!event.event.photosEnabled) fail(403, 'ยังไม่เปิดรับภาพ'); return json(201, media.upload(event.roomId, await body(req, 4300000), true)); }
      if (action === 'file' && parts[5] && req.method === 'GET') { if (!event.event.photosEnabled) fail(403, 'ยังไม่เปิดอัลบั้ม'); return sendFile(res, media.read(event.roomId, parts[5], true)); }
    }
    if (kind === 'guest') {
      const guest = records.publicGuest(token);
      if (req.method === 'GET' && !action) return json(200, { event: guest.event, guest: guest.guest });
      if (req.method === 'POST' && action === 'rsvp') { const data = records.rsvp(token, await body(req)); return json(200, { event: data.event, guest: data.guest }); }
      if (req.method === 'POST' && action === 'checkin') { await body(req); if (!guest.event.selfCheckinEnabled) fail(403, 'กรุณาให้ทีมต้อนรับเช็กอินเมื่อมาถึงงาน'); records.checkin(guest.roomId, guest.id, true, undefined, 'แขก: ' + guest.guest.name); return json(200, { guest: records.publicGuest(token).guest }); }
      if (req.method === 'GET' && action === 'qr') { res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' }); res.end(await qr(`${origin(req)}/#guest=${token}`)); return true; }
    }
    fail(404, 'ไม่พบหน้าหรือคำสั่งนี้');
  }
  function sendFile(res, file) { res.writeHead(200, { 'Content-Type': file.mime, 'Content-Disposition': `${file.mime.startsWith('image/') ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name)}`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(Buffer.from(file.bytes)); return true; }
  async function route(req, res, url, s, json, body) {
    const path = url.pathname, parts = path.split('/').filter(Boolean), b = async () => body(req);
    if (await operations.route(req, res, url, s, json, body)) return true;
    if (parts[1] === 'backups' && parts[2] === 'offsite') {
      checkBackup(s, req);
      if (path === '/api/backups/offsite/status' && req.method === 'GET') return json(200, backups.offsite.status());
      if (path === '/api/backups/offsite/send' && req.method === 'POST') return json(200, await backups.sendOffsite(text((await b()).id, 'รหัสสำรอง', 100, false)));
      if (parts.length === 5 && parts[4] === 'verify' && req.method === 'POST') { await b(); return json(200, await backups.offsite.verify(parts[3])); }
      if (parts.length === 5 && parts[4] === 'restore' && req.method === 'POST') { await b(); return json(201, await backups.offsite.restore(parts[3])); }
      fail(404, 'ไม่พบคำสั่งสำรองนอกเครื่อง');
    }
    const downloadCsv = (name, data) => { res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}.csv"`, 'Cache-Control': 'private, no-store' }); res.end(data); return true; };
    if (parts[1] === 'documents' && req.method === 'GET') {
      if (parts.length !== 3 || !Object.hasOwn(documents.areas, parts[2])) fail(404, 'ไม่พบเอกสารนี้');
      access.requireAccess(s, documents.areas[parts[2]], false);
      const html = documents.build(parts[2], s);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'", ...(url.searchParams.get('download') === '1' ? { 'Content-Disposition': `attachment; filename="wedding-${parts[2]}.html"` } : {}) });
      res.end(html); return true;
    }
    if (parts[1] === 'checkin') {
      access.requireAccess(s, 'checkin', req.method !== 'GET');
      if (path === '/api/checkin' && req.method === 'GET') return json(200, guests.reception(s.room, Object.fromEntries(url.searchParams)));
      if (path === '/api/checkin/scan' && req.method === 'POST') return json(200, guests.scan(s.room, (await b()).code));
      if (parts.length === 3 && parts[2] !== 'scan' && req.method === 'POST') return json(200, guests.arrive(s, parts[2], await b()));
      fail(404, 'ไม่พบคำสั่งเช็กอินนี้');
    }
    if (parts[1] === 'guest-tools') {
      const readOnly = req.method === 'GET' && ['/api/guest-tools/export', '/api/guest-tools/catering', '/api/guest-tools/catering/export'].includes(path);
      access.requireAccess(s, 'guests', !readOnly);
      if (path === '/api/guest-tools/template' && req.method === 'GET') return downloadCsv('guests-template', csvFile([guestColumns, ['ตัวอย่าง ครอบครัว', 'both', 2, 'pending', '', '', '', '', '', '', '', 'ลบแถวตัวอย่างก่อนนำเข้า']]));
      if (path === '/api/guest-tools/import/preview' && req.method === 'POST') return json(200, guests.importPreview(s, await body(req, 1100000)));
      if (path === '/api/guest-tools/import/apply' && req.method === 'POST') return json(201, guests.importApply(s, await b()));
      if (path === '/api/guest-tools/export' && req.method === 'GET') return downloadCsv('guests', guests.guestsCsv(s.room, Object.fromEntries(url.searchParams)));
      if (path === '/api/guest-tools/catering' && req.method === 'GET') return json(200, guests.catering(s.room));
      if (path === '/api/guest-tools/catering/export' && req.method === 'GET') return downloadCsv('catering', guests.cateringCsv(s.room));
      if (path === '/api/guest-tools/followups' && req.method === 'GET') { const result = guests.followups(s.room); if (s.access !== 'owner') result.settings = { rsvpDeadline: result.settings.rsvpDeadline }; return json(200, result); }
      if (parts.length === 4 && parts[2] === 'followups' && req.method === 'POST') return json(201, guests.followup(s, parts[3], await b()));
      if (parts.length === 4 && parts[2] === 'message' && req.method === 'GET') return json(200, guests.message(s.room, parts[3], origin(req)));
      if (parts.length === 4 && parts[2] === 'links' && req.method === 'GET') return json(200, guests.links(s.room, parts[3], origin(req)));
      if (parts.length === 4 && parts[2] === 'card-qr' && req.method === 'GET') { const link = guests.links(s.room, parts[3], origin(req)); if (!link.cardUrl) fail(400, 'ตั้ง URL การ์ดก่อน'); res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' }); res.end(await qr(link.cardUrl)); return true; }
      fail(404, 'ไม่พบเครื่องมือแขกนี้');
    }
    if (['files', 'members'].includes(parts[1]) && parts.length > 3) fail(404, 'ไม่พบคำสั่งนี้');
    if (parts[1] === 'backups' && !(parts.length === 2 || parts.length === 3 || parts.length === 4 && parts[3] === 'restore')) fail(404, 'ไม่พบคำสั่งสำรองข้อมูลนี้');
    if (parts[1] === 'ai' && ['history', 'quotations'].includes(parts[2]) && parts.length !== 3) fail(404, 'ไม่พบคำสั่ง AI นี้');
    if (parts[1] === 'manage' && parts.length > 4 && !(parts.length === 5 && req.method === 'POST' && (parts[2] === 'guests' && parts[4] === 'checkin' || parts[2] === 'timeline' && parts[4] === 'shift'))) fail(404, 'ไม่พบคำสั่งนี้');
    if (parts[1] === 'calendar' && !['/api/calendar', '/api/calendar/status', '/api/calendar/connect', '/api/calendar/callback', '/api/calendar/configure', '/api/calendar/sync'].includes(path)) fail(404, 'ไม่พบคำสั่งปฏิทินนี้');
    if (path === '/api/account/profile' && req.method === 'GET') return json(200, access.profile(s));
    if (path === '/api/account/register' && req.method === 'POST') return json(201, await access.register(s, await b()));
    if (path === '/api/account/link' && req.method === 'POST') {
      const data = await b(), login = await access.login(data);
      if (login.rooms) fail(400, 'เลือกแผนบัญชีด้วย room ก่อน');
      const current = session(req);
      access.attach(current, login);
      run('INSERT INTO session_access VALUES(?,?,?) ON CONFLICT(token) DO UPDATE SET account=excluded.account,access=excluded.access', current.token, login.account, current.access);
      return json(200, { ok: true });
    }
    if (path === '/api/account/logout' && req.method === 'POST') { await b(); run('DELETE FROM session_access WHERE token=?', s.token); run('DELETE FROM sessions WHERE token=?', s.token); res.setHeader('Set-Cookie', 'wedding_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'); return json(200, { ok: true }); }
    if (path === '/api/members/invite' && req.method === 'POST') return json(201, access.invite(s, await b()));
    if (parts[1] === 'members' && parts[2] && req.method === 'DELETE') { await b(); access.revoke(s, parts[2]); return json(200, { ok: true }); }
    if (path === '/api/manage' && req.method === 'GET') {
      const data = Object.fromEntries(['guests', 'tables', 'vendors', 'timeline', 'gifts'].map(kind => [kind, canAccess(s.access, kind) ? records.list(s.room, kind) : []]));
      const settings = s.access === 'owner' ? records.settings(s.room) : s.access === 'guest_manager' ? (() => { const { published, cardUrl, rsvpDeadline } = records.settings(s.room); return { published, cardUrl, rsvpDeadline }; })() : {};
      return json(200, { ...data, settings, profile: access.profile(s), files: s.access === 'owner' ? media.list(s.room) : [], calendar: s.access === 'owner' ? calendar.status(s.room) : null, conflicts: canAccess(s.access, 'tasks') ? conflictList(s.room) : [], aiHistory: s.access === 'owner' ? history(s.room) : [] });
    }
    if (path === '/api/manage/settings' && req.method === 'PATCH') { owner(s); return json(200, records.eventSettings(s.room, await body(req, 40000))); }
    if (parts[1] === 'manage' && ['guests', 'tables', 'vendors', 'timeline', 'gifts'].includes(parts[2])) {
      const kind = parts[2], id = parts[3];
      access.requireAccess(s, kind === 'guests' && parts[4] === 'checkin' ? 'checkin' : kind, req.method !== 'GET');
      if (req.method === 'GET') return json(200, { items: records.list(s.room, kind) });
      if (req.method === 'POST' && !id) return json(201, records.save(s.room, kind, await b(), '', s));
      if (req.method === 'PATCH' && id) {
        const input = await b();
        if (kind === 'guests' && s.access === 'guest_manager') {
          const old = records.find(s.room, kind, id), arrived = old.checkedCount ?? (old.checkedInAt ? old.attending : 0);
          if (arrived && (input.rsvp && input.rsvp !== 'yes' || input.attending !== undefined && input.attending < arrived || input.seats !== undefined && input.seats < arrived)) fail(403, 'แขกนี้เช็กอินแล้ว ให้เจ้าของงานหรือทีมต้อนรับแก้จำนวนเช็กอินก่อน');
        }
        return json(200, records.save(s.room, kind, input, id, s));
      }
      if (req.method === 'DELETE' && id) { await b(); records.remove(s.room, kind, id, s); return json(200, { ok: true }); }
      if (req.method === 'POST' && kind === 'guests' && parts[4] === 'checkin') { const checked = (await b()).checked ?? true; if (typeof checked !== 'boolean') fail(400, 'สถานะเช็กอินไม่ถูกต้อง'); return json(200, records.checkin(s.room, id, checked, undefined, s)); }
      if (req.method === 'POST' && kind === 'timeline' && parts[4] === 'shift') return json(200, { items: records.shift(s.room, id, (await b()).minutes, s) });
    }
    if (parts[1] === 'files') {
      owner(s); if (req.method === 'POST' && !parts[2]) return json(201, media.upload(s.room, await body(req, 4300000)));
      if (req.method === 'GET' && parts[2]) return sendFile(res, media.read(s.room, parts[2]));
      if (req.method === 'PATCH' && parts[2]) { media.moderate(s.room, parts[2], (await b()).status); return json(200, { ok: true }); }
      if (req.method === 'DELETE' && parts[2]) { await b(); media.remove(s.room, parts[2]); return json(200, { ok: true }); }
    }
    if (parts[1] === 'backups') {
      checkBackup(s, req);
      if (path === '/api/backups' && req.method === 'GET') return json(200, { items: backups.list() });
      if (path === '/api/backups' && req.method === 'POST') { await b(); return json(201, await backups.create()); }
      if (parts[3] === 'restore' && req.method === 'POST') { await b(); return json(201, await backups.restore(parts[2])); }
      if (parts[2] && req.method === 'GET') {
        const bytes = backups.download(parts[2]);
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="wedding-backup.sqlite"' });
        res.end(bytes); return true;
      }
    }
    if (parts[1] === 'calendar') {
      owner(s);
      if (parts[2] === 'status' && req.method === 'GET') return json(200, calendar.status(s.room));
      if (parts[2] === 'connect' && req.method === 'POST') { await b(); return json(200, { url: calendar.authorize(s) }); }
      if (parts[2] === 'callback' && req.method === 'GET') { if (url.searchParams.get('error')) { res.writeHead(303, { Location: '/#calendar=denied' }); res.end(); return true; } await calendar.callback(s, url.searchParams.get('code'), url.searchParams.get('state')); res.writeHead(303, { Location: '/#calendar=connected' }); res.end(); return true; }
      if (parts[2] === 'configure' && req.method === 'PATCH') return json(200, calendar.configure(s.room, (await b()).enabled));
      if (parts[2] === 'sync' && req.method === 'POST') { await b(); if (!calendar.status(s.room).enabled) fail(400, 'เปิดซิงก์อัตโนมัติก่อนเริ่มซิงก์'); calendar.sync(s.room).catch(() => {}); return json(202, { queued: true }); }
      if (path === '/api/calendar' && req.method === 'DELETE') { await b(); return json(200, calendar.disconnect(s.room)); }
    }
    if (parts[1] === 'ai' && parts[2] === 'history' && req.method === 'GET') { owner(s); return json(200, { items: history(s.room) }); }
    if (parts[1] === 'ai' && parts[2] === 'proposals' && req.method === 'POST') {
      if (!['/api/ai/proposals', '/api/ai/proposals/apply'].includes(path)) fail(404, 'ไม่พบคำสั่งข้อเสนองานนี้');
      owner(s); const data = await b(), items = [];
      if (parts[3] === 'apply') {
        const record = get("SELECT * FROM ai_history WHERE id=? AND room=? AND kind='tasks'", text(data.id, 'รหัสข้อเสนอ', 100, false), s.room); if (!record) fail(404, 'ไม่พบข้อเสนองาน'); if (record.applied) fail(409, 'เพิ่มข้อเสนอนี้แล้ว');
        const proposed = JSON.parse(record.proposal); if (!Array.isArray(data.selected) || !data.selected.length) fail(400, 'เลือกรายการก่อนเพิ่ม');
        const selected = [...new Set(data.selected)].map(i => { integer(i, 0, proposed.length - 1, 'ลำดับ'); return proposed[i]; });
        records.atomic(() => {
          if (!run('UPDATE ai_history SET applied=1 WHERE id=? AND applied=0', record.id).changes) fail(409, 'เพิ่มข้อเสนอนี้แล้ว');
          let order = get("SELECT MAX(COALESCE(MAX(json_extract(data,'$.order')),0),COUNT(*)) AS n FROM tasks WHERE room=? AND NOT EXISTS(SELECT 1 FROM record_trash x WHERE x.entity=tasks.id AND x.room=tasks.room)", s.room).n;
          if (order + selected.length > 10000) fail(400, 'ลำดับงานเต็มถึง 10000 แล้ว กรุณาจัดลำดับใหม่ก่อนเพิ่มงาน');
          for (const t of selected) { const id = randomUUID(); taskWork.write(s.room, id, { ...t, order: ++order, done: false, reminderMinutes: null, notes: '', location: '', locationAddress: '', mapUrl: '' }, s); items.push(id); }
        });
        return json(201, { ids: items });
      }
      const result = await advisor.advice(s.room, state(s), { ...data, question: `${text(data.question, 'คำถาม', 1200, false)}\nตอบเป็น JSON เท่านั้น รูปแบบ {"tasks":[{"title":"งาน","topic":"vision","owner":"both","due":"YYYY-MM-DDTHH:mm"}]} ไม่เกิน 10 งาน`, format: 'json' });
      owner(session(req));
      let parsed; try { parsed = JSON.parse(result.answer.replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { fail(502, 'โมเดลไม่ได้ส่งรายการงานรูปแบบ JSON ลองถามสั้นลง'); }
      if (!Array.isArray(parsed?.tasks) || !parsed.tasks.length || parsed.tasks.length > 10) fail(502, 'รายการงานจากโมเดลไม่ถูกต้อง');
      const { datetime } = await import('./records.mjs');
      let proposal;
      try { proposal = parsed.tasks.map(t => { if (!t || typeof t !== 'object' || Array.isArray(t)) fail(400, 'รายการงานไม่ถูกต้อง'); return { title: text(t.title, 'ชื่องาน', 200, false), topic: ['vision', 'budget', 'venue', 'guests', 'ceremony', 'outfits', 'vendors', 'day'].includes(t.topic) ? t.topic : 'vision', owner: ['bride', 'groom', 'both'].includes(t.owner) ? t.owner : 'both', due: datetime(t.due) }; }); }
      catch { fail(502, 'โมเดลส่งชื่องานหรือวันเวลาไม่ถูกต้อง กรุณาลองขอข้อเสนอใหม่'); }
      return json(201, { id: saveAdvice(s.room, data.question, result, 'tasks', proposal), tasks: proposal });
    }
    if (parts[1] === 'ai' && parts[2] === 'quotations' && req.method === 'POST') {
      owner(s); const data = await body(req, 60000); const ids = data.files ?? [];
      if (!Array.isArray(ids) || ids.length > 3 || ids.some(id => typeof id !== 'string')) fail(400, 'เลือกเอกสารไม่เกิน 3 ไฟล์');
      let content = text(data.text ?? '', 'ข้อความใบเสนอราคา', 14000);
      for (const id of ids) content += `\nเอกสาร: ${media.read(s.room, id).name}\n${await media.extract(s.room, id)}`;
      if (!content.trim()) fail(400, 'เลือกเอกสาร PDF/TXT หรือวางข้อความใบเสนอราคา');
      const result = await advisor.advice(s.room, state(s), { question: 'เปรียบเทียบใบเสนอราคา แยกราคา สิ่งที่รวม/ไม่รวม เงื่อนไขมัดจำ และคำถามที่ยังขาด อย่าสร้างตัวเลขที่ไม่มีในเอกสาร', model: data.model, includeContext: true, documentText: content.slice(0, 18000) });
      owner(session(req));
      return json(200, { ...result, id: saveAdvice(s.room, 'วิเคราะห์ใบเสนอราคา', result, 'quotation') });
    }
    return false;
  }
  return { route, publicRoute, history, saveAdvice };
}
