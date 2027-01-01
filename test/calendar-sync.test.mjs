import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createGoogleCalendar } from '../lib/integrations/google-calendar.mjs';
const env = { GOOGLE_CLIENT_ID: 'client', GOOGLE_CLIENT_SECRET: 'secret', PUBLIC_BASE_URL: 'https://wedding.example', APP_SECRET: 'a'.repeat(64) };
function fixture(fetchImpl, now = () => new Date('2026-11-17T02:00:00Z')) {
  const db = new DatabaseSync(':memory:'); db.exec('CREATE TABLE rooms(id TEXT PRIMARY KEY); INSERT INTO rooms VALUES(\'ours\'); CREATE TABLE tasks(id TEXT PRIMARY KEY,room TEXT,data TEXT);');
  const service = createGoogleCalendar(db, { env, fetchImpl, now });
  return { db, service, session: { room: 'ours', token: 'hashed-session' } };
}
test('Google OAuth state binds to the current session, is single-use and tokens are encrypted', async () => {
  const f = fixture(async () => Response.json({ access_token: 'private-access', refresh_token: 'private-refresh', expires_in: 3600 }));
  try {
    const auth = new URL(f.service.authorize(f.session)), state = auth.searchParams.get('state');
    assert.equal(auth.searchParams.get('scope'), 'https://www.googleapis.com/auth/calendar.events');
    await assert.rejects(f.service.callback({ ...f.session, token: 'wrong' }, 'code', state), { status: 400 });
    await f.service.callback(f.session, 'code', state);
    await assert.rejects(f.service.callback(f.session, 'code', state), { status: 400 });
    const stored = f.db.prepare('SELECT tokens FROM google_connections').get().tokens;
    assert.ok(!stored.includes('private-access')); assert.ok(!stored.includes('private-refresh'));
    assert.equal(f.service.status('ours').enabled, false);
  } finally { f.service.stop(); f.db.close(); }
});

test('expired OAuth states and cross-plan callbacks make no token requests', async () => {
  let time = new Date('2026-11-17T02:00:00Z'), calls = 0;
  const f = fixture(async () => { calls++; return Response.json({}); }, () => time);
  try {
    const state = new URL(f.service.authorize(f.session)).searchParams.get('state');
    await assert.rejects(f.service.callback({ ...f.session, room: 'other' }, 'code', state), { status: 400 });
    time = new Date(+time + 600001);
    await assert.rejects(f.service.callback(f.session, 'code', state), { status: 400 });
    assert.equal(calls, 0);
    assert.equal(f.service.status('ours').connected, false);
  } finally { f.service.stop(); f.db.close(); }
});

test('an old refresh response cannot overwrite a newly connected Google account', async () => {
  let time = new Date('2026-11-17T02:00:00Z'), releaseRefresh, refreshStarted;
  const started = new Promise(resolve => { refreshStarted = resolve; });
  const f = fixture(async (url, options) => {
    if (options.body.get('grant_type') === 'refresh_token') { refreshStarted(); return new Promise(resolve => { releaseRefresh = resolve; }); }
    const prefix = options.body.get('code');
    return Response.json({ access_token: prefix + '-access', refresh_token: prefix + '-refresh', expires_in: 3600 });
  }, () => time);
  try {
    let state = new URL(f.service.authorize(f.session)).searchParams.get('state');
    await f.service.callback(f.session, 'old-account', state); f.service.configure('ours', true);
    time = new Date(+time + 3600000);
    const pending = f.service.sync('ours'); await started;
    state = new URL(f.service.authorize(f.session)).searchParams.get('state');
    await f.service.callback(f.session, 'new-account', state);
    const newConnection = f.db.prepare('SELECT * FROM google_connections').get();
    releaseRefresh(Response.json({ access_token: 'old-refreshed-access', expires_in: 3600 })); await pending;
    assert.deepEqual(f.db.prepare('SELECT * FROM google_connections').get(), newConnection);
  } finally { f.service.stop(); f.db.close(); }
});

test('disconnecting during a sync cannot save stale mappings or errors into a new connection', async () => {
  let releaseEvent, eventStarted;
  const started = new Promise(resolve => { eventStarted = resolve; });
  const f = fixture(async (url, options) => {
    if (url.includes('oauth2.googleapis.com')) return Response.json({ access_token: 'access', refresh_token: 'refresh', expires_in: 3600 });
    eventStarted(); return new Promise(resolve => { releaseEvent = resolve; });
  });
  try {
    let state = new URL(f.service.authorize(f.session)).searchParams.get('state'); await f.service.callback(f.session, 'old', state); f.service.configure('ours', true);
    f.db.prepare('INSERT INTO tasks VALUES(?,?,?)').run('task', 'ours', JSON.stringify({ title: 'Appointment', due: '2027-01-01T10:00' }));
    const pending = f.service.sync('ours'); await started;
    f.service.disconnect('ours'); state = new URL(f.service.authorize(f.session)).searchParams.get('state'); await f.service.callback(f.session, 'new', state);
    releaseEvent(new Response('{}', { status: 500 })); await pending;
    assert.equal(f.service.status('ours').error, null);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM google_events').get().n, 0);
  } finally { f.service.stop(); f.db.close(); }
});
test('disconnecting while OAuth is awaiting Google cannot silently reconnect the plan', async () => {
  let release;
  const f = fixture(() => new Promise(resolve => { release = resolve; }));
  try {
    const state = new URL(f.service.authorize(f.session)).searchParams.get('state');
    const pending = f.service.callback(f.session, 'code', state);
    f.service.disconnect('ours');
    release(Response.json({ access_token: 'access', refresh_token: 'refresh', expires_in: 3600 }));
    await assert.rejects(pending, { status: 409 });
    assert.equal(f.service.status('ours').connected, false);
  } finally { f.service.stop(); f.db.close(); }
});

