import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, writeFileSync, appendFileSync, openSync, readSync, closeSync, statSync, mkdirSync, copyFileSync, renameSync, unlinkSync, existsSync } from 'node:fs';
import { resolve, dirname, join, basename, relative, sep } from 'node:path';
import { pipeline, finished } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
const magic = Buffer.from('WEDBK01\n');
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const remove = path => { try { unlinkSync(path); } catch (e) { if (e.code !== 'ENOENT') throw e; } };
export function backupKey(value) { if (typeof value !== 'string' || !/^[a-f\d]{64}$/i.test(value)) fail(503, 'ตั้ง BACKUP_ENCRYPTION_KEY เป็นเลขฐานสิบหกแบบสุ่ม 64 ตัวอักษรก่อน'); return Buffer.from(value, 'hex'); }
export async function encryptBackup(input, output, key) {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv);
  writeFileSync(output, Buffer.concat([magic, iv]), { flag: 'wx', mode: 0o600 });
  try { await pipeline(createReadStream(input), cipher, createWriteStream(output, { flags: 'a' })); appendFileSync(output, cipher.getAuthTag()); }
  catch (e) { remove(output); throw e; }
}
export async function decryptBackup(input, output, key) {
  const size = statSync(input).size; if (size < 37) fail(400, 'ไฟล์สำรองเข้ารหัสไม่ครบ');
  const fd = openSync(input, 'r'), header = Buffer.alloc(20), tag = Buffer.alloc(16);
  try { readSync(fd, header, 0, 20, 0); readSync(fd, tag, 0, 16, size - 16); } finally { closeSync(fd); }
  if (!header.subarray(0, 8).equals(magic)) fail(400, 'รูปแบบไฟล์สำรองไม่ถูกต้อง');
  const decipher = createDecipheriv('aes-256-gcm', key, header.subarray(8)); decipher.setAuthTag(tag);
  // Reserve first: a failed decrypt can never delete or replace an existing target.
  const target = openSync(output, 'wx', 0o600); closeSync(target);
  try {
    await pipeline(createReadStream(input, { start: 20, end: size - 17 }), decipher, createWriteStream(output, { flags: 'a' }));
    const db = new DatabaseSync(output, { readOnly: true }); try { if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') fail(400, 'ฐานข้อมูลที่กู้คืนไม่สมบูรณ์'); } finally { db.close(); }
  } catch { remove(output); fail(400, 'ตรวจสำเนาไม่ผ่าน: ไฟล์เปลี่ยน กุญแจไม่ตรง หรือฐานข้อมูลไม่สมบูรณ์'); }
}
async function fingerprint(path) { const hash = createHash('sha256'); for await (const chunk of createReadStream(path)) hash.update(chunk); return hash.digest('hex'); }

export function createOffsiteBackups(db, dbPath, directory, { env = process.env, fetchImpl = fetch, now = () => new Date() } = {}) {
  db.exec(`CREATE TABLE IF NOT EXISTS offsite_copies(id TEXT PRIMARY KEY,localId TEXT NOT NULL,name TEXT NOT NULL,mode TEXT NOT NULL,target TEXT NOT NULL,hash TEXT NOT NULL,created TEXT NOT NULL,verified TEXT);
    CREATE TABLE IF NOT EXISTS offsite_state(id INTEGER PRIMARY KEY CHECK(id=1),error TEXT);`);
  let active = false, closed = false; const controller = new AbortController();
  const get = (sql, ...a) => db.prepare(sql).get(...a), run = (sql, ...a) => db.prepare(sql).run(...a);
  const inside = (path, root) => { const rel = relative(resolve(root), resolve(path)); return !rel || !rel.startsWith('..' + sep) && rel !== '..' && !/^[A-Za-z]:/.test(rel) && !rel.startsWith(sep); };
  function config() {
    const enabled = env.BACKUP_OFFSITE_ENABLED === 'true', mode = env.BACKUP_OFFSITE_MODE || 'directory', key = backupKey(env.BACKUP_ENCRYPTION_KEY);
    if (!['directory', 'webdav'].includes(mode)) fail(503, 'เลือก BACKUP_OFFSITE_MODE เป็น directory หรือ webdav');
    let destination;
    if (mode === 'directory') {
      if (!env.BACKUP_OFFSITE_DIR) fail(503, 'ตั้งโฟลเดอร์ BACKUP_OFFSITE_DIR ก่อน');
      destination = resolve(env.BACKUP_OFFSITE_DIR);
      if (inside(destination, directory) || dbPath !== ':memory:' && inside(destination, dirname(resolve(dbPath)))) fail(400, 'เลือกโฟลเดอร์สำรองแยกจาก data และ backups ของแอป');
    } else {
      let url; try { url = new URL(env.BACKUP_OFFSITE_URL); } catch { fail(503, 'ตั้ง BACKUP_OFFSITE_URL เป็นโฟลเดอร์ WebDAV HTTPS'); }
      if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) fail(503, 'WebDAV ต้องเป็น HTTPS และแยกชื่อผู้ใช้/รหัสผ่านออกจาก URL');
      if (!url.pathname.endsWith('/')) url.pathname += '/'; destination = url.href;
    }
    return { enabled, mode, key, destination };
  }
  function status() {
    let setup, error = null; try { setup = config(); } catch (e) { error = e.message; }
    const latest = get('SELECT id,name,mode,created,verified FROM offsite_copies ORDER BY created DESC,rowid DESC LIMIT 1');
    return { enabled: env.BACKUP_OFFSITE_ENABLED === 'true', configured: Boolean(setup), mode: setup?.mode || env.BACKUP_OFFSITE_MODE || 'directory', destination: setup?.destination || '', setupError: error, lastError: get('SELECT error FROM offsite_state WHERE id=1')?.error || null, latest: latest || null, active, directorySyncNotice: setup?.mode === 'directory' ? 'ตรวจไฟล์ในโฟลเดอร์ปลายทางแล้ว การส่งขึ้นคลาวด์ขึ้นกับโปรแกรมซิงก์ของคุณ' : null };
  }
  const request = (url, options) => fetchImpl(url, { ...options, redirect: 'error', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(300000)]) });
  const headers = () => env.BACKUP_OFFSITE_USERNAME || env.BACKUP_OFFSITE_PASSWORD ? { Authorization: 'Basic ' + Buffer.from(`${env.BACKUP_OFFSITE_USERNAME || ''}:${env.BACKUP_OFFSITE_PASSWORD || ''}`).toString('base64') } : {};
  async function fetchCopy(copy, output) {
    if (copy.mode === 'directory') {
      if (basename(copy.name) !== copy.name || basename(copy.target) !== copy.name) fail(400, 'ชื่อไฟล์สำรองไม่ถูกต้อง');
      const c = config();
      // Keep the original destination, with a fallback for relocated files or Docker mounts.
      const source = existsSync(copy.target) ? copy.target : c.mode === 'directory' ? join(c.destination, copy.name) : copy.target;
      copyFileSync(source, output, 1);
    }
    else { const response = await request(copy.target, { headers: headers() }); if (!response.ok || !response.body) fail(502, 'อ่านไฟล์กลับจาก WebDAV ไม่สำเร็จ'); await pipeline(Readable.fromWeb(response.body), createWriteStream(output, { flags: 'wx', mode: 0o600 })); }
    if (await fingerprint(output) !== copy.hash) fail(400, 'ไฟล์ปลายทางไม่ตรงกับสำเนาที่ส่ง');
  }
  async function verifyRow(copy, output) {
    const c = config(), encrypted = join(directory, `.verify-${randomUUID()}.enc`);
    try { await fetchCopy(copy, encrypted); await decryptBackup(encrypted, output, c.key); if (!closed) run('UPDATE offsite_copies SET verified=? WHERE id=?', now().toISOString(), copy.id); }
    finally { remove(encrypted); }
  }
  async function send(input, localId) {
    if (closed) fail(503, 'ระบบสำรองปิดแล้ว'); if (active) fail(409, 'กำลังสำรองนอกเครื่องอยู่');
    const c = config(); if (!c.enabled) fail(400, 'ยังไม่เปิด BACKUP_OFFSITE_ENABLED');
    active = true; mkdirSync(directory, { recursive: true }); const id = randomUUID(), name = `wedding-${now().toISOString().replace(/[:.]/g, '-')}-${id}.sqlite.enc`, encrypted = join(directory, `.send-${id}.enc`), check = join(directory, `.check-${id}.sqlite`);
    try {
      await encryptBackup(input, encrypted, c.key); const hash = await fingerprint(encrypted); let target;
      if (c.mode === 'directory') {
        mkdirSync(c.destination, { recursive: true }); target = resolve(c.destination, name); if (dirname(target) !== c.destination || basename(target) !== name) fail(400, 'เส้นทางสำรองไม่ถูกต้อง');
        const temporary = target + '.part'; try { copyFileSync(encrypted, temporary, 1); if (existsSync(target)) fail(409, 'ไฟล์ปลายทางมีอยู่แล้ว'); renameSync(temporary, target); } finally { remove(temporary); }
      } else {
        target = new URL(encodeURIComponent(name), c.destination).href;
        const upload = createReadStream(encrypted), drained = finished(upload).catch(() => {});
        let response;
        try { response = await request(target, { method: 'PUT', headers: { ...headers(), 'Content-Type': 'application/octet-stream', 'Content-Length': String(statSync(encrypted).size), 'If-None-Match': '*' }, body: upload, duplex: 'half' }); }
        finally { upload.destroy(); await drained; }
        if (!response.ok) fail(502, 'ส่งไฟล์ไป WebDAV ไม่สำเร็จ ตรวจโฟลเดอร์และสิทธิ์เขียน');
      }
      if (closed) return { cancelled: true };
      const copy = { id, localId, name, mode: c.mode, target, hash, created: now().toISOString() };
      run('INSERT INTO offsite_copies VALUES(?,?,?,?,?,?,?,NULL)', id, localId, name, c.mode, target, hash, copy.created);
      await verifyRow(copy, check);
      if (!closed) run('INSERT INTO offsite_state VALUES(1,NULL) ON CONFLICT(id) DO UPDATE SET error=NULL');
      return status();
    } catch (e) { if (!closed) run('INSERT INTO offsite_state VALUES(1,?) ON CONFLICT(id) DO UPDATE SET error=excluded.error', e.status ? e.message : 'สำรองนอกเครื่องไม่สำเร็จ ตรวจพื้นที่และการเชื่อมต่อ'); throw e; }
    finally { remove(encrypted); remove(check); active = false; }
  }
  async function verify(id, restore = false) {
    if (closed || active) fail(409, 'ระบบสำรองกำลังทำงาน');
    const copy = get('SELECT * FROM offsite_copies WHERE id=?', id); if (!copy) fail(404, 'ไม่พบสำเนานอกเครื่อง');
    active = true; mkdirSync(directory, { recursive: true });
    const output = restore ? resolve(dirname(dbPath), `recovered-${randomUUID()}`, 'wedding.sqlite') : join(directory, `.verify-db-${randomUUID()}.sqlite`);
    mkdirSync(dirname(output), { recursive: true });
    try { await verifyRow(copy, output); if (!closed) run('INSERT INTO offsite_state VALUES(1,NULL) ON CONFLICT(id) DO UPDATE SET error=NULL'); return restore ? { path: output, dataDir: dirname(output), message: 'กู้สำเนานอกเครื่องเป็นฐานใหม่แล้ว ฐานปัจจุบันยังใช้งานอยู่' } : status(); }
    catch (e) { if (!closed) run('INSERT INTO offsite_state VALUES(1,?) ON CONFLICT(id) DO UPDATE SET error=excluded.error', e.status ? e.message : 'ตรวจสำเนาไม่สำเร็จ'); throw e; }
    finally { if (!restore) remove(output); active = false; }
  }
  return { status, send, verify: id => verify(id), restore: id => verify(id, true), stop() { closed = true; controller.abort(); } };
}
