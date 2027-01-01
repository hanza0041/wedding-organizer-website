import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { statusTone, statusBadge, highlightedText, taskStatus, expenseStatus, checkinStatus } from '../public/js/semantic-ui.js';
import { daypackHtml } from '../lib/features/daypack.mjs';

const css = readFileSync(new URL('../public/styles/semantic.css', import.meta.url), 'utf8');
const color = name => css.match(new RegExp(`--status-${name}:(#[0-9a-f]{6})`))[1];
const luminance = hex => {
  const rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722;
};
for (const tone of ['success', 'warning', 'danger', 'info', 'accent', 'neutral']) test(`${tone} text is readable on its highlight and white backgrounds`, () => {
  const text = luminance(color(tone));
  for (const background of [color(tone + '-bg'), '#ffffff']) {
    const bg = luminance(background), ratio = (Math.max(text, bg) + .05) / (Math.min(text, bg) + .05);
    assert.ok(ratio >= 4.5, `${tone} on ${background}: ${ratio.toFixed(2)}`);
  }
});

test('feature states share consistent meanings without treating declined or disabled as errors', () => {
  for (const [domain, value, expected] of [
    ['guest', 'yes', 'success'], ['guest', 'pending', 'warning'], ['guest', 'no', 'neutral'],
    ['payment', 'paid', 'success'], ['payment', 'deposit_paid', 'warning'], ['payment', 'partial', 'warning'], ['payment', 'overdue', 'danger'],
    ['import', 'valid', 'success'], ['import', 'duplicate', 'warning'], ['import', 'invalid', 'danger'],
    ['vendor', 'booked', 'success'], ['vendor', 'declined', 'neutral'], ['vendor', 'quoted', 'info'],
    ['timeline', 'active', 'info'], ['timeline', 'done', 'success'], ['timeline', 'planned', 'warning'],
    ['followup', 'unreachable', 'warning'], ['photo', 'pending', 'warning'], ['photo', 'approved', 'success'],
    ['gift', 'thanked', 'success'], ['gift', 'pending', 'warning'], ['connection', 'disabled', 'neutral'],
    ['connection', 'connected', 'success'], ['connection', 'error', 'danger'], ['backup', 'disabled', 'neutral'],
    ['backup', 'verified', 'success'], ['backup', 'error', 'danger'], ['portal', 'acknowledged', 'success'],
    ['history', 'deleted', 'neutral'], ['history', 'restored', 'success'],
  ]) assert.equal(statusTone(domain, value), expected, `${domain}:${value}`);
  assert.equal(statusTone('__proto__', 'constructor'), 'neutral');
  assert.equal(statusTone('guest', '__proto__'), 'neutral');
  assert.equal(statusTone('unknown', 'done'), 'neutral');
});

test('completed tasks and settled payments take priority over past dates', () => {
  const today = '2026-11-21';
  assert.equal(taskStatus({ done: true, due: '2026-10-01', blockedBy: [{}] }, today), 'done');
  assert.equal(taskStatus({ due: '2026-11-20', blockedBy: [{}] }, today), 'overdue');
  assert.equal(taskStatus({ due: today, blockedBy: [{}] }, today), 'blocked');
  assert.equal(taskStatus({ due: today }, today), 'pending');
  assert.equal(expenseStatus({ paymentStatus: 'paid', due: '2026-01-01', amountCents: 100, paidCents: 100 }, today), 'paid');
  assert.equal(expenseStatus({ paymentStatus: 'partial', due: '2026-11-20', amountCents: 100, paidCents: 10 }, today), 'overdue');
  assert.equal(expenseStatus({ paymentStatus: 'partial', due: today, amountCents: 100, paidCents: 10 }, today), 'partial');
  assert.equal(checkinStatus({ rsvp: 'yes', attending: 3, checkedCount: 1 }), 'partial');
  assert.equal(checkinStatus({ rsvp: 'yes', attending: 3, checkedCount: 3 }), 'complete');
  assert.equal(checkinStatus({ rsvp: 'pending', attending: 0, checkedCount: 0 }), 'waiting');
  assert.equal(checkinStatus({ rsvp: 'no', attending: 0, checkedCount: 0 }), 'declined');
});

test('highlights keep visible text labels and escape user content instead of interpreting its words', () => {
  const html = statusBadge('guest', 'pending', '<img src=x onerror=alert(1)> ยืนยันแล้ว');
  assert.match(html, /tone-warning/); assert.match(html, /&lt;img/); assert.doesNotMatch(html, /<img/);
  assert.match(html, /aria-hidden="true"/); assert.match(html, /ยืนยันแล้ว/);
  assert.match(highlightedText('not-a-tone', '<script>'), /text-tone-neutral[^]*&lt;script&gt;/);
});

test('offline documents embed the same palette and safely render RSVP, check-in and timeline badges', () => {
  const html = daypackHtml({ room: { bride: 'A', groom: 'B', weddingDate: '2027-02-13', venue: '' }, access: 'owner', contacts: false,
    guests: [{ name: '<img src=x>', table: 'A', rsvp: 'pending', attending: 0, checkedCount: 0 }],
    timeline: [{ title: '<script>', start: '2027-02-13T08:00', end: '2027-02-13T09:00', status: 'done' }],
  });
  assert.match(html, /--status-success:#17603b/);
  assert.match(html, /data-status-domain="guest" data-status-value="pending"/);
  assert.match(html, /data-status-domain="timeline" data-status-value="done"/);
  assert.match(html, /&lt;img/); assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<img|<script>|<link|script src=/);
});
