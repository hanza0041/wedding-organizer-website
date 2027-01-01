import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../server.mjs';
import { createMedia } from '../lib/core/media.mjs';
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jz3sAAAAASUVORK5CYII=';
async function fixture({ chatGate } = {}) {
  const aiCalls = [];
  let aiReply;
  const server = createApp({ dbPath: ':memory:', scheduleNotifications: false, backupOptions: { adminKey: 'test-backup-key' }, aiOptions: { env: { OLLAMA_BASE_URL: 'http://test', OLLAMA_MODEL: 'test' }, fetchImpl: async (url, options) => {
    if (url.endsWith('/api/tags')) return Response.json({ models: [{ name: 'test' }] });
    const b = JSON.parse(options.body); aiCalls.push(b);
    if (chatGate) await chatGate();
    return Response.json({ message: { content: aiReply ?? (b.format === 'json' ? JSON.stringify({ tasks: [{ title: 'ถามแพ็กเกจสถานที่', due: '2027-01-01T10:00', owner: 'both', topic: 'venue' }] }) : 'ราคา 1200 มัดจำ 300 กรุณาตรวจเงื่อนไข') } });
  } } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening'); const origin = `http://127.0.0.1:${server.address().port}`;
  const client = () => { let cookie = ''; return async (path, method = 'GET', body, headers = {}) => {
    const response = await fetch(`${origin}/api/${path}`, { method, headers: { Cookie: cookie, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
    const type = response.headers.get('content-type') || '';
    return { status: response.status, data: type.includes('application/json') ? await response.json() : await response.text(), headers: response.headers };
  }; };
  const owner = client(); await owner('start', 'POST', { bride: 'A', groom: 'B', weddingDate: '2027-02-13' });
  return { owner, client, origin, aiCalls, setAiReply: value => { aiReply = value; }, close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }) };
}

for (const [path, payload] of [
  ['ai/advice', { question: 'Help plan' }],
  ['ai/proposals', { question: 'Suggest tasks' }],
  ['ai/quotations', { text: 'ราคา 1200 บาท' }],
]) test(`${path} cannot save late AI output after its session has logged out`, async () => {
  let release, entered;
  const started = new Promise(resolve => { entered = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  const f = await fixture({ chatGate: () => { entered(); return gate; } });
  try {
    const invite = (await f.owner('invite')).data.invite;
    const partner = f.client();
    await partner('join', 'POST', { invite, role: 'groom' });
    const pending = f.owner(path, 'POST', payload);
    await started;
    await f.owner('account/logout', 'POST', {});
    release();
    assert.equal((await pending).status, 401);
    assert.deepEqual((await partner('ai/history')).data.items, []);
  } finally { release(); await f.close(); }
});

test('backup HTTP routes require both ownership and the machine admin key', async () => {
  const f = await fixture(), a = f.owner;
  const admin = { 'x-backup-key': 'test-backup-key' };
  try {
    const invite = (await a('members/invite', 'POST', { access: 'coordinator' })).data;
    const helper = f.client();
    await helper('members/join', 'POST', { token: invite.token });
    for (const [path, method, payload] of [
      ['backups', 'GET'], ['backups', 'POST', {}], ['backups/missing', 'GET'],
      ['backups/missing/restore', 'POST', {}], ['backups/offsite/status', 'GET'],
      ['backups/offsite/send', 'POST', { id: 'missing' }],
      ['backups/offsite/missing/verify', 'POST', {}], ['backups/offsite/missing/restore', 'POST', {}],
    ]) {
      assert.equal((await a(path, method, payload)).status, 403);
      assert.equal((await helper(path, method, payload, admin)).status, 403);
    }
    assert.equal((await a('backups', 'GET', undefined, admin)).status, 200);
    assert.equal((await a('backups/offsite/status', 'GET', undefined, admin)).status, 200);
    assert.equal((await a('backups', 'POST', {}, admin)).status, 400); // In-memory DB, no disk writes.
    assert.equal((await a('backups/missing', 'GET', undefined, admin)).status, 404);
    assert.equal((await a('backups/missing/restore', 'POST', {}, admin)).status, 404);
    assert.equal((await a('backups/offsite/missing/verify', 'POST', {}, admin)).status, 404);
    assert.equal((await a('backups/offsite/missing/restore', 'POST', {}, admin)).status, 404);
  } finally { await f.close(); }
});

test('valid long Thai invitations and quotation text fit their documented character limits', async () => {
  const f = await fixture(), a = f.owner;
  try {
    const settings = { title: 'งานของเรา', story: 'ก'.repeat(4000), dressCode: 'ข'.repeat(500), parking: 'ค'.repeat(1000), faq: 'ง'.repeat(3000), published: true };
    assert.equal((await a('manage/settings', 'PATCH', settings)).status, 200);
    assert.equal((await a('manage')).data.settings.story, settings.story);
    const text = 'ใบเสนอราคา '.repeat(1200).slice(0, 14000);
    assert.equal((await a('ai/quotations', 'POST', { text })).status, 200);
    assert.ok(f.aiCalls.at(-1).messages.some(m => m.content.includes(text.trim())));
  } finally { await f.close(); }
});

test('stale invitation forms cannot overwrite changes saved from another device', async () => {
  const f = await fixture(), a = f.owner;
  try {
    const original = (await a('manage/settings', 'PATCH', { title: 'Original' })).data;
    const changed = await a('manage/settings', 'PATCH', { ...original, title: 'Saved by partner' });
    assert.equal(changed.status, 200);
    assert.equal((await a('manage/settings', 'PATCH', { ...original, title: 'Stale overwrite' })).status, 409);
    assert.equal((await a('manage')).data.settings.title, 'Saved by partner');
    assert.equal((await a('ai/quotations', 'POST', { files: ['a', 'b', 'c', 'd'] })).status, 400);
  } finally { await f.close(); }
});

test('external invitation card links stay plan scoped and preserve the existing invitation and RSVP data', async () => {
  const f = await fixture(), a = f.owner;
  try {
    const original = (await a('manage/settings', 'PATCH', { title: 'Our invitation', published: true, photosEnabled: true })).data;
    const guest = (await a('manage/guests', 'POST', { name: 'Guest', rsvp: 'yes' })).data;
    const before = (await a('state')).data;
    const saved = await a('manage/settings', 'PATCH', { version: original.version, cardUrl: 'https://cards.example.com/wedding?lang=th#ceremony' });
    assert.equal(saved.status, 200); assert.equal(saved.data.title, original.title); assert.equal(saved.data.token, original.token); assert.equal(saved.data.published, true); assert.equal(saved.data.photosEnabled, true);
    assert.equal((await f.client()(`public/guest/${guest.token}`)).data.event.cardUrl, saved.data.cardUrl);
    assert.equal((await f.client()(`public/event/${original.token}`)).data.event.cardUrl, saved.data.cardUrl);
    assert.deepEqual((await a('state')).data, before);
    await a('manage/settings', 'PATCH', { dressCode: 'Purple' });
    assert.equal((await a('manage')).data.settings.cardUrl, saved.data.cardUrl);
    for (const cardUrl of ['javascript:alert(1)', 'data:text/html,test', '//cards.example.com', 'https://user:password@cards.example.com', 'invalid url']) assert.equal((await a('manage/settings', 'PATCH', { cardUrl })).status, 400);
    assert.equal((await a('manage')).data.settings.cardUrl, saved.data.cardUrl);
    const invite = (await a('members/invite', 'POST', { access: 'coordinator' })).data, viewer = f.client();
    await viewer('members/join', 'POST', { token: invite.token });
    assert.equal((await viewer('manage/settings', 'PATCH', { cardUrl: 'https://other.example.com' })).status, 403);
    const other = f.client(); await other('start', 'POST', { bride: 'C', groom: 'D', weddingDate: '2027-02-01' });
    assert.equal((await other('manage')).data.settings.cardUrl, '');
    assert.equal((await a('manage/settings', 'PATCH', { cardUrl: 'http://localhost:8080/card' })).status, 200);
    assert.equal((await a('manage/settings', 'PATCH', { cardUrl: '' })).status, 200);
    assert.equal((await f.client()(`public/event/${original.token}`)).data.event.cardUrl, '');
    assert.equal((await f.client()(`public/guest/${guest.token}`)).data.guest.rsvp, 'yes');
  } finally { await f.close(); }
});

test('invalid AI proposals report a useful upstream error and cannot duplicate the highest task order', async () => {
  const f = await fixture(), a = f.owner;
  try {
    const before = (await a('state')).data.tasks;
    f.setAiReply('null');
    assert.equal((await a('ai/proposals', 'POST', { question: 'test' })).status, 502);
    for (const tasks of [[null], [{ title: 'Bad date', due: 'not-a-date' }]]) {
      f.setAiReply(JSON.stringify({ tasks }));
      assert.equal((await a('ai/proposals', 'POST', { question: 'test' })).status, 502);
    }
    f.setAiReply(undefined);
    const proposal = await a('ai/proposals', 'POST', { question: 'new task' });
    assert.equal((await a('ai/proposals/apply', 'POST', { selected: [0] })).status, 400);
    await a(`tasks/${before[0].id}`, 'PATCH', { order: 10000 });
    const ordered = (await a('state')).data.tasks;
    assert.equal((await a('tasks', 'POST', { title: 'No space', due: '2027-01-01T08:00', topic: 'venue', owner: 'both' })).status, 400);
    assert.equal((await a('ai/proposals/apply', 'POST', { id: proposal.data.id, selected: [0] })).status, 400);
    assert.deepEqual((await a('state')).data.tasks, ordered);
    assert.equal((await a('ai/history')).data.items.find(h => h.id === proposal.data.id).applied, 0);
  } finally { await f.close(); }
});

test('unsupported route suffixes do not edit records, check in guests or disconnect Google', async () => {
  const f = await fixture(), a = f.owner;
  try {
    const g = (await a('manage/guests', 'POST', { name: 'Guest', rsvp: 'yes' })).data;
    assert.equal((await a(`manage/guests/${g.id}/unknown`, 'PATCH', { version: g.version, name: 'Changed' })).status, 404);
    assert.equal((await a(`manage/tables/${g.id}/checkin`, 'POST', {})).status, 404);
    assert.equal((await a('calendar/typo', 'DELETE', {})).status, 404);
    assert.equal((await a('public/event')).status, 404);
    const file = (await a('files', 'POST', { name: 'keep.txt', mime: 'text/plain', base64: Buffer.from('Keep this file').toString('base64') })).data;
    assert.equal((await a(`files/${file.id}/typo`, 'DELETE', {})).status, 404);
    assert.equal((await a(`files/${file.id}`)).data, 'Keep this file');
    const invite = (await a('members/invite', 'POST', { access: 'guest_manager' })).data;
    assert.equal((await a(`members/invite:${invite.id}/typo`, 'DELETE', {})).status, 404);
    assert.equal((await f.client()('members/join', 'POST', { token: invite.token })).status, 200);
    assert.equal((await a('manage/guests')).data.items[0].name, 'Guest');
    assert.equal((await a('manage/guests')).data.items[0].checkedInAt, null);
  } finally { await f.close(); }
});

test('guest QR uses the same active host as the shared link despite an older PUBLIC_BASE_URL', async () => {
  const previous = process.env.PUBLIC_BASE_URL;
  process.env.PUBLIC_BASE_URL = 'https://old-tunnel.example/';
  const f = await fixture();
  try {
    await f.owner('manage/settings', 'PATCH', { published: true });
    const guest = (await f.owner('manage/guests', 'POST', { name: 'QR guest' })).data;
    const qr = await f.client()(`public/guest/${guest.token}/qr`);
    const expected = await (await import('qrcode')).default.toString(`${f.origin}/#guest=${guest.token}`, { type: 'svg', errorCorrectionLevel: 'M', margin: 2 });
    assert.ok(qr.data === expected, 'QR should encode the URL of the active host');
    const https = await f.client()(`public/guest/${guest.token}/qr`, 'GET', undefined, { 'X-Forwarded-Proto': 'https' });
    const secure = await (await import('qrcode')).default.toString(`${f.origin.replace('http:', 'https:')}/#guest=${guest.token}`, { type: 'svg', errorCorrectionLevel: 'M', margin: 2 });
    assert.ok(https.data === secure, 'QR should keep HTTPS when opened through the tunnel');
  } finally { await f.close(); if (previous === undefined) delete process.env.PUBLIC_BASE_URL; else process.env.PUBLIC_BASE_URL = previous; }
});

test('legacy money remains exact while deposit/final classifications and service completion are independent', async () => {
  const f = await fixture(); const a = f.owner;
  try {
    const e = await a('finance/expenses', 'POST', { title: 'สถานที่', category: 'venue', amountCents: 100000, depositCents: 30000 });
    const pay = { id: randomUUID(), expense: e.data.id, amountCents: 30000, date: '2026-11-17', payer: 'bride', kind: 'deposit' };
    assert.equal((await a('finance/payments', 'POST', pay)).status, 201);
    assert.equal((await a('finance/payments', 'POST', pay)).status, 200);
    assert.equal((await a('finance/payments', 'POST', { ...pay, kind: 'final' })).status, 409);
    let state = (await a('state')).data, expense = state.finance.expenses[0];
    assert.equal(expense.paymentStatus, 'deposit_paid'); assert.equal(expense.paidCents, 30000); assert.equal(expense.serviceStatus, 'pending');
    assert.equal((await a('finance/payments', 'POST', { ...pay, id: randomUUID(), amountCents: 70000, kind: 'final' })).status, 201);
    assert.equal((await a('state')).data.finance.expenses[0].paymentStatus, 'paid');
    assert.equal((await a(`finance/expenses/${e.data.id}`, 'PATCH', { ...expense, version: expense.version, serviceStatus: 'complete' })).status, 200);
    state = (await a('state')).data;
    assert.equal(state.finance.expenses[0].serviceStatus, 'complete'); assert.equal(state.finance.payments.length, 2);
    assert.equal((await a(`finance/payments/${pay.id}`, 'PATCH', { kind: 'installment' })).status, 200);
    assert.equal((await a('state')).data.finance.payments[0].amountCents, 30000);
  } finally { await f.close(); }
});

test('accounts link to the existing plan, survive lost cookies and recover with one-use codes', async () => {
  const f = await fixture(); const a = f.owner;
  try {
    const before = (await a('state')).data;
    const created = await a('account/register', 'POST', { email: 'couple@example.com', password: 'long-password-123' }); assert.equal(created.status, 201); assert.equal(created.data.recoveryCodes.length, 5);
    const fresh = f.client(); assert.equal((await fresh('account/login', 'POST', { email: 'couple@example.com', password: 'wrong' })).status, 401);
    assert.equal((await fresh('account/login', 'POST', { email: 'couple@example.com', password: 'long-password-123' })).status, 200);
    assert.deepEqual((await fresh('state')).data.tasks, before.tasks);
    assert.equal((await fresh('account/recover', 'POST', { email: 'couple@example.com', code: created.data.recoveryCodes[0], password: 'new-long-password-123' })).status, 200);
    assert.equal((await a('state')).status, 401);
    assert.equal((await fresh('account/recover', 'POST', { email: 'couple@example.com', code: created.data.recoveryCodes[0], password: 'another-long-password' })).status, 401);
    const recovered = f.client(); assert.equal((await recovered('account/login', 'POST', { email: 'couple@example.com', password: 'new-long-password-123' })).status, 200);
    assert.deepEqual((await recovered('state')).data.tasks, before.tasks);
  } finally { await f.close(); }
});

test('member rights restrict writes, private finance, guest tokens and can be revoked', async () => {
  const f = await fixture(); const a = f.owner;
  try {
    await a('finance/expenses', 'POST', { title: 'Private expense', category: 'venue', amountCents: 100 });
    await a('manage/guests', 'POST', { name: 'Guest' });
    const invite = await a('members/invite', 'POST', { access: 'coordinator' }); const viewer = f.client();
    assert.equal((await viewer('members/join', 'POST', { token: invite.data.token })).status, 200);
    assert.equal((await f.client()('members/join', 'POST', { token: invite.data.token })).status, 200, 'helper invite links stay reusable by more than one person');
    const state = (await viewer('state')).data; assert.equal(state.access, 'coordinator'); assert.deepEqual(state.finance.expenses, []);
    assert.equal((await viewer('invite')).status, 403);
    assert.equal((await viewer('manage/guests', 'POST', { name: 'Bad' })).status, 403);
    assert.equal((await viewer('manage/guests')).status, 403);
    assert.deepEqual((await viewer('manage')).data.guests, []);
    const familyInvite = await a('members/invite', 'POST', { access: 'guest_manager' }), family = f.client(); await family('members/join', 'POST', { token: familyInvite.data.token });
    assert.equal((await family('manage/guests', 'POST', { name: 'Family guest' })).status, 201);
    assert.equal((await family('finance/expenses', 'POST', { title: 'Not allowed' })).status, 403);
    const profile = (await a('account/profile')).data; const member = profile.members.find(m => m.access === 'guest_manager');
    assert.equal((await a(`members/${member.id}`, 'DELETE', {})).status, 200); assert.equal((await family('state')).status, 401);
    const unused = await a('members/invite', 'POST', { access: 'coordinator' });
    await a(`members/invite:${unused.data.id}`, 'DELETE', {});
    assert.equal((await f.client()('members/join', 'POST', { token: unused.data.token })).status, 404);
    assert.equal((await a('backups')).status, 403);
  } finally { await f.close(); }
});

test('linking an existing account attaches the current session and preserves the plan role', async () => {
  const f = await fixture(), a = f.owner;
  try {
    const credentials = { email: 'linked@example.org', password: 'linked-long-password' };
    const registered = await a('account/register', 'POST', credentials);
    const other = f.client();
    await other('start', 'POST', { bride: 'C', groom: 'D', weddingDate: '2027-02-01' });
    assert.equal((await other('account/profile')).data.email, null);
    assert.equal((await other('account/link', 'POST', credentials)).status, 200);
    assert.equal((await other('account/profile')).data.email, credentials.email);
    assert.equal((await other('account/profile')).data.access, 'owner');
    assert.equal((await other('state')).data.room.bride, 'C');
    // Recovery must revoke this linked browser as well as the original browser.
    assert.equal((await f.client()('account/recover', 'POST', { email: credentials.email, password: 'changed-long-password', code: registered.data.recoveryCodes[0] })).status, 200);
    assert.equal((await other('state')).status, 401);
    assert.equal((await a('state')).status, 401);
  } finally { await f.close(); }
});

test('joining another plan keeps the signed-in account and creates a lasting limited membership', async () => {
  const f = await fixture(), a = f.owner, other = f.client();
  try {
    await a('account/register', 'POST', { email: 'member@example.com', password: 'member-long-password' });
    await other('start', 'POST', { bride: 'C', groom: 'D', weddingDate: '2027-01-01' });
    const invite = await other('members/invite', 'POST', { access: 'coordinator' });
    assert.equal((await a('members/join', 'POST', { token: invite.data.token })).status, 200);
    const profile = (await a('account/profile')).data;
    assert.equal(profile.email, 'member@example.com'); assert.equal(profile.access, 'coordinator');
    const fresh = f.client(), login = await fresh('account/login', 'POST', { email: 'member@example.com', password: 'member-long-password' });
    assert.equal(login.data.rooms.length, 2);
    const target = login.data.rooms.find(r => r.name === 'C / D');
    await fresh('account/login', 'POST', { email: 'member@example.com', password: 'member-long-password', room: target.id });
    assert.equal((await fresh('state')).data.access, 'coordinator');
  } finally { await f.close(); }
});

test('rescheduling a wedding preserves task duration and finished timeline dates', async () => {
  const f = await fixture(), a = f.owner;
  try {
    const task = await a('tasks', 'POST', { title: 'Timed appointment', due: '2027-02-10T23:30', end: '2027-02-11T01:00', topic: 'venue', owner: 'both' });
    const pending = await a('manage/timeline', 'POST', { title: 'Ceremony', start: '2027-02-13T08:00', end: '2027-02-13T09:00' });
    const done = await a('manage/timeline', 'POST', { title: 'Already finished', start: '2027-02-13T07:00', end: '2027-02-13T07:30', status: 'done' });
    assert.equal((await a('room', 'PATCH', { weddingDate: '2027-02-15', reschedule: true })).status, 200);
    const changed = (await a('state')).data.tasks.find(t => t.id === task.data.id);
    assert.equal(changed.due, '2027-02-12T23:30'); assert.equal(changed.end, '2027-02-13T01:00');
    const entries = (await a('manage')).data.timeline;
    assert.equal(entries.find(t => t.id === pending.data.id).start, '2027-02-15T08:00');
    assert.equal(entries.find(t => t.id === done.data.id).start, '2027-02-13T07:00');
    await a('room', 'PATCH', { weddingDate: '2027-02-15', reschedule: true });
    assert.deepEqual((await a('manage')).data.timeline, entries);
  } finally { await f.close(); }
});

test('RSVP, table capacity, private guest views, QR check-in and gift references work together', async () => {
  const f = await fixture(); const a = f.owner, publicUser = f.client();
  try {
    const settings = await a('manage/settings', 'PATCH', { title: 'Our event', published: true });
    const table = await a('manage/tables', 'POST', { name: 'โต๊ะ 1', capacity: 2 });
    const g = await a('manage/guests', 'POST', { name: 'Family', seats: 2 });
    assert.equal((await publicUser(`public/guest/${g.data.token}/rsvp`, 'POST', { rsvp: 'yes', attending: 2, meal: 'ปลา', dietary: 'แพ้ถั่ว' })).status, 200);
    let row = (await a('manage/guests')).data.items[0]; await a(`manage/guests/${row.id}`, 'PATCH', { version: row.version, tableId: table.data.id });
    const extra = await a('manage/guests', 'POST', { name: 'Extra', rsvp: 'yes', seats: 1, attending: 1, tableId: table.data.id }); assert.equal(extra.status, 409);
    const guest = await publicUser(`public/guest/${g.data.token}`); assert.equal(guest.data.guest.table, 'โต๊ะ 1'); assert.equal(guest.data.event.budget, undefined); assert.equal(guest.data.guests, undefined);
    const qr = await publicUser(`public/guest/${g.data.token}/qr`); assert.equal(qr.status, 200); assert.ok(qr.data.includes('<svg'));
    const checked = await publicUser(`public/guest/${g.data.token}/checkin`, 'POST', {}); assert.ok(checked.data.guest.checkedInAt);
    assert.equal((await publicUser(`public/guest/${g.data.token}/checkin`, 'POST', {})).data.guest.checkedInAt, checked.data.guest.checkedInAt);
    const gift = await a('manage/gifts', 'POST', { name: 'Family', guestId: g.data.id, amountCents: 100000, thanked: true }); assert.equal(gift.status, 201);
    assert.equal((await a(`manage/guests/${g.data.id}`, 'DELETE', {})).status, 409);
    assert.equal((await a('state')).data.finance.contributions.length, 0);
    assert.equal((await publicUser(`public/event/${settings.data.token}`)).status, 200);
  } finally { await f.close(); }
});

test('timeline shifts only pending later items and appointment conflict detection uses end times', async () => {
  const f = await fixture(), a = f.owner;
  try {
    const first = await a('manage/timeline', 'POST', { title: 'พิธีเช้า', start: '2027-02-13T08:00', end: '2027-02-13T09:00' });
    await a('manage/timeline', 'POST', { title: 'เสร็จแล้ว', start: '2027-02-13T07:00', end: '2027-02-13T07:30', status: 'done' });
    const shift = await a(`manage/timeline/${first.data.id}/shift`, 'POST', { minutes: 20 }); assert.equal(shift.data.items.find(t => t.id === first.data.id).start, '2027-02-13T08:20');
    assert.equal(shift.data.items.find(t => t.status === 'done').start, '2027-02-13T07:00');
    const one = await a('tasks', 'POST', { title: 'A', due: '2027-01-11T08:00', end: '2027-01-11T08:30', topic: 'vision', owner: 'bride' });
    const two = await a('tasks', 'POST', { title: 'B', due: '2027-01-11T08:15', end: '2027-01-11T09:00', topic: 'vision', owner: 'both' });
    assert.ok((await a('manage')).data.conflicts.some(c => c.first === one.data.id && c.second === two.data.id));
    assert.equal((await a(`tasks/${one.data.id}`, 'PATCH', { end: '2027-01-11T07:00' })).status, 400);
  } finally { await f.close(); }
});

test('guest photo uploads require publication and moderation; files remain plan scoped', async () => {
  const f = await fixture(), a = f.owner, publicUser = f.client();
  try {
    const event = await a('manage/settings', 'PATCH', { published: true, photosEnabled: true });
    const photo = await publicUser(`public/event/${event.data.token}/photos`, 'POST', { name: 'guest.png', mime: 'image/png', base64: png }); assert.equal(photo.status, 201);
    assert.equal((await publicUser(`public/event/${event.data.token}`)).data.photos.length, 0);
    assert.equal((await publicUser(`public/event/${event.data.token}/file/${photo.data.id}`)).status, 404);
    await a(`files/${photo.data.id}`, 'PATCH', { status: 'approved' });
    assert.equal((await publicUser(`public/event/${event.data.token}`)).data.photos.length, 1);
    assert.equal((await publicUser(`public/event/${event.data.token}/photos`, 'POST', { name: 'bad.svg', mime: 'image/svg+xml', base64: Buffer.from('<svg/>').toString('base64') })).status, 400);
    const other = f.client(); await other('start', 'POST', { bride: 'C', groom: 'D', weddingDate: '2027-01-01' }); assert.equal((await other(`files/${photo.data.id}`)).status, 404);
  } finally { await f.close(); }
});

test('AI history, follow-up, proposal confirmation, duplicate protection and quotation text extraction preserve old tasks', async () => {
  const f = await fixture(), a = f.owner;
  try {
    const before = (await a('state')).data.tasks;
    const answer = await a('ai/advice', 'POST', { question: 'คิดงานต่อ' }); assert.ok(answer.data.id);
    await a('ai/advice', 'POST', { question: 'ขยายข้อแรก', parentId: answer.data.id });
    assert.ok(f.aiCalls.at(-1).messages.some(m => m.role === 'assistant'));
    const proposed = await a('ai/proposals', 'POST', { question: 'เพิ่มงานที่ต้องถามสถานที่' }); assert.equal(proposed.status, 201);
    assert.deepEqual((await a('state')).data.tasks, before);
    const applied = await a('ai/proposals/apply', 'POST', { id: proposed.data.id, selected: [0] }); assert.equal(applied.status, 201);
    assert.equal((await a('ai/proposals/apply', 'POST', { id: proposed.data.id, selected: [0] })).status, 409);
    const after = (await a('state')).data.tasks; assert.deepEqual(after.slice(0, before.length), before); assert.equal(after.length, before.length + 1);
    const doc = await a('files', 'POST', { name: 'quote.txt', mime: 'text/plain', base64: Buffer.from('Total 1200 Deposit 300').toString('base64') });
    const result = await a('ai/quotations', 'POST', { files: [doc.data.id], text: '' }); assert.equal(result.status, 200);
    assert.ok(f.aiCalls.at(-1).messages.some(m => m.content.includes('Total 1200 Deposit 300')));
    assert.equal((await a('ai/history')).data.items.length, 4);
  } finally { await f.close(); }
});

test('PDF text extraction reads a real uploaded quotation without external URLs', async () => {
  const db = new DatabaseSync(':memory:'); db.exec('CREATE TABLE rooms(id TEXT PRIMARY KEY); INSERT INTO rooms VALUES(\'ours\');');
  const media = createMedia(db);
  const stream = 'BT /F1 12 Tf 50 700 Td (Total 1200 Deposit 300) Tj ET';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`];
  let pdf = '%PDF-1.4\n'; const offsets = [0];
  objects.forEach((o, i) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(pdf); pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n ').join('\n')}\ntrailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  try { const file = media.upload('ours', { name: 'quote.pdf', mime: 'application/pdf', base64: Buffer.from(pdf).toString('base64') }); assert.ok((await media.extract('ours', file.id)).includes('Total 1200')); }
  finally { db.close(); }
});
