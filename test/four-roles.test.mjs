import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { createApp } from '../server.mjs';
import { createAccess } from '../lib/core/access.mjs';
import { accessRoles, canAccess } from '../public/js/permissions.js';

async function fixture(t) {
  const app = createApp({ dbPath: ':memory:', scheduleNotifications: false, backupOptions: { adminKey: 'test-admin' } });
  app.listen(0, '127.0.0.1'); await once(app, 'listening');
  t.after(() => new Promise(resolve => { app.close(resolve); app.closeAllConnections(); }));
  const origin = `http://127.0.0.1:${app.address().port}`;
  const client = () => { let cookie = ''; return async (path, method = 'GET', data, headers = {}) => {
    const response = await fetch(`${origin}/api/${path}`, { method, headers: { Cookie: cookie, ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers }, ...(data !== undefined ? { body: JSON.stringify(data) } : {}) });
    if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
    return { status: response.status, data: response.headers.get('content-type')?.includes('application/json') ? await response.json() : await response.text() };
  }; };
  const owner = client(); await owner('start', 'POST', { bride: 'Bride', groom: 'Groom', weddingDate: '2027-02-13' });
  await owner('room', 'PATCH', { budget: 987654 });
  const table = (await owner('manage/tables', 'POST', { name: 'Guest table', capacity: 10 })).data;
  const guest = (await owner('manage/guests', 'POST', { name: 'GUEST_SENTINEL', phone: '0812345678', dietary: 'GUEST_DIET', rsvp: 'yes', tableId: table.id })).data;
  await owner('manage/vendors', 'POST', { name: 'VENDOR_SENTINEL' });
  await owner('manage/timeline', 'POST', { title: 'TIMELINE_SENTINEL', start: '2027-02-13T08:00', end: '2027-02-13T09:00' });
  await owner('manage/gifts', 'POST', { name: 'GIFT_SENTINEL', amountCents: 10000 });
  await owner('finance/expenses', 'POST', { title: 'FINANCE_SENTINEL', category: 'venue', amountCents: 99999 });
  await owner('operations/people', 'POST', { name: 'TEAM_SENTINEL' });
  await owner('manage/settings', 'PATCH', { published: true, story: 'OWNER_EVENT_SENTINEL' });
  const file = (await owner('files', 'POST', { name: 'secret.txt', mime: 'text/plain', base64: Buffer.from('OWNER_DOCUMENT_SENTINEL').toString('base64') })).data;
  return { owner, guest, file, client, async member(role) { const invite = (await owner('members/invite', 'POST', { access: role })).data; const c = client(); assert.equal((await c('members/join', 'POST', { token: invite.token })).status, 200); return c; } };
}

const routes = [
  ['operations/people', ['owner', 'coordinator']],
  ['manage/timeline', ['owner', 'coordinator']], ['manage/vendors', ['owner', 'coordinator']],
  ['manage/guests', ['owner', 'guest_manager']], ['manage/tables', ['owner', 'guest_manager']],
  ['guest-tools/export', ['owner', 'guest_manager']], ['guest-tools/catering', ['owner', 'guest_manager']],
  ['guest-tools/followups', ['owner', 'guest_manager']], ['checkin', ['owner', 'checkin']],
  ['operations/daypack?includeAll=1', ['owner', 'coordinator']], ['operations/readiness', ['owner']],
  ['operations/portals', ['owner']], ['files', ['owner']], ['manage/gifts', ['owner']],
  ['notifications', ['owner']], ['export', ['owner']],
  ['invite', ['owner']], ['calendar/status', ['owner']],
];

test('only four canonical positions grant access; unknown and retired positions fail closed', () => {
  assert.deepEqual(Object.keys(accessRoles), ['owner', 'coordinator', 'guest_manager', 'checkin']);
  for (const role of ['family', 'viewer', '__proto__', 'toString', 'unknown', undefined]) {
    for (const area of ['tasks', 'guests', 'tables', 'checkin', 'private']) assert.equal(canAccess(role, area), false);
  }
});

