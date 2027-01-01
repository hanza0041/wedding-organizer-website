import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../server.mjs';
import { clientIp, isTrustedProxy } from '../lib/core/http.mjs';
import { createDbHelpers } from '../lib/core/db.mjs';
import { text, integer, dateOnly, datetime, bangkokDay, sha256 } from '../lib/core/validate.mjs';
import { documentHtml } from '../lib/features/documents.mjs';
import { esc, cents, modalMarkup } from '../public/js/ui-helpers.js';
import { publicEventHtml, seatResultsHtml, googleRoomsHtml } from '../public/js/public-pages.js';
import { isMyTask } from '../public/js/task-filter.js';

async function startServer(options = {}) {
  const app = createApp({
    dbPath: ':memory:',
    scheduleNotifications: false,
    notificationOptions: { env: {} },
    calendarOptions: { env: {} },
    backupOptions: { adminKey: 'super-secret-backup-key-32-chars!!' },
    ...options,
  });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  const origin = `http://127.0.0.1:${app.address().port}`;
  const makeClient = () => {
    let cookie = '';
    return async (path, { method = 'GET', body, headers = {}, rawBody } = {}) => {
      const hasJsonBody = body !== undefined;
      const res = await fetch(`${origin}${path}`, {
        method,
        headers: {
          ...(cookie ? { Cookie: cookie } : {}),
          ...(hasJsonBody ? { 'Content-Type': 'application/json' } : {}),
          ...headers,
        },
        ...(rawBody !== undefined ? { body: rawBody } : hasJsonBody ? { body: JSON.stringify(body) } : {}),
      });
      const setCookie = res.headers.get('set-cookie');
      if (setCookie) cookie = setCookie.split(';')[0];
      const ct = res.headers.get('content-type') || '';
      const data = res.status === 304 ? null : ct.includes('application/json') ? await res.json() : await res.text();
      return { status: res.status, headers: res.headers, data };
    };
  };
  return {
    origin,
    makeClient,
    close: () => new Promise(resolve => { app.close(resolve); app.closeAllConnections(); }),
  };
}

// ---------- 1. Unit tests: shared validation, DB SAVEPOINTs, UI helpers, task-filter ----------

test('unit: lib/shared/validate enforces strict text, integer, dateOnly, datetime and sha256', () => {
  assert.equal(text('  สวัสดี  ', 'ข้อความ', 20, false), 'สวัสดี');
  assert.throws(() => text('   ', 'ข้อความ', 20, false), { status: 400 });
  assert.throws(() => text('a'.repeat(21), 'ข้อความ', 20, true), { status: 400 });
  assert.throws(() => text(123, 'ข้อความ', 20, true), { status: 400 });

  assert.equal(integer(0, 0, 10, 'เลข'), 0);
  assert.throws(() => integer(-1, 0, 10, 'เลข'), { status: 400 });
  assert.throws(() => integer(1.5, 0, 10, 'เลข'), { status: 400 });
  assert.throws(() => integer('5', 0, 10, 'เลข'), { status: 400 });

  assert.equal(dateOnly('2028-02-29'), '2028-02-29');
  assert.equal(dateOnly(''), '');
  assert.throws(() => dateOnly('2027-02-29'), { status: 400 });
  assert.throws(() => dateOnly('2027-13-01'), { status: 400 });

  assert.equal(datetime('2027-02-13T08:30'), '2027-02-13T08:30');
  assert.throws(() => datetime('2027-02-13T24:00'), { status: 400 });
  assert.throws(() => datetime('2027-02-29T10:00'), { status: 400 });

  assert.match(bangkokDay(new Date('2027-02-13T17:30:00Z')), /^2027-02-14$/);
  assert.equal(sha256('abc').length, 64);
});

test('unit: createDbHelpers supports nested SAVEPOINT rollback and bounded statement cache', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE t(id INTEGER PRIMARY KEY, v TEXT)');
    const a = createDbHelpers(db);
    const b = createDbHelpers(db);

    a.atomic(() => {
      a.run('INSERT INTO t(v) VALUES(?)', 'outer-keep');
      assert.throws(() => {
        b.atomic(() => {
          b.run('INSERT INTO t(v) VALUES(?)', 'inner-rollback');
          throw new Error('boom');
        });
      }, /boom/);
      a.run('INSERT INTO t(v) VALUES(?)', 'outer-after');
    });

    assert.deepEqual(a.all('SELECT v FROM t ORDER BY id').map(r => r.v), ['outer-keep', 'outer-after']);

    // Exercise statement cache eviction (> 256 distinct queries) without leaking or failing
    for (let i = 0; i < 270; i++) {
      assert.equal(a.get(`SELECT ${i} AS n`).n, i);
    }
  } finally {
    db.close();
  }
});

