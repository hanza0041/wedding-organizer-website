import { randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { fail, text } from './records.mjs';
import { accessRoles, canAccess } from '../public/permissions.js';
const scrypt = promisify(scryptCallback);
const digest = value => createHash('sha256').update(value).digest('hex');
const roles = Object.keys(accessRoles);
export function createAccess(db) {
  let hashing = 0; const attempts = new Map();
  async function derive(password, salt) { if (hashing >= 2) fail(429, 'กำลังตรวจบัญชีอื่นอยู่ ลองใหม่อีกสักครู่'); hashing++; try { return await scrypt(password, salt, 64); } finally { hashing--; } }
  db.exec(`CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY,email TEXT NOT NULL UNIQUE,password TEXT NOT NULL,created TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS memberships(account TEXT NOT NULL REFERENCES accounts(id),room TEXT NOT NULL REFERENCES rooms(id),access TEXT NOT NULL,role TEXT NOT NULL,PRIMARY KEY(account,room));
    CREATE TABLE IF NOT EXISTS session_access(token TEXT PRIMARY KEY REFERENCES sessions(token) ON DELETE CASCADE,account TEXT REFERENCES accounts(id),access TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS recovery_codes(account TEXT NOT NULL REFERENCES accounts(id),hash TEXT NOT NULL UNIQUE,used INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS member_invites(id TEXT PRIMARY KEY,room TEXT NOT NULL REFERENCES rooms(id),token TEXT NOT NULL UNIQUE,access TEXT NOT NULL,expires TEXT NOT NULL,used INTEGER NOT NULL DEFAULT 0);`);
  // Preserve existing family helpers as guest managers. Retired/unknown roles never gain permissions.
  db.exec(`BEGIN IMMEDIATE;
    UPDATE memberships SET access='guest_manager' WHERE access='family';
    UPDATE session_access SET access='guest_manager' WHERE access='family';
    UPDATE member_invites SET access='guest_manager' WHERE access='family';
    DELETE FROM sessions WHERE token IN (SELECT token FROM session_access WHERE access NOT IN ('owner','coordinator','guest_manager','checkin'));
    DELETE FROM session_access WHERE access NOT IN ('owner','coordinator','guest_manager','checkin');
    DELETE FROM memberships WHERE access NOT IN ('owner','coordinator','guest_manager','checkin');
    UPDATE member_invites SET used=1 WHERE access NOT IN ('owner','coordinator','guest_manager','checkin');
    COMMIT;`);
  const get = (sql, ...a) => db.prepare(sql).get(...a), all = (sql, ...a) => db.prepare(sql).all(...a), run = (sql, ...a) => db.prepare(sql).run(...a);
  async function passwordHash(password) {
    text(password, 'รหัสผ่าน', 256, false); if (password.length < 12) fail(400, 'ใช้รหัสผ่านอย่างน้อย 12 ตัวอักษร');
    const salt = randomBytes(16).toString('hex'); return `${salt}:${(await derive(password, salt)).toString('hex')}`;
  }
  async function verify(password, saved) {
    if (typeof password !== 'string' || password.length > 256) return false;
    const [salt, key] = saved.split(':'); const candidate = await derive(password, salt); return timingSafeEqual(candidate, Buffer.from(key, 'hex'));
  }
  const email = value => { const v = text(value, 'อีเมล', 254, false).toLowerCase(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) fail(400, 'อีเมลไม่ถูกต้อง'); return v; };
  function resolve(s) {
    const meta = get('SELECT * FROM session_access WHERE token=?', s.token);
    if (!meta) return { ...s, access: 'owner', account: null };
    if (meta.account) {
      const membership = get('SELECT * FROM memberships WHERE account=? AND room=?', meta.account, s.room);
      if (!membership) fail(401, 'สิทธิ์เข้าแผนนี้ถูกยกเลิกแล้ว');
      if (!roles.includes(membership.access)) fail(401, 'สิทธิ์สมาชิกนี้ถูกยกเลิกแล้ว');
      return { ...s, account: meta.account, access: membership.access };
    }
    if (!roles.includes(meta.access)) fail(401, 'สิทธิ์สมาชิกนี้ถูกยกเลิกแล้ว');
    return { ...s, account: null, access: meta.access };
  }
  function requireAccess(s, area, write = true) {
    if (canAccess(s.access, area)) return;
    fail(403, 'คุณไม่มีสิทธิ์แก้ไขหรือดูข้อมูลส่วนนี้');
  }
  async function register(s, b) {
    const address = email(b.email), password = await passwordHash(b.password);
    const live = get('SELECT * FROM sessions WHERE token=?', s.token);
    if (!live) fail(401, 'สิทธิ์เข้าแผนนี้ถูกยกเลิกแล้ว');
    s = resolve(live);
    if (get('SELECT id FROM accounts WHERE email=?', address)) fail(409, 'อีเมลนี้มีบัญชีแล้ว กรุณาเข้าสู่ระบบ');
    const id = randomUUID(), codes = Array.from({ length: 5 }, () => randomBytes(16).toString('hex'));
    db.exec('BEGIN IMMEDIATE');
    try {
      run('INSERT INTO accounts VALUES(?,?,?,?)', id, address, password, new Date().toISOString());
      run('INSERT INTO memberships VALUES(?,?,?,?)', id, s.room, s.access, s.role);
      for (const code of codes) run('INSERT INTO recovery_codes(account,hash) VALUES(?,?)', id, digest(code));
      run('INSERT INTO session_access VALUES(?,?,?) ON CONFLICT(token) DO UPDATE SET account=excluded.account,access=excluded.access', s.token, id, s.access);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return { email: address, recoveryCodes: codes };
  }
  async function login(b) {
    const address = email(b.email), account = get('SELECT * FROM accounts WHERE email=?', address);
    const bucket = attempts.get(address); if (bucket && bucket.until > Date.now() && bucket.count >= 8) fail(429, 'ลองเข้าสู่ระบบหลายครั้งเกินไป กรุณารอ 15 นาที');
    if (attempts.size > 10000) attempts.clear();
    attempts.set(address, { count: bucket?.until > Date.now() ? bucket.count + 1 : 1, until: bucket?.until > Date.now() ? bucket.until : Date.now() + 900000 });
    if (!account) { await derive(String(b.password || '').slice(0, 256), 'unknown-account'); fail(401, 'อีเมลหรือรหัสผ่านไม่ถูกต้อง'); }
    if (!await verify(b.password, account.password)) fail(401, 'อีเมลหรือรหัสผ่านไม่ถูกต้อง');
    attempts.delete(address);
    const memberships = all('SELECT m.*,r.data FROM memberships m JOIN rooms r ON r.id=m.room WHERE account=?', account.id);
    if (!memberships.length) fail(403, 'บัญชีนี้ยังไม่มีแผนงานแต่ง');
    if (!b.room && memberships.length > 1) return { rooms: memberships.map(m => ({ id: m.room, name: `${JSON.parse(m.data).bride} / ${JSON.parse(m.data).groom}` })) };
    const membership = b.room ? memberships.find(m => m.room === b.room) : memberships[0];
    if (!membership) fail(403, 'บัญชีนี้ไม่มีสิทธิ์เข้าแผนที่เลือก');
    return { account: account.id, room: membership.room, access: membership.access, role: membership.role };
  }
  async function recover(b) {
    const account = get('SELECT * FROM accounts WHERE email=?', email(b.email));
    const code = typeof b.code === 'string' ? b.code.trim() : '';
    const record = account && get('SELECT * FROM recovery_codes WHERE account=? AND hash=? AND used=0', account.id, digest(code));
    if (!record) fail(401, 'อีเมลหรือรหัสกู้คืนไม่ถูกต้องหรือถูกใช้แล้ว');
    const password = await passwordHash(b.password);
    db.exec('BEGIN IMMEDIATE');
    try {
      if (!run('UPDATE recovery_codes SET used=1 WHERE account=? AND hash=? AND used=0', account.id, digest(code)).changes) fail(409, 'รหัสกู้คืนนี้ถูกใช้แล้ว');
      run('UPDATE accounts SET password=? WHERE id=?', password, account.id);
      const tokens = all('SELECT token FROM session_access WHERE account=?', account.id);
      for (const t of tokens) { run('DELETE FROM session_access WHERE token=?', t.token); run('DELETE FROM sessions WHERE token=?', t.token); }
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return { ok: true };
  }
  function attach(s, account) {
    run('INSERT INTO memberships VALUES(?,?,?,?) ON CONFLICT(account,room) DO NOTHING', account.account, s.room, s.access, s.role);
  }
  function invite(s, b) {
    requireAccess(s, 'members'); if (!roles.includes(b.access) || b.access === 'owner') fail(400, 'เลือกผู้ประสานงาน ผู้ดูแลแขก หรือทีมต้อนรับ');
    const token = randomBytes(24).toString('base64url'), id = randomUUID();
    run('INSERT INTO member_invites VALUES(?,?,?,?,?,0)', id, s.room, token, b.access, new Date(Date.now() + 7 * 86400000).toISOString());
    return { id, token, access: b.access };
  }
  function redeem(token) {
    const row = get('SELECT * FROM member_invites WHERE token=? AND used=0 AND expires>?', token, new Date().toISOString());
    if (!row || !roles.includes(row.access) || row.access === 'owner' || !run('UPDATE member_invites SET used=1 WHERE id=? AND used=0', row.id).changes) fail(404, 'ลิงก์สมาชิกหมดอายุหรือใช้แล้ว');
    return row;
  }
  function revoke(s, id) {
    requireAccess(s, 'members'); if (id === s.account) fail(400, 'ไม่สามารถถอนสิทธิ์ตัวเอง');
    if (id.startsWith('invite:')) { run('UPDATE member_invites SET used=1 WHERE id=? AND room=?', id.slice(7), s.room); return; }
    if (id.startsWith('session:')) { const token = id.slice(8); if (get('SELECT token FROM sessions WHERE token=? AND room=?', token, s.room)) { run('DELETE FROM session_access WHERE token=?', token); run('DELETE FROM sessions WHERE token=?', token); } return; }
    run('DELETE FROM memberships WHERE account=? AND room=?', id, s.room);
  }
  return { resolve, requireAccess, register, login, recover, attach, invite, redeem, revoke,
    setSession: (token, account, access) => { if (!roles.includes(access)) fail(400, 'ตำแหน่งไม่ถูกต้อง'); return run('INSERT INTO session_access VALUES(?,?,?)', token, account, access); },
    profile: s => ({ access: s.access, email: s.account ? get('SELECT email FROM accounts WHERE id=?', s.account)?.email : null,
      members: s.access === 'owner' ? [...all('SELECT a.id,a.email,m.access FROM memberships m JOIN accounts a ON a.id=m.account WHERE m.room=?', s.room), ...all('SELECT a.token,a.access FROM session_access a JOIN sessions s ON s.token=a.token WHERE s.room=? AND a.account IS NULL', s.room).map(r => ({ id: 'session:' + r.token, email: 'สมาชิกชั่วคราว', access: r.access })), ...all('SELECT id,access FROM member_invites WHERE room=? AND used=0 AND expires>?', s.room, new Date().toISOString()).map(r => ({ id: 'invite:' + r.id, email: 'ลิงก์ที่ยังไม่ได้ใช้', access: r.access }))] : [] }) };
}
