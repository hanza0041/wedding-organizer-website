import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import { createApp } from '../server.mjs';
import { parseCsv } from '../lib/features/guest-csv.mjs';
import { createRecords } from '../lib/core/records.mjs';
import { guestTokenFromCode } from '../public/js/guest-utils.js';
async function fixture() {
  const app = createApp({ dbPath: ':memory:', scheduleNotifications: false, notificationOptions: { env: {} }, calendarOptions: { env: {} } });
  app.listen(0, '127.0.0.1'); await once(app, 'listening'); const origin = `http://127.0.0.1:${app.address().port}`;
  const client = () => { let cookie = ''; return async (path, method = 'GET', body) => {
    const res = await fetch(`${origin}/api/${path}`, { method, headers: { Cookie: cookie, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    return { status: res.status, data: res.headers.get('content-type')?.includes('application/json') ? await res.json() : await res.text(), headers: res.headers };
  }; };
  const owner = client(); await owner('start', 'POST', { bride: 'A', groom: 'B', weddingDate: '2027-02-13' });
  return { owner, client, origin, close: () => new Promise(resolve => { app.close(resolve); app.closeAllConnections(); }) };
}

test('CSV handles Thai, quoted newlines and escaped quotes while rejecting broken files', () => {
  const parsed = parseCsv('\uFEFFname,notes\r\n"มะลิ, ต้น","บรรทัดหนึ่ง\nเขียนว่า ""ใช่"""\r\n');
  assert.equal(parsed.rows[0][0], 'มะลิ, ต้น'); assert.equal(parsed.rows[0][1], 'บรรทัดหนึ่ง\nเขียนว่า "ใช่"');
  assert.equal(parseCsv('name;seats\nA;2').delimiter, ';');
  assert.throws(() => parseCsv('name,seats\n"Unclosed,2'), { status: 400 });
  assert.throws(() => parseCsv('name,seats\nA,2,extra'), { status: 400 });
  assert.throws(() => parseCsv('name\n' + 'x\n'.repeat(1001)), { status: 400 });
});

test('CSV preview flags duplicate and invalid rows, imports only confirmed rows and retries without adding twice', async () => {
  const f = await fixture(), a = f.owner;
  try {
    await a('manage/guests', 'POST', { name: 'Existing', phone: '0812345678' });
    const before = (await a('manage/guests')).data.items;
    const p = await a('guest-tools/import/preview', 'POST', { csv: 'ชื่อแขก,จำนวนที่เชิญ,โทรศัพท์\nExisting,1,\nNew guest,2,\nDifferent name,1,0812345678\nInvalid,0,' });
    assert.equal(p.status, 200); assert.deepEqual(p.data.rows.map(r => r.status), ['duplicate', 'valid', 'duplicate', 'invalid']);
    assert.deepEqual((await a('manage/guests')).data.items, before);
    const applied = await a('guest-tools/import/apply', 'POST', { id: p.data.id, selected: [1] }); assert.equal(applied.status, 201);
    const retry = await a('guest-tools/import/apply', 'POST', { id: p.data.id, selected: [1] }); assert.deepEqual(retry.data.ids, applied.data.ids); assert.equal(retry.data.repeated, true);
    assert.equal((await a('guest-tools/import/apply', 'POST', { id: p.data.id, selected: [0] })).status, 409);
    const after = (await a('manage/guests')).data.items; assert.equal(after.length, 2); assert.deepEqual(after[0], before[0]);
    const other = f.client(); await other('start', 'POST', { bride: 'C', groom: 'D', weddingDate: '2027-03-01' });
    assert.equal((await other('guest-tools/import/apply', 'POST', { id: p.data.id, selected: [1] })).status, 404);
  } finally { await f.close(); }
});

test('CSV column mapping works and a batch exceeding table capacity rolls back every row', async () => {
  const f = await fixture(), a = f.owner;
  try {
    await a('manage/tables', 'POST', { name: 'โต๊ะหนึ่ง', capacity: 1 });
    const p = await a('guest-tools/import/preview', 'POST', { csv: 'custom,reply,table\nAlpha,yes,โต๊ะหนึ่ง\nBeta,yes,โต๊ะหนึ่ง', mapping: { name: 0, rsvp: 1, table: 2 } });
    assert.equal(p.data.rows[0].status, 'valid'); assert.equal(p.data.rows[1].status, 'valid');
    assert.equal((await a('guest-tools/import/apply', 'POST', { id: p.data.id, selected: [0, 1] })).status, 409);
    assert.equal((await a('manage/guests')).data.items.length, 0);
    assert.equal((await a('guest-tools/import/apply', 'POST', { id: p.data.id, selected: [0] })).status, 201);
    const exported = await a('guest-tools/export?rsvp=yes'); assert.match(exported.headers.get('content-type'), /text\/csv/); assert.match(exported.data, /Alpha/); assert.doesNotMatch(exported.data, /Beta/);
    await a('manage/guests', 'POST', { name: '=HYPERLINK("https://bad.example")', rsvp: 'pending' });
    assert.match((await a('guest-tools/export?rsvp=pending')).data, /'=HYPERLINK/);
    assert.doesNotMatch(exported.data, /token|checkedInAt/);
  } finally { await f.close(); }
});

test('catering counts explicit meals, keeps ambiguous old household text unallocated and excludes declined guests', async () => {
  const f = await fixture(), a = f.owner;
  try {
    await a('manage/guests', 'POST', { name: 'Legacy group', seats: 3, attending: 3, rsvp: 'yes', meal: 'ปลา' });
    await a('manage/guests', 'POST', { name: 'Confirmed group', seats: 3, attending: 3, rsvp: 'yes', dietary: 'สมาชิกหนึ่งคนแพ้ถั่ว', mealCounts: [{ name: 'ปลา', count: 2 }, { name: 'มังสวิรัติ', count: 1 }] });
    await a('manage/guests', 'POST', { name: 'Solo', rsvp: 'yes', meal: 'ปลา' });
    await a('manage/guests', 'POST', { name: 'Declined', rsvp: 'no', meal: 'ปลา' });
    const food = (await a('guest-tools/catering')).data;
    assert.equal(food.attending, 7); assert.equal(food.unallocated, 3); assert.equal(food.meals.find(m => m.name === 'ปลา').count, 3); assert.equal(food.rows.length, 3);
    assert.match((await a('guest-tools/catering/export')).data, /สมาชิกหนึ่งคนแพ้ถั่ว/);
    assert.equal((await a('manage/guests', 'POST', { name: 'Bad allocation', rsvp: 'yes', mealCounts: [{ name: 'ปลา', count: 2 }] })).status, 400);
  } finally { await f.close(); }
});

test('RSVP deadline closes public edits while staff can resolve followups and correct guest information', async () => {
  const f = await fixture(), a = f.owner, publicUser = f.client();
  try {
    await a('manage/settings', 'PATCH', { published: true, rsvpDeadline: '2000-01-01' });
    const g = (await a('manage/guests', 'POST', { name: 'Waiting guest', phone: '0812345678' })).data;
    assert.equal((await publicUser(`public/guest/${g.token}`)).data.event.rsvpClosed, true);
    assert.equal((await publicUser(`public/guest/${g.token}/rsvp`, 'POST', { rsvp: 'yes', attending: 1 })).status, 403);
    assert.equal((await a(`guest-tools/followups/${g.id}`, 'POST', { method: 'phone', outcome: 'called', note: 'ติดต่อแล้ว', nextDate: '2099-01-01' })).status, 201);
    const queue = (await a('guest-tools/followups')).data; assert.equal(queue.rows[0].history[0].note, 'ติดต่อแล้ว'); assert.equal(queue.due, 0);
    assert.match((await a(`guest-tools/message/${g.id}`)).data.text, /เลยกำหนด/);
    assert.equal((await a(`manage/guests/${g.id}`, 'PATCH', { version: g.version, rsvp: 'yes' })).status, 200);
    assert.equal((await a('guest-tools/followups')).data.rows.length, 0);
    assert.equal((await a('manage/settings', 'PATCH', { rsvpDeadline: '2027-02-30' })).status, 400);
  } finally { await f.close(); }
});

test('reception role scans only its plan, checks in partial households and cannot read private data', async () => {
  const f = await fixture(), a = f.owner, staff = f.client();
  try {
    await a('manage/settings', 'PATCH', { published: true, selfCheckinEnabled: false });
    const g = (await a('manage/guests', 'POST', { name: 'Household', seats: 3, attending: 3, rsvp: 'yes', phone: '0812345678' })).data;
    const invite = (await a('members/invite', 'POST', { access: 'checkin' })).data; await staff('members/join', 'POST', { token: invite.token });
    const state = (await staff('state')).data; assert.equal(state.access, 'checkin'); assert.deepEqual(state.tasks, []); assert.deepEqual(state.finance.expenses, []);
    assert.deepEqual((await staff('manage')).data.guests, []);
    assert.equal((await staff('manage/guests')).status, 403); assert.equal((await staff(`guest-tools/links/${g.id}`)).status, 403); assert.equal((await staff('ai/history')).status, 403);
    const scan = await staff('checkin/scan', 'POST', { code: `${f.origin}/#guest=${g.token}` }); assert.equal(scan.data.id, g.id); assert.equal(scan.data.token, undefined); assert.equal(scan.data.phone, undefined);
    assert.equal((await f.client()(`public/guest/${g.token}/checkin`, 'POST', {})).status, 403);
    const request = { version: g.version, count: 1, requestId: randomUUID() };
    const partial = await staff(`checkin/${g.id}`, 'POST', request); assert.equal(partial.status, 200); assert.equal(partial.data.checkedCount, 1);
    assert.equal((await staff(`checkin/${g.id}`, 'POST', request)).data.repeated, true);
    assert.equal((await staff(`checkin/${g.id}`, 'POST', { ...request, count: 2, requestId: randomUUID() })).status, 409);
    const total = (await staff('checkin?status=partial')).data; assert.equal(total.arrived, 1); assert.equal(total.remaining, 2); assert.equal(total.guests.length, 1);
    assert.equal((await staff(`checkin/${g.id}`, 'POST', { version: partial.data.version, count: 4, requestId: randomUUID() })).status, 400);
    assert.equal((await staff(`checkin/${g.id}`, 'POST', { version: partial.data.version, count: 3, requestId: randomUUID() })).data.checkedCount, 3);
    const other = f.client(); await other('start', 'POST', { bride: 'C', groom: 'D', weddingDate: '2027-02-13' }); const outsider = (await other('manage/guests', 'POST', { name: 'Other' })).data;
    assert.equal((await staff('checkin/scan', 'POST', { code: `${f.origin}/#guest=${outsider.token}` })).status, 404);
    assert.equal((await staff('checkin/scan', 'POST', { code: 'javascript:alert(1)' })).status, 400);
  } finally { await f.close(); }
});

test('personalized card URL preserves its existing path/query/hash and QR decoding resolves to the same RSVP token', async () => {
  const f = await fixture(), a = f.owner;
  try {
    await a('manage/settings', 'PATCH', { published: true, cardUrl: 'https://cards.example.com/wedding?lang=th#ceremony' });
    const g = (await a('manage/guests', 'POST', { name: 'Card guest' })).data, link = (await a(`guest-tools/links/${g.id}`)).data;
    const card = new URL(link.cardUrl); assert.equal(card.hash, '#ceremony'); assert.equal(card.searchParams.get('lang'), 'th'); assert.equal(card.searchParams.get('rsvp'), link.rsvpUrl);
    assert.equal(guestTokenFromCode(link.cardUrl), g.token);
    assert.equal((await a(`guest-tools/card-qr/${g.id}`)).status, 200);
    const qr = QRCode.create(link.cardUrl), scale = 4, size = (qr.modules.size + 8) * scale, pixels = new Uint8ClampedArray(size * size * 4).fill(255);
    for (let y = 0; y < qr.modules.size; y++) for (let x = 0; x < qr.modules.size; x++) if (qr.modules.get(y, x)) for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) { const pos = (((y + 4) * scale + dy) * size + (x + 4) * scale + dx) * 4; pixels[pos] = pixels[pos + 1] = pixels[pos + 2] = 0; }
    assert.equal(jsQR(pixels, size, size).data, link.cardUrl);
  } finally { await f.close(); }
});

test('old guest check-in and meal text retain their meaning without rewriting the stored row at startup', () => {
  const db = new DatabaseSync(':memory:'); db.exec('CREATE TABLE rooms(id TEXT PRIMARY KEY); INSERT INTO rooms VALUES(\'ours\');');
  const records = createRecords(db), raw = JSON.stringify({ name: 'Old family', seats: 2, attending: 2, rsvp: 'yes', meal: 'ปลา', checkedInAt: '2026-11-17T01:00:00Z' });
  db.prepare('INSERT INTO extra_records VALUES(?,?,?,?,?,?,?)').run('old', 'ours', 'guests', raw, 1, '2026-11-17', 'old-token');
  try { createRecords(db); assert.equal(db.prepare('SELECT data FROM extra_records').get().data, raw); const g = records.checkin('ours', 'old', true); assert.equal(g.checkedInAt, '2026-11-17T01:00:00Z'); assert.equal(db.prepare('SELECT data FROM extra_records').get().data, raw); }
  finally { db.close(); }
});
