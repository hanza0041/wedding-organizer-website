import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHmac } from 'node:crypto';
import { createNotifications, weeklySummary } from '../lib/integrations/notifications.mjs';
import { calendarFile, googleCalendarUrl } from '../public/js/calendar.js';
import { createApp } from '../server.mjs';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, relative } from 'node:path';

const room = { bride: 'มะลิ', groom: 'ต้น' };
const task = (id, due, more = {}) => ({ id, title: `งาน ${id}`, due, owner: 'both', order: 1, done: false, notes: '', reminderMinutes: null, ...more });
const env = { LINE_CHANNEL_ACCESS_TOKEN: 'test-token', LINE_CHANNEL_SECRET: 'test-secret' };
const target = 'C' + 'a'.repeat(32);
function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON; CREATE TABLE rooms(id TEXT PRIMARY KEY,data TEXT); CREATE TABLE tasks(id TEXT PRIMARY KEY,room TEXT,data TEXT);');
  db.prepare('INSERT INTO rooms VALUES(?,?)').run('ours', JSON.stringify(room));
  db.prepare('INSERT INTO rooms VALUES(?,?)').run('other', JSON.stringify({ bride: 'คนอื่น', groom: 'คนอื่น' }));
  const put = t => db.prepare('INSERT OR REPLACE INTO tasks VALUES(?,?,?)').run(t.id, 'ours', JSON.stringify(t));
  return { db, put };
}
function connect(service, roomId = 'ours', source = { type: 'group', groupId: target }) {
  const pair = service.pair(roomId);
  const raw = Buffer.from(JSON.stringify({ events: [{ type: 'message', message: { type: 'text', text: pair.message }, source }] }));
  const signature = createHmac('sha256', env.LINE_CHANNEL_SECRET).update(raw).digest('base64');
  service.webhook(raw, signature);
  return { raw, signature };
}

test('7-day digest uses Bangkok calendar dates, orders by due time and excludes completed or out-of-window work', () => {
  const text = weeklySummary(room, [task('หลังช่วง', '2026-11-24T00:00'), task('วันสุดท้าย', '2026-11-23T23:59'), task('วันนี้', '2026-11-17T09:00'), task('เสร็จ', '2026-11-17T08:00', { done: true }), task('ค้าง', '2026-11-16T12:00')], new Date('2026-11-16T17:01:00Z'));
  assert.ok(text.includes('วันนี้')); assert.ok(text.includes('วันสุดท้าย')); assert.ok(text.includes('เลยกำหนด 1 งาน'));
  assert.ok(!text.includes('หลังช่วง')); assert.ok(!text.includes('งาน เสร็จ'));
  assert.ok(text.indexOf('งาน วันนี้') < text.indexOf('งาน วันสุดท้าย'));
  const large = weeklySummary(room, Array.from({ length: 100 }, (_, i) => task(String(i), '2026-11-17T09:00', { title: 'งาน'.repeat(100) })), new Date('2026-11-17T01:00:00Z'));
  assert.ok(large.length <= 4400); assert.ok(large.includes('อีก 80 งาน'));
});