for (const role of Object.keys(accessRoles)) test(`${role} has only its required API routes and aggregate data`, async t => {
  const f = await fixture(t), c = role === 'owner' ? f.owner : await f.member(role);
  for (const [path, allowed] of routes) assert.equal((await c(path === 'files' ? `files/${f.file.id}` : path)).status, allowed.includes(role) ? 200 : 403, `${role} GET ${path}`);
  assert.equal((await c('finance/expenses', 'POST', { id: randomUUID(), title: 'Role expense', category: 'venue', amountCents: 10 })).status, role === 'owner' ? 201 : 403);
  assert.equal((await c('tasks', 'POST', { title: 'Role task', due: '2027-02-01T10:00', end: '2027-02-01T11:00', topic: 'venue', owner: 'both' })).status, ['owner', 'coordinator'].includes(role) ? 201 : 403);
  const state = (await c('state')).data, manage = (await c('manage')).data;
  assert.equal(manage.profile.access, role);
  assert.equal((await c('account/profile')).status, 200);
  if (role !== 'owner') {
    assert.equal(state.room.budget, 0);
    assert.doesNotMatch(JSON.stringify({ state, manage }), /FINANCE_SENTINEL|GIFT_SENTINEL|OWNER_EVENT_SENTINEL/);
    for (const path of ['members/invite', 'manage/settings', 'room', 'finance/expenses', 'files']) assert.equal((await c(path, 'POST', {})).status, 403, `${role} POST ${path}`);
  }
  if (role === 'coordinator') {
    assert.ok(state.tasks.length); assert.ok(state.people.length);
    assert.doesNotMatch(JSON.stringify(manage), /GUEST_SENTINEL|0812345678|GUEST_DIET/);
    assert.ok(manage.vendors.length && manage.timeline.length);
    assert.doesNotMatch((await c('operations/daypack')).data, /GUEST_SENTINEL|0812345678|GUEST_DIET/);
  }
  if (role === 'guest_manager') {
    assert.deepEqual(state.tasks, []); assert.deepEqual(state.people, []);
    assert.ok(manage.guests.length && manage.tables.length);
    assert.doesNotMatch(JSON.stringify(manage), /VENDOR_SENTINEL|TIMELINE_SENTINEL|TEAM_SENTINEL/);
    assert.equal(manage.settings.token, undefined);
    assert.equal((await c(`manage/guests/${f.guest.id}/checkin`, 'POST', { checked: true })).status, 403);
    assert.equal((await c('checkin/scan', 'POST', { code: f.guest.token })).status, 403);
    assert.equal((await c('manage/guests', 'POST', { name: 'Allowed guest' })).status, 201);
  }
  if (role === 'checkin') {
    for (const key of ['guests', 'tables', 'vendors', 'timeline', 'gifts', 'files', 'aiHistory', 'conflicts']) assert.deepEqual(manage[key], []);
    assert.deepEqual(state.tasks, []); assert.deepEqual(state.people, []);
    const scan = await c('checkin/scan', 'POST', { code: f.guest.token });
    assert.equal(scan.status, 200);
    assert.doesNotMatch(JSON.stringify(scan.data), /0812345678|GUEST_DIET/);
    assert.equal((await c(`checkin/${f.guest.id}`, 'POST', { requestId: randomUUID(), version: scan.data.version, count: 1 })).status, 200);
    assert.equal((await c('manage/guests', 'POST', { name: 'Forbidden' })).status, 403);
  }
});

test('guest managers cannot clear check-ins by changing RSVP, and invitations allow only three helper roles', async t => {
  const f = await fixture(t), manager = await f.member('guest_manager');
  await f.owner(`manage/guests/${f.guest.id}/checkin`, 'POST', { checked: true });
  const guest = (await manager('manage/guests')).data.items[0];
  assert.equal((await manager(`manage/guests/${guest.id}`, 'PATCH', { version: guest.version, rsvp: 'no' })).status, 403);
  assert.equal((await f.owner('manage/guests')).data.items[0].checkedCount, 1);
  for (const access of ['family', 'viewer', 'owner', 'unknown']) assert.equal((await f.owner('members/invite', 'POST', { access })).status, 400);
});

test('legacy family members and invitations migrate without elevating retired viewer roles or breaking owners', () => {
  const db = new DatabaseSync(':memory:');
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE rooms(id TEXT PRIMARY KEY); CREATE TABLE sessions(token TEXT PRIMARY KEY,room TEXT,role TEXT); INSERT INTO rooms VALUES('ours'); INSERT INTO sessions VALUES('family-session','ours','bride'),('viewer-session','ours','bride'),('owner-session','ours','groom');");
  createAccess(db);
  db.exec("INSERT INTO session_access VALUES('family-session',NULL,'family'),('viewer-session',NULL,'viewer'); INSERT INTO accounts(id,email,password,created) VALUES('family-account','family@example.com','unused','now'),('viewer-account','viewer@example.com','unused','now'); INSERT INTO memberships VALUES('family-account','ours','family','bride'),('viewer-account','ours','viewer','bride'); INSERT INTO member_invites(id,room,token,access,expires,used,joins) VALUES('family-invite','ours','family-link','family','2099-01-01',0,0),('viewer-invite','ours','viewer-link','viewer','2099-01-01',0,0)");
  try {
    const access = createAccess(db);
    assert.equal(access.resolve(db.prepare('SELECT * FROM sessions WHERE token=?').get('family-session')).access, 'guest_manager');
    assert.equal(access.resolve(db.prepare('SELECT * FROM sessions WHERE token=?').get('owner-session')).access, 'owner');
    assert.equal(db.prepare("SELECT access FROM memberships WHERE account='family-account'").get().access, 'guest_manager');
    assert.equal(db.prepare("SELECT * FROM sessions WHERE token='viewer-session'").get(), undefined);
    assert.equal(db.prepare("SELECT * FROM memberships WHERE account='viewer-account'").get(), undefined);
    assert.equal(access.redeem('family-link').access, 'guest_manager');
    assert.throws(() => access.redeem('viewer-link'), { status: 404 });
    assert.throws(() => access.requireAccess({ access: 'viewer' }, 'guests', false), { status: 403 });
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
  } finally { db.close(); }
});
