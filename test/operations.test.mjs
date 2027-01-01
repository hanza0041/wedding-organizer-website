import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../server.mjs';
import { DatabaseSync } from 'node:sqlite';
import { createRecords } from '../lib/core/records.mjs';
import { createTaskWork } from '../lib/features/task-work.mjs';
import { createMedia } from '../lib/core/media.mjs';
import { createVendorPortals } from '../lib/features/vendor-portals.mjs';
import { calendarFile } from '../public/js/calendar.js';
import { weeklySummary } from '../lib/integrations/notifications.mjs';
async function fixture() {
  const app = createApp({ dbPath: ':memory:', scheduleNotifications: false, notificationOptions: { env: {} }, calendarOptions: { env: {} } });
  app.listen(0, '127.0.0.1'); await once(app, 'listening'); const origin = `http://127.0.0.1:${app.address().port}`;
  const client = () => { let cookie = ''; return async (path, method = 'GET', body) => {
    const res = await fetch(`${origin}/api/${path}`, { method, headers: { Cookie: cookie, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    return { status: res.status, data: res.headers.get('content-type')?.includes('application/json') ? await res.json() : await res.text(), headers: res.headers };
  }; };
  const a = client(); await a('start', 'POST', { bride: 'Bride', groom: 'Groom', weddingDate: '2027-03-01' });
  const task = async (title, extra = {}) => (await a('tasks', 'POST', { title, due: '2027-02-01T10:00', end: '2027-02-01T11:00', topic: 'venue', owner: 'both', ...extra })).data.id;
  return { a, client, task, origin, close: () => new Promise(resolve => { app.close(resolve); app.closeAllConnections(); }) };
}
test('task dependencies reject cycles, blocked completion, stale edits and cross-plan references while named assignments persist', async () => {
  const f = await fixture(), a = f.a;
  try {
    const person = (await a('operations/people', 'POST', { name: 'Coordinator', role: 'Day manager', contact: '0812345678' })).data;
    const one = await f.task('First'), two = await f.task('Second', { dependsOn: [one], assigneeId: person.id });
    let state = (await a('state')).data, second = state.tasks.find(t => t.id === two);
    assert.equal(second.assigneeName, 'Coordinator'); assert.equal(second.blockedBy[0].id, one);
    assert.equal((await a(`tasks/${two}`, 'PATCH', { done: true })).status, 409);
    assert.equal((await a(`tasks/${one}`, 'PATCH', { dependsOn: [two] })).status, 400);
    assert.equal((await a(`operations/people/${person.id}`, 'DELETE', {})).status, 409);
    const foreign = f.client(); await foreign('start', 'POST', { bride: 'Other', groom: 'Other', weddingDate: '2027-01-01' });
    assert.equal((await foreign('tasks', 'POST', { title: 'Wrong plan', due: '2027-01-01T10:00', topic: 'venue', owner: 'both', dependsOn: [one] })).status, 400);
    await a(`tasks/${one}`, 'PATCH', { done: true }); await a(`tasks/${two}`, 'PATCH', { done: true });
    assert.equal((await a(`tasks/${one}`, 'PATCH', { done: false })).status, 409);
    assert.equal((await a(`tasks/${one}`, 'DELETE', {})).status, 409);
    assert.equal((await a(`tasks/${two}`, 'PATCH', { notes: 'Stale', version: second.version })).status, 409);
  } finally { await f.close(); }
});
test('dependency date shifts require preview, preserve duration, roll back stale proposals and apply only once', async () => {
  const f = await fixture(), a = f.a;
  try {
    const one = await f.task('Shift A'), two = await f.task('Shift B', { dependsOn: [one] }), other = await f.task('Unrelated');
    const before = (await a('state')).data.tasks;
    const p = (await a('operations/tasks/shift-preview', 'POST', { id: one, days: 2 })).data;
    assert.equal(p.items.length, 2); assert.deepEqual((await a('state')).data.tasks, before);
    await a(`tasks/${two}`, 'PATCH', { notes: 'Changed meanwhile' });
    assert.equal((await a('operations/tasks/shift-apply', 'POST', { id: p.id })).status, 409);
    assert.equal((await a('state')).data.tasks.find(t => t.id === one).due, '2027-02-01T10:00');
    const next = (await a('operations/tasks/shift-preview', 'POST', { id: one, days: 2 })).data;
    assert.equal((await a('operations/tasks/shift-apply', 'POST', { id: next.id })).status, 200);
    assert.equal((await a('operations/tasks/shift-apply', 'POST', { id: next.id })).data.repeated, true);
    const after = (await a('state')).data.tasks;
    assert.equal(after.find(t => t.id === one).due, '2027-02-03T10:00'); assert.equal(after.find(t => t.id === two).end, '2027-02-03T11:00'); assert.deepEqual(after.find(t => t.id === other), before.find(t => t.id === other));
  } finally { await f.close(); }
});
test('trash hides guest RSVP tokens and restores original identities only when references and seating remain valid', async () => {
  const f = await fixture(), a = f.a;
  try {
    await a('manage/settings', 'PATCH', { published: true });
    const table = (await a('manage/tables', 'POST', { name: 'One seat', capacity: 1 })).data;
    const g = (await a('manage/guests', 'POST', { name: 'Original guest', rsvp: 'yes', tableId: table.id })).data;
    await a(`manage/guests/${g.id}`, 'DELETE', {});
    assert.equal((await a('manage/guests')).data.items.length, 0); assert.equal((await f.client()(`public/guest/${g.token}`)).status, 404);
    const replacement = (await a('manage/guests', 'POST', { name: 'Another guest', rsvp: 'yes', tableId: table.id })).data;
    assert.equal((await a(`operations/restore/${g.id}`, 'POST', {})).status, 409);
    await a(`manage/guests/${replacement.id}`, 'DELETE', {}); await a(`manage/tables/${table.id}`, 'DELETE', {});
    assert.equal((await a(`operations/restore/${g.id}`, 'POST', {})).status, 404);
    assert.equal((await a(`operations/restore/${table.id}`, 'POST', {})).status, 200);
    assert.equal((await a(`operations/restore/${g.id}`, 'POST', {})).status, 200);
    const restored = (await a('manage/guests')).data.items[0]; assert.equal(restored.id, g.id); assert.equal(restored.token, g.token); assert.ok(restored.version > g.version);
    assert.equal((await f.client()(`public/guest/${g.token}`)).status, 200);
  } finally { await f.close(); }
});
test('history undo cannot overwrite newer edits and task trash is excluded from live state', async () => {
  const f = await fixture(), a = f.a;
  try {
    const g = (await a('manage/guests', 'POST', { name: 'Before' })).data;
    const first = (await a(`manage/guests/${g.id}`, 'PATCH', { version: g.version, name: 'After' })).data;
    const originalEntry = (await a('operations/history')).data.items.find(h => h.entity === g.id && h.operation === 'updated');
    await a(`manage/guests/${g.id}`, 'PATCH', { version: first.version, phone: '0812345678' });
    assert.equal((await a(`operations/undo/${originalEntry.id}`, 'POST', {})).status, 409);
    const latest = (await a('operations/history')).data.items.find(h => h.entity === g.id && h.operation === 'updated');
    assert.equal((await a(`operations/undo/${latest.id}`, 'POST', {})).status, 200); assert.equal((await a('manage/guests')).data.items[0].phone, '');
    const task = await f.task('Archived task'); await a(`tasks/${task}`, 'DELETE', {});
    assert.ok(!(await a('state')).data.tasks.some(t => t.id === task)); assert.equal((await a(`tasks/${task}`, 'PATCH', { done: true })).status, 404);
    await a(`operations/restore/${task}`, 'POST', {}); assert.ok((await a('state')).data.tasks.some(t => t.id === task));
    const invite = (await a('members/invite', 'POST', { access: 'coordinator' })).data, member = f.client(); await member('members/join', 'POST', { token: invite.token });
    assert.equal((await member('operations/history')).status, 403); assert.equal((await member(`operations/undo/${latest.id}`, 'POST', {})).status, 403);
  } finally { await f.close(); }
});
test('supplier pages share only chosen fields/files, require the latest acknowledgement and revoke immediately', async () => {
  const f = await fixture(), a = f.a, supplier = f.client();
  try {
    const vendor = (await a('manage/vendors', 'POST', { name: 'Photographer' })).data;
    const task = await f.task('Shared appointment', { notes: 'PRIVATE COUPLE NOTES' });
    await a('finance/expenses', 'POST', { title: 'PRIVATE MONEY', category: 'venue', amountCents: 10000 });
    const shared = (await a('files', 'POST', { name: 'shared.txt', mime: 'text/plain', base64: Buffer.from('Shared instructions').toString('base64') })).data;
    const hidden = (await a('files', 'POST', { name: 'private.txt', mime: 'text/plain', base64: Buffer.from('Private document').toString('base64') })).data;
    const payload = { vendorId: vendor.id, title: 'Photo schedule', taskIds: [task], fileIds: [shared.id], expires: new Date(Date.now() + 86400000).toISOString(), contactName: 'Coordinator', contactPhone: '0812345678' };
    const portal = await a('operations/portals', 'POST', payload); assert.equal(portal.status, 201);
    const path = `public/vendor/${portal.data.token}`, first = (await supplier(path)).data;
    assert.equal(first.tasks.length, 1); assert.doesNotMatch(JSON.stringify(first), /PRIVATE COUPLE|PRIVATE MONEY|Private document/);
    assert.equal((await supplier(`${path}/file/${shared.id}`)).data, 'Shared instructions'); assert.equal((await supplier(`${path}/file/${hidden.id}`)).status, 403);
    assert.equal((await supplier('state')).status, 401);
    assert.equal((await supplier(`${path}/ack`, 'POST', { revision: first.revision })).data.acknowledged, true);
    await a(`tasks/${task}`, 'PATCH', { due: '2027-02-02T10:00', end: '2027-02-02T11:00' });
    const changed = (await supplier(path)).data; assert.equal(changed.acknowledged, false); assert.notEqual(changed.revision, first.revision);
    assert.equal((await supplier(`${path}/ack`, 'POST', { revision: first.revision })).status, 409);
    assert.equal((await supplier(`${path}/ack`, 'POST', { revision: changed.revision })).data.acknowledged, true);
    assert.equal((await a('operations/portals', 'POST', { ...payload, expires: '2000-01-01T00:00:00Z' })).status, 400);
    await a(`operations/portals/${portal.data.id}`, 'DELETE', {}); assert.equal((await supplier(path)).status, 404); assert.equal((await supplier(`${path}/file/${shared.id}`)).status, 404);
  } finally { await f.close(); }
});
test('offline day packs are standalone, escaped and limited by role', async () => {
  const f = await fixture(), a = f.a;
  try {
    const g = (await a('manage/guests', 'POST', { name: '<img src=x onerror=alert(1)>', rsvp: 'yes', phone: '0899999999', dietary: 'Private dietary' })).data;
    await a('manage/vendors', 'POST', { name: 'Vendor', contact: 'PRIVATE VENDOR CONTACT' });
    await a('messages', 'POST', { topic: 'vision', body: 'PRIVATE CHAT' });
    const html = await a('operations/daypack?download=1'); assert.equal(html.status, 200); assert.match(html.headers.get('content-disposition'), /\.html/);
    assert.match(html.data, /&lt;img/); assert.doesNotMatch(html.data, /<img|PRIVATE CHAT|wedding_session|script src=|<link/); assert.doesNotMatch(html.data, new RegExp(g.token)); assert.match(html.data, /0899999999/);
    const invitation = (await a('members/invite', 'POST', { access: 'checkin' })).data, staff = f.client(); await staff('members/join', 'POST', { token: invitation.token });
    assert.equal((await staff('operations/daypack?includeAll=1')).status, 403);
    const coordinatorInvite = (await a('members/invite', 'POST', { access: 'coordinator' })).data, coordinator = f.client();
    await coordinator('members/join', 'POST', { token: coordinatorInvite.token });
    const restricted = await coordinator('operations/daypack');
    assert.equal(restricted.status, 200);
    assert.doesNotMatch(restricted.data, /0899999999|Private dietary|&lt;img/);
    assert.match(restricted.data, /PRIVATE VENDOR CONTACT/);
  } finally { await f.close(); }
});
test('supplier expiry blocks both acknowledgements and document reads after the deadline', () => {
  const db = new DatabaseSync(':memory:'); db.exec("CREATE TABLE rooms(id TEXT PRIMARY KEY); INSERT INTO rooms VALUES('ours'); CREATE TABLE tasks(id TEXT PRIMARY KEY,room TEXT,data TEXT);");
  const records = createRecords(db), work = createTaskWork(db, records), media = createMedia(db); let now = new Date('2026-11-17T00:00:00Z');
  const portals = createVendorPortals(db, records, work, media, { now: () => now });
  try {
    const vendor = records.save('ours', 'vendors', { name: 'Vendor' });
    const p = portals.save({ room: 'ours', access: 'owner', role: 'bride' }, { vendorId: vendor.id, title: 'Expiring page', expires: '2026-11-17T01:00:00Z' });
    const revision = portals.publicView(p.token).revision; now = new Date('2026-11-17T01:00:00Z');
    assert.throws(() => portals.publicView(p.token), { status: 410 });
    assert.throws(() => portals.acknowledge(p.token, revision), { status: 410 });
    assert.throws(() => portals.file(p.token, 'any-file'), { status: 410 });
  } finally { db.close(); }
});
test('readiness uses actual guest, task and finance records without exposing private figures to helpers', async () => {
  const f = await fixture(), a = f.a;
  try {
    await a('manage/guests', 'POST', { name: 'Waiting' }); await a('manage/guests', 'POST', { name: 'No seat', seats: 2, attending: 2, rsvp: 'yes' });
    await a('finance/expenses', 'POST', { title: 'Deposit due', amountCents: 123456, category: 'venue', due: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' }) });
    const one = await f.task('Blocked by A'); await f.task('Blocked B', { dependsOn: [one] });
    const data = (await a('operations/readiness')).data; assert.equal(data.pendingGuests.length, 1); assert.equal(data.unseated.length, 1); assert.equal(data.unallocatedMeals, 2); assert.equal(data.paymentsDue[0].remainingCents, 123456); assert.equal(data.blockedTasks.length, 1);
    const invite = (await a('members/invite', 'POST', { access: 'guest_manager' })).data, family = f.client(); await family('members/join', 'POST', { token: invite.token });
    assert.equal((await family('operations/readiness')).status, 403);
  } finally { await f.close(); }
});

test('named assignees determine appointment conflicts and appear in exported calendars and summaries', async () => {
  const f = await fixture(), a = f.a;
  try {
    const first = (await a('operations/people', 'POST', { name: 'Coordinator One' })).data;
    const second = (await a('operations/people', 'POST', { name: 'Coordinator Two' })).data;
    const one = await f.task('Assigned A', { assigneeId: first.id, owner: 'bride' });
    const two = await f.task('Assigned B', { assigneeId: second.id, owner: 'bride' });
    let conflicts = (await a('operations/readiness')).data.conflicts;
    assert.ok(!conflicts.some(c => [c.first, c.second].includes(one) && [c.first, c.second].includes(two)));
    await a('tasks/' + two, 'PATCH', { assigneeId: first.id, owner: 'groom' });
    conflicts = (await a('operations/readiness')).data.conflicts;
    assert.ok(conflicts.some(c => [c.first, c.second].includes(one) && [c.first, c.second].includes(two)));
    const state = (await a('state')).data, selected = state.tasks.filter(t => t.id === one || t.id === two);
    assert.match(calendarFile(selected, state.room).replace(/\r\n /g, ''), /Coordinator One/);
    assert.match(weeklySummary(state.room, selected, new Date('2027-02-01T01:00:00Z')), /Coordinator One/);
  } finally { await f.close(); }
});