test('today digest lines and wedding-day reminders carry a tappable Maps link, falling back to the venue', async () => {
  const weddingRoom = { bride: 'มะลิ', groom: 'ต้น', weddingDate: '2026-11-17', venue: 'โรงแรมริมแม่น้ำ', venueAddress: 'พระนคร', venueMapUrl: 'https://maps.app.goo.gl/venuePin' };
  const text = weeklySummary(weddingRoom, [
    task('เช้านี้', '2026-11-17T09:00', { location: 'วัดปากคลอง', locationAddress: 'ธนบุรี', mapUrl: 'https://maps.app.goo.gl/taskPin' }),
    task('พิธียเย็น', '2026-11-17T16:00'),
    task('พรุ่งนี้', '2026-11-18T09:00', { location: 'ร้านของชำร่วย', locationAddress: 'เชียงใหม่' }),
  ], new Date('2026-11-16T17:01:00Z'));
  assert.ok(text.includes('Google Maps: https://maps.app.goo.gl/taskPin'));
  assert.ok(text.includes('สถานที่: โรงแรมริมแม่น้ำ · พระนคร'));
  assert.ok(text.includes('Google Maps: https://maps.app.goo.gl/venuePin'));
  assert.equal(text.split('Google Maps:').length - 1, 2);
  assert.ok(!text.split('\n').find(line => line.includes('ร้านของชำร่วย')).includes('Google Maps'));
  const { db, put } = fixture(); let time = new Date('2026-11-17T01:00:00Z'); const sent = [];
  db.prepare('UPDATE rooms SET data=? WHERE id=?').run(JSON.stringify(weddingRoom), 'ours');
  const service = createNotifications(db, { env, now: () => time, fetchImpl: async (url, request) => { sent.push(JSON.parse(request.body)); return new Response('{}'); } });
  try {
    connect(service); service.configure('ours', { enabled: true });
    put(task('พิธียเย็น', '2026-11-17T16:00', { reminderMinutes: 30 }));
    time = new Date('2026-11-17T08:30:00Z'); await service.tick();
    const reminder = sent.map(job => job.messages[0].text).find(message => message.includes('เตือนงานตามเวลา'));
    assert.ok(reminder.includes('สถานที่: โรงแรมริมแม่น้ำ · พระนคร'));
    assert.ok(reminder.includes('Google Maps: https://maps.app.goo.gl/venuePin'));
  } finally { service.stop(); db.close(); }
});

test('pairing requires a valid raw-body signature, is single-use, expires, and cannot take another room target', () => {
  const { db } = fixture(); let time = new Date('2026-11-17T00:00:00Z');
  const service = createNotifications(db, { env, now: () => time });
  const pair = service.pair('ours');
  assert.equal(service.status('ours').pairingPending, true);
  const raw = Buffer.from(JSON.stringify({ events: [{ type: 'message', message: { type: 'text', text: pair.message }, source: { type: 'group', groupId: target } }] }));
  assert.throws(() => service.webhook(raw, ''), { status: 401 });
  assert.equal(service.status('ours').connected, false);
  const signature = createHmac('sha256', env.LINE_CHANNEL_SECRET).update(raw).digest('base64');
  assert.throws(() => service.webhook(Buffer.concat([raw, Buffer.from(' ')]), signature), { status: 401 });
  service.webhook(raw, signature);
  assert.equal(service.status('ours').connected, true);
  assert.equal(service.status('ours').pairingPending, false);
  service.pair('ours');
  assert.equal(service.status('ours').connected, true);
  assert.equal(service.status('ours').pairingPending, true);
  assert.equal(service.status('ours').enabled, false);
  service.disconnect('ours'); service.webhook(raw, signature);
  assert.equal(service.status('ours').connected, false);
  connect(service); connect(service, 'other');
  assert.equal(service.status('other').connected, false);
  service.disconnect('ours');
  const stale = service.pair('ours'); time = new Date(+time + 11 * 60000);
  const expiredRaw = Buffer.from(JSON.stringify({ events: [{ type: 'message', message: { type: 'text', text: stale.message }, source: { type: 'group', groupId: target } }] }));
  service.webhook(expiredRaw, createHmac('sha256', env.LINE_CHANNEL_SECRET).update(expiredRaw).digest('base64'));
  assert.equal(service.status('ours').connected, false);
  assert.throws(() => service.configure('ours', { enabled: true }), { status: 400 });
  assert.ok(!JSON.stringify(service.status('ours')).includes('test-token'));
  service.stop(); db.close();
});

