import { randomUUID } from 'node:crypto';
import { fail, text } from './records.mjs';
export function createMedia(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS media_files(id TEXT PRIMARY KEY,room TEXT NOT NULL REFERENCES rooms(id),name TEXT NOT NULL,mime TEXT NOT NULL,bytes BLOB NOT NULL,kind TEXT NOT NULL,status TEXT NOT NULL,vendor TEXT,created TEXT NOT NULL); CREATE INDEX IF NOT EXISTS media_room ON media_files(room,kind);`);
  const get = (sql, ...a) => db.prepare(sql).get(...a), all = (sql, ...a) => db.prepare(sql).all(...a), run = (sql, ...a) => db.prepare(sql).run(...a);
  function list(room, publicOnly = false) { return all(`SELECT id,name,mime,length(bytes) AS size,kind,status,vendor,created FROM media_files WHERE room=? ${publicOnly ? "AND kind='photo' AND status='approved'" : ''} ORDER BY created DESC`, room); }
  function read(room, id, publicOnly = false) { const row = get(`SELECT * FROM media_files WHERE room=? AND id=? ${publicOnly ? "AND kind='photo' AND status='approved'" : ''}`, room, id); if (!row) fail(404, 'ไม่พบไฟล์'); return row; }
  function upload(room, b, publicUpload = false) {
    const name = text(b.name, 'ชื่อไฟล์', 200, false).replace(/[\r\n/\\]/g, '_'), mime = b.mime;
    if (!['image/jpeg', 'image/png', 'application/pdf', 'text/plain'].includes(mime)) fail(400, 'รองรับ JPG PNG PDF และ TXT');
    if (publicUpload && !['image/jpeg', 'image/png'].includes(mime)) fail(400, 'อัลบั้มรับเฉพาะ JPG หรือ PNG');
    if (typeof b.base64 !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(b.base64)) fail(400, 'ข้อมูลไฟล์ไม่ถูกต้อง');
    const bytes = Buffer.from(b.base64, 'base64'); if (!bytes.length || bytes.length > 3 * 1024 * 1024) fail(413, 'ไฟล์ต้องมีขนาดไม่เกิน 3 MB');
    if (mime === 'image/jpeg' && !(bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255)) fail(400, 'รูป JPG ไม่ถูกต้อง');
    if (mime === 'image/png' && bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') fail(400, 'รูป PNG ไม่ถูกต้อง');
    if (mime === 'application/pdf' && bytes.subarray(0, 5).toString() !== '%PDF-') fail(400, 'ไฟล์ PDF ไม่ถูกต้อง');
    if (get('SELECT COALESCE(SUM(length(bytes)),0) AS total FROM media_files WHERE room=?', room).total + bytes.length > 100 * 1024 * 1024) fail(413, 'พื้นที่ไฟล์ของแผนเต็ม (100 MB)');
    const kind = mime.startsWith('image/') && (publicUpload || b.kind === 'photo') ? 'photo' : 'document';
    const id = randomUUID(); run('INSERT INTO media_files VALUES(?,?,?,?,?,?,?,?,?)', id, room, name, mime, bytes, kind, publicUpload ? 'pending' : 'approved', typeof b.vendor === 'string' ? b.vendor.slice(0, 100) : '', new Date().toISOString());
    return { id, name, kind, status: publicUpload ? 'pending' : 'approved' };
  }
  function moderate(room, id, status) { read(room, id); if (!['approved', 'pending'].includes(status)) fail(400, 'สถานะไม่ถูกต้อง'); run('UPDATE media_files SET status=? WHERE id=? AND room=?', status, id, room); }
  async function extract(room, id) {
    const file = read(room, id);
    if (file.mime === 'text/plain') return Buffer.from(file.bytes).toString('utf8').slice(0, 14000);
    if (file.mime !== 'application/pdf') fail(400, 'เลือก PDF ที่มีข้อความ หรือ TXT สำหรับวิเคราะห์ หากเป็นภาพสแกนให้คัดลอกข้อความมาก่อน');
    const { PDFParse } = await import('pdf-parse'); const parser = new PDFParse({ data: new Uint8Array(file.bytes) });
    try { const result = await parser.getText({ first: 10 }); if (!result.text.trim()) fail(400, 'PDF ไม่มีข้อความที่อ่านได้ กรุณาวางข้อความใบเสนอราคาแทน'); return result.text.slice(0, 14000); }
    catch (err) { if (err.status) throw err; fail(400, 'อ่าน PDF ไม่สำเร็จ ลองใช้ไฟล์ข้อความหรือวางข้อความแทน'); }
    finally { await parser.destroy(); }
  }
  return { list, read, upload, moderate, extract, remove(room, id) { read(room, id); run('DELETE FROM media_files WHERE room=? AND id=?', room, id); } };
}
