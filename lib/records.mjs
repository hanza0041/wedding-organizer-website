import { randomUUID, randomBytes } from 'node:crypto';
import { createChangeHistory } from './change-history.mjs';
import { plannedSeats } from '../public/guest-utils.js';

export const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
export const text = (v, label, max = 200, empty = true) => {
  if (typeof v !== 'string' || v.length > max || (!empty && !v.trim())) fail(400, `${label}ไม่ถูกต้อง`);
  return v.trim();
};
export const integer = (v, min, max, label) => Number.isSafeInteger(v) && v >= min && v <= max ? v : fail(400, `${label}ไม่ถูกต้อง`);
export const checkedCount = g => Number.isInteger(g.checkedCount) ? g.checkedCount : g.checkedInAt ? g.attending : 0;
export function dateOnly(value, label = 'วันที่') {
  const v = text(value, label, 10);
  if (v && (!/^\d{4}-\d{2}-\d{2}$/.test(v) || !Number.isFinite(+new Date(`${v}T00:00:00Z`)) || new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) !== v)) fail(400, `${label}ไม่ถูกต้อง`);
  return v;
}
const choice = (v, values, label) => values.includes(v) ? v : fail(400, `${label}ไม่ถูกต้อง`);
function invitationUrl(value) {
  const raw = text(value, 'URL การ์ดเชิญ', 2048);
  if (!raw) return '';
  let url;
  try { url = new URL(raw); } catch { fail(400, 'ใส่ URL การ์ดเชิญแบบเต็ม โดยขึ้นต้นด้วย https:// หรือ http://'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || /[\u0000-\u001f\u007f]/.test(raw) || url.href.length > 2048) fail(400, 'ใช้ลิงก์ HTTP หรือ HTTPS ที่ไม่มีชื่อผู้ใช้และรหัสผ่านใน URL');
  return url.href;
}
export function datetime(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) fail(400, 'วันเวลาไม่ถูกต้อง');
  const d = new Date(`${v}+07:00`);
  if (!Number.isFinite(+d) || new Date(+d + 7 * 3600000).toISOString().slice(0, 16) !== v) fail(400, 'วันเวลาไม่ถูกต้อง');
  return v;
}
export function createRecords(db) {
  const history = createChangeHistory(db);
  db.exec(`CREATE TABLE IF NOT EXISTS extra_records(id TEXT PRIMARY KEY,room TEXT NOT NULL REFERENCES rooms(id),kind TEXT NOT NULL,data TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1,created TEXT NOT NULL,token TEXT UNIQUE);
    CREATE INDEX IF NOT EXISTS extra_room ON extra_records(room,kind);
    CREATE TABLE IF NOT EXISTS event_settings(room TEXT PRIMARY KEY REFERENCES rooms(id),data TEXT NOT NULL,token TEXT UNIQUE NOT NULL);`);
  const get = (sql, ...a) => db.prepare(sql).get(...a), all = (sql, ...a) => db.prepare(sql).all(...a), run = (sql, ...a) => db.prepare(sql).run(...a);
  let depth = 0;
  const transaction = fn => { if (depth) return fn(); db.exec('BEGIN IMMEDIATE'); depth++; try { const result = fn(); db.exec('COMMIT'); return result; } catch (e) { db.exec('ROLLBACK'); throw e; } finally { depth--; } };
  const unpack = r => r && ({ id: r.id, ...JSON.parse(r.data), version: r.version, token: r.token });
  const live = "NOT EXISTS(SELECT 1 FROM record_trash x WHERE x.entity=extra_records.id AND x.room=extra_records.room)";
  const list = (room, kind) => all(`SELECT * FROM extra_records WHERE room=? AND kind=? AND ${live} ORDER BY created,rowid`, room, kind).map(unpack);
  const find = (room, kind, id) => unpack(get(`SELECT * FROM extra_records WHERE room=? AND kind=? AND id=? AND ${live}`, room, kind, id)) || fail(404, 'ไม่พบรายการนี้');
  const snapshot = g => { if (!g?.id) return null; const { id, token, version, ...data } = g; return { data, version }; };
  const settings = room => { const r = get('SELECT * FROM event_settings WHERE room=?', room); const defaults = { version: 0, cardUrl: '', rsvpDeadline: '', selfCheckinEnabled: true, published: false, title: '', story: '', dressCode: '', parking: '', faq: '', photosEnabled: false }; return r ? { ...defaults, ...JSON.parse(r.data), token: r.token } : defaults; };
  function validate(room, kind, b, old = {}) {
    const value = key => b[key] ?? old[key];
    const str = (key, max = 200, empty = true) => text(value(key) ?? '', key, max, empty);
    if (kind === 'guests') {
      const seats = integer(value('seats') ?? 1, 1, 20, 'จำนวนที่เชิญ');
      const rsvp = choice(value('rsvp') ?? 'pending', ['pending', 'yes', 'no'], 'การตอบรับ');
      const attending = rsvp === 'yes' ? integer(b.attending ?? (old.rsvp === 'yes' ? old.attending : seats), 1, seats, 'จำนวนที่มา') : 0;
      const tableId = str('tableId', 100);
      if (tableId) {
        const table = find(room, 'tables', tableId);
        const used = list(room, 'guests').filter(g => g.id !== old.id && g.tableId === tableId).reduce((n, g) => n + plannedSeats(g), 0);
        if (used + plannedSeats({ rsvp, seats, attending }) > table.capacity) fail(409, 'ที่นั่งยืนยันและที่นั่งร่างเกินความจุโต๊ะ กรุณาเลือกโต๊ะอื่น');
      }
      const meals = value('mealCounts') ?? [];
      if (!Array.isArray(meals) || meals.length > 20) fail(400, 'ระบุจำนวนอาหารไม่เกิน 20 เมนู');
      const mealCounts = rsvp === 'yes' ? meals.map(m => { if (!m || typeof m !== 'object') fail(400, 'ข้อมูลอาหารไม่ถูกต้อง'); return { name: text(m.name, 'เมนู', 100, false), count: integer(m.count, 1, 20, 'จำนวนอาหาร') }; }) : [];
      if (mealCounts.reduce((n, m) => n + m.count, 0) > attending) fail(400, 'จำนวนอาหารเกินผู้ร่วมงาน กรุณาปรับจำนวนแต่ละเมนู');
      const arrived = rsvp === 'yes' ? Math.min(checkedCount(old) || 0, attending) : 0;
      return { name: str('name', 120, false), side: choice(value('side') ?? 'both', ['bride', 'groom', 'both'], 'ฝ่าย'), seats, rsvp, attending, tableId, meal: str('meal'), mealCounts, dietary: str('dietary', 500), phone: str('phone', 80), email: str('email'), notes: str('notes', 1000), checkedCount: arrived, checkedInAt: arrived ? old.checkedInAt || null : null };
    }
    if (kind === 'tables') {
      const capacity = integer(value('capacity') ?? 10, 1, 100, 'จำนวนที่นั่ง');
      const used = list(room, 'guests').filter(g => g.tableId === old.id).reduce((n, g) => n + plannedSeats(g), 0);
      if (capacity < used) fail(409, 'จำนวนที่นั่งน้อยกว่าแขกที่จัดไว้แล้ว');
      return { name: str('name', 120, false), capacity, x: integer(value('x') ?? 0, 0, 10000, 'ตำแหน่ง'), y: integer(value('y') ?? 0, 0, 10000, 'ตำแหน่ง'), notes: str('notes', 1000) };
    }
    if (kind === 'vendors') return { name: str('name', 200, false), category: str('category', 100), contact: str('contact', 500), package: str('package', 2000), priceCents: integer(value('priceCents') ?? 0, 0, 1e12, 'ราคา'), capacity: integer(value('capacity') ?? 0, 0, 100000, 'รองรับแขก'), status: choice(value('status') ?? 'shortlist', ['shortlist', 'contacted', 'quoted', 'booked', 'declined'], 'สถานะ'), notes: str('notes', 2000) };
    if (kind === 'timeline') {
      const start = datetime(value('start')), end = datetime(value('end'));
      if (end <= start) fail(400, 'เวลาจบต้องอยู่หลังเวลาเริ่ม');
      return { title: str('title', 200, false), start, end, responsible: str('responsible', 200), contact: str('contact', 200), location: str('location', 500), status: choice(value('status') ?? 'planned', ['planned', 'active', 'done'], 'สถานะ'), notes: str('notes', 2000) };
    }
    if (kind === 'gifts') {
      const guestId = str('guestId', 100); if (guestId) find(room, 'guests', guestId);
      const thanked = value('thanked') ?? false;
      if (typeof thanked !== 'boolean') fail(400, 'สถานะขอบคุณไม่ถูกต้อง');
      return { name: str('name', 120, false), guestId, amountCents: integer(value('amountCents') ?? 0, 0, 1e12, 'ยอดซอง'), gift: str('gift', 500), thanked, notes: str('notes', 1000) };
    }
    fail(404, 'ไม่มีหมวดข้อมูลนี้');
  }
  function save(room, kind, b, id = '', actor) {
    return transaction(() => {
      const old = id ? find(room, kind, id) : {};
      if (id && b.version !== old.version) fail(409, 'รายการนี้ถูกแก้ไขแล้ว เปิดใหม่เพื่อดูข้อมูลล่าสุด');
      const data = validate(room, kind, b, old);
      if (id) run('UPDATE extra_records SET data=?,version=version+1 WHERE id=? AND room=?', JSON.stringify(data), id, room);
      else { id = randomUUID(); run('INSERT INTO extra_records VALUES(?,?,?,?,?,?,?)', id, room, kind, JSON.stringify(data), 1, new Date().toISOString(), kind === 'guests' ? randomBytes(24).toString('base64url') : null); }
      const result = find(room, kind, id); history.record(room, kind, id, old.id ? 'updated' : 'created', snapshot(old), snapshot(result), actor); return result;
    });
  }
  function remove(room, kind, id, actor) {
    const old = find(room, kind, id);
    if (kind === 'tables' && list(room, 'guests').some(g => g.tableId === id)) fail(409, 'ย้ายแขกออกจากโต๊ะก่อนลบ');
    if (kind === 'guests' && list(room, 'gifts').some(g => g.guestId === id)) fail(409, 'แขกนี้มีประวัติของขวัญ กรุณาเก็บรายชื่อไว้');
    if (kind === 'guests' && checkedCount(find(room, kind, id))) fail(409, 'แขกนี้เช็กอินแล้ว กรุณาเก็บรายชื่อไว้');
    transaction(() => history.archive(room, kind, id, snapshot(old), actor));
  }
  function checkin(room, id, checked = true, count, actor) {
    const old = find(room, 'guests', id);
    if (checked && old.rsvp !== 'yes') fail(409, 'ยืนยันตอบรับร่วมงานก่อนเช็กอิน');
    const arrived = checked ? integer(count ?? old.attending, 0, old.attending, 'จำนวนที่มาถึง') : 0;
    if (arrived === checkedCount(old)) return old;
    const data = { ...old, checkedCount: arrived, checkedInAt: arrived ? old.checkedInAt || new Date().toISOString() : null }; delete data.token; delete data.version; delete data.id;
    return transaction(() => { run('UPDATE extra_records SET data=?,version=version+1 WHERE id=? AND room=?', JSON.stringify(data), id, room); const result = find(room, 'guests', id); history.record(room, 'guests', id, 'checkin', snapshot(old), snapshot(result), actor); return result; });
  }
  function eventSettings(room, b) {
    const old = settings(room);
    if ('version' in b && b.version !== old.version) fail(409, 'หน้าเชิญถูกแก้ไขจากอีกเครื่องแล้ว เก็บข้อความที่ร่างไว้และเปิดแท็บนี้ใหม่ก่อนบันทึก');
    const data = { title: text(b.title ?? old.title, 'ชื่องาน', 200), story: text(b.story ?? old.story, 'เรื่องราว', 4000), dressCode: text(b.dressCode ?? old.dressCode, 'การแต่งกาย', 500), parking: text(b.parking ?? old.parking, 'ที่จอดรถ', 1000), faq: text(b.faq ?? old.faq, 'คำถามที่พบบ่อย', 3000), published: b.published ?? old.published, photosEnabled: b.photosEnabled ?? old.photosEnabled };
    data.cardUrl = invitationUrl(b.cardUrl ?? old.cardUrl);
    data.rsvpDeadline = dateOnly(b.rsvpDeadline ?? old.rsvpDeadline, 'วันปิดตอบรับ');
    data.selfCheckinEnabled = b.selfCheckinEnabled ?? old.selfCheckinEnabled;
    if (typeof data.selfCheckinEnabled !== 'boolean') fail(400, 'สถานะเช็กอินด้วยตนเองไม่ถูกต้อง');
    if (typeof data.published !== 'boolean' || typeof data.photosEnabled !== 'boolean') fail(400, 'สถานะเผยแพร่ไม่ถูกต้อง');
    data.version = old.version + 1;
    run('INSERT INTO event_settings VALUES(?,?,?) ON CONFLICT(room) DO UPDATE SET data=excluded.data', room, JSON.stringify(data), old.token || randomBytes(24).toString('base64url'));
    return settings(room);
  }
  function publicEvent(token) {
    const row = get('SELECT * FROM event_settings WHERE token=?', token);
    if (!row || !JSON.parse(row.data).published) fail(404, 'ยังไม่ได้เปิดหน้าเชิญหรือไม่พบลิงก์');
    const r = JSON.parse(get('SELECT data FROM rooms WHERE id=?', row.room).data);
    const s = settings(row.room);
    return { roomId: row.room, event: { ...JSON.parse(row.data), selfCheckinEnabled: s.selfCheckinEnabled, rsvpDeadline: s.rsvpDeadline, rsvpClosed: Boolean(s.rsvpDeadline && new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' }) > s.rsvpDeadline), bride: r.bride, groom: r.groom, weddingDate: r.weddingDate, venue: r.venue, venueAddress: r.venueAddress || '', venueMapUrl: r.venueMapUrl || '' } };
  }
  function publicGuest(token) {
    const row = get(`SELECT * FROM extra_records WHERE token=? AND kind='guests' AND ${live}`, token);
    if (!row) fail(404, 'ไม่พบลิงก์แขก');
    const settingsRow = settings(row.room); if (!settingsRow.published) fail(404, 'ยังไม่ได้เปิดหน้าเชิญ');
    const event = publicEvent(settingsRow.token).event, guest = unpack(row);
    return { roomId: row.room, event, guest: { name: guest.name, seats: guest.seats, rsvp: guest.rsvp, attending: guest.attending, meal: guest.meal, mealCounts: guest.mealCounts || [], dietary: guest.dietary, checkedCount: checkedCount(guest), checkedInAt: guest.checkedInAt, table: guest.tableId ? find(row.room, 'tables', guest.tableId).name : '' }, id: row.id, version: row.version };
  }
  function rsvp(token, b) {
    const g = publicGuest(token);
    if (g.event.rsvpClosed) fail(403, 'เลยวันปิดตอบรับแล้ว กรุณาติดต่อคู่บ่าวสาวเพื่อแก้ข้อมูล');
    if (g.guest.checkedCount && (b.rsvp && b.rsvp !== 'yes' || b.attending !== undefined && b.attending < g.guest.checkedCount)) fail(409, 'มีผู้เช็กอินแล้ว กรุณาติดต่อทีมต้อนรับเพื่อแก้จำนวน');
    save(g.roomId, 'guests', { ...find(g.roomId, 'guests', g.id), version: g.version, rsvp: b.rsvp, attending: b.attending, meal: b.meal ?? g.guest.meal, mealCounts: b.mealCounts ?? g.guest.mealCounts, dietary: b.dietary ?? g.guest.dietary }, g.id, `แขก: ${g.guest.name}`);
    return publicGuest(token);
  }
  function shift(room, id, minutes, actor) {
    integer(minutes, -720, 720, 'นาทีที่เลื่อน');
    const first = find(room, 'timeline', id);
    return transaction(() => {
      for (const t of list(room, 'timeline').filter(t => t.start >= first.start && t.status !== 'done')) {
        const moved = v => new Date(+new Date(`${v}+07:00`) + minutes * 60000 + 7 * 3600000).toISOString().slice(0, 16);
        const data = { ...t, start: moved(t.start), end: moved(t.end) }; delete data.id; delete data.version; delete data.token;
        run('UPDATE extra_records SET data=?,version=version+1 WHERE id=?', JSON.stringify(data), t.id);
        history.record(room, 'timeline', t.id, 'updated', snapshot(t), snapshot(find(room, 'timeline', t.id)), actor);
      }
      return list(room, 'timeline');
    });
  }
  function restore(room, id, actor) {
    return transaction(() => {
      const mark = get('SELECT * FROM record_trash WHERE room=? AND entity=?', room, id); if (!mark || mark.kind === 'task') fail(404, 'ไม่พบข้อมูลในถังขยะ');
      const row = get('SELECT * FROM extra_records WHERE id=? AND room=? AND kind=?', id, room, mark.kind); if (!row) fail(409, 'ไม่พบข้อมูลต้นฉบับสำหรับกู้คืน');
      const g = unpack(row); validate(room, mark.kind, JSON.parse(row.data), g);
      run('DELETE FROM record_trash WHERE room=? AND entity=?', room, id); run('UPDATE extra_records SET version=version+1 WHERE id=? AND room=?', id, room);
      const result = find(room, mark.kind, id); history.record(room, mark.kind, id, 'restored', null, snapshot(result), actor); return result;
    });
  }
  function undo(room, entry, actor) {
    return transaction(() => {
      if (entry.operation !== 'updated' || !entry.before || !entry.after) fail(400, 'ประวัตินี้ใช้ดูข้อมูลเท่านั้น');
      const current = find(room, entry.kind, entry.entity);
      if (JSON.stringify(snapshot(current)) !== JSON.stringify(entry.after)) fail(409, 'ข้อมูลเปลี่ยนจากประวัตินี้แล้ว กรุณาตรวจรุ่นล่าสุดก่อน');
      validate(room, entry.kind, entry.before.data, { ...entry.before.data, id: entry.entity });
      run('UPDATE extra_records SET data=?,version=version+1 WHERE id=? AND room=?', JSON.stringify(entry.before.data), entry.entity, room);
      const result = find(room, entry.kind, entry.entity); history.record(room, entry.kind, entry.entity, 'undo', snapshot(current), snapshot(result), actor); return result;
    });
  }
  return { list, find, save, remove, checkin, settings, eventSettings, publicEvent, publicGuest, rsvp, shift, restore, undo, history, atomic: transaction, validate,
    state: room => ({ guests: list(room, 'guests'), tables: list(room, 'tables'), vendors: list(room, 'vendors'), timeline: list(room, 'timeline'), gifts: list(room, 'gifts'), settings: settings(room) }) };
}
