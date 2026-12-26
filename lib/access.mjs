import { randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { fail, text } from './records.mjs';
import { sha256 as digest } from './shared/validate.mjs';
import { createDbHelpers } from './shared/db.mjs';
import { accessRoles, canAccess } from '../public/permissions.js';
const scrypt = promisify(scryptCallback);
const roles = Object.keys(accessRoles);
const passwordFormat = /^[0-9a-f]{32}:[0-9a-f]{128}$/i;
export function createAccess(db, { env = process.env, fetchImpl = fetch, now = () => new Date() } = {}) {
  let hashing = 0; const attempts = new Map();
  async function derive(password, salt) { if (hashing >= 2) fail(429, 'กำลังตรวจบัญชีอื่นอยู่ ลองใหม่อีกสักครู่'); hashing++; try { return await scrypt(password, salt, 64); } finally { hashing--; } }
  db.exec(`CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY,email TEXT NOT NULL UNIQUE,password TEXT NOT NULL,created TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS memberships(account TEXT NOT NULL REFERENCES accounts(id),room TEXT NOT NULL REFERENCES rooms(id),access TEXT NOT NULL,role TEXT NOT NULL,PRIMARY KEY(account,room));
    CREATE TABLE IF NOT EXISTS session_access(token TEXT PRIMARY KEY REFERENCES sessions(token) ON DELETE CASCADE,account TEXT REFERENCES accounts(id),access TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS recovery_codes(account TEXT NOT NULL REFERENCES accounts(id),hash TEXT NOT NULL UNIQUE,used INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS member_invites(id TEXT PRIMARY KEY,room TEXT NOT NULL REFERENCES rooms(id),token TEXT NOT NULL UNIQUE,access TEXT NOT NULL,expires TEXT NOT NULL,used INTEGER NOT NULL DEFAULT 0,joins INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS google_login_states(hash TEXT PRIMARY KEY,purpose TEXT NOT NULL,session TEXT,room TEXT,access TEXT,role TEXT,flow TEXT NOT NULL,expires TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS google_login_results(token TEXT PRIMARY KEY,account TEXT REFERENCES accounts(id),email TEXT NOT NULL,purpose TEXT NOT NULL,session TEXT,room TEXT,access TEXT,role TEXT,codes TEXT,flow TEXT NOT NULL,expires TEXT NOT NULL,used INTEGER NOT NULL DEFAULT 0);`);
  // Google login marks the linked account with google_sub; Google-only accounts keep an unusable '!google:' password.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('accounts') WHERE name='google_sub'").get()) db.exec('ALTER TABLE accounts ADD COLUMN google_sub TEXT');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS accounts_google_sub ON accounts(google_sub) WHERE google_sub IS NOT NULL');
  // Helper invite links stay reusable by many people until they expire or the owner cancels them; `used` only means cancelled and `joins` counts entries.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('member_invites') WHERE name='joins'").get()) db.exec('ALTER TABLE member_invites ADD COLUMN joins INTEGER NOT NULL DEFAULT 0');
  // Preserve existing family helpers as guest managers. Retired/unknown roles never gain permissions.
  const hasLegacyRoles = db.prepare(`SELECT 1 FROM memberships WHERE access NOT IN ('owner','coordinator','guest_manager','checkin')
    UNION ALL SELECT 1 FROM session_access WHERE access NOT IN ('owner','coordinator','guest_manager','checkin')
    UNION ALL SELECT 1 FROM member_invites WHERE used=0 AND access NOT IN ('owner','coordinator','guest_manager','checkin') LIMIT 1`).get();
  if (hasLegacyRoles) {
    db.exec(`BEGIN IMMEDIATE;
      UPDATE memberships SET access='guest_manager' WHERE access='family';
      UPDATE session_access SET access='guest_manager' WHERE access='family';
      UPDATE member_invites SET access='guest_manager' WHERE access='family';
      DELETE FROM sessions WHERE token IN (SELECT token FROM session_access WHERE access NOT IN ('owner','coordinator','guest_manager','checkin'));
      DELETE FROM session_access WHERE access NOT IN ('owner','coordinator','guest_manager','checkin');
      DELETE FROM memberships WHERE access NOT IN ('owner','coordinator','guest_manager','checkin');
      UPDATE member_invites SET used=1 WHERE access NOT IN ('owner','coordinator','guest_manager','checkin');
      COMMIT;`);
  }
  const { get, all, run, atomic } = createDbHelpers(db);
  async function passwordHash(password) {
    text(password, 'รหัสผ่าน', 256, false); if (password.length < 12) fail(400, 'ใช้รหัสผ่านอย่างน้อย 12 ตัวอักษร');
    const salt = randomBytes(16).toString('hex'); return `${salt}:${(await derive(password, salt)).toString('hex')}`;
  }
  async function verify(password, saved) {
    if (typeof password !== 'string' || password.length > 256) return false;
    if (typeof saved !== 'string' || !passwordFormat.test(saved)) return false;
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
      run('INSERT INTO accounts(id,email,password,created) VALUES(?,?,?,?)', id, address, password, new Date().toISOString());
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
    run('INSERT INTO member_invites(id,room,token,access,expires,used,joins) VALUES(?,?,?,?,?,0,0)', id, s.room, token, b.access, new Date(Date.now() + 7 * 86400000).toISOString());
    return { id, token, access: b.access };
  }
  function redeem(token) {
    const row = get('SELECT * FROM member_invites WHERE token=? AND used=0 AND expires>?', token, new Date().toISOString());
    if (!row || !roles.includes(row.access) || row.access === 'owner') fail(404, 'ลิงก์สมาชิกหมดอายุหรือถูกยกเลิกแล้ว');
    run('UPDATE member_invites SET joins=joins+1 WHERE id=?', row.id);
    return row;
  }
  function revoke(s, id) {
    requireAccess(s, 'members'); if (id === s.account) fail(400, 'ไม่สามารถถอนสิทธิ์ตัวเอง');
    if (id.startsWith('invite:')) { run('UPDATE member_invites SET used=1 WHERE id=? AND room=?', id.slice(7), s.room); return; }
    if (id.startsWith('session:')) { const token = id.slice(8); if (get('SELECT token FROM sessions WHERE token=? AND room=?', token, s.room)) { run('DELETE FROM session_access WHERE token=?', token); run('DELETE FROM sessions WHERE token=?', token); } return; }
    run('DELETE FROM memberships WHERE account=? AND room=?', id, s.room);
  }
  // Google login reuses the Calendar OAuth client. The flow cookie binds start and finish to one browser against login CSRF.
  const googleReady = () => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && (env.GOOGLE_LOGIN_REDIRECT_URI || env.PUBLIC_BASE_URL));
  const googleRedirect = () => env.GOOGLE_LOGIN_REDIRECT_URI || `${String(env.PUBLIC_BASE_URL).replace(/\/$/, '')}/api/account/google/callback`;
  const googleFetch = (url, options) => fetchImpl(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(15000) });
  const linkGoogleSub = (id, sub) => { try { run('UPDATE accounts SET google_sub=? WHERE id=? AND google_sub IS NULL', sub, id); } catch { /* another account keeps this sub; email stays the identity */ } };
  function googleStart(b, s, flow) {
    if (!googleReady()) fail(503, 'ตั้ง GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET และ PUBLIC_BASE_URL ใน .env ก่อนใช้ Google');
    if (typeof flow !== 'string' || flow.length < 32) fail(400, 'เบราว์เซอร์ไม่ยอมรับ cookie กรุณาเริ่มเข้าสู่ระบบ Google ใหม่');
    const purpose = b?.purpose === 'link' ? 'link' : 'login';
    if (purpose === 'link' && (!s || !roles.includes(s.access))) fail(401, 'เข้าแผนงานแต่งก่อนผูกบัญชี Google');
    const state = randomBytes(24).toString('base64url'), stamp = now().toISOString();
    run('DELETE FROM google_login_states WHERE expires<?', stamp); run('DELETE FROM google_login_results WHERE expires<? OR used=1', stamp);
    run('INSERT INTO google_login_states VALUES(?,?,?,?,?,?,?,?)', digest(state), purpose, purpose === 'link' ? s.token : null, purpose === 'link' ? s.room : null, purpose === 'link' ? s.access : null, purpose === 'link' ? s.role : null, digest(flow), new Date(+now() + 600000).toISOString());
    return { url: 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, redirect_uri: googleRedirect(), response_type: 'code', scope: 'openid email', prompt: 'select_account', state }) };
  }
  async function googleCallback(code, state) {
    if (!googleReady() || typeof code !== 'string' || !code || code.length > 4000 || typeof state !== 'string') fail(400, 'Google callback ไม่ถูกต้อง');
    const pending = get('SELECT * FROM google_login_states WHERE hash=? AND expires>?', digest(state), now().toISOString());
    run('DELETE FROM google_login_states WHERE hash=?', digest(state));
    if (!pending) fail(400, 'การเข้าสู่ระบบ Google หมดอายุหรือไม่ได้เริ่มจากเว็บนี้ กรุณาเริ่มใหม่');
    const response = await googleFetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: googleRedirect(), grant_type: 'authorization_code' }) });
    if (!response.ok) fail(502, 'แลกสิทธิ์ Google ไม่สำเร็จ กรุณาเริ่มเข้าสู่ระบบใหม่');
    const tokens = await response.json();
    if (!tokens.id_token) fail(502, 'Google ไม่ได้ส่ง id_token กรุณาเริ่มเข้าสู่ระบบใหม่');
    const infoResponse = await googleFetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(String(tokens.id_token)));
    if (!infoResponse.ok) fail(502, 'ตรวจ id_token กับ Google ไม่สำเร็จ กรุณาเริ่มเข้าสู่ระบบใหม่');
    const info = await infoResponse.json();
    if (info.aud !== env.GOOGLE_CLIENT_ID) fail(401, 'id_token ไม่ได้มอบให้แอปนี้');
    if (info.email_verified !== true && info.email_verified !== 'true') fail(401, 'อีเมล Google ยังไม่ได้รับการยืนยัน');
    if (typeof info.sub !== 'string' || !info.sub || info.sub.length > 100) fail(401, 'Google ไม่ได้ส่งรหัสบัญชี');
    const address = email(info.email);
    let account = get('SELECT * FROM accounts WHERE email=?', address);
    if (account) linkGoogleSub(account.id, info.sub);
    const codes = [];
    if (!account && pending.purpose === 'link') {
      const id = randomUUID(); codes.push(...Array.from({ length: 5 }, () => randomBytes(16).toString('hex')));
      db.exec('BEGIN IMMEDIATE');
      try {
        run('INSERT INTO accounts(id,email,password,created,google_sub) VALUES(?,?,?,?,?)', id, address, `!google:${randomBytes(32).toString('hex')}`, new Date().toISOString(), info.sub);
        for (const c of codes) run('INSERT INTO recovery_codes(account,hash) VALUES(?,?)', id, digest(c));
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      account = { id };
    }
    const result = randomBytes(24).toString('base64url');
    run('INSERT INTO google_login_results VALUES(?,?,?,?,?,?,?,?,?,?,?,0)', digest(result), account?.id || null, address, pending.purpose, pending.session, pending.room, pending.access, pending.role, codes.length ? JSON.stringify(codes) : null, pending.flow, new Date(+now() + 600000).toISOString());
    return result;
  }
  function googleFinish(s, b, flow) {
    const token = text(b?.token, 'ลิงก์เข้าสู่ระบบ Google', 100, false);
    const row = get('SELECT * FROM google_login_results WHERE token=? AND used=0 AND expires>?', digest(token), now().toISOString());
    if (!row) fail(404, 'ลิงก์เข้าสู่ระบบ Google หมดอายุหรือใช้แล้ว กรุณาเริ่มใหม่');
    if (typeof flow !== 'string' || !flow || digest(flow) !== row.flow) { run('UPDATE google_login_results SET used=1 WHERE token=?', row.token); fail(403, 'กรุณาเริ่มเข้าสู่ระบบด้วย Google ใหม่จากเครื่องนี้'); }
    if (row.purpose === 'link') {
      if (!s || s.token !== row.session || !row.account) fail(403, 'การผูกบัญชี Google ต้องทำจากเครื่องและแผนที่เริ่มไว้');
      db.exec('BEGIN IMMEDIATE');
      try {
        run('INSERT INTO memberships VALUES(?,?,?,?) ON CONFLICT(account,room) DO NOTHING', row.account, row.room, row.access, row.role);
        run('INSERT INTO session_access VALUES(?,?,?) ON CONFLICT(token) DO UPDATE SET account=excluded.account,access=excluded.access', row.session, row.account, row.access);
        run('UPDATE google_login_results SET used=1 WHERE token=? AND used=0', row.token);
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      return { email: row.email, recoveryCodes: row.codes ? JSON.parse(row.codes) : null };
    }
    if (!row.account) { run('UPDATE google_login_results SET used=1 WHERE token=?', row.token); fail(403, 'อีเมล Google นี้ยังไม่มีบัญชีกับเว็บนี้ ให้เข้าแผนด้วยลิงก์เชิญหรือสร้างแผนใหม่ แล้วผูกบัญชีด้วย Google ก่อน'); }
    const memberships = all('SELECT m.*,r.data FROM memberships m JOIN rooms r ON r.id=m.room WHERE account=?', row.account);
    if (!memberships.length) { run('UPDATE google_login_results SET used=1 WHERE token=?', row.token); fail(403, 'บัญชีนี้ยังไม่มีแผนงานแต่ง'); }
    const wanted = b?.room === undefined || b?.room === null || b?.room === '' ? null : text(b.room, 'แผน', 100, false);
    if (!wanted && memberships.length > 1) return { rooms: memberships.map(m => ({ id: m.room, name: `${JSON.parse(m.data).bride} / ${JSON.parse(m.data).groom}` })) };
    const membership = wanted ? memberships.find(m => m.room === wanted) : memberships[0];
    if (!membership) fail(403, 'บัญชีนี้ไม่มีสิทธิ์เข้าแผนที่เลือก');
    if (!run('UPDATE google_login_results SET used=1 WHERE token=? AND used=0', row.token).changes) fail(404, 'ลิงก์เข้าสู่ระบบ Google หมดอายุหรือใช้แล้ว กรุณาเริ่มใหม่');
    return { email: row.email, recoveryCodes: row.codes ? JSON.parse(row.codes) : null, login: { account: row.account, room: membership.room, access: membership.access, role: membership.role } };
  }
  return { resolve, requireAccess, register, login, recover, attach, invite, redeem, revoke,
    googleConfigured: googleReady, googleStart, googleCallback, googleFinish,
    setSession: (token, account, access) => { if (!roles.includes(access)) fail(400, 'ตำแหน่งไม่ถูกต้อง'); return run('INSERT INTO session_access VALUES(?,?,?)', token, account, access); },
    profile: s => ({ access: s.access, email: s.account ? get('SELECT email FROM accounts WHERE id=?', s.account)?.email : null,
      googleLogin: googleReady(), googleLinked: s.account ? Boolean(get('SELECT google_sub FROM accounts WHERE id=?', s.account)?.google_sub) : false,
      members: s.access === 'owner' ? [...all('SELECT a.id,a.email,m.access FROM memberships m JOIN accounts a ON a.id=m.account WHERE m.room=?', s.room), ...all('SELECT a.token,a.access FROM session_access a JOIN sessions s ON s.token=a.token WHERE s.room=? AND a.account IS NULL', s.room).map(r => ({ id: 'session:' + r.token, email: 'สมาชิกชั่วคราว', access: r.access })), ...all('SELECT id,access,token,expires,joins FROM member_invites WHERE room=? AND used=0 AND expires>?', s.room, new Date().toISOString()).map(r => ({ id: 'invite:' + r.id, email: 'ลิงก์เชิญผู้ช่วยที่ยังใช้งานได้', access: r.access, token: r.token, expires: r.expires, joins: r.joins }))] : [] }) };
}
