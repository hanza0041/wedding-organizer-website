// Read an explicit snapshot, upgrade a separate copy, and compare original rows byte-for-byte.
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname } from 'node:path';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { backupDatabase } from '../backup/backup-db.mjs';
import { createApp } from '../../server.mjs';
const source = process.argv[2]; if (!source) throw new Error('Pass an existing backup .sqlite file; the source is never modified.');
const artifacts = mkdtempSync(resolve(tmpdir(), 'everafter-migration-'));
const copy = resolve(artifacts, `migration-${randomUUID()}.sqlite`); assert.equal(dirname(copy), artifacts);
const hash = value => createHash('sha256').update(value).digest('hex');
function fingerprints(filename, names) {
  const db = new DatabaseSync(filename, { readOnly: true });
  try {
    const tables = names || db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(t => t.name);
    return Object.fromEntries(tables.map(t => {
      const rows = db.prepare(`SELECT * FROM "${t.replace(/"/g, '""')}" ORDER BY rowid`).all();
      return [t, { count: rows.length, hash: hash(JSON.stringify(rows, (key, value) => value instanceof Uint8Array ? { blob: Buffer.from(value).toString('base64') } : value)) }];
    }));
  } finally { db.close(); }
}
let server;
try {
  const before = fingerprints(source); await backupDatabase(source, copy);
  server = createApp({ dbPath: copy, scheduleNotifications: false, scheduleJobs: false }); server.listen(0, '127.0.0.1'); await once(server, 'listening'); await new Promise(resolve => server.close(resolve));
  const after = fingerprints(copy, Object.keys(before)); assert.deepEqual(after, before);
  const sourceAfter = fingerprints(source, Object.keys(before)); assert.deepEqual(sourceAfter, before);
  console.log(JSON.stringify({ passed: true, originalTables: Object.fromEntries(Object.entries(before).map(([t, v]) => [t, v.count])), originalDataUnchanged: true }));
} finally { if (server?.listening) await new Promise(resolve => server.close(resolve)); try { rmSync(artifacts, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {} }
