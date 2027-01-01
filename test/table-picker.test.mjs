import test from 'node:test';
import assert from 'node:assert/strict';
import { tableChoices, tableCards, tableSelectOptions } from '../public/js/table-picker.js';

const tables = [{ id: 'full', name: 'เต็ม', capacity: 3 }, { id: 'one', name: 'ว่างหนึ่ง', capacity: 3 }, { id: 'room', name: '<โต๊ะว่าง>', capacity: 4 }];
const guests = [
  { id: 'confirmed', name: 'A', tableId: 'full', rsvp: 'yes', seats: 3, attending: 1 },
  { id: 'draft', name: 'B', tableId: 'full', rsvp: 'pending', seats: 2, attending: 0 },
  { id: 'other', name: 'C', tableId: 'one', rsvp: 'pending', seats: 2, attending: 0 },
  { id: 'declined', name: 'D', tableId: 'room', rsvp: 'no', seats: 5, attending: 0 },
];

test('full and insufficient tables are disabled while confirmed and draft seats both occupy capacity', () => {
  const choices = tableChoices(tables, guests, { seats: 2, rsvp: 'pending', attending: 0 });
  const full = choices.find(t => t.id === 'full'), one = choices.find(t => t.id === 'one'), room = choices.find(t => t.id === 'room');
  assert.equal(full.available, false); assert.equal(full.free, 0); assert.equal(full.reason, 'เต็มแล้ว');
  assert.equal(one.available, false); assert.equal(one.free, 1); assert.match(one.reason, /ขาด 1/);
  assert.equal(room.available, true); assert.equal(room.free, 4);
  assert.equal(choices[0].id, 'room');
});

test('current full table stays available without double counting, and shows its true vacancies', () => {
  const guest = guests.find(g => g.id === 'draft');
  const choices = tableChoices(tables, guests, guest), current = choices.find(t => t.id === 'full');
  assert.equal(current.available, true); assert.equal(current.free, 2); assert.equal(current.vacant, 0); assert.equal(current.occupied, 1);
  assert.equal(choices[0].id, 'full');
  assert.equal(tableChoices(tables, guests, { ...guest, seats: 3 }).find(t => t.id === 'full').available, false);
});

test('confirmed attendance and edited group sizes determine available options immediately', () => {
  const draft = { seats: 2, rsvp: 'pending', attending: 0 };
  assert.equal(tableChoices(tables, guests, draft).find(t => t.id === 'one').available, false);
  assert.equal(tableChoices(tables, guests, { ...draft, seats: 1 }).find(t => t.id === 'one').available, true);
  assert.equal(tableChoices(tables, guests, { ...draft, rsvp: 'yes', attending: 1 }).find(t => t.id === 'one').available, true);
  assert.ok(tableChoices(tables, guests, { ...draft, seats: 0 }).every(t => !t.available));
  assert.ok(tableChoices(tables, guests, { ...draft, rsvp: 'yes', attending: 3 }).every(t => !t.available));
  assert.ok(tableChoices(tables, guests, { ...draft, rsvp: 'no' }).every(t => !t.available));
});

test('native select and radio cards expose disabled choices and keep unassignment accessible and names escaped', () => {
  const choices = tableChoices(tables, guests, { seats: 2, rsvp: 'pending', attending: 0 });
  const options = tableSelectOptions(choices);
  assert.match(options, /<option value="full"[^>]*disabled/);
  assert.match(options, /<option value="one"[^>]*disabled/);
  assert.match(options, /<option value="room"[^>]*>/);
  const cards = tableCards(choices);
  assert.match(cards, /<input type="radio" name="tableId" value="full"[^>]*disabled/);
  assert.match(cards, /<input type="radio" name="tableId" value="" checked/);
  assert.match(cards, /&lt;โต๊ะว่าง&gt;/); assert.doesNotMatch(cards, /<โต๊ะว่าง>/);
  assert.ok(!/value="room"[^>]*disabled/.test(cards));
});
