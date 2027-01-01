import test from 'node:test';
import assert from 'node:assert/strict';
import { selectGuests, summarizeGuests, createGuestSummary } from '../public/js/guest-summary.js';

const tables = [{ id: 'a', name: 'โต๊ะ 2', capacity: 10 }, { id: 'b', name: 'โต๊ะ 10', capacity: 10 }];
const guests = [
  { id: '1', name: 'กานต์', side: 'bride', rsvp: 'pending', seats: 2, attending: 0, checkedCount: 0, tableId: 'a', phone: '0812345678', notes: 'ญาติ เชียงราย' },
  { id: '2', name: 'ขวัญ', side: 'groom', rsvp: 'yes', seats: 10, attending: 3, checkedCount: 1, tableId: 'a', email: 'test@example.com' },
  { id: '3', name: '<Guest>', side: 'bride', rsvp: 'no', seats: 1, attending: 0, checkedCount: 0, tableId: 'b' },
  { id: '4', name: 'ดาว', side: 'both', rsvp: 'pending', seats: 1, attending: 0, checkedCount: 0, tableId: '' },
];
const ids = rows => rows.map(g => g.id);
const esc = v => String(v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const data = { guests, tables };

test('guest filters combine independently and search contact, notes and table names', () => {
  assert.deepEqual(ids(selectGuests(guests, tables, { side: 'bride', rsvp: 'pending', table: 'a', checkin: 'waiting' })), ['1']);
  for (const search of ['เชียงราย', '0812345678', 'โต๊ะ 2']) assert.ok(ids(selectGuests(guests, tables, { search })).includes('1'));
  assert.deepEqual(ids(selectGuests(guests, tables, { search: ' TEST@EXAMPLE.COM ' })), ['2']);
  assert.deepEqual(ids(selectGuests(guests, tables, { table: 'unassigned' })), ['4']);
  assert.deepEqual(ids(selectGuests(guests, tables, { checkin: 'arrived' })), ['2']);
  assert.deepEqual(selectGuests(guests, tables, { rsvp: 'yes', side: 'bride' }), []);
});

test('numeric and Thai natural table sorting work without mutating source data', () => {
  const before = JSON.stringify(guests);
  assert.deepEqual(ids(selectGuests(guests, tables, { sort: 'seats', direction: 'desc' })), ['2', '1', '3', '4']);
  const rows = selectGuests(guests.slice(0, 3), tables, { sort: 'table' });
  assert.deepEqual(ids(rows), ['1', '2', '3']);
  assert.deepEqual(ids(selectGuests(guests, tables, { sort: 'checked', direction: 'desc' }))[0], '2');
  assert.equal(JSON.stringify(guests), before);
});

test('summaries count households separately from seats and preserve partial RSVP and check-in counts', () => {
  const byTable = summarizeGuests(guests, tables);
  assert.deepEqual(byTable[0], { key: 'a', label: 'โต๊ะ 2', records: 2, invited: 12, confirmed: 3, draft: 2, declined: 0, checked: 1, capacity: 10 });
  assert.equal(byTable.find(g => g.key === 'b').declined, 1);
  assert.equal(summarizeGuests(guests, tables, 'side').find(g => g.key === 'bride').records, 2);
  assert.equal(summarizeGuests(guests, tables, 'rsvp').find(g => g.key === 'pending').draft, 3);
});

test('table view keeps filter state on refresh, drills into groups, sorts and clears, and escapes names', () => {
  let renders = 0;
  const view = createGuestSummary({ esc, render: () => renders++ });
  let html = view.page(data, true);
  assert.equal((html.match(/data-summary-guest=/g) || []).length, 4);
  assert.match(html, /&lt;Guest&gt;/); assert.doesNotMatch(html, /<Guest>/);
  view.apply({ rsvp: 'pending', group: 'table' });
  html = view.page(data, true);
  assert.match(html, /แสดง 2 จาก 4/);
  // Only one draft row is visible for table a, but confirmed guests still occupy seats.
  assert.match(html, /5 \/ 10/);
  assert.match(html, /name="rsvp"[^]*value="pending" selected/);
  assert.match(view.page({ ...data, guests: [...guests] }, true), /แสดง 2 จาก 4/);
  view.click('summary-drill', 'a');
  html = view.page(data, true); assert.match(html, /แสดง 1 จาก 4/);
  view.click('summary-sort', 'seats'); view.click('summary-sort', 'seats');
  assert.match(view.page(data, true), /aria-sort="descending"/);
  view.click('summary-clear');
  html = view.page(data, false);
  assert.match(html, /แสดง 4 จาก 4/);
  assert.doesNotMatch(html, /data-action="x-edit"|data-action="x-delete"|data-action="x-new"/);
  view.apply({ search: 'does not exist' });
  assert.match(view.page(data, true), /ไม่พบแขกตามตัวกรอง/);
  view.reset(); assert.match(view.page(data, true), /แสดง 4 จาก 4/);
  assert.equal(renders, 6);
});