test('an older OAuth callback cannot overwrite a newer successful connection', async () => {
  let release;
  const f = fixture(async (url, options) => options.body.get('code') === 'old'
    ? new Promise(resolve => { release = resolve; })
    : Response.json({ access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 3600 }));
  try {
    const firstState = new URL(f.service.authorize(f.session)).searchParams.get('state');
    const pending = f.service.callback(f.session, 'old', firstState);
    const secondState = new URL(f.service.authorize(f.session)).searchParams.get('state');
    await f.service.callback(f.session, 'new', secondState);
    const saved = f.db.prepare('SELECT * FROM google_connections').get();
    release(Response.json({ access_token: 'old-access', refresh_token: 'old-refresh', expires_in: 3600 }));
    await assert.rejects(pending, { status: 409 });
    assert.deepEqual(f.db.prepare('SELECT * FROM google_connections').get(), saved);
  } finally { f.service.stop(); f.db.close(); }
});

test('calendar sync creates, updates and removes only mapped app events and retries without duplicates', async () => {
  const events = new Map([['unrelated-event', { summary: 'Private appointment' }]]), calls = []; let failOnce = true;
  const f = fixture(async (url, options = {}) => {
    if (url.includes('oauth2.googleapis.com')) return Response.json({ access_token: 'access', refresh_token: 'refresh', expires_in: 3600 });
    calls.push({ url, method: options.method, body: options.body ? JSON.parse(options.body) : null });
    const body = options.body ? JSON.parse(options.body) : null, id = url.split('/events/')[1]?.split('?')[0];
    if (options.method === 'POST') { if (events.has(body.id)) return new Response('{}', { status: 409 }); events.set(body.id, body); if (failOnce) { failOnce = false; return new Response('{}', { status: 500 }); } }
    if (options.method === 'PUT') events.set(id, body);
    if (options.method === 'DELETE') events.delete(id);
    return Response.json({ id: body?.id || id });
  });
  try {
    const state = new URL(f.service.authorize(f.session)).searchParams.get('state'); await f.service.callback(f.session, 'code', state); f.service.configure('ours', true);
    const task = { title: 'นัดดูสถานที่', due: '2027-01-01T08:00', end: '2027-01-01T08:30', owner: 'both', location: 'สวน', done: false, reminderMinutes: 30 };
    f.db.prepare('INSERT INTO tasks VALUES(?,?,?)').run('task', 'ours', JSON.stringify(task));
    await f.service.sync('ours'); assert.ok(f.service.status('ours').error);
    await f.service.sync('ours'); assert.equal(f.service.status('ours').error, null); assert.equal(events.size, 2);
    const count = calls.length; await f.service.sync('ours'); assert.equal(calls.length, count);
    const reconnectState = new URL(f.service.authorize(f.session)).searchParams.get('state');
    await f.service.callback(f.session, 'another-account-code', reconnectState);
    assert.equal(f.service.status('ours').enabled, false);
    f.service.configure('ours', true); await f.service.sync('ours');
    assert.equal(calls.at(-1).method, 'PUT'); assert.equal(events.size, 2);
    const created = [...events.entries()].find(([id]) => id !== 'unrelated-event')[1];
    assert.equal(created.start.dateTime, '2027-01-01T01:00:00.000Z'); assert.equal(created.end.dateTime, '2027-01-01T01:30:00.000Z');
    f.db.prepare('UPDATE tasks SET data=? WHERE id=?').run(JSON.stringify({ ...task, title: 'แก้ชื่อแล้ว' }), 'task'); await f.service.sync('ours');
    assert.ok(calls.some(c => c.method === 'PUT' && c.body.summary === 'แก้ชื่อแล้ว'));
    f.db.exec("CREATE TABLE work_people(id TEXT,room TEXT,name TEXT); INSERT INTO work_people VALUES('helper','ours','Coordinator');");
    f.db.prepare('UPDATE tasks SET data=? WHERE id=?').run(JSON.stringify({ ...task, assigneeId: 'helper' }), 'task'); await f.service.sync('ours');
    assert.match(calls.at(-1).body.description, /Coordinator/);
    f.db.prepare('INSERT INTO record_trash VALUES(?,?,?,?,?,?)').run('task', 'ours', 'task', '{}', 'QA', new Date().toISOString());
    await f.service.sync('ours'); assert.equal(events.size, 1); assert.ok(events.has('unrelated-event'));
    assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n, 1);
    f.service.disconnect('ours'); assert.equal(f.service.status('ours').connected, false);
  } finally { f.service.stop(); f.db.close(); }
});
