import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../server.mjs';

async function fixture() {
  const app = createApp({ dbPath: ':memory:', scheduleNotifications: false, notificationOptions: { env: {} }, calendarOptions: { env: {} } });
  app.listen(0, '127.0.0.1'); await once(app, 'listening');
  const origin = `http://127.0.0.1:${app.address().port}`;
  const client = () => { let cookie = ''; return async (path, method = 'GET', body) => {
    const res = await fetch(`${origin}/api/${path}`, { method, headers: { Cookie: cookie, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    const type = res.headers.get('content-type') || '';
    return { status: res.status, headers: res.headers, data: type.includes('application/json') ? await res.json() : await res.text() };
  }; };
  const owner = client();
  await owner('start', 'POST', { bride: 'มะลิ', groom: 'ต้น', weddingDate: '2027-02-13' });
  const table = (await owner('manage/tables', 'POST', { name: 'โต๊ะญาติ', capacity: 10 })).data;
  await owner('manage/guests', 'POST', { name: 'ครอบครัวใจดี', seats: 3, rsvp: 'yes', attending: 3, tableId: table.id });
  await owner('manage/guests', 'POST', { name: 'สมชาย ใจดี', seats: 2, rsvp: 'yes', attending: 2, tableId: table.id });
  await owner('manage/guests', 'POST', { name: 'คุณสมหญิง รอตอบ', seats: 2, rsvp: 'pending' });
  await owner('manage/guests', 'POST', { name: 'สมปอง ไม่มา', seats: 2, rsvp: 'no' });
  const settings = (await owner('manage/settings', 'PATCH', { title: 'งานแต่งทดสอบ', published: true })).data;
  return { owner, client, origin, token: settings.token, table, close: () => new Promise(resolve => { app.close(resolve); app.closeAllConnections(); }) };
}

test('public seat lookup only runs when the couple opts in and only reveals confirmed guests', async () => {
  const f = await fixture();
  try {
    const anonymous = f.client();
    assert.equal((await anonymous(`public/seat/${f.token}?q=ใจดี`)).status, 403, 'seat lookup is off by default');
    assert.equal((await anonymous(`public/seat/${'x'.repeat(32)}?q=ใจดี`)).status, 404, 'unknown tokens are not probed');

    const settings = (await f.owner('manage/settings', 'PATCH', { seatLookupEnabled: true })).data;
    assert.equal(settings.seatLookupEnabled, true);

    const match = await anonymous(`public/seat/${f.token}?q=ใจดี`);
    assert.equal(match.status, 200);
    assert.equal(match.data.event.bride, 'มะลิ');
    assert.deepEqual(match.data.matches.map(m => [m.name, m.attending, m.table]), [['ครอบครัวใจดี', 3, 'โต๊ะญาติ'], ['สมชาย ใจดี', 2, 'โต๊ะญาติ']]);
    const body = JSON.stringify(match.data);
    assert.doesNotMatch(body, /token|phone|notes|checkedInAt/, 'seat lookup omits private guest fields');

    assert.deepEqual((await anonymous(`public/seat/${f.token}?q=${encodeURIComponent('คุณสมชาย')}`)).data.matches.map(m => m.name), ['สมชาย ใจดี'], 'polite prefix is stripped from the search term so guests find their name');
    assert.deepEqual((await anonymous(`public/seat/${f.token}?q=${encodeURIComponent('คุณนายสมชาย')}`)).data.matches.map(m => m.name), ['สมชาย ใจดี'], 'longer polite prefix is stripped before shorter prefix');
    assert.deepEqual((await anonymous(`public/seat/${f.token}?q=${encodeURIComponent('ครอบครัว ใจดี')}`)).data.matches.length, 1, 'spaces are ignored and the family matches once');
    assert.deepEqual((await anonymous(`public/seat/${f.token}?q=สมหญิง`)).data.matches, [], 'pending guests stay hidden');
    assert.deepEqual((await anonymous(`public/seat/${f.token}?q=สมปอง`)).data.matches, [], 'declined guests stay hidden');
    assert.deepEqual((await anonymous(`public/seat/${f.token}?q=ใ`)).data.matches, [], 'one-character searches return nothing');
    assert.deepEqual((await anonymous(`public/seat/${f.token}`)).data.matches, [], 'a missing query is treated as empty');

    const qr = await f.owner('guest-tools/seat-qr.svg');
    assert.equal(qr.status, 200);
    assert.match(qr.headers.get('content-type'), /image\/svg\+xml/);
    assert.match(qr.data, /<svg/);
    const invite = (await f.owner('members/invite', 'POST', { access: 'guest_manager' })).data;
    const manager = f.client(); await manager('members/join', 'POST', { token: invite.token });
    assert.equal((await manager('guest-tools/seat-qr.svg')).status, 403, 'only the couple can print the kiosk QR');
    assert.equal((await f.owner('manage/settings', 'PATCH', { seatLookupEnabled: 'yes' })).status, 400);
    await f.owner('manage/settings', 'PATCH', { published: false });
    assert.equal((await anonymous(`public/seat/${f.token}?q=ใจดี`)).status, 404, 'closing the invitation also closes the kiosk');
    assert.equal((await f.owner('guest-tools/seat-qr.svg')).status, 400);
  } finally { await f.close(); }
});

test('seat lookup reports at most five matches and slows down repeated searching', async () => {
  const f = await fixture();
  try {
    await f.owner('manage/settings', 'PATCH', { seatLookupEnabled: true });
    for (let i = 0; i < 6; i++) await f.owner('manage/guests', 'POST', { name: `ครอบครัวทดสอบ ${i}`, seats: 1, rsvp: 'yes', attending: 1 });
    const anonymous = f.client();
    const matches = (await anonymous(`public/seat/${f.token}?q=ครอบครัวทดสอบ`)).data.matches;
    assert.equal(matches.length, 5);
    for (let i = 0; i < 11; i++) await anonymous(`public/seat/${f.token}?q=ทดสอบ`);
    assert.equal((await anonymous(`public/seat/${f.token}?q=ทดสอบ`)).status, 429, 'more than 12 searches per minute are rejected');
  } finally { await f.close(); }
});