test('08:00 digest is durable across restart, reminders respect offsets, and completed tasks are skipped', async () => {
  const { db, put } = fixture(); let time = new Date('2026-11-17T00:59:59Z'); const sent = [];
  const options = { env, now: () => time, fetchImpl: async (url, request) => { assert.equal(url, 'https://api.line.me/v2/bot/message/push'); sent.push(JSON.parse(request.body)); return new Response('{}'); } };
  let service = createNotifications(db, options); connect(service); service.configure('ours', { enabled: true });
  db.exec("CREATE TABLE work_people(id TEXT,room TEXT,name TEXT); INSERT INTO work_people VALUES('helper','ours','Coordinator');");
  put(task('นัด', '2026-11-17T08:30', { assigneeId: 'helper', reminderMinutes: 15, location: 'ร้านชุด', locationAddress: 'เชียงใหม่', mapUrl: 'https://maps.app.goo.gl/reminderPin' }));
  put(task('จบแล้ว', '2026-11-17T08:30', { reminderMinutes: 15, done: true }));
  put(task('Archived task', '2026-11-17T08:30', { reminderMinutes: 15 }));
  db.prepare('INSERT INTO record_trash VALUES(?,?,?,?,?,?)').run('Archived task', 'ours', 'task', '{}', 'QA', time.toISOString());
  await service.tick(); assert.equal(sent.length, 0);
  time = new Date('2026-11-17T01:00:00Z'); await Promise.all([service.tick(), service.tick()]); assert.equal(sent.length, 1);
  assert.equal(sent[0].to, target); assert.equal(sent[0].notificationDisabled, false);
  assert.ok(sent[0].messages[0].text.includes('Coordinator')); assert.ok(!sent[0].messages[0].text.includes('Archived task'));
  time = new Date('2026-11-17T01:01:00Z'); service.stop(); service = createNotifications(db, options);
  await service.tick(); assert.equal(sent.length, 1);
  time = new Date('2026-11-17T01:15:00Z'); await service.tick(); assert.equal(sent.length, 2);
  assert.ok(sent[1].messages[0].text.includes('งาน นัด'));
  assert.ok(sent[1].messages[0].text.includes('สถานที่: ร้านชุด · เชียงใหม่'));
  assert.ok(sent[1].messages[0].text.includes('https://maps.app.goo.gl/reminderPin'));
  assert.ok(sent[1].messages[0].text.includes('Coordinator'));
  time = new Date('2026-11-17T01:16:00Z'); await service.tick(); assert.equal(sent.length, 2);
  service.configure('ours', { enabled: false });
  time = new Date('2026-11-18T01:00:00Z'); await service.tick(); assert.equal(sent.length, 2);
  service.configure('ours', { enabled: true }); await service.tick(); assert.equal(sent.length, 3);
  service.stop(); db.close();
});

test('retry reuses the stored request and retry key after restart; only accepted 409 counts as success', async () => {
  const { db } = fixture(); let time = new Date('2026-11-17T01:00:00Z'); const calls = [];
  let response = new Response('{}', { status: 503 });
  const options = { env, now: () => time, fetchImpl: async (url, request) => { calls.push({ key: request.headers['X-Line-Retry-Key'], body: request.body }); return response; } };
  let service = createNotifications(db, options); connect(service); service.configure('ours', { enabled: true });
  await service.tick(); assert.ok(service.status('ours').lastError);
  await service.tick(); assert.equal(calls.length, 1);
  service.stop(); time = new Date(+time + 61000); service = createNotifications(db, options);
  response = new Response('{}', { status: 409, headers: { 'x-line-accepted-request-id': 'already-accepted' } });
  await service.tick(); assert.equal(calls.length, 2); assert.deepEqual(calls[0], calls[1]);
  assert.equal(service.status('ours').lastError, null); assert.ok(service.status('ours').lastSent);
  service.stop(); db.close();
});

test('calendar export preserves Thai, includes alarms, excludes completed work and uses Bangkok event time', () => {
  const t = task('thai', '2026-11-17T08:00', { title: 'นัดลองชุดเจ้าสาว'.repeat(12), reminderMinutes: 15, notes: 'เตรียมรองเท้า\r\nและเครื่องประดับ, แหวน; ชุด' });
  const text = calendarFile([t, task('done', t.due, { done: true })], room, new Date('2026-11-16T00:00:00Z'));
  assert.ok(text.includes('DTSTART:20261117T010000Z')); assert.ok(text.includes('TRIGGER:-PT15M'));
  assert.ok(text.includes('BEGIN:VALARM')); assert.ok(!text.includes('UID:done'));
  assert.ok(text.replace(/\r\n /g, '').includes(t.title));
  for (const line of text.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75);
  const google = new URL(googleCalendarUrl(t, room));
  assert.equal(google.searchParams.get('dates'), '20261117T010000Z/20261117T020000Z');
  assert.equal(google.searchParams.get('ctz'), 'Asia/Bangkok');
  assert.equal(google.searchParams.get('text'), t.title);
});

