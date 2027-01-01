import { resolve, dirname, join, basename } from 'node:path';
import { mkdirSync, existsSync, readFileSync, unlinkSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { backupDatabase } from '../../scripts/backup/backup-db.mjs';
import { fail } from '../core/records.mjs';
import { createOffsiteBackups } from './offsite-backups.mjs';

export function createBackups(db, dbPath, { directory, now = () => new Date(), enabled = true, intervalMinutes = 0, keepHourly = 168, offsiteOptions = {} } = {}) {
  const root = directory || resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'backups');
  const interval = Number.isInteger(intervalMinutes) && intervalMinutes >= 1 && intervalMinutes <= 1440 ? intervalMinutes : 0;
  const retainHourly = Number.isInteger(keepHourly) && keepHourly >= 1 ? keepHourly : 0;
  db.exec(`CREATE TABLE IF NOT EXISTS managed_backups(id TEXT PRIMARY KEY,name TEXT NOT NULL UNIQUE,created TEXT NOT NULL,reason TEXT NOT NULL);`);
  const offsite = createOffsiteBackups(db, dbPath, root, offsiteOptions);
  let timer, active = false, stopped = false;

  const list = () => db.prepare('SELECT * FROM managed_backups ORDER BY created DESC LIMIT 200').all();
  const hasReason = reason => Boolean(db.prepare('SELECT 1 FROM managed_backups WHERE reason=? LIMIT 1').get(reason));
  const day = () => now().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
  const localTime = () => now().toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour12: false });
  const periodicReason = () => {
    const d = day();
    const t = localTime();
    if (interval === 60) return `hourly:${d}T${t.slice(0, 2)}`;
    const minutes = Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
    const slot = Math.floor(minutes / interval);
    return `hourly:${d}#${interval}m-${slot}`;
  };

  function pruneHourly() {
    if (!retainHourly || stopped) return;
    const oldRows = db.prepare("SELECT id,name FROM managed_backups WHERE reason LIKE 'hourly:%' ORDER BY created DESC LIMIT -1 OFFSET ?").all(retainHourly);
    for (const row of oldRows) {
      if (basename(row.name) !== row.name) continue;
      const file = resolve(root, row.name);
      if (dirname(file) === resolve(root)) {
        try { unlinkSync(file); } catch (e) { if (e.code !== 'ENOENT') continue; }
      }
      db.prepare('DELETE FROM managed_backups WHERE id=?').run(row.id);
    }
  }

  async function create(reason = 'manual') {
    if (dbPath === ':memory:') fail(400, 'ฐานทดสอบในหน่วยความจำไม่รองรับการสำรองไฟล์');
    if (active) fail(409, 'กำลังสำรองข้อมูลอยู่');
    active = true;
    try {
      mkdirSync(root, { recursive: true });
      const id = randomUUID();
      const stamp = now().toISOString();
      const name = `managed-${stamp.replace(/[:.]/g, '-')}-${id}.sqlite`;
      await backupDatabase(dbPath, join(root, name));
      if (!stopped) {
        db.prepare('INSERT INTO managed_backups VALUES(?,?,?,?)').run(id, name, stamp, reason);
        try { db.exec('PRAGMA wal_checkpoint(PASSIVE)'); } catch {}
        if (reason.startsWith('hourly:')) pruneHourly();
      }
      let remote = null;
      if (!stopped && offsite.status().enabled) {
        try { remote = await offsite.send(join(root, name), id); }
        catch { remote = stopped ? { cancelled: true } : offsite.status(); }
      }
      return { id, name, created: stamp, reason, offsite: remote };
    } finally { active = false; }
  }

  function path(id) {
    const row = db.prepare('SELECT * FROM managed_backups WHERE id=?').get(id);
    if (!row || basename(row.name) !== row.name) fail(404, 'ไม่พบไฟล์สำรอง');
    const file = resolve(root, row.name);
    if (dirname(file) !== resolve(root) || !existsSync(file)) fail(404, 'ไฟล์สำรองไม่อยู่ในเครื่อง');
    return file;
  }

  async function restore(id) {
    const source = path(id);
    const target = resolve(dirname(dbPath), `recovered-${randomUUID()}`, 'wedding.sqlite');
    await backupDatabase(source, target);
    return { path: target, dataDir: dirname(target), message: 'สร้างฐานที่กู้คืนเป็นไฟล์ใหม่แล้ว ฐานเดิมยังใช้งานอยู่ หยุดแอปก่อนเปลี่ยน DATA_DIR เป็นโฟลเดอร์ใหม่นี้และเริ่มแอปอีกครั้ง' };
  }

  async function tick() {
    if (stopped || active || !enabled || dbPath === ':memory:') return;
    if (localTime() >= '03:00:00' && !hasReason(`daily:${day()}`)) {
      await create(`daily:${day()}`);
    }
    if (interval > 0) {
      const slot = periodicReason();
      if (!hasReason(slot)) await create(slot);
    }
  }

  return {
    list, create, restore, offsite,
    sendOffsite: id => offsite.send(path(id), id),
    download: id => readFileSync(path(id)),
    tick,
    start() {
      if (dbPath === ':memory:' || !enabled) return;
      timer = setInterval(() => tick().catch(() => console.error('Automatic backup could not complete.')), 60000);
      timer.unref();
      tick().catch(() => console.error('Automatic backup could not complete.'));
    },
    stop() { stopped = true; offsite.stop(); clearInterval(timer); },
    root,
  };
}
