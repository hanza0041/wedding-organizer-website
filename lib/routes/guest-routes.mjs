import { fail } from '../core/errors.mjs';
import { guestColumns, csvFile } from '../features/guest-csv.mjs';

export function createGuestRoutes({ access, records, guests, documents, owner, origin, qr }) {
  const downloadCsv = (res, name, data) => {
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${name}.csv"`,
      'Cache-Control': 'private, no-store',
    });
    res.end(data);
    return true;
  };

  return async function guestRoute(req, res, url, s, json, body, parts) {
    const path = url.pathname;
    const b = () => body(req);

    if (parts[1] === 'documents' && req.method === 'GET') {
      if (parts.length !== 3 || !Object.hasOwn(documents.areas, parts[2])) fail(404, 'ไม่พบเอกสารนี้');
      access.requireAccess(s, documents.areas[parts[2]], false);
      const html = documents.build(parts[2], s);
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'private, no-store',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
        ...(url.searchParams.get('download') === '1' ? { 'Content-Disposition': `attachment; filename="wedding-${parts[2]}.html"` } : {}),
      });
      res.end(html);
      return true;
    }

    if (parts[1] === 'checkin') {
      access.requireAccess(s, 'checkin', req.method !== 'GET');
      if (path === '/api/checkin' && req.method === 'GET') {
        return json(200, guests.reception(s.room, Object.fromEntries(url.searchParams)));
      }
      if (path === '/api/checkin/scan' && req.method === 'POST') {
        return json(200, guests.scan(s.room, (await b()).code));
      }
      if (parts.length === 3 && parts[2] !== 'scan' && req.method === 'POST') {
        return json(200, guests.arrive(s, parts[2], await b()));
      }
      fail(404, 'ไม่พบคำสั่งเช็กอินนี้');
    }

    if (parts[1] === 'guest-tools') {
      const readOnly = req.method === 'GET' && ['/api/guest-tools/export', '/api/guest-tools/catering', '/api/guest-tools/catering/export'].includes(path);
      access.requireAccess(s, 'guests', !readOnly);

      if (path === '/api/guest-tools/template' && req.method === 'GET') {
        return downloadCsv(res, 'guests-template', csvFile([guestColumns, ['ตัวอย่าง ครอบครัว', 'both', 2, 'pending', '', '', '', '', '', '', '', 'ลบแถวตัวอย่างก่อนนำเข้า']]));
      }
      if (path === '/api/guest-tools/import/preview' && req.method === 'POST') {
        return json(200, guests.importPreview(s, await body(req, 1100000)));
      }
      if (path === '/api/guest-tools/import/apply' && req.method === 'POST') {
        return json(201, guests.importApply(s, await b()));
      }
      if (path === '/api/guest-tools/export' && req.method === 'GET') {
        return downloadCsv(res, 'guests', guests.guestsCsv(s.room, Object.fromEntries(url.searchParams)));
      }
      if (path === '/api/guest-tools/catering' && req.method === 'GET') {
        return json(200, guests.catering(s.room));
      }
      if (path === '/api/guest-tools/catering/export' && req.method === 'GET') {
        return downloadCsv(res, 'catering', guests.cateringCsv(s.room));
      }
      if (path === '/api/guest-tools/followups' && req.method === 'GET') {
        const result = guests.followups(s.room);
        if (s.access !== 'owner') result.settings = { rsvpDeadline: result.settings.rsvpDeadline };
        return json(200, result);
      }
      if (parts.length === 4 && parts[2] === 'followups' && req.method === 'POST') {
        return json(201, guests.followup(s, parts[3], await b()));
      }
      if (parts.length === 4 && parts[2] === 'message' && req.method === 'GET') {
        return json(200, guests.message(s.room, parts[3], origin(req)));
      }
      if (parts.length === 4 && parts[2] === 'links' && req.method === 'GET') {
        return json(200, guests.links(s.room, parts[3], origin(req)));
      }
      if (parts.length === 4 && parts[2] === 'card-qr' && req.method === 'GET') {
        const link = guests.links(s.room, parts[3], origin(req));
        if (!link.cardUrl) fail(400, 'ตั้ง URL การ์ดก่อน');
        res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' });
        res.end(await qr(link.cardUrl));
        return true;
      }
      if (path === '/api/guest-tools/seat-qr.svg' && req.method === 'GET') {
        owner(s);
        const st = records.settings(s.room);
        if (!st.token || !st.published) fail(400, 'เปิดหน้าเชิญก่อนจึงจะใช้ลิงก์หาโต๊ะได้');
        if (!st.seatLookupEnabled) fail(400, 'ยังไม่ได้เปิดลิงก์หาโต๊ะให้แขก');
        res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' });
        res.end(await qr(`${origin(req)}/#seat=${st.token}`));
        return true;
      }
      fail(404, 'ไม่พบเครื่องมือแขกนี้');
    }

    return false;
  };
}
