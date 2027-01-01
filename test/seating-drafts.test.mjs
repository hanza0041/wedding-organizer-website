import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createRecords } from '../lib/core/records.mjs';
import { createWorkspace } from '../public/js/workspace.js';

function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE rooms(id TEXT PRIMARY KEY,data TEXT NOT NULL); INSERT INTO rooms VALUES('ours','{}')");
  return { db, records: createRecords(db) };
}

test('drafts reserve seats, can move between tables, and preserve their table on public confirmation', () => {
  const { db, records: r } = fixture();
  try {
    const table = r.save('ours', 'tables', { name: 'A', capacity: 3 });
    const other = r.save('ours', 'tables', { name: 'B', capacity: 3 });
    let family = r.save('ours', 'guests', { name: 'Family', seats: 2, tableId: table.id });
    r.save('ours', 'guests', { name: 'Confirmed', rsvp: 'yes', tableId: table.id });
    assert.equal(family.attending, 0);
    assert.throws(() => r.save('ours', 'guests', { name: 'Overflow draft', tableId: table.id }), { status: 409 });
    assert.throws(() => r.save('ours', 'guests', { name: 'Overflow confirmed', rsvp: 'yes', tableId: table.id }), { status: 409 });
    assert.throws(() => r.save('ours', 'tables', { version: table.version, capacity: 2 }, table.id), { status: 409 });
    family = r.save('ours', 'guests', { version: family.version, tableId: other.id }, family.id);
    r.save('ours', 'guests', { name: 'Uses released seats', seats: 2, tableId: table.id });
    r.eventSettings('ours', { published: true });
    const response = r.rsvp(family.token, { rsvp: 'yes', attending: 1 });
    assert.equal(response.guest.table, 'B');
    assert.equal(response.guest.attending, 1);
    r.save('ours', 'guests', { name: 'Remaining two seats', seats: 2, tableId: other.id });
    assert.throws(() => r.rsvp(family.token, { rsvp: 'pending' }), { status: 409 });
    assert.equal(r.find('ours', 'guests', family.id).rsvp, 'yes');
    r.rsvp(family.token, { rsvp: 'no' });
    r.save('ours', 'guests', { name: 'Released by decline', tableId: other.id });
    assert.equal(r.list('ours', 'guests').filter(g => g.name.startsWith('Overflow')).length, 0);
  } finally { db.close(); }
});

test('seating board shows pending guests, confirmation highlights and current seat totals', async t => {
  const originalDocument = globalThis.document;
  globalThis.document = { addEventListener() {} };
  t.after(() => { if (originalDocument === undefined) delete globalThis.document; else globalThis.document = originalDocument; });
  let data = {
    profile: { access: 'owner' },
    guests: [
      { id: 'pending', name: '<Draft family>', rsvp: 'pending', seats: 2, attending: 0, tableId: 'table' },
      { id: 'yes', name: 'Confirmed', rsvp: 'yes', seats: 2, attending: 1, tableId: 'table' },
      { id: 'no', name: 'Declined', rsvp: 'no', seats: 1, attending: 0, tableId: 'table' },
      { id: 'unassigned', name: 'Unassigned pending', rsvp: 'pending', seats: 1, attending: 0, tableId: '' },
    ],
    tables: [{ id: 'table', name: 'Table A', capacity: 4 }],
  };
  const workspace = createWorkspace({
    api: async () => data,
    esc: value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;'),
    isDemo: () => false, isVisible: () => true, activePage: () => 'workspace', render() {},
    toast(message) { throw new Error(message); },
  });
  workspace.tab('seating');
  await workspace.load();
  let html = workspace.page();
  assert.match(html, /Table A \(3\/4\)/);
  assert.match(html.replace(/<[^>]*>/g, ''), /ยืนยัน 1 · ร่าง 2 · ว่าง 1/);
  assert.match(html, /guest-chip-draft[^]*&lt;Draft family&gt;/);
  assert.match(html, /guest-chip-confirmed[^]*Confirmed/);
  assert.match(html, /✓ ยืนยันแล้ว/);
  assert.match(html, /Unassigned pending/);
  assert.doesNotMatch(html, /Declined|<Draft family>/);
  data = { ...data, guests: data.guests.map(g => g.id === 'pending' ? { ...g, rsvp: 'yes', attending: 2 } : g) };
  await workspace.load();
  html = workspace.page();
  assert.match(html.replace(/<[^>]*>/g, ''), /ยืนยัน 3 · ร่าง 0 · ว่าง 1/);
  assert.match(html, /guest-chip-confirmed[^]*&lt;Draft family&gt;/);
});
