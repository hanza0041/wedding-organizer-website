import { randomBytes } from 'node:crypto';
import { fail } from '../shared/errors.mjs';
import { text } from '../shared/validate.mjs';
import { clientIp } from '../shared/http.mjs';

export function createPublicRoutes({ operations, access, records, guests, media, session, setSession, origin, qr, sendFile, basePath = '' }) {
  const cookiePath = `${basePath}/`;
  const seatHits = new Map();

  return async function publicRoute(req, res, url, json, body) {
    if (await operations.publicRoute(req, res, url, json, body)) return true;
    const parts = url.pathname.split('/').filter(Boolean);

    if (url.pathname === '/api/members/join' && req.method === 'POST') {
      let existing;
      try { existing = session(req); } catch (e) { if (e.status !== 401) throw e; }
      const invite = access.redeem(text((await body(req)).token, 'ลิงก์สมาชิก', 100, false));
      if (existing?.account) {
        access.attach({ room: invite.room, access: invite.access, role: 'bride' }, { account: existing.account });
      }
      const key = setSession(req, res, invite.room, 'bride');
      access.setSession(key, existing?.account || null, invite.access);
      return json(200, { ok: true });
    }

    if (parts[1] === 'account' && parts[2] === 'google') {
      if (parts.length !== 4 || !['start', 'callback', 'finish'].includes(parts[3])) {
        fail(404, 'ไม่พบคำสั่งบัญชีนี้');
      }
      const current = () => {
        try { return session(req); } catch (e) { if (e.status !== 401) throw e; return null; }
      };
      if (parts[3] === 'callback' && req.method === 'GET') {
        if (url.searchParams.get('error')) {
          res.writeHead(303, { Location: `${basePath}/#google=denied` });
          res.end();
          return true;
        }
        const result = await access.googleCallback(url.searchParams.get('code'), url.searchParams.get('state'));
        res.writeHead(303, { Location: `${basePath}/#google=${encodeURIComponent(result)}` });
        res.end();
        return true;
      }
      if (parts[3] === 'start' && req.method === 'POST') {
        const flow = randomBytes(24).toString('base64url');
        const result = access.googleStart(await body(req), current(), flow);
        const secure = req.headers['x-forwarded-proto'] === 'https' || req.socket.encrypted;
        res.setHeader('Set-Cookie', `wedding_google_flow=${flow}; Path=${cookiePath}; HttpOnly; SameSite=Lax; Max-Age=600${secure ? '; Secure' : ''}`);
        return json(200, result);
      }
      if (parts[3] === 'finish' && req.method === 'POST') {
        const flow = (req.headers.cookie || '').split(';').map(v => v.trim()).find(v => v.startsWith('wedding_google_flow='))?.slice(20);
        const result = access.googleFinish(current(), await body(req), flow);
        if (result.rooms) return json(200, result);
        if (result.login) {
          const key = setSession(req, res, result.login.room, result.login.role);
          access.setSession(key, result.login.account, result.login.access);
        }
        return json(200, { ok: true, email: result.email, recoveryCodes: result.recoveryCodes || null });
      }
      fail(405, 'Method not allowed');
    }

    if (parts[1] === 'account' && ['login', 'recover'].includes(parts[2]) && req.method === 'POST') {
      if (parts.length !== 3) fail(404, 'ไม่พบคำสั่งบัญชีนี้');
      const b = await body(req);
      if (parts[2] === 'recover') return json(200, await access.recover(b));
      const login = await access.login(b);
      if (login.rooms) return json(200, login);
      const sess = setSession(req, res, login.room, login.role);
      access.setSession(sess, login.account, login.access);
      return json(200, { ok: true });
    }

    if (parts[1] !== 'public') return false;
    const [, , kind, token, action] = parts;
    const validShape =
      parts.length === 4 ||
      (parts.length === 5 && (kind === 'event' ? ['qr', 'photos'] : ['rsvp', 'checkin', 'qr']).includes(action)) ||
      (kind === 'event' && parts.length === 6 && action === 'file');
    if (!token || !validShape) fail(404, 'ไม่พบหน้าหรือคำสั่งนี้');

    if (kind === 'seat') {
      if (parts.length !== 4 || req.method !== 'GET') fail(404, 'ไม่พบหน้าหรือคำสั่งนี้');
      const ev = records.publicEvent(token);
      if (!ev.event.published) fail(404, 'ยังไม่ได้เปิดหน้าเชิญ');
      if (!ev.event.seatLookupEnabled) fail(403, 'เจ้าภาพยังไม่เปิดลิงก์ให้แขกค้นหาโต๊ะ');
      const ip = clientIp(req);
      const now = Date.now();
      const key = `${ev.roomId}|${ip}`;
      const hits = (seatHits.get(key) || []).filter(t => now - t < 60000);
      if (hits.length >= 12) fail(429, 'ค้นบ่อยเกินไป กรุณารอหนึ่งนาทีแล้วลองใหม่');
      hits.push(now);
      seatHits.set(key, hits);
      if (seatHits.size > 5000) {
        for (const [k, v] of seatHits) if (!v.some(t => now - t < 120000)) seatHits.delete(k);
      }
      return json(200, {
        event: { bride: ev.event.bride, groom: ev.event.groom, weddingDate: ev.event.weddingDate },
        matches: guests.seatLookup(ev.roomId, url.searchParams.get('q')),
      });
    }

    if (kind === 'event') {
      const event = records.publicEvent(token);
      if (req.method === 'GET' && !action) {
        return json(200, { event: event.event, photos: event.event.photosEnabled ? media.list(event.roomId, true) : [] });
      }
      if (action === 'qr' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' });
        res.end(await qr(`${origin(req)}/#event=${token}`));
        return true;
      }
      if (action === 'photos' && req.method === 'POST') {
        if (!event.event.photosEnabled) fail(403, 'ยังไม่เปิดรับภาพ');
        return json(201, media.upload(event.roomId, await body(req, 4300000), true));
      }
      if (action === 'file' && parts[5] && req.method === 'GET') {
        if (!event.event.photosEnabled) fail(403, 'ยังไม่เปิดอัลบั้ม');
        return sendFile(res, media.read(event.roomId, parts[5], true));
      }
    }

    if (kind === 'guest') {
      const guest = records.publicGuest(token);
      if (req.method === 'GET' && !action) return json(200, { event: guest.event, guest: guest.guest });
      if (req.method === 'POST' && action === 'rsvp') {
        const data = records.rsvp(token, await body(req));
        return json(200, { event: data.event, guest: data.guest });
      }
      if (req.method === 'POST' && action === 'checkin') {
        await body(req);
        if (!guest.event.selfCheckinEnabled) fail(403, 'กรุณาให้ทีมต้อนรับเช็กอินเมื่อมาถึงงาน');
        records.checkin(guest.roomId, guest.id, true, undefined, 'แขก: ' + guest.guest.name);
        return json(200, { guest: records.publicGuest(token).guest });
      }
      if (req.method === 'GET' && action === 'qr') {
        res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' });
        res.end(await qr(`${origin(req)}/#guest=${token}`));
        return true;
      }
    }

    fail(404, 'ไม่พบหน้าหรือคำสั่งนี้');
  };
}
