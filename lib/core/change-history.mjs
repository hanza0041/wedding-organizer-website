import { randomUUID } from 'node:crypto';
import { accessRoles } from '../../public/js/permissions.js';

export function ensureHistorySchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS change_history(id TEXT PRIMARY KEY,room TEXT NOT NULL,kind TEXT NOT NULL,entity TEXT NOT NULL,operation TEXT NOT NULL,actor TEXT NOT NULL,before TEXT,after TEXT,created TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS history_room ON change_history(room,created);
    CREATE TABLE IF NOT EXISTS record_trash(entity TEXT PRIMARY KEY,room TEXT NOT NULL,kind TEXT NOT NULL,snapshot TEXT NOT NULL,actor TEXT NOT NULL,deleted TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS task_versions(task TEXT PRIMARY KEY,version INTEGER NOT NULL);`);
}
export function createChangeHistory(db) {
  ensureHistorySchema(db);
  function actorLabel(s) {
    if (typeof s === 'string') return s.slice(0, 200);
    if (!s) return 'ระบบ';
    if (s.account) return db.prepare('SELECT email FROM accounts WHERE id=?').get(s.account)?.email || 'สมาชิก';
    return s.access === 'owner' ? (s.role === 'groom' ? 'เจ้าบ่าว' : 'เจ้าสาว') : accessRoles[s.access]?.label || 'ระบบ';
  }
  function record(room, kind, entity, operation, before, after, actor) {
    const id = randomUUID();
    db.prepare('INSERT INTO change_history VALUES(?,?,?,?,?,?,?,?,?)').run(id, room, kind, entity, operation, actorLabel(actor), before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null, new Date().toISOString());
    return id;
  }
  return { record, actorLabel,
    archive(room, kind, entity, snapshot, actor) { db.prepare('INSERT INTO record_trash VALUES(?,?,?,?,?,?)').run(entity, room, kind, JSON.stringify(snapshot), actorLabel(actor), new Date().toISOString()); record(room, kind, entity, 'deleted', snapshot, null, actor); },
    list(room) { return db.prepare('SELECT * FROM change_history WHERE room=? ORDER BY created DESC,rowid DESC LIMIT 200').all(room).map(r => ({ ...r, before: r.before ? JSON.parse(r.before) : null, after: r.after ? JSON.parse(r.after) : null })); },
    trash(room) { return db.prepare('SELECT * FROM record_trash WHERE room=? ORDER BY deleted DESC').all(room).map(r => ({ ...r, snapshot: JSON.parse(r.snapshot) })); },
    entry(room, id) { const r = db.prepare('SELECT * FROM change_history WHERE room=? AND id=?').get(room, id); if (!r) throw Object.assign(new Error('ไม่พบประวัติ'), { status: 404 }); return { ...r, before: r.before ? JSON.parse(r.before) : null, after: r.after ? JSON.parse(r.after) : null }; },
  };
}
