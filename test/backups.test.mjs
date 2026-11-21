import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, relative } from 'node:path';
import { createBackups } from '../lib/backups.mjs';

test('automatic daily backups retain old rows and files, restore to a new DB and never replace the live database', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'everafter-backups-')), filename = join(directory, 'wedding.sqlite');
  const db = new DatabaseSync(filename); db.exec('PRAGMA journal_mode=WAL; CREATE TABLE original(id INTEGER PRIMARY KEY,value TEXT); INSERT INTO original VALUES(1,\'old data\'); CREATE TABLE files(id INTEGER,bytes BLOB);');
  db.prepare('INSERT INTO files VALUES(1,?)').run(Buffer.from('original attachment'));
  let now = new Date('2026-11-16T19:59:00Z'); const backups = createBackups(db, filename, { directory: join(directory, 'backups'), now: () => now });
  try {
    await backups.tick(); assert.equal(backups.list().length, 0);
    now = new Date('2026-11-16T20:00:00Z'); await backups.tick(); const snapshot = backups.list()[0]; assert.ok(snapshot);
    await backups.tick(); assert.equal(backups.list().length, 1);
    db.prepare('UPDATE original SET value=?').run('new live data');
    const restored = await backups.restore(snapshot.id); assert.notEqual(restored.path, filename); assert.ok(existsSync(restored.path));
    const check = new DatabaseSync(restored.path);
    assert.equal(check.prepare('SELECT value FROM original').get().value, 'old data');
    assert.equal(Buffer.from(check.prepare('SELECT bytes FROM files').get().bytes).toString(), 'original attachment'); check.close();
    assert.equal(db.prepare('SELECT value FROM original').get().value, 'new live data');
    assert.ok(backups.download(snapshot.id).length > 100); assert.throws(() => backups.download('../wedding.sqlite'), { status: 404 });
  } finally {
    backups.stop(); db.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(relative(resolve(tmpdir()), resolve(directory)).startsWith('everafter-backups-')); rmSync(directory, { recursive: true, force: true });
  }
});
