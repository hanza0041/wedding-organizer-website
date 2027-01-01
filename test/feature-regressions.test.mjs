import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createRecords, dateOnly, datetime } from '../lib/core/records.mjs';
import { createTaskWork } from '../lib/features/task-work.mjs';
import { createAccess } from '../lib/core/access.mjs';
import { createMedia } from '../lib/core/media.mjs';
import { createFinance } from '../lib/features/finance.mjs';
import { parseCsv, csvFile } from '../lib/features/guest-csv.mjs';
import { parseMealCounts, guestTokenFromCode } from '../public/js/guest-utils.js';
import { calendarFile, tasksOverlap } from '../public/js/calendar.js';

function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE rooms(id TEXT PRIMARY KEY,data TEXT NOT NULL);
    CREATE TABLE sessions(token TEXT PRIMARY KEY,room TEXT REFERENCES rooms(id),role TEXT);
    CREATE TABLE tasks(id TEXT PRIMARY KEY,room TEXT REFERENCES rooms(id),data TEXT NOT NULL);
    INSERT INTO rooms VALUES('ours','{}'),('other','{}');
    INSERT INTO sessions VALUES('session','ours','bride');`);
  const records = createRecords(db), work = createTaskWork(db, records);
  const session = { token: 'session', room: 'ours', role: 'bride', access: 'owner' };
  return { db, records, work, session };
}

for (const [source, delimiter] of [
  ['"name; label",notes\nGuest,"one; two"', ','],
  ['"name\tlabel",notes\nGuest,"one\ttwo"', ','],
  ['"name, label";notes\nGuest;"one,two"', ';'],
  ['"name\nlabel",notes\nGuest,note', ','],
]) test(`CSV detects ${JSON.stringify(delimiter)} outside quoted header content ${JSON.stringify(source.split('\n')[0])}`, () => {
  const parsed = parseCsv(source);
  assert.equal(parsed.delimiter, delimiter);
  assert.equal(parsed.headers.length, 2);
  assert.equal(parsed.rows[0][0], 'Guest');
});

test('CSV export prevents spreadsheet formulas and preserves quoted Thai text', () => {
  const csv = csvFile([['name', 'notes'], ['ครอบครัว "เอ"\nบี', '=HYPERLINK("https://example.org")'], ['+123', '@SUM(1)']]);
  const parsed = parseCsv(csv);
  assert.equal(parsed.rows[0][0], 'ครอบครัว "เอ"\nบี');
  assert.ok(parsed.rows[0][1].startsWith("'="));
  assert.deepEqual(parsed.rows[1], ["'+123", "'@SUM(1)"]);
});

test('account registration reports revoked sessions without a database error or partial account', async () => {
  const { db, session } = fixture(), access = createAccess(db);
  try {
    const pending = access.register(session, { email: 'revoked@example.org', password: 'long-password-123' });
    db.prepare('DELETE FROM sessions WHERE token=?').run(session.token);
    await assert.rejects(pending, { status: 401 });
    assert.equal(db.prepare('SELECT COUNT(*) n FROM accounts').get().n, 0);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM memberships').get().n, 0);
  } finally { db.close(); }
});

test('revoked account membership cannot be recreated while registration is hashing a password', async () => {
  const { db, session } = fixture(), access = createAccess(db);
  try {
    await access.register(session, { email: 'first@example.org', password: 'long-password-123' });
    const resolved = access.resolve(session);
    const pending = access.register(resolved, { email: 'second@example.org', password: 'long-password-456' });
    db.prepare('DELETE FROM memberships WHERE account=?').run(resolved.account);
    await assert.rejects(pending, { status: 401 });
    assert.equal(db.prepare('SELECT COUNT(*) n FROM accounts').get().n, 1);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM memberships').get().n, 0);
  } finally { db.close(); }
});

test('adding unrelated work does not invalidate a dependency shift preview', () => {
  const { db, work, session } = fixture();
  const data = { title: 'Prepare', due: '2027-01-01T10:00', done: false };
  try {
    work.write('ours', 'first', data, session);
    const preview = work.shiftPreview(session, { id: 'first', days: 2 });
    work.write('ours', 'unrelated', data, session);
    assert.equal(work.shiftApply(session, { id: preview.id }).count, 1);
    assert.equal(work.find('ours', 'first').data.due, '2027-01-03T10:00');
    assert.equal(work.find('ours', 'unrelated').data.due, data.due);
  } finally { db.close(); }
});

test('dependency shift rejects a preview when new dependent work was added afterwards', () => {
  const { db, work, session } = fixture();
  const data = { title: 'Prepare', due: '2027-01-01T10:00', end: '2027-01-01T11:00', done: false };
  try {
    work.write('ours', 'first', data, session);
    const preview = work.shiftPreview(session, { id: 'first', days: 2 });
    work.write('ours', 'new-dependent', { ...data, dependsOn: ['first'] }, session);
    assert.throws(() => work.shiftApply(session, { id: preview.id }), { status: 409 });
    assert.equal(work.find('ours', 'first').data.due, data.due);
    assert.equal(work.find('ours', 'new-dependent').data.due, data.due);
  } finally { db.close(); }
});

test('gift thank-you flag rejects strings instead of silently marking the gift thanked', () => {
  const { db, records } = fixture();
  try {
    assert.throws(() => records.save('ours', 'gifts', { name: 'Gift', thanked: 'false' }), { status: 400 });
    assert.equal(records.list('ours', 'gifts').length, 0);
  } finally { db.close(); }
});

test('undoing a guest edit cannot exceed current table capacity and leaves history unchanged', () => {
  const { db, records } = fixture();
  try {
    const table = records.save('ours', 'tables', { name: 'Two seats', capacity: 2 });
    const g = records.save('ours', 'guests', { name: 'Family', seats: 2, attending: 2, rsvp: 'yes', tableId: table.id });
    const reduced = records.save('ours', 'guests', { version: g.version, attending: 1 }, g.id);
    const entry = records.history.list('ours').find(h => h.entity === g.id && h.operation === 'updated');
    records.save('ours', 'guests', { name: 'Replacement', rsvp: 'yes', tableId: table.id });
    const history = records.history.list('ours');
    assert.throws(() => records.undo('ours', entry), { status: 409 });
    assert.deepEqual(records.find('ours', 'guests', g.id), reduced);
    assert.deepEqual(records.history.list('ours'), history);
  } finally { db.close(); }
});

test('team edits enforce versions and deletion respects assigned tasks in trash', () => {
  const { db, records, work, session } = fixture();
  try {
    const person = work.savePerson('ours', { name: 'Helper', contact: '08', role: 'Reception' }, '', session);
    const updated = work.savePerson('ours', { ...person, name: 'New name' }, person.id, session);
    assert.throws(() => work.savePerson('ours', { ...person, name: 'Stale' }, person.id, session), { status: 409 });
    work.write('ours', 'task', { title: 'Welcome', due: '2027-01-01T10:00', assigneeId: person.id, done: false }, session);
    work.remove('ours', 'task', session);
    assert.throws(() => work.removePerson('ours', person.id, session), { status: 409 });
    work.restore('ours', 'task', session);
    work.write('ours', 'task', { ...work.find('ours', 'task').data, assigneeId: '' }, session);
    work.removePerson('ours', person.id, session);
    assert.deepEqual(work.people('ours'), []);
    assert.equal(updated.version, person.version + 1);
    assert.ok(records.history.list('ours').some(h => h.kind === 'team' && h.operation === 'deleted'));
  } finally { db.close(); }
});

test('undo restores the task data with a new version and refuses to overwrite subsequent edits', () => {
  const { db, records, work, session } = fixture();
  const data = { title: 'Original', due: '2027-01-01T10:00', done: false, notes: '' };
  try {
    work.write('ours', 'task', data, session);
    work.write('ours', 'task', { ...data, title: 'Edited' }, session, 1);
    const entry = records.history.list('ours').find(h => h.entity === 'task' && h.operation === 'updated');
    work.undo('ours', entry, session);
    assert.deepEqual(work.find('ours', 'task').data, data);
    assert.equal(work.find('ours', 'task').version, 3);
    assert.throws(() => work.undo('ours', entry, session), { status: 409 });
    work.write('ours', 'task', { ...data, notes: 'Partner changed this' }, session, 3);
    assert.throws(() => work.undo('ours', entry, session), { status: 409 });
    assert.equal(work.find('ours', 'task').data.notes, 'Partner changed this');
  } finally { db.close(); }
});

for (const [role, writable] of [
  ['owner', ['tasks', 'timeline', 'guests', 'tables', 'vendors', 'private', 'members', 'checkin']],
  ['coordinator', ['tasks', 'timeline', 'vendors']],
  ['guest_manager', ['guests', 'tables']],
  ['checkin', ['checkin']],
]) test(`${role} permissions enforce the documented editable areas and private data boundary`, () => {
  const { db, session } = fixture(), access = createAccess(db), s = { ...session, access: role };
  try {
    for (const area of ['tasks', 'timeline', 'guests', 'tables', 'vendors', 'private', 'members', 'checkin']) {
      if (writable.includes(area)) assert.doesNotThrow(() => access.requireAccess(s, area, true));
      else assert.throws(() => access.requireAccess(s, area, true), { status: 403 });
    }
    if (role !== 'owner') assert.throws(() => access.requireAccess(s, 'private', false), { status: 403 });
    if (['owner', 'guest_manager'].includes(role)) assert.doesNotThrow(() => access.requireAccess(s, 'guests', false));
    else assert.throws(() => access.requireAccess(s, 'guests', false), { status: 403 });
  } finally { db.close(); }
});

test('media moderation, extraction and deletion keep files isolated between plans', async () => {
  const { db } = fixture(), media = createMedia(db);
  try {
    const file = media.upload('ours', { name: 'ราคา/ทีม.txt', mime: 'text/plain', base64: Buffer.from('ราคา 1000 บาท').toString('base64') });
    assert.equal(file.name, 'ราคา_ทีม.txt');
    assert.equal(await media.extract('ours', file.id), 'ราคา 1000 บาท');
    assert.throws(() => media.read('other', file.id), { status: 404 });
    assert.throws(() => media.moderate('other', file.id, 'approved'), { status: 404 });
    assert.throws(() => media.moderate('ours', file.id, 'invalid'), { status: 400 });
    assert.throws(() => media.remove('other', file.id), { status: 404 });
    assert.equal(media.list('ours').length, 1);
    media.remove('ours', file.id);
    assert.deepEqual(media.list('ours'), []);
  } finally { db.close(); }
});

for (const [label, body, status] of [
  ['unsupported MIME', { mime: 'text/html', base64: 'aGk=' }, 400],
  ['empty content', { mime: 'text/plain', base64: '' }, 413],
  ['invalid encoding', { mime: 'text/plain', base64: '#bad!' }, 400],
  ['fake JPEG', { mime: 'image/jpeg', base64: 'aGk=' }, 400],
  ['fake PNG', { mime: 'image/png', base64: 'aGk=' }, 400],
  ['fake PDF', { mime: 'application/pdf', base64: 'aGk=' }, 400],
  ['over 3MB', { mime: 'text/plain', base64: Buffer.alloc(3 * 1024 * 1024 + 1).toString('base64') }, 413],
]) test(`media rejects ${label} without saving a file`, () => {
  const { db } = fixture(), media = createMedia(db);
  try {
    assert.throws(() => media.upload('ours', { name: 'file', ...body }), { status });
    assert.deepEqual(media.list('ours'), []);
  } finally { db.close(); }
});

test('finance rolls back invalid deposit terms and isolates expense balances between plans', () => {
  const { db, session } = fixture(), finance = createFinance(db);
  const expense = { title: 'Venue', category: 'venue', amountCents: 10000, depositCents: 2000 };
  try {
    assert.throws(() => finance.route('/api/finance/expenses', 'POST', { ...expense, depositCents: 10001 }, session), { status: 400 });
    assert.deepEqual(finance.state('ours').expenses, []);
    assert.deepEqual(finance.state('ours').audit, []);
    const { data: { id } } = finance.route('/api/finance/expenses', 'POST', expense, session);
    const before = finance.state('ours');
    assert.throws(() => finance.route(`/api/finance/expenses/${id}`, 'PATCH', { ...expense, amountCents: 1000, version: 1 }, session), { status: 400 });
    assert.deepEqual(finance.state('ours'), before);
    assert.deepEqual(finance.state('other').expenses, []);
    assert.throws(() => finance.route(`/api/finance/expenses/${id}`, 'DELETE', {}, { ...session, room: 'other' }), { status: 404 });
  } finally { db.close(); }
});

for (const value of ['2027-02-29', '2028-02-30', '2027-13-01', '2027-00-10', '2027-1-01', null, 0]) test(`date validation rejects ${JSON.stringify(value)}`, () => {
  assert.throws(() => dateOnly(value), { status: 400 });
  assert.throws(() => datetime(typeof value === 'string' ? `${value}T10:00` : value), { status: 400 });
});

test('Bangkok date validation accepts leap days and rejects midnight rollover', () => {
  assert.equal(dateOnly('2028-02-29'), '2028-02-29');
  assert.equal(datetime('2028-02-29T00:00'), '2028-02-29T00:00');
  for (const time of ['24:00', '23:60', '-1:00']) assert.throws(() => datetime(`2028-02-29T${time}`), { status: 400 });
});

test('calendar exports preserve escaped text, UTF-8 folding and exact Bangkok event boundaries', () => {
  const task = { id: 'task', title: 'งานแต่ง😀'.repeat(30) + ',;\\\nEnd', due: '2028-02-29T00:00', end: '2028-02-29T00:30', owner: 'both', notes: 'Line 1\r\nLine 2', reminderMinutes: 0 };
  const file = calendarFile([task, { ...task, id: 'done', done: true }], { bride: 'A', groom: 'B' }, new Date('2027-01-01T00:00:00Z'));
  assert.ok(file.split('\r\n').every(line => Buffer.byteLength(line) <= 75));
  const unfolded = file.replace(/\r\n /g, '');
  assert.match(unfolded, /DTSTART:20280228T170000Z/);
  assert.match(unfolded, /DTEND:20280228T173000Z/);
  assert.match(unfolded, /TRIGGER:-PT0M/);
  assert.ok(!unfolded.includes('UID:done'));
  assert.ok(!file.includes('\uFFFD'));
  assert.ok(unfolded.includes('\\,\\;\\\\\\nEnd'));
});

test('appointment overlap excludes adjacent slots, different helpers and completed tasks', () => {
  const task = { due: '2027-01-01T10:00', end: '2027-01-01T11:00', owner: 'bride' };
  assert.equal(tasksOverlap(task, { ...task, due: '2027-01-01T11:00', end: '2027-01-01T12:00' }), false);
  assert.equal(tasksOverlap(task, { ...task, owner: 'both' }), true);
  assert.equal(tasksOverlap(task, { ...task, owner: 'groom' }), false);
  assert.equal(tasksOverlap(task, { ...task, done: true }), false);
  assert.equal(tasksOverlap({ ...task, assigneeId: 'a' }, { ...task, assigneeId: 'b' }), false);
});

test('meal parsing and QR scanning reject malformed values and executable links', () => {
  assert.deepEqual(parseMealCounts('ปลา=2;เจ=1'), [{ name: 'ปลา', count: 2 }, { name: 'เจ', count: 1 }]);
  for (const value of ['ปลา=0', 'ปลา=21', '=1', 'ปลา=1.5', Array(22).fill('ปลา=1').join('\n')]) assert.throws(() => parseMealCounts(value));
  for (const value of [null, 'javascript:alert(1)', 'data:text/html,test', 'https://card.example/?rsvp=javascript:alert(1)', 'a'.repeat(10001)]) assert.equal(guestTokenFromCode(value), null);
  const token = 'a'.repeat(32);
  assert.equal(guestTokenFromCode(`https://card.example/?rsvp=${encodeURIComponent(`https://app.example/#guest=${token}`)}`), token);
});
