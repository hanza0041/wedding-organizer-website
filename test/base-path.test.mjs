import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { createApp } from '../server.mjs';
import { normalizeBasePath } from '../lib/core/http.mjs';
import { tunnelDetails } from '../scripts/service/tunnel/background-tunnel.mjs';
import { shareMessages } from '../scripts/service/tunnel/share-line.mjs';

test('normalizeBasePath accepts clean subpaths and rejects traversal or invalid characters', () => {
  assert.equal(normalizeBasePath(''), '');
  assert.equal(normalizeBasePath('/'), '');
  assert.equal(normalizeBasePath('/organizeWedding/'), '/organizeWedding');
  assert.equal(normalizeBasePath('organizeWedding'), '/organizeWedding');
  assert.throws(() => normalizeBasePath('/../secret'));
  assert.throws(() => normalizeBasePath('/a//b'));
  assert.throws(() => normalizeBasePath('/foo bar'));
});

test('app mounted at /organizeWedding serves pages, scoped cookies, APIs, QR links and redirects cleanly', async () => {
  const app = createApp({
    dbPath: ':memory:',
    basePath: '/organizeWedding',
    scheduleNotifications: false,
    notificationOptions: { env: {} },
    calendarOptions: { env: {} },
  });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  const origin = `http://127.0.0.1:${app.address().port}`;
  try {
    // Health endpoint remains accessible at both root and mounted path for Docker & tunnel checks
    assert.equal((await fetch(`${origin}/api/health`)).status, 200);
    assert.equal((await fetch(`${origin}/organizeWedding/api/health`)).status, 200);

    // Unprefixed API calls are rejected with 404
    assert.equal((await fetch(`${origin}/api/preview`)).status, 404);

    // Bare /organizeWedding redirects to /organizeWedding/ so relative assets resolve properly
    const bare = await fetch(`${origin}/organizeWedding`, { redirect: 'manual' });
    assert.equal(bare.status, 308);
    assert.equal(bare.headers.get('location'), '/organizeWedding/');

    // Root / redirects to /organizeWedding/
    const rootRes = await fetch(`${origin}/`, { redirect: 'manual' });
    assert.equal(rootRes.status, 302);
    assert.equal(rootRes.headers.get('location'), '/organizeWedding/');

    // Mounted HTML & assets serve cleanly
    const htmlRes = await fetch(`${origin}/organizeWedding/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /src="\.\/js\/app\.js"/);
    assert.match(html, /href="\.\/styles\/main\.css"/);
    assert.equal((await fetch(`${origin}/organizeWedding/js/app.js`)).status, 200);
    assert.equal((await fetch(`${origin}/organizeWedding/js/ui-helpers.js`)).status, 200);

    // Session cookie is scoped to Path=/organizeWedding/
    const startRes = await fetch(`${origin}/organizeWedding/api/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bride: 'มะลิ', groom: 'ต้น', weddingDate: '2027-02-13' }),
    });
    assert.equal(startRes.status, 201);
    const setCookie = startRes.headers.get('set-cookie') || '';
    assert.match(setCookie, /Path=\/organizeWedding\//);
    const cookie = setCookie.split(';')[0];

    const stateRes = await fetch(`${origin}/organizeWedding/api/state`, { headers: { Cookie: cookie } });
    assert.equal(stateRes.status, 200);
    assert.equal((await stateRes.json()).room.bride, 'มะลิ');

    // Public links include /organizeWedding prefix
    const settingsRes = await fetch(`${origin}/organizeWedding/api/manage/settings`, {
      method: 'PATCH',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ published: true, title: 'งานแต่งของเรา' }),
    });
    const settings = await settingsRes.json();
    const guestRes = await fetch(`${origin}/organizeWedding/api/manage/guests`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'คุณสมชาย', seats: 2, rsvp: 'yes', attending: 2 }),
    });
    const guest = await guestRes.json();
    const links = await new Promise((resolve, reject) => {
      const req = http.request({
        hostname: '127.0.0.1',
        port: app.address().port,
        path: `/organizeWedding/api/guest-tools/links/${guest.id}`,
        method: 'GET',
        headers: { Cookie: cookie, Host: 'goosehat.com', 'X-Forwarded-Proto': 'https' },
      }, res => {
        let data = '';
        res.on('data', chunk => { data += chunk; });
        res.on('end', () => resolve(JSON.parse(data)));
      });
      req.on('error', reject);
      req.end();
    });
    assert.equal(links.rsvpUrl, `https://goosehat.com/organizeWedding/#guest=${guest.token}`);
    assert.ok(settings.token);
  } finally {
    await new Promise(resolve => { app.close(resolve); app.closeAllConnections(); });
  }
});

test('tunnelDetails and shareMessages append /organizeWedding base path cleanly', () => {
  assert.deepEqual(
    tunnelDetails('Registered tunnel connection', 'named', 'goosehat.com', '/organizeWedding'),
    { url: 'https://goosehat.com/organizeWedding', connected: true }
  );
  const msgs = shareMessages({
    url: 'https://goosehat.com/organizeWedding',
    sharePath: '/#join=abc123',
    rooms: [{ target: 'C123', eventToken: 'ev456' }],
  });
  assert.match(msgs[0].text, /แผนงาน: https:\/\/goosehat\.com\/organizeWedding\n/);
  assert.match(msgs[0].text, /ผู้ช่วยเข้าแผน: https:\/\/goosehat\.com\/organizeWedding\/#join=abc123/);
  assert.match(msgs[0].text, /หน้าเชิญแขก: https:\/\/goosehat\.com\/organizeWedding\/#event=ev456/);
});
