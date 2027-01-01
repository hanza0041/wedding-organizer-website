import { randomUUID, timingSafeEqual } from 'node:crypto';
import { fail } from '../core/errors.mjs';
import { text, sha256 } from '../core/validate.mjs';
import { createDbHelpers } from '../core/db.mjs';
import { sendJsonWithEtag } from '../core/http.mjs';
import { tasksOverlap } from '../../public/js/calendar.js';
import { createGuestOps } from '../features/guest-ops.mjs';
import { createOperationsApi } from './operations-api.mjs';
import { createDocuments } from '../features/documents.mjs';
import { createPublicRoutes } from './public-routes.mjs';
import { createGuestRoutes } from './guest-routes.mjs';
import { createAiRoutes } from './ai-routes.mjs';
import { canAccess } from '../../public/js/permissions.js';

export function createWorkspaceApi({ db, records, access, media, backups, calendar, advisor, state, session, setSession, taskWork, guestOps, basePath = '', backupKey }) {
  const cookiePath = `${basePath}/`;
  const guests = guestOps || createGuestOps(db, records);
  const operations = createOperationsApi({ db, records, access, taskWork, media, backups, state, guestOps: guests });
  const documents = createDocuments({ records, guestOps: guests, state, readiness: operations.readiness });

  db.exec(`CREATE TABLE IF NOT EXISTS ai_history(id TEXT PRIMARY KEY,room TEXT NOT NULL REFERENCES rooms(id),question TEXT NOT NULL,answer TEXT NOT NULL,model TEXT NOT NULL,created TEXT NOT NULL,kind TEXT NOT NULL,proposal TEXT,applied INTEGER NOT NULL DEFAULT 0);`);

  const { get, all, run } = createDbHelpers(db);
  const owner = s => access.requireAccess(s, 'private');
  const secretMatch = (provided, expected) => {
    if (typeof provided !== 'string' || typeof expected !== 'string' || !expected) return false;
    return timingSafeEqual(Buffer.from(sha256(provided), 'hex'), Buffer.from(sha256(expected), 'hex'));
  };
  const checkBackup = (s, req) => {
    owner(s);
    if (!secretMatch(req.headers['x-backup-key'], backupKey)) {
      fail(403, 'ใส่ BACKUP_ADMIN_KEY ของเครื่องนี้ก่อนเข้าถึงข้อมูลสำรองทั้งเครื่อง');
    }
  };
  const origin = req => `${req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${req.headers.host}${basePath}`;
  const qr = async value => (await import('qrcode')).default.toString(value, { type: 'svg', errorCorrectionLevel: 'M', margin: 2 });

  function sendFile(res, file) {
    res.writeHead(200, {
      'Content-Type': file.mime,
      'Content-Disposition': `${file.mime.startsWith('image/') ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      'Cache-Control': 'private, no-store',
      'Content-Security-Policy': "default-src 'none'",
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(Buffer.from(file.bytes));
    return true;
  }

  function conflictList(room) {
    const tasks = state({ room, role: 'bride', access: 'owner' }).tasks.filter(t => !t.done);
    const result = [];
    for (let i = 0; i < tasks.length; i++) {
      for (let j = i + 1; j < tasks.length; j++) {
        const a = tasks[i];
        const b = tasks[j];
        if (tasksOverlap(a, b)) result.push({ first: a.id, second: b.id, titles: [a.title, b.title] });
      }
    }
    return result;
  }

  function history(room) {
    return all('SELECT id,question,answer,model,created,kind,proposal,applied FROM ai_history WHERE room=? ORDER BY created DESC,rowid DESC LIMIT 50', room)
      .map(h => ({ ...h, proposal: h.proposal ? JSON.parse(h.proposal) : null }));
  }

  function saveAdvice(room, question, result, kind = 'advice', proposal = null) {
    const id = randomUUID();
    run('INSERT INTO ai_history VALUES(?,?,?,?,?,?,?,?,0)', id, room, question.slice(0, 2000), result.answer, result.model, new Date().toISOString(), kind, proposal ? JSON.stringify(proposal) : null);
    return id;
  }

  const publicRoute = createPublicRoutes({ operations, access, records, guests, media, session, setSession, origin, qr, sendFile, basePath });
  const guestRoute = createGuestRoutes({ access, records, guests, documents, owner, origin, qr });
  const aiRoute = createAiRoutes({ get, run, records, taskWork, media, advisor, state, session, owner, history, saveAdvice });

  async function route(req, res, url, s, json, body) {
    const path = url.pathname;
    const parts = path.split('/').filter(Boolean);
    const b = () => body(req);

    if (await operations.route(req, res, url, s, json, body)) return true;

    if (parts[1] === 'backups' && parts[2] === 'offsite') {
      checkBackup(s, req);
      if (path === '/api/backups/offsite/status' && req.method === 'GET') return json(200, backups.offsite.status());
      if (path === '/api/backups/offsite/send' && req.method === 'POST') return json(200, await backups.sendOffsite(text((await b()).id, 'รหัสสำรอง', 100, false)));
      if (parts.length === 5 && parts[4] === 'verify' && req.method === 'POST') { await b(); return json(200, await backups.offsite.verify(parts[3])); }
      if (parts.length === 5 && parts[4] === 'restore' && req.method === 'POST') { await b(); return json(201, await backups.offsite.restore(parts[3])); }
      fail(404, 'ไม่พบคำสั่งสำรองนอกเครื่อง');
    }

    if (await guestRoute(req, res, url, s, json, body, parts)) return true;

    if (['files', 'members'].includes(parts[1]) && parts.length > 3) fail(404, 'ไม่พบคำสั่งนี้');
    if (parts[1] === 'backups' && !(parts.length === 2 || parts.length === 3 || (parts.length === 4 && parts[3] === 'restore'))) fail(404, 'ไม่พบคำสั่งสำรองข้อมูลนี้');
    if (parts[1] === 'manage' && parts.length > 4 && !(parts.length === 5 && req.method === 'POST' && ((parts[2] === 'guests' && parts[4] === 'checkin') || (parts[2] === 'timeline' && parts[4] === 'shift')))) fail(404, 'ไม่พบคำสั่งนี้');
    if (parts[1] === 'calendar' && !['/api/calendar', '/api/calendar/status', '/api/calendar/connect', '/api/calendar/callback', '/api/calendar/configure', '/api/calendar/sync'].includes(path)) fail(404, 'ไม่พบคำสั่งปฏิทินนี้');

    if (await aiRoute(req, url, s, json, body, parts)) return true;

    if (path === '/api/account/profile' && req.method === 'GET') return json(200, access.profile(s));
    if (path === '/api/account/register' && req.method === 'POST') return json(201, await access.register(s, await b()));
    if (path === '/api/account/link' && req.method === 'POST') {
      const data = await b();
      const login = await access.login(data);
      if (login.rooms) fail(400, 'เลือกแผนบัญชีด้วย room ก่อน');
      const current = session(req);
      access.attach(current, login);
      run('INSERT INTO session_access VALUES(?,?,?) ON CONFLICT(token) DO UPDATE SET account=excluded.account,access=excluded.access', current.token, login.account, current.access);
      return json(200, { ok: true });
    }
    if (path === '/api/account/logout' && req.method === 'POST') {
      await b();
      run('DELETE FROM session_access WHERE token=?', s.token);
      run('DELETE FROM sessions WHERE token=?', s.token);
      res.setHeader('Set-Cookie', `wedding_session=; Path=${cookiePath}; HttpOnly; SameSite=Lax; Max-Age=0`);
      return json(200, { ok: true });
    }

    if (path === '/api/members/invite' && req.method === 'POST') return json(201, access.invite(s, await b()));
    if (parts[1] === 'members' && parts[2] && req.method === 'DELETE') {
      await b();
      access.revoke(s, parts[2]);
      return json(200, { ok: true });
    }

    if (path === '/api/manage' && req.method === 'GET') {
      const data = Object.fromEntries(['guests', 'tables', 'vendors', 'timeline', 'gifts'].map(kind => [kind, canAccess(s.access, kind) ? records.list(s.room, kind) : []]));
      const settings = s.access === 'owner'
        ? records.settings(s.room)
        : s.access === 'guest_manager'
          ? (() => { const { published, cardUrl, rsvpDeadline } = records.settings(s.room); return { published, cardUrl, rsvpDeadline }; })()
          : {};
      return sendJsonWithEtag(req, res, 200, {
        ...data,
        settings,
        profile: access.profile(s),
        files: s.access === 'owner' ? media.list(s.room) : [],
        calendar: s.access === 'owner' ? calendar.status(s.room) : null,
        conflicts: canAccess(s.access, 'tasks') ? conflictList(s.room) : [],
        aiHistory: s.access === 'owner' ? history(s.room) : [],
      });
    }

    if (path === '/api/manage/settings' && req.method === 'PATCH') {
      owner(s);
      return json(200, records.eventSettings(s.room, await body(req, 40000)));
    }

    if (parts[1] === 'manage' && ['guests', 'tables', 'vendors', 'timeline', 'gifts'].includes(parts[2])) {
      const kind = parts[2];
      const id = parts[3];
      access.requireAccess(s, kind === 'guests' && parts[4] === 'checkin' ? 'checkin' : kind, req.method !== 'GET');
      if (req.method === 'GET') return json(200, { items: records.list(s.room, kind) });
      if (req.method === 'POST' && !id) return json(201, records.save(s.room, kind, await b(), '', s));
      if (req.method === 'PATCH' && id) {
        const input = await b();
        if (kind === 'guests' && s.access === 'guest_manager') {
          const old = records.find(s.room, kind, id);
          const arrived = old.checkedCount ?? (old.checkedInAt ? old.attending : 0);
          if (arrived && ((input.rsvp && input.rsvp !== 'yes') || (input.attending !== undefined && input.attending < arrived) || (input.seats !== undefined && input.seats < arrived))) {
            fail(403, 'แขกนี้เช็กอินแล้ว ให้เจ้าของงานหรือทีมต้อนรับแก้จำนวนเช็กอินก่อน');
          }
        }
        return json(200, records.save(s.room, kind, input, id, s));
      }
      if (req.method === 'DELETE' && id) { await b(); records.remove(s.room, kind, id, s); return json(200, { ok: true }); }
      if (req.method === 'POST' && kind === 'guests' && parts[4] === 'checkin') {
        const checked = (await b()).checked ?? true;
        if (typeof checked !== 'boolean') fail(400, 'สถานะเช็กอินไม่ถูกต้อง');
        return json(200, records.checkin(s.room, id, checked, undefined, s));
      }
      if (req.method === 'POST' && kind === 'timeline' && parts[4] === 'shift') {
        return json(200, { items: records.shift(s.room, id, (await b()).minutes, s) });
      }
    }

    if (parts[1] === 'files') {
      owner(s);
      if (req.method === 'POST' && !parts[2]) return json(201, media.upload(s.room, await body(req, 4300000)));
      if (req.method === 'GET' && parts[2]) return sendFile(res, media.read(s.room, parts[2]));
      if (req.method === 'PATCH' && parts[2]) { media.moderate(s.room, parts[2], (await b()).status); return json(200, { ok: true }); }
      if (req.method === 'DELETE' && parts[2]) { await b(); media.remove(s.room, parts[2]); return json(200, { ok: true }); }
    }

    if (parts[1] === 'backups') {
      checkBackup(s, req);
      if (path === '/api/backups' && req.method === 'GET') return json(200, { items: backups.list() });
      if (path === '/api/backups' && req.method === 'POST') { await b(); return json(201, await backups.create()); }
      if (parts[3] === 'restore' && req.method === 'POST') { await b(); return json(201, await backups.restore(parts[2])); }
      if (parts[2] && req.method === 'GET') {
        const bytes = backups.download(parts[2]);
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="wedding-backup.sqlite"' });
        res.end(bytes);
        return true;
      }
    }

    if (parts[1] === 'calendar') {
      owner(s);
      if (parts[2] === 'status' && req.method === 'GET') return json(200, calendar.status(s.room));
      if (parts[2] === 'connect' && req.method === 'POST') { await b(); return json(200, { url: calendar.authorize(s) }); }
      if (parts[2] === 'callback' && req.method === 'GET') {
        if (url.searchParams.get('error')) { res.writeHead(303, { Location: `${basePath}/#calendar=denied` }); res.end(); return true; }
        await calendar.callback(s, url.searchParams.get('code'), url.searchParams.get('state'));
        res.writeHead(303, { Location: `${basePath}/#calendar=connected` });
        res.end();
        return true;
      }
      if (parts[2] === 'configure' && req.method === 'PATCH') return json(200, calendar.configure(s.room, (await b()).enabled));
      if (parts[2] === 'sync' && req.method === 'POST') {
        await b();
        if (!calendar.status(s.room).enabled) fail(400, 'เปิดซิงก์อัตโนมัติก่อนเริ่มซิงก์');
        calendar.sync(s.room).catch(() => {});
        return json(202, { queued: true });
      }
      if (path === '/api/calendar' && req.method === 'DELETE') { await b(); return json(200, calendar.disconnect(s.room)); }
    }

    return false;
  }

  return { route, publicRoute, history, saveAdvice };
}