test('notification and reminder APIs require a session, isolate couples, verify webhooks and reject invalid settings', async () => {
  const sent = [];
  const server = createApp({ dbPath: ':memory:', scheduleNotifications: false, notificationOptions: { env, fetchImpl: async (url, request) => { sent.push(JSON.parse(request.body)); return new Response('{}'); } } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const client = () => {
    let cookie;
    return async (path, method = 'GET', data) => {
      const response = await fetch(`${origin}/api/${path}`, { method, headers: { Cookie: cookie || '', ...(data ? { 'Content-Type': 'application/json' } : {}) }, ...(data ? { body: JSON.stringify(data) } : {}) });
      if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
      return { status: response.status, data: await response.json() };
    };
  };
  try {
    const ours = client(), other = client(), stranger = client();
    assert.equal((await stranger('notifications')).status, 401);
    assert.equal((await stranger('notifications/pair', 'POST', {})).status, 401);
    for (const c of [ours, other]) assert.equal((await c('start', 'POST', { bride: 'A', groom: 'B', weddingDate: '2027-12-01' })).status, 201);
    assert.equal((await ours('notifications', 'PATCH', { enabled: true })).status, 400);
    const pair = await ours('notifications/pair', 'POST', {});
    const raw = JSON.stringify({ events: [{ type: 'message', message: { type: 'text', text: pair.data.message }, source: { type: 'user', userId: 'U' + 'b'.repeat(32) } }] });
    assert.equal((await fetch(`${origin}/api/line/webhook`, { method: 'POST', body: raw })).status, 401);
    const signature = createHmac('sha256', env.LINE_CHANNEL_SECRET).update(raw).digest('base64');
    assert.equal((await fetch(`${origin}/api/line/webhook`, { method: 'POST', headers: { 'x-line-signature': signature }, body: raw })).status, 200);
    assert.equal((await ours('notifications')).data.connected, true);
    assert.equal((await other('notifications')).data.connected, false);
    assert.equal((await other('notifications/test', 'POST', {})).status, 400);
    assert.equal((await ours('notifications', 'PATCH', { enabled: true })).status, 200);
    const initial = (await ours('state')).data;
    assert.equal(initial.tasks[0].order, 1);
    const id = initial.tasks[0].id;
    assert.equal((await ours(`tasks/${id}`, 'PATCH', { order: 3, reminderMinutes: 15 })).status, 200);
    assert.equal((await ours(`tasks/${id}`, 'PATCH', { order: -1 })).status, 400);
    assert.equal((await ours(`tasks/${id}`, 'PATCH', { reminderMinutes: 7 })).status, 400);
    assert.equal((await other(`tasks/${id}`, 'PATCH', { reminderMinutes: 30 })).status, 404);
    assert.equal((await ours('state')).data.tasks[0].reminderMinutes, 15);
    assert.equal((await ours('notifications/test', 'POST', {})).status, 200);
    assert.equal(sent.length, 1); assert.equal(sent[0].to, 'U' + 'b'.repeat(32));
    assert.equal((await ours('notifications/test', 'POST', {})).status, 429);
    assert.equal((await ours('notifications', 'DELETE', {})).data.enabled, false);
    assert.equal((await ours('notifications')).data.connected, false);
  } finally { await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }); }
});