test('unit: clientIp validates IP syntax and ignores spoofed headers from untrusted peers', () => {
  assert.equal(isTrustedProxy('127.0.0.1'), true);
  assert.equal(isTrustedProxy('::1'), true);
  assert.equal(isTrustedProxy('::ffff:127.0.0.1'), true);
  assert.equal(isTrustedProxy('172.18.0.5'), true);
  assert.equal(isTrustedProxy('192.168.1.10'), true);
  assert.equal(isTrustedProxy('203.0.113.10'), false);

  assert.equal(
    clientIp({ socket: { remoteAddress: '127.0.0.1' }, headers: { 'cf-connecting-ip': '2001:db8::1' } }),
    '2001:db8::1'
  );
  assert.equal(
    clientIp({ socket: { remoteAddress: '127.0.0.1' }, headers: { 'cf-connecting-ip': 'evil|bucket-bypass', 'x-forwarded-for': 'not-an-ip' } }),
    '127.0.0.1',
    'non-IP strings in forwarded headers are rejected'
  );
  assert.equal(
    clientIp({ socket: { remoteAddress: '198.51.100.7' }, headers: { 'cf-connecting-ip': '203.0.113.9', 'x-forwarded-for': '203.0.113.8' } }),
    '198.51.100.7',
    'public peer cannot spoof proxy headers'
  );
});

test('unit: public/ui-helpers cents validation and modal/public-pages HTML escaping', () => {
  assert.equal(cents('0'), 0);
  assert.equal(cents('99.5'), 9950);
  assert.equal(cents('12345.67'), 1234567);
  for (const bad of ['-1', '12.345', 'abc', '', '1e5', '9999999999999']) {
    assert.throws(() => cents(bad));
  }

  const xss = `"><img src=x onerror=alert(1)>`;
  const modal = modalMarkup(`เช็กอิน ${xss}`, `รายละเอียด ${xss}`, '<p>body</p>');
  assert.doesNotMatch(modal, /<img src=x/);
  assert.match(modal, /&lt;img src=x onerror=alert\(1\)&gt;/);

  const seatHtml = seatResultsHtml([{ name: xss, attending: 2, table: `โต๊ะ ${xss}` }], esc);
  assert.doesNotMatch(seatHtml, /<img src=x/);

  const roomsHtml = googleRoomsHtml([{ id: 'r1', name: xss }], esc, (a, l, id) => `<button data-id="${esc(id)}">${esc(l)}</button>`);
  assert.doesNotMatch(roomsHtml, /<img src=x/);

  const pubHtml = publicEventHtml({
    publicData: {
      event: { title: xss, bride: 'A', groom: 'B', weddingDate: '2027-02-13', venue: xss, venueAddress: '', story: xss, dressCode: xss, parking: xss, faq: xss, photosEnabled: true },
      guest: null,
      photos: [{ id: 'p1" onclick="alert(1)', name: xss }],
    },
    publicToken: 'tok"bad',
    esc,
    input: () => '',
    button: () => '',
  });
  assert.doesNotMatch(pubHtml, /<img src=x/);
  assert.doesNotMatch(pubHtml, /onclick=/);
  assert.match(pubHtml, /tok%22bad/);

  const doc = documentHtml({
    title: xss,
    room: { bride: xss, groom: 'B', weddingDate: '2027-02-13' },
    access: 'owner',
    notice: `ข้อควรระวัง ${xss}`,
  });
  assert.doesNotMatch(doc, /<img src=x/);
});

test('unit: isMyTask matches exact email tokens case-insensitively without substring false positives', () => {
  const people = [
    { id: 'p1', contact: 'โทร 081-000-0000 / Helper@Example.com, LINE @helper' },
    { id: 'p2', contact: 'nothelper@example.com' },
    { id: 'p3', contact: 'helper@example.com.evil.org' },
  ];
  assert.equal(isMyTask({ assigneeId: 'p1', owner: 'both' }, { email: 'helper@example.com', role: 'bride', people }), true);
  assert.equal(isMyTask({ assigneeId: 'p2', owner: 'both' }, { email: 'helper@example.com', role: 'bride', people }), false);
  assert.equal(isMyTask({ assigneeId: 'p3', owner: 'both' }, { email: 'helper@example.com', role: 'bride', people }), false);
  assert.equal(isMyTask({ assigneeId: 'missing', owner: 'bride' }, { email: 'helper@example.com', role: 'bride', people }), false);
  assert.equal(isMyTask({ assigneeId: '', owner: 'both' }, { email: '', role: 'groom', people }), true);
  assert.equal(isMyTask({ assigneeId: '', owner: 'bride' }, { email: '', role: 'groom', people }), false);
});

