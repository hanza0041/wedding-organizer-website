import { resolve, dirname, join, basename } from 'node:path';
import { mkdirSync, existsSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { backupDatabase } from '../scripts/backup.mjs';
import { fail } from './records.mjs';
import { createOffsiteBackups } from './offsite-backups.mjs';
export function createBackups(db, dbPath, { directory, now = () => new Date(), enabled = true, offsiteOptions = {} } = {}) {
  const root = directory || resolve(dirname(fileURLToPath(import.meta.url)), '..', 'backups');
  db.exec(`CREATE TABLE IF NOT EXISTS managed_backups(id TEXT PRIMARY KEY,name TEXT NOT NULL UNIQUE,created TEXT NOT NULL,reason TEXT NOT NULL);`);
  const offsite = createOffsiteBackups(db, dbPath, root, offsiteOptions);
  let timer, active = false, stopped = false;
  const list = () => db.prepare('SELECT * FROM managed_backups ORDER BY created DESC LIMIT 60').all();
  const day = () => now().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
  async function create(reason = 'manual') {
    if (dbPath === ':memory:') fail(400, 'ฐานทดสอบในหน่วยความจำไม่รองรับการสำรองไฟล์');
    if (active) fail(409, 'กำลังสำรองข้อมูลอยู่'); active = true;
    try {
      mkdirSync(root, { recursive: true }); const id = randomUUID(), name = `managed-${now().toISOString().replace(/[:.]/g, '-')}-${id}.sqlite`;
      await backupDatabase(dbPath, join(root, name));
      if (!stopped) db.prepare('INSERT INTO managed_backups VALUES(?,?,?,?)').run(id, name, now().toISOString(), reason);
      let remote = null;
      if (!stopped && offsite.status().enabled) { try { remote = await offsite.send(join(root, name), id); } catch { remote = stopped ? { cancelled: true } : offsite.status(); } }
      return { id, name, created: now().toISOString(), reason, offsite: remote };
    } finally { active = false; }
  }
  function path(id) {
    const row = db.prepare('SELECT * FROM managed_backups WHERE id=?').get(id); if (!row || basename(row.name) !== row.name) fail(404, 'ไม่พบไฟล์สำรอง');
    const file = resolve(root, row.name); if (dirname(file) !== resolve(root) || !existsSync(file)) fail(404, 'ไฟล์สำรองไม่อยู่ในเครื่อง'); return file;
  }
  async function restore(id) {
    const source = path(id); const target = resolve(dirname(dbPath), `recovered-${randomUUID()}`, 'wedding.sqlite');
    await backupDatabase(source, target);
    return { path: target, dataDir: dirname(target), message: 'สร้างฐานที่กู้คืนเป็นไฟล์ใหม่แล้ว ฐานเดิมยังใช้งานอยู่ หยุดแอปก่อนเปลี่ยน DATA_DIR เป็นโฟลเดอร์ใหม่นี้และเริ่มแอปอีกครั้ง' };
  }
  async function tick() {
    if (stopped || active || !enabled || dbPath === ':memory:') return;
    const local = now().toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour12: false });
    if (local < '03:00:00') return;
    if (list().some(b => b.reason === `daily:${day()}`)) return;
    await create(`daily:${day()}`);
  }
  return { list, create, restore, offsite, sendOffsite: id => offsite.send(path(id), id), download: id => readFileSync(path(id)), tick,
    start() { if (dbPath === ':memory:' || !enabled) return; timer = setInterval(() => tick().catch(() => console.error('Automatic backup could not complete.')), 60000); timer.unref(); tick().catch(() => console.error('Automatic backup could not complete.')); },
    stop() { stopped = true; offsite.stop(); clearInterval(timer); }, root };
}