test('old database upgrade preserves custom titles, notes, dates and completion, and only migrates once', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'everafter-migrate-'));
  const filename = join(directory, 'legacy.sqlite');
  let server;
  try {
    const db = new DatabaseSync(filename);
    db.exec('CREATE TABLE rooms(id TEXT PRIMARY KEY,invite TEXT UNIQUE NOT NULL,data TEXT NOT NULL); CREATE TABLE tasks(id TEXT PRIMARY KEY,room TEXT NOT NULL,data TEXT NOT NULL);');
    db.prepare('INSERT INTO rooms VALUES(?,?,?)').run('old', 'invite', JSON.stringify(room));
    const old = { title: 'คุยภาพงานและ 3 สิ่งที่สำคัญกับเราทั้งคู่', due: '2026-12-01T08:30', done: true, notes: 'ข้อมูลเดิม', owner: 'both', topic: 'vision' };
    db.prepare('INSERT INTO tasks VALUES(?,?,?)').run('seed', 'old', JSON.stringify(old));
    db.prepare('INSERT INTO tasks VALUES(?,?,?)').run('custom', 'old', JSON.stringify({ ...old, title: 'งานที่ฉันเขียนเอง' }));
    db.close();
    server = createApp({ dbPath: filename, scheduleNotifications: false });
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    await new Promise(resolve => server.close(resolve));
    const check = new DatabaseSync(filename);
    const migrated = JSON.parse(check.prepare('SELECT data FROM tasks WHERE id=?').get('seed').data);
    assert.deepEqual(migrated, old);
    const custom = JSON.parse(check.prepare('SELECT data FROM tasks WHERE id=?').get('custom').data);
    assert.equal(custom.title, 'งานที่ฉันเขียนเอง'); assert.equal(custom.order, undefined);
    check.close();
    server = createApp({ dbPath: filename, scheduleNotifications: false });
    server.listen(0, '127.0.0.1'); await once(server, 'listening'); await new Promise(resolve => server.close(resolve));
    const again = new DatabaseSync(filename); assert.deepEqual(JSON.parse(again.prepare('SELECT data FROM tasks WHERE id=?').get('seed').data), migrated); again.close();
  } finally {
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    assert.ok(relative(resolve(tmpdir()), resolve(directory)).startsWith('everafter-migrate-'));
    rmSync(directory, { recursive: true, force: true });
  }
});

test('signed malformed webhook bodies are rejected cleanly and malformed events cannot crash processing', () => {
  const { db } = fixture(); const service = createNotifications(db, { env });
  try {
    for (const value of [null, [], { events: null }]) {
      const raw = Buffer.from(JSON.stringify(value));
      assert.throws(() => service.webhook(raw, createHmac('sha256', env.LINE_CHANNEL_SECRET).update(raw).digest('base64')), { status: 400 });
    }
    const raw = Buffer.from(JSON.stringify({ events: [null, 1, { type: 'message', message: { type: 'text', text: 123 } }] }));
    assert.doesNotThrow(() => service.webhook(raw, createHmac('sha256', env.LINE_CHANNEL_SECRET).update(raw).digest('base64')));
  } finally { service.stop(); db.close(); }
});

test('a failed send does not hide the time of the last successfully accepted LINE message', async () => {
  const { db } = fixture(); let time = new Date('2026-11-17T01:00:00Z'), ok = true;
  const service = createNotifications(db, { env, now: () => time, fetchImpl: async () => new Response('{}', { status: ok ? 200 : 503 }) });
  try {
    connect(service); await service.sendTest('ours'); const sent = service.status('ours').lastSent;
    time = new Date(+time + 61000); ok = false;
    await assert.rejects(service.sendTest('ours'), { status: 502 });
    assert.equal(service.status('ours').lastSent, sent); assert.ok(service.status('ours').lastError);
  } finally { service.stop(); db.close(); }
});

test('changing the LINE group permits today summary at the new destination without duplicating it there', async () => {
  const { db } = fixture(); const sent = []; const nextTarget = 'C' + 'b'.repeat(32);
  const service = createNotifications(db, { env, now: () => new Date('2026-11-17T01:00:00Z'), fetchImpl: async (url, request) => { sent.push(JSON.parse(request.body).to); return new Response('{}'); } });
  try {
    connect(service); service.configure('ours', { enabled: true }); await service.tick();
    connect(service, 'ours', { type: 'group', groupId: nextTarget }); service.configure('ours', { enabled: true }); await service.tick(); await service.tick();
    connect(service); service.configure('ours', { enabled: true }); await service.tick();
    assert.deepEqual(sent, [target, nextTarget]);
  } finally { service.stop(); db.close(); }
});

