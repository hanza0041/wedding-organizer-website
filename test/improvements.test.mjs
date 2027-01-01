import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../server.mjs';
import { clientIp } from '../lib/core/http.mjs';
import { createDbHelpers } from '../lib/core/db.mjs';
import { documentHtml } from '../lib/features/documents.mjs';
import { isMyTask } from '../public/js/task-filter.js';
import { modalMarkup, cents } from '../public/js/ui-helpers.js';

test('clientIp trusts proxy headers only from loopback/private sockets', () => {
  assert.equal(
    clientIp({ socket: { remoteAddress: '127.0.0.1' }, headers: { 'cf-connecting-ip': '203.0.113.5', 'x-forwarded-for': '198.51.100.1' } }),
    '203.0.113.5'
  );
  assert.equal(
    clientIp({ socket: { remoteAddress: '172.18.0.2' }, headers: { 'x-forwarded-for': '198.51.100.9, 10.0.0.1' } }),
    '198.51.100.9'
  );
  assert.equal(
    clientIp({ socket: { remoteAddress: '198.51.100.42' }, headers: { 'cf-connecting-ip': '203.0.113.5', 'x-forwarded-for': '1.2.3.4' } }),
    '198.51.100.42',
    'direct public peers cannot spoof forwarded headers'
  );
});

test('modalMarkup and documentHtml escape HTML in titles, subtitles and notices', () => {
  const modal = modalMarkup('เช็กอิน <img src=x onerror=alert(1)>', 'ส่งให้ "<b>แขก</b>"', '<p>ok</p>');
  assert.match(modal, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(modal, /&quot;&lt;b&gt;แขก&lt;\/b&gt;&quot;/);
  assert.doesNotMatch(modal, /<img src=x/);

  const html = documentHtml({
    title: 'รายงาน <script>x()</script>',
    room: { bride: 'A', groom: 'B', weddingDate: '2027-02-13' },
    access: 'owner',
    notice: 'แจ้งเตือน <svg onload=alert(1)>',
  });
  assert.match(html, /&lt;svg onload=alert\(1\)&gt;/);
  assert.doesNotMatch(html, /<svg onload=/);
});

test('isMyTask matches exact email tokens rather than substrings', () => {
  const people = [
    { id: 'p1', contact: 'LINE: @helper, helper@example.com' },
    { id: 'p2', contact: 'superhelper@example.com' },
  ];
  assert.equal(isMyTask({ assigneeId: 'p1', owner: 'both' }, { email: 'helper@example.com', role: 'bride', people }), true);
  assert.equal(isMyTask({ assigneeId: 'p2', owner: 'both' }, { email: 'helper@example.com', role: 'bride', people }), false);
  assert.equal(isMyTask({ assigneeId: '', owner: 'bride' }, { email: '', role: 'bride', people }), true);
  assert.equal(isMyTask({ assigneeId: '', owner: 'groom' }, { email: '', role: 'bride', people }), false);
});

test('createDbHelpers supports re-entrant atomic transactions across modules sharing one db', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE items(id INTEGER PRIMARY KEY, name TEXT)');
    const a = createDbHelpers(db);
    const b = createDbHelpers(db);
    a.atomic(() => {
      a.run('INSERT INTO items(name) VALUES(?)', 'outer');
      b.atomic(() => {
        b.run('INSERT INTO items(name) VALUES(?)', 'inner');
      });
    });
    assert.deepEqual(a.all('SELECT name FROM items ORDER BY id').map(r => r.name), ['outer', 'inner']);
  } finally {
    db.close();
  }
});

test('GET /api/state and /api/manage support ETag and 304 Not Modified and invalidate on change', async () => {
  const app = createApp({ dbPath: ':memory:', scheduleNotifications: false, notificationOptions: { env: {} }, calendarOptions: { env: {} } });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  const origin = `http://127.0.0.1:${app.address().port}`;
  let cookie = '';
  async function req(path, method = 'GET', body, extraHeaders = {}) {
    const res = await fetch(`${origin}/api/${path}`, {
      method,
      headers: {
        Cookie: cookie,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...extraHeaders,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    return { status: res.status, etag: res.headers.get('etag'), data: res.status === 304 ? null : await res.json() };
  }
  try {
    await req('start', 'POST', { bride: 'มะลิ', groom: 'ต้น', weddingDate: '2027-02-13' });
    const s1 = await req('state');
    assert.equal(s1.status, 200);
    assert.ok(s1.etag);
    const s2 = await req('state', 'GET', undefined, { 'If-None-Match': s1.etag });
    assert.equal(s2.status, 304);

    await req('tasks', 'POST', { title: 'งานทดสอบ ETag', topic: 'vision', owner: 'both', due: '2027-01-10T10:00' });
    const s3 = await req('state', 'GET', undefined, { 'If-None-Match': s1.etag });
    assert.equal(s3.status, 200);
    assert.notEqual(s3.etag, s1.etag);

    const m1 = await req('manage');
    assert.equal(m1.status, 200);
    assert.ok(m1.etag);
    const m2 = await req('manage', 'GET', undefined, { 'If-None-Match': m1.etag });
    assert.equal(m2.status, 304);

    await req('manage/tables', 'POST', { name: 'โต๊ะ 1', capacity: 8 });
    const m3 = await req('manage', 'GET', undefined, { 'If-None-Match': m1.etag });
    assert.equal(m3.status, 200);
    assert.notEqual(m3.etag, m1.etag);
    assert.equal(cents('1234.56'), 123456);
  } finally {
    await new Promise(resolve => { app.close(resolve); app.closeAllConnections(); });
  }
});
