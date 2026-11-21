import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../server.mjs';

async function fixture(t) {
  const app = createApp({ dbPath: ':memory:', scheduleNotifications: false, backupOptions: { adminKey: 'test-admin' } });
  app.listen(0, '127.0.0.1'); await once(app, 'listening');
  t.after(() => new Promise(resolve => { app.close(resolve); app.closeAllConnections(); }));
  const origin = `http://127.0.0.1:${app.address().port}`;
  const client = () => { let cookie = ''; return async (path, method = 'GET', data) => {
    const response = await fetch(`${origin}/api/${path}`, { method, headers: { Cookie: cookie, ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}) }, ...(data !== undefined ? { body: JSON.stringify(data) } : {}) });
    if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
    const type = response.headers.get('content-type') || '';
    return { status: response.status, headers: response.headers, data: type.includes('application/json') ? await response.json() : await response.text() };
  }; };
  const owner = client(); await owner('start', 'POST', { bride: 'มะลิ', groom: 'ต้น', weddingDate: '2027-02-13' });
  await owner('room', 'PATCH', { budget: 500000 });
  const table = (await owner('manage/tables', 'POST', { name: 'โต๊ะญาติ', capacity: 10 })).data;
  await owner('manage/guests', 'POST', { name: '<img src=x onerror=alert(1)> ครอบครัวใจดี', seats: 2, rsvp: 'yes', attending: 2, tableId: table.id, phone: '0899999999', dietary: 'แพ้อาหารทะเล', mealCounts: [{ name: 'ปลา', count: 2 }] });
  const pending = (await owner('manage/guests', 'POST', { name: 'DOC_PENDING_GUEST', seats: 1, rsvp: 'pending' })).data;
  await owner(`guest-tools/followups/${pending.id}`, 'POST', { method: 'line', outcome: 'sent', note: 'ทักไลน์แล้ว', nextDate: '' });
  await owner('manage/vendors', 'POST', { name: 'DOC_VENDOR_SENTINEL', category: 'ช่างภาพ', contact: '0811111111', priceCents: 150000, status: 'booked', package: 'รวมอัลบั้ม' });
  await owner('manage/timeline', 'POST', { title: 'DOC_TIMELINE_SENTINEL', start: '2027-02-13T08:00', end: '2027-02-13T09:00', responsible: 'พิธีกร', contact: '0822222222' });
  await owner('finance/expenses', 'POST', { title: 'DOC_FINANCE_SENTINEL', category: 'venue', vendor: 'สวนของเรา', amountCents: 123456, due: '2026-12-01' });
  await owner('manage/gifts', 'POST', { name: 'ครอบครัวใจดี', amountCents: 300000 });
  return { owner, client, async member(role) { const invite = (await owner('members/invite', 'POST', { access: role })).data; const c = client(); assert.equal((await c('members/join', 'POST', { token: invite.token })).status, 200); return c; } };
}

test('owner gets every document as themed print-ready HTML with summaries and escaped details', async t => {
  const f = await fixture(t);
  const kinds = ['guests', 'catering', 'followups', 'seating', 'gifts', 'timeline', 'vendors', 'finance', 'readiness'];
  for (const kind of kinds) {
    const doc = await f.owner(`documents/${kind}`);
    assert.equal(doc.status, 200, kind);
    assert.match(doc.headers.get('content-type'), /text\/html; charset=utf-8/);
    assert.match(doc.headers.get('content-security-policy'), /default-src 'none'/);
    assert.match(doc.data, /--status-success:#17603b/, `${kind} embeds the shared palette`);
    assert.match(doc.data, /พิมพ์ \/ บันทึกเป็น PDF/);
    assert.match(doc.data, /doc-summary/);
    assert.match(doc.data, /รุ่น [a-f0-9]{12}/);
    assert.doesNotMatch(doc.data, /<script|<link|wedding_session/, `${kind} stays standalone`);
  }
  const guests = (await f.owner('documents/guests')).data;
  assert.match(guests, /&lt;img/); assert.doesNotMatch(guests, /<img/);
  assert.match(guests, /สรุปรายชื่อแขกและการตอบรับ/);
  assert.match(guests, /0899999999/); assert.match(guests, /แพ้อาหารทะเล/); assert.match(guests, /โต๊ะญาติ/);
  assert.doesNotMatch(guests, /DOC_PENDING_GUEST[\s\S]{0,200}token/);
  const catering = (await f.owner('documents/catering')).data;
  assert.match(catering, /ปลา/); assert.match(catering, /สรุปอาหารส่งสถานที่จัดงาน/);
  const followups = (await f.owner('documents/followups')).data;
  assert.match(followups, /DOC_PENDING_GUEST/); assert.match(followups, /ส่งข้อความแล้ว/); assert.match(followups, /ถึงเวลาติดตาม/);
  const timeline = (await f.owner('documents/timeline')).data;
  assert.match(timeline, /DOC_TIMELINE_SENTINEL/); assert.match(timeline, /data-status-domain="timeline"/);
  const vendors = (await f.owner('documents/vendors')).data;
  assert.match(vendors, /DOC_VENDOR_SENTINEL/); assert.match(vendors, /จองแล้ว \(1\)/); assert.match(vendors, /1,500\.00/);
  const finance = (await f.owner('documents/finance')).data;
  assert.match(finance, /DOC_FINANCE_SENTINEL/); assert.match(finance, /1,234\.56/); assert.match(finance, /data-status-domain="payment"/);
  const seating = (await f.owner('documents/seating')).data;
  assert.match(seating, /โต๊ะญาติ/); assert.match(seating, /ที่นั่งร่าง/); assert.match(seating, /DOC_PENDING_GUEST/);
  assert.match(seating, /@page\{size:A4 landscape/);
  const gifts = (await f.owner('documents/gifts')).data;
  assert.match(gifts, /ทะเบียนซองและของขวัญ/); assert.match(gifts, /3,000\.00/); assert.match(gifts, /ยังไม่ได้ขอบคุณ/);
  const download = await f.owner('documents/finance?download=1');
  assert.match(download.headers.get('content-disposition'), /attachment; filename="wedding-finance\.html"/);
  assert.equal((await f.owner('documents/unknown')).status, 404);
  assert.equal((await f.owner('documents/__proto__')).status, 404);
});

test('documents follow the same role limits as the pages they export', async t => {
  const f = await fixture(t);
  const matrix = [
    ['coordinator', { timeline: 200, vendors: 200, guests: 403, catering: 403, followups: 403, seating: 403, gifts: 403, finance: 403, readiness: 403 }],
    ['guest_manager', { guests: 200, catering: 200, followups: 200, seating: 200, gifts: 403, timeline: 403, vendors: 403, finance: 403, readiness: 403 }],
    ['checkin', { guests: 403, catering: 403, followups: 403, seating: 403, gifts: 403, timeline: 403, vendors: 403, finance: 403, readiness: 403 }],
  ];
  for (const [role, expected] of matrix) {
    const c = await f.member(role);
    for (const [kind, status] of Object.entries(expected)) assert.equal((await c(`documents/${kind}`)).status, status, `${role} → ${kind}`);
  }
  const coordinator = await f.member('coordinator');
  const timeline = (await coordinator('documents/timeline')).data;
  assert.doesNotMatch(timeline, /DOC_FINANCE_SENTINEL|0899999999|DOC_PENDING_GUEST/);
  const manager = await f.member('guest_manager');
  const guests = (await manager('documents/guests')).data;
  assert.doesNotMatch(guests, /DOC_FINANCE_SENTINEL|DOC_VENDOR_SENTINEL/);
});
