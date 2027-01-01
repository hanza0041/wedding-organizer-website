import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { fail, text } from '../core/records.mjs';
export function createVendorPortals(db, records, taskWork, media, { now = () => new Date() } = {}) {
  db.exec(`CREATE TABLE IF NOT EXISTS vendor_portals(id TEXT PRIMARY KEY,room TEXT NOT NULL,vendor TEXT NOT NULL,hash TEXT NOT NULL UNIQUE,data TEXT NOT NULL,expires TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1,ack TEXT,ackAt TEXT,revoked INTEGER NOT NULL DEFAULT 0);`);
  const hash = value => createHash('sha256').update(value).digest('hex');
  const get = (sql, ...a) => db.prepare(sql).get(...a), all = (sql, ...a) => db.prepare(sql).all(...a), run = (sql, ...a) => db.prepare(sql).run(...a);
  function ids(value, label, max) { if (!Array.isArray(value) || value.length > max || value.some(v => typeof v !== 'string' || v.length > 100)) fail(400, `${label}ไม่ถูกต้อง`); return [...new Set(value)]; }
  function view(row) {
    const config = JSON.parse(row.data), vendor = records.find(row.room, 'vendors', row.vendor);
    const tasks = taskWork.raw(row.room).filter(t => config.taskIds.includes(t.id)).map(t => ({ id: t.id, title: t.data.title, due: t.data.due, end: t.data.end || '', location: t.data.location || '', locationAddress: t.data.locationAddress || '', mapUrl: t.data.mapUrl || '', done: Boolean(t.data.done) }));
    const timeline = records.list(row.room, 'timeline').filter(t => config.timelineIds.includes(t.id)).map(t => ({ id: t.id, title: t.title, start: t.start, end: t.end, location: t.location, responsible: t.responsible, contact: t.contact, status: t.status }));
    const files = media.list(row.room).filter(f => config.fileIds.includes(f.id)).map(({ id, name, mime, size }) => ({ id, name, mime, size }));
    const payload = { title: config.title, instructions: config.instructions, contactName: config.contactName, contactPhone: config.contactPhone, vendorName: vendor.name, tasks, timeline, files, expires: row.expires, missingItems: config.taskIds.length + config.timelineIds.length + config.fileIds.length - tasks.length - timeline.length - files.length };
    const revision = hash(JSON.stringify({ version: row.version, ...payload }));
    return { ...payload, revision, version: row.version, acknowledged: row.ack === revision, acknowledgedAt: row.ack === revision ? row.ackAt : null };
  }
  function resolve(token) {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) fail(404, 'ไม่พบลิงก์ผู้ให้บริการ');
    const row = get('SELECT * FROM vendor_portals WHERE hash=? AND revoked=0', hash(token)); if (!row) fail(404, 'ลิงก์นี้ถูกยกเลิกหรือไม่พบ');
    if (row.expires <= now().toISOString()) fail(410, 'ลิงก์ผู้ให้บริการหมดอายุ กรุณาขอลิงก์ใหม่จากคู่บ่าวสาว');
    return row;
  }
  function save(s, b, id = '') {
    return records.atomic(() => {
      const previous = id ? get('SELECT * FROM vendor_portals WHERE id=? AND room=? AND revoked=0', id, s.room) : null;
      if (id && !previous) fail(404, 'ไม่พบหน้าผู้ให้บริการ');
      if (previous && b.version !== previous.version) fail(409, 'หน้านี้ถูกแก้แล้ว เปิดใหม่ก่อนบันทึก');
      const vendorId = text(b.vendorId, 'ผู้ให้บริการ', 100, false); records.find(s.room, 'vendors', vendorId);
      const expires = typeof b.expires === 'string' ? new Date(b.expires) : new Date(NaN);
      if (!Number.isFinite(+expires) || +expires <= +now() || +expires > +now() + 366 * 86400000) fail(400, 'เลือกวันหมดอายุในอนาคตไม่เกิน 366 วัน');
      const config = { title: text(b.title, 'ชื่อหน้า', 200, false), instructions: text(b.instructions ?? '', 'รายละเอียดที่ส่งให้ผู้ให้บริการ', 4000), contactName: text(b.contactName ?? '', 'ผู้ประสานงาน', 120), contactPhone: text(b.contactPhone ?? '', 'ช่องทางติดต่อ', 200), taskIds: ids(b.taskIds ?? [], 'งานที่แชร์', 50), timelineIds: ids(b.timelineIds ?? [], 'กำหนดการที่แชร์', 50), fileIds: ids(b.fileIds ?? [], 'เอกสารที่แชร์', 20) };
      for (const key of config.taskIds) taskWork.find(s.room, key);
      for (const key of config.timelineIds) records.find(s.room, 'timeline', key);
      for (const key of config.fileIds) media.read(s.room, key);
      const secret = randomBytes(32).toString('base64url');
      if (previous) run('UPDATE vendor_portals SET vendor=?,data=?,expires=?,version=version+1 WHERE id=? AND room=?', vendorId, JSON.stringify(config), expires.toISOString(), id, s.room);
      else { id = randomUUID(); run('INSERT INTO vendor_portals(id,room,vendor,hash,data,expires) VALUES(?,?,?,?,?,?)', id, s.room, vendorId, hash(secret), JSON.stringify(config), expires.toISOString()); }
      records.history.record(s.room, 'portal', id, previous ? 'updated' : 'created', previous ? { data: JSON.parse(previous.data), expires: previous.expires } : null, { data: config, expires: expires.toISOString() }, s);
      return { id, ...(previous ? {} : { token: secret }), version: previous ? previous.version + 1 : 1 };
    });
  }
  function list(room) {
    return all('SELECT * FROM vendor_portals WHERE room=? AND revoked=0 ORDER BY rowid DESC', room).map(row => {
      let current; try { current = view(row); } catch { current = { title: JSON.parse(row.data).title, vendorName: 'ผู้ให้บริการถูกลบ', acknowledged: false, unavailable: true }; }
      return { id: row.id, vendorId: row.vendor, ...JSON.parse(row.data), ...current, version: row.version, expired: row.expires <= now().toISOString(), expires: row.expires };
    });
  }
  return { save, list,
    publicView(token) { return view(resolve(token)); },
    file(token, id) { const row = resolve(token); if (!JSON.parse(row.data).fileIds.includes(id)) fail(403, 'เอกสารนี้ไม่ได้แชร์ในลิงก์นี้'); records.find(row.room, 'vendors', row.vendor); return media.read(row.room, id); },
    acknowledge(token, revision) { return records.atomic(() => { const row = resolve(token), current = view(row); if (revision !== current.revision) fail(409, 'กำหนดการเปลี่ยนแล้ว โหลดรุ่นล่าสุดก่อนรับทราบ'); run('UPDATE vendor_portals SET ack=?,ackAt=? WHERE id=?', revision, now().toISOString(), row.id); records.history.record(row.room, 'portal', row.id, 'acknowledged', null, { revision }, `ผู้ให้บริการ: ${current.vendorName}`); return view(get('SELECT * FROM vendor_portals WHERE id=?', row.id)); }); },
    revoke(s, id) { const row = get('SELECT * FROM vendor_portals WHERE id=? AND room=? AND revoked=0', id, s.room); if (!row) fail(404, 'ไม่พบลิงก์'); run('UPDATE vendor_portals SET revoked=1 WHERE id=?', id); records.history.record(s.room, 'portal', id, 'revoked', null, null, s); },
  };
}