test('delivery schema upgrade keeps accepted messages and their retry keys without resending', async () => {
  const { db } = fixture();
  db.exec(`CREATE TABLE notification_deliveries (
    id TEXT PRIMARY KEY, room TEXT NOT NULL REFERENCES rooms(id), kind TEXT NOT NULL,
    event_key TEXT NOT NULL, target TEXT NOT NULL, payload TEXT NOT NULL, retry_key TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending', created TEXT NOT NULL, expires TEXT NOT NULL,
    attempted TEXT, sent TEXT, error TEXT, UNIQUE(room,kind,event_key));`);
  db.prepare('INSERT INTO notification_deliveries VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run('legacy', 'ours', 'digest', '2026-11-17', target, '{}', 'keep-this-retry-key', 'sent', '2026-11-17T01:00:00.000Z', '2026-11-17T17:00:00.000Z', '2026-11-17T01:00:00.000Z', '2026-11-17T01:00:00.000Z', null);
  let sends = 0;
  const service = createNotifications(db, { env, now: () => new Date('2026-11-17T02:00:00Z'), fetchImpl: async () => { sends++; return new Response('{}'); } });
  try {
    connect(service); service.configure('ours', { enabled: true }); await service.tick();
    assert.equal(sends, 0);
    assert.equal(db.prepare('SELECT retry_key FROM notification_deliveries WHERE id=?').get('legacy').retry_key, 'keep-this-retry-key');
    assert.equal(service.status('ours').lastSent, '2026-11-17T01:00:00.000Z');
  } finally { service.stop(); db.close(); }
});

test('reconnecting the same group retries a cancelled pending message using its original retry key', async () => {
  const { db } = fixture(); let time = new Date('2026-11-17T01:00:00Z'), ok = false; const keys = [];
  const service = createNotifications(db, { env, now: () => time, fetchImpl: async (url, request) => { keys.push(request.headers['X-Line-Retry-Key']); return new Response('{}', { status: ok ? 200 : 503 }); } });
  try {
    connect(service); service.configure('ours', { enabled: true }); await service.tick();
    connect(service); service.configure('ours', { enabled: true }); time = new Date(+time + 61000); ok = true;
    await service.tick(); assert.equal(keys.length, 2); assert.equal(keys[0], keys[1]);
  } finally { service.stop(); db.close(); }
});

test('a retry backlog cannot block fresh messages for other couples', async () => {
  const { db } = fixture(); let time = new Date('2026-11-17T01:00:00Z'); const sent = [];
  const service = createNotifications(db, { env, now: () => time, fetchImpl: async (url, request) => { sent.push(JSON.parse(request.body).to); return new Response('{}', { status: 503 }); } });
  try {
    for (let i = 0; i < 31; i++) {
      const id = `queue-${i}`, recipient = 'C' + i.toString(16).padStart(32, '0');
      db.prepare('INSERT INTO rooms VALUES(?,?)').run(id, JSON.stringify(room));
      db.prepare('INSERT INTO notification_settings(room,enabled,target,target_type) VALUES(?,1,?,?)').run(id, recipient, 'group');
    }
    await service.tick(); time = new Date(+time + 30000); await service.tick();
    assert.ok(sent.includes('C' + (30).toString(16).padStart(32, '0')));
  } finally { service.stop(); db.close(); }
});

test('paused recipients with pending retries cannot block another active group', async () => {
  const { db } = fixture(); let sends = 0;
  const time = new Date('2026-11-17T02:00:00Z');
  const service = createNotifications(db, { env, now: () => time, fetchImpl: async () => { sends++; return new Response('{}'); } });
  const pending = (id, recipient) => db.prepare('INSERT INTO notification_deliveries(id,room,kind,event_key,target,payload,retry_key,created,expires,attempted) VALUES(?,?,?,?,?,?,?,?,?,?)').run(id, id, 'digest', '2026-11-17', recipient, '{}', id, '2026-11-17T01:00:00.000Z', '2026-11-17T17:00:00.000Z', '2026-11-17T01:00:00.000Z');
  try {
    for (let i = 0; i < 31; i++) {
      const id = `paused-${i}`, recipient = 'C' + i.toString(16).padStart(32, '0');
      db.prepare('INSERT INTO rooms VALUES(?,?)').run(id, JSON.stringify(room));
      db.prepare('INSERT INTO notification_settings(room,enabled,target) VALUES(?,0,?)').run(id, recipient);
      pending(id, recipient);
    }
    connect(service); service.configure('ours', { enabled: true }); pending('ours', target);
    await service.tick(); assert.equal(sends, 1);
  } finally { service.stop(); db.close(); }
});
