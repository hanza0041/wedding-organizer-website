import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join, dirname, relative } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createBackups } from '../lib/integrations/backups.mjs';
import { backupKey, decryptBackup } from '../lib/integrations/offsite-backups.mjs';
function fixture(extra = {}, fetchImpl) {
  const root = mkdtempSync(join(tmpdir(), 'wedding-offsite-')), data = join(root, 'data'); mkdirSync(data);
  const file = join(data, 'wedding.sqlite'), db = new DatabaseSync(file); db.exec("PRAGMA journal_mode=WAL; CREATE TABLE original(value TEXT); INSERT INTO original VALUES('Secret Guest Name');");
  const env = { BACKUP_OFFSITE_ENABLED: 'true', BACKUP_OFFSITE_MODE: 'directory', BACKUP_OFFSITE_DIR: join(root, 'remote'), BACKUP_ENCRYPTION_KEY: 'ab'.repeat(32), ...extra };
  const service = createBackups(db, file, { directory: join(root, 'backups'), offsiteOptions: { env, ...(fetchImpl ? { fetchImpl } : {}) } });
  return { root, file, db, env, service, close() { service.stop(); db.close(); assert.equal(dirname(resolve(root)), resolve(tmpdir())); assert.ok(relative(resolve(tmpdir()), resolve(root)).startsWith('wedding-offsite-')); rmSync(root, { recursive: true, force: true }); } };
}
test('directory backup encrypts, reads back, checks SQLite integrity and restores a separate database', async () => {
  const f = fixture();
  try {
    const snapshot = await f.service.create(), status = f.service.offsite.status(); assert.ok(snapshot.id); assert.ok(status.latest.verified);
    const encrypted = join(f.env.BACKUP_OFFSITE_DIR, status.latest.name); assert.ok(existsSync(encrypted)); assert.equal(readFileSync(encrypted).includes(Buffer.from('Secret Guest Name')), false);
    f.db.exec("UPDATE original SET value='New live value'");
    const restored = await f.service.offsite.restore(status.latest.id), check = new DatabaseSync(restored.path, { readOnly: true });
    assert.notEqual(restored.path, f.file); assert.equal(check.prepare('SELECT value FROM original').get().value, 'Secret Guest Name'); check.close(); assert.equal(f.db.prepare('SELECT value FROM original').get().value, 'New live value');
    await assert.rejects(decryptBackup(encrypted, f.file, backupKey(f.env.BACKUP_ENCRYPTION_KEY)), { code: 'EEXIST' });
    const wrong = join(f.root, 'wrong.sqlite'); await assert.rejects(decryptBackup(encrypted, wrong, Buffer.alloc(32)), { status: 400 }); assert.equal(existsSync(wrong), false);
    const damaged = readFileSync(encrypted); damaged[25] ^= 1; writeFileSync(encrypted, damaged);
    await assert.rejects(f.service.offsite.verify(status.latest.id), { status: 400 }); assert.ok(f.service.offsite.status().lastError);
  } finally { f.close(); }
});
test('older directory backups remain restorable after choosing a new backup destination', async () => {
  const f = fixture();
  try {
    await f.service.create();
    const original = f.service.offsite.status().latest;
    f.env.BACKUP_OFFSITE_DIR = join(f.root, 'new-remote');
    await f.service.create();
    const newer = f.service.offsite.status().latest;
    assert.notEqual(original.id, newer.id);
    const restored = await f.service.offsite.restore(original.id);
    const check = new DatabaseSync(restored.path, { readOnly: true });
    try { assert.equal(check.prepare('SELECT value FROM original').get().value, 'Secret Guest Name'); }
    finally { check.close(); }
    assert.equal((await f.service.offsite.verify(newer.id)).lastError, null);
  } finally { f.close(); }
});

test('directory copies can be verified after moving them to the configured mount', async () => {
  const f = fixture();
  try {
    await f.service.create();
    const original = f.service.offsite.status().latest;
    const moved = join(f.root, 'relocated');
    renameSync(f.env.BACKUP_OFFSITE_DIR, moved);
    f.env.BACKUP_OFFSITE_DIR = moved;
    assert.equal((await f.service.offsite.verify(original.id)).lastError, null);
  } finally { f.close(); }
});

test('WebDAV sends only encrypted content with protected credentials and verifies the downloaded copy', async () => {
  const objects = new Map(), calls = [];
  const f = fixture({ BACKUP_OFFSITE_MODE: 'webdav', BACKUP_OFFSITE_URL: 'https://storage.example.test/weddings/', BACKUP_OFFSITE_USERNAME: 'user', BACKUP_OFFSITE_PASSWORD: 'private-password' }, async (url, options = {}) => {
    calls.push({ url, method: options.method || 'GET' }); assert.equal(options.redirect, 'error'); assert.ok(!url.includes('private-password'));
    if (options.method === 'PUT') { const chunks = []; for await (const chunk of options.body) chunks.push(Buffer.from(chunk)); objects.set(url, Buffer.concat(chunks)); assert.match(options.headers.Authorization, /^Basic /); return new Response('', { status: 201 }); }
    return objects.has(url) ? new Response(objects.get(url)) : new Response('', { status: 404 });
  });
  try { await f.service.create(); assert.ok(f.service.offsite.status().latest.verified); assert.equal(objects.size, 1); assert.equal([...objects.values()][0].includes(Buffer.from('Secret Guest Name')), false); assert.ok(calls.some(c => c.method === 'PUT')); assert.ok(calls.some(c => c.method === 'GET')); }
  finally { f.close(); }
});
test('disabled offsite preparation makes no uploads and a remote failure does not lose the local snapshot', async () => {
  let calls = 0; const disabled = fixture({ BACKUP_OFFSITE_ENABLED: 'false' }, async () => { calls++; throw new Error('Must not send'); });
  try { const snapshot = await disabled.service.create(); assert.ok(existsSync(join(disabled.root, 'backups', snapshot.name))); assert.equal(disabled.service.offsite.status().latest, null); assert.equal(calls, 0); assert.equal(existsSync(disabled.env.BACKUP_OFFSITE_DIR), false); } finally { disabled.close(); }
  const failed = fixture({ BACKUP_OFFSITE_MODE: 'webdav', BACKUP_OFFSITE_URL: 'https://storage.example.test/folder/' }, async () => new Response('', { status: 500 }));
  try { const snapshot = await failed.service.create(); assert.ok(existsSync(join(failed.root, 'backups', snapshot.name))); assert.ok(failed.service.offsite.status().lastError); assert.equal(failed.service.list().length, 1); } finally { failed.close(); }
});