// ---------- 2. Security tests: HTTP headers, traversal, CSRF, URL injection, RBAC, isolation ----------

test('security: static file allowlist blocks traversal, dotfiles and prototype keys; sets security headers', async () => {
  const srv = await startServer();
  try {
    const c = srv.makeClient();
    for (const valid of ['/', '/js/app.js', '/js/ui-helpers.js', '/js/public-pages.js', '/js/task-filter.js']) {
      const res = await c(valid);
      assert.equal(res.status, 200, valid);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
      assert.equal(res.headers.get('x-frame-options'), 'DENY');
      assert.match(res.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
    }

    for (const blocked of ['/.env', '/server.mjs', '/package.json', '/data/wedding.sqlite', '/../server.mjs', '/%2e%2e/.env', '/lib/records.mjs', '/__proto__', '/constructor']) {
      const res = await c(blocked);
      assert.equal(res.status, 404, `must block ${blocked}`);
    }

    assert.equal((await c('/js/app.js', { method: 'POST', body: {} })).status, 405);
    assert.equal((await c('/api/state', { method: 'PUT', body: {} })).status, 405);
  } finally {
    await srv.close();
  }
});

test('security: CSRF Origin check, JSON-only writes, and payload limits are enforced', async () => {
  const srv = await startServer();
  try {
    const owner = srv.makeClient();
    await owner('/api/start', { method: 'POST', body: { bride: 'A', groom: 'B', weddingDate: '2027-02-13' } });

    // Cross-site Origin rejected
    assert.equal(
      (await owner('/api/messages', { method: 'POST', body: { topic: 'vision', body: 'hi' }, headers: { Origin: 'https://attacker.example' } })).status,
      403
    );
    // Malformed Origin rejected
    assert.equal(
      (await owner('/api/messages', { method: 'POST', body: { topic: 'vision', body: 'hi' }, headers: { Origin: 'not-a-valid-origin' } })).status,
      403
    );
    // Non-JSON Content-Type rejected (blocks simple HTML form CSRF)
    assert.equal(
      (await owner('/api/messages', { method: 'POST', rawBody: 'topic=vision&body=hi', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })).status,
      415
    );
    // Oversized JSON body rejected with 413
    assert.equal(
      (await owner('/api/messages', { method: 'POST', body: { topic: 'vision', body: 'x'.repeat(25000) } })).status,
      413
    );
  } finally {
    await srv.close();
  }
});

test('security: dangerous URL schemes are rejected for venueMapUrl, task mapUrl, and cardUrl', async () => {
  const srv = await startServer();
  try {
    const owner = srv.makeClient();
    await owner('/api/start', { method: 'POST', body: { bride: 'A', groom: 'B', weddingDate: '2027-02-13' } });

    for (const badMap of ['javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'http://maps.google.com/?q=x', 'https://evil.example/maps']) {
      assert.equal((await owner('/api/room', { method: 'PATCH', body: { venueMapUrl: badMap } })).status, 400, badMap);
      assert.equal((await owner('/api/tasks', { method: 'POST', body: { title: 't', topic: 'vision', owner: 'both', due: '2027-01-10T10:00', mapUrl: badMap } })).status, 400, badMap);
    }

    for (const badCard of ['javascript:alert(1)', 'data:text/html,hi', 'file:///etc/passwd', 'https://user:pass@card.example.com/', 'https://card.example.com/\r\nX-Inject: 1']) {
      assert.equal((await owner('/api/manage/settings', { method: 'PATCH', body: { cardUrl: badCard } })).status, 400, badCard);
    }
  } finally {
    await srv.close();
  }
});

test('security: strict cross-room isolation for records, ETag/304, files, documents and backups', async () => {
  const srv = await startServer();
  try {
    const roomA = srv.makeClient();
    const roomB = srv.makeClient();
    await roomA('/api/start', { method: 'POST', body: { bride: 'มะลิ', groom: 'ต้น', weddingDate: '2027-02-13' } });
    await roomB('/api/start', { method: 'POST', body: { bride: 'ฟ้า', groom: 'ดิน', weddingDate: '2027-03-20' } });

    const guestA = (await roomA('/api/manage/guests', { method: 'POST', body: { name: 'แขกห้องเอ <img src=x>', seats: 2, rsvp: 'yes', attending: 2, phone: '0899999999' } })).data;
    const taskA = (await roomA('/api/tasks', { method: 'POST', body: { title: 'งานลับห้องเอ', topic: 'vision', owner: 'both', due: '2027-01-10T10:00' } })).data;
    const fileA = (await roomA('/api/files', {
      method: 'POST',
      body: { name: 'note.txt', mime: 'text/plain', base64: Buffer.from('secret-room-a').toString('base64') },
    })).data;

    // Room B cannot edit/delete Room A's guest, task, or read Room A's file
    assert.equal((await roomB(`/api/manage/guests/${guestA.id}`, { method: 'PATCH', body: { version: guestA.version, name: 'hacked' } })).status, 404);
    assert.equal((await roomB(`/api/manage/guests/${guestA.id}`, { method: 'DELETE', body: {} })).status, 404);
    assert.equal((await roomB(`/api/tasks/${taskA.id}`, { method: 'PATCH', body: { title: 'hacked', version: 1 } })).status, 404);
    assert.equal((await roomB(`/api/files/${fileA.id}`)).status, 404);

    // Room A file response includes sandboxed CSP & nosniff & private no-store
    const fetchedFile = await roomA(`/api/files/${fileA.id}`);
    assert.equal(fetchedFile.status, 200);
    assert.equal(fetchedFile.headers.get('content-security-policy'), "default-src 'none'");
    assert.equal(fetchedFile.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(fetchedFile.headers.get('cache-control'), 'private, no-store');

    // ETag isolation: Room B sending Room A's ETag never receives 304 and gets Room B's own data
    const stateA = await roomA('/api/state');
    assert.equal(stateA.headers.get('cache-control'), 'no-store');
    assert.equal(stateA.headers.get('vary'), 'Cookie');
    const stateBWithA = await roomB('/api/state', { headers: { 'If-None-Match': stateA.headers.get('etag') } });
    assert.equal(stateBWithA.status, 200);
    assert.equal(stateBWithA.data.room.bride, 'ฟ้า');

    const manageA = await roomA('/api/manage');
    const manageBWithA = await roomB('/api/manage', { headers: { 'If-None-Match': manageA.headers.get('etag') } });
    assert.equal(manageBWithA.status, 200);
    assert.equal(manageBWithA.data.guests.length, 0);

    // Backup key check rejects missing/wrong keys, and rejects non-owner even with correct key
    assert.equal((await roomA('/api/backups')).status, 403);
    assert.equal((await roomA('/api/backups', { headers: { 'X-Backup-Key': 'wrong-key' } })).status, 403);
    assert.equal((await roomA('/api/backups', { headers: { 'X-Backup-Key': 'super-secret-backup-key-32-chars!!' } })).status, 200);

    const invite = (await roomA('/api/members/invite', { method: 'POST', body: { access: 'coordinator' } })).data;
    const helper = srv.makeClient();
    await helper('/api/members/join', { method: 'POST', body: { token: invite.token } });
    assert.equal((await helper('/api/backups', { headers: { 'X-Backup-Key': 'super-secret-backup-key-32-chars!!' } })).status, 403);
    assert.equal((await helper(`/api/files/${fileA.id}`)).status, 403);
    assert.equal((await helper('/api/documents/finance')).status, 403);
    assert.equal((await helper('/api/documents/toString')).status, 404);

    // Exported guest HTML document escapes raw HTML and enforces CSP
    const doc = await roomA('/api/documents/guests');
    assert.equal(doc.status, 200);
    assert.match(doc.headers.get('content-security-policy') || '', /default-src 'none'/);
    assert.doesNotMatch(doc.data, /<img src=x>/);
    assert.match(doc.data, /&lt;img src=x&gt;/);
  } finally {
    await srv.close();
  }
});

test('security: seatLookup bounds huge queries, strips polite prefixes safely, and hides private data', async () => {
  const srv = await startServer();
  try {
    const owner = srv.makeClient();
    await owner('/api/start', { method: 'POST', body: { bride: 'มะลิ', groom: 'ต้น', weddingDate: '2027-02-13' } });
    const table = (await owner('/api/manage/tables', { method: 'POST', body: { name: 'VIP 1', capacity: 10 } })).data;
    await owner('/api/manage/guests', { method: 'POST', body: { name: 'สมศรี ใจดี', seats: 2, rsvp: 'yes', attending: 2, tableId: table.id, phone: '0812345678', email: 's@example.com', notes: 'ลับมาก' } });
    const settings = (await owner('/api/manage/settings', { method: 'PATCH', body: { published: true, seatLookupEnabled: true } })).data;

    const anon = srv.makeClient();
    // Oversized query (>200 chars) returns empty quickly
    const huge = await anon(`/api/public/seat/${settings.token}?q=${encodeURIComponent('สม'.repeat(150))}`);
    assert.equal(huge.status, 200);
    assert.deepEqual(huge.data.matches, []);

    // Polite prefixes stripped cleanly without leaking phone/email/notes/token
    const res = await anon(`/api/public/seat/${settings.token}?q=${encodeURIComponent('คุณนายสมศรี')}`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.data.matches, [{ name: 'สมศรี ใจดี', attending: 2, table: 'VIP 1' }]);
    assert.doesNotMatch(JSON.stringify(res.data), /0812345678|s@example\.com|ลับมาก|token/);
  } finally {
    await srv.close();
  }
});

test('security & accuracy: optimized N+1 paths preserve exact reception, followups, finance, task locking and CSV formula safety', async () => {
  const srv = await startServer();
  try {
    const owner = srv.makeClient();
    await owner('/api/start', { method: 'POST', body: { bride: 'มะลิ', groom: 'ต้น', weddingDate: '2027-02-13' } });

    const table = (await owner('/api/manage/tables', { method: 'POST', body: { name: 'โต๊ะ A', capacity: 10 } })).data;
    const g1 = (await owner('/api/manage/guests', { method: 'POST', body: { name: '=HYPERLINK("http://evil")', seats: 2, rsvp: 'yes', attending: 2, tableId: table.id } })).data;
    const g2 = (await owner('/api/manage/guests', { method: 'POST', body: { name: 'รอตอบ', seats: 1, rsvp: 'pending' } })).data;

    // Reception uses single tableMap and preserves exact counts/table names
    const rec = (await owner('/api/checkin')).data;
    assert.equal(rec.total, 2);
    assert.equal(rec.guests.find(g => g.id === g1.id).table, 'โต๊ะ A');

    // Followups single-query grouping
    await owner(`/api/guest-tools/followups/${g2.id}`, { method: 'POST', body: { method: 'line', outcome: 'sent', note: 'ทักแล้ว', nextDate: '2027-01-10' } });
    const fup = (await owner('/api/guest-tools/followups')).data;
    assert.equal(fup.rows.length, 1);
    assert.equal(fup.rows[0].history.length, 1);
    assert.equal(fup.rows[0].history[0].note, 'ทักแล้ว');

    // CSV formula injection neutralized
    const csv = (await owner('/api/guest-tools/export')).data;
    assert.match(csv, /"'=HYPERLINK\(""http:\/\/evil""\)"/);

    // Finance LEFT JOIN paymentStatus accuracy (unpaid -> deposit_paid -> paid)
    const exp = (await owner('/api/finance/expenses', { method: 'POST', body: { title: 'สถานที่', category: 'venue', amountCents: 100000, depositCents: 30000, serviceStatus: 'pending' } })).data;
    let st = (await owner('/api/state')).data;
    assert.equal(st.finance.expenses.find(e => e.id === exp.id).paymentStatus, 'unpaid');

    await owner('/api/finance/payments', { method: 'POST', body: { id: crypto.randomUUID(), expense: exp.id, amountCents: 30000, date: '2026-12-20', payer: 'shared', kind: 'deposit' } });
    st = (await owner('/api/state')).data;
    assert.equal(st.finance.expenses.find(e => e.id === exp.id).paymentStatus, 'deposit_paid');

    await owner('/api/finance/payments', { method: 'POST', body: { id: crypto.randomUUID(), expense: exp.id, amountCents: 70000, date: '2026-12-21', payer: 'shared', kind: 'final' } });
    st = (await owner('/api/state')).data;
    assert.equal(st.finance.expenses.find(e => e.id === exp.id).paymentStatus, 'paid');

    // Task optimistic lock rejects stale version on toggle
    const t = st.tasks[0];
    assert.equal((await owner(`/api/tasks/${t.id}`, { method: 'PATCH', body: { done: true, version: t.version } })).status, 200);
    assert.equal((await owner(`/api/tasks/${t.id}`, { method: 'PATCH', body: { done: false, version: t.version } })).status, 409);
  } finally {
    await srv.close();
  }
});
