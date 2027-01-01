import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { adviceContext, createAdvisor } from '../lib/integrations/ai.mjs';
import { createApp } from '../server.mjs';

const env = { OLLAMA_BASE_URL: 'http://ollama.test:11434', OLLAMA_MODEL: 'local-test', OLLAMA_TIMEOUT_MS: '5000' };
const now = () => new Date('2026-11-17T01:00:00Z');
const sample = () => ({ room: { bride: 'private-name', groom: 'private-name', weddingDate: '2027-02-13', budget: 100000, venue: 'สวนของเรา', invite: 'private-invite' },
  tasks: [{ title: 'ดูสถานที่', topic: 'venue', done: false, due: '2026-11-18T10:00', order: 1, owner: 'both', location: 'เชียงใหม่', notes: '' }],
  decisions: { venue: 'งานในสวน', budget: 'กันเงินสำรอง' }, finance: { expenses: [], payments: [], audit: [{ secret: 'private-audit' }] }, notifications: { token: 'private-line-token' }, session: 'private-session' });
const tags = () => Response.json({ models: [{ name: 'local-test' }] });
const answer = () => Response.json({ message: { content: '1. ตกลงงบ\n2. นัดดูสถานที่' }, done: true });

test('AI context is bounded, filters topics and omits credentials, names, invitation and session data', () => {
  const state = sample();
  for (let i = 0; i < 100; i++) state.tasks.push({ ...state.tasks[0], title: 'ก'.repeat(200), notes: 'ข'.repeat(3000), locationAddress: 'ค'.repeat(500), order: i + 2 });
  const context = adviceContext(state, 'venue', now()); const text = JSON.stringify(context);
  assert.ok(text.length <= 6000); assert.ok(context.includedTaskCount > 0); assert.equal(context.pendingCount, 101);
  assert.deepEqual(context.decisions, { venue: 'งานในสวน' }); assert.equal(context.today, '2026-11-17');
  for (const secret of ['private-name', 'private-invite', 'private-audit', 'private-line-token', 'private-session']) assert.ok(!text.includes(secret));
  assert.equal(adviceContext(state, 'outfits', now()).tasks.length, 0);
});

test('AI context adds wedding countdown, guest and table summaries and outstanding bills without personal records', () => {
  const state = { ...sample(),
    guests: [
      { name: 'สมชาย', rsvp: 'yes', seats: 2, attending: 2, tableId: 't1' },
      { name: 'สมหญิง', rsvp: 'pending', seats: 3, attending: 0, tableId: '' },
      { name: 'สมศรี', rsvp: 'no', seats: 1, attending: 0, tableId: '' },
    ],
    tables: [{ id: 't1', name: 'โต๊ะ 1', capacity: 4 }, { id: 't2', name: 'โต๊ะ 2', capacity: 2 }],
    timeline: [{ title: 'พิธีเช้า', status: 'pending' }, { title: 'เลี้ยงเย็น', status: 'done' }],
    finance: { expenses: [{ title: 'ค่าสถานที่', amountCents: 10000000, due: '2026-12-01', paidCents: 3000000 }, { title: 'ค่าดอกไม้', amountCents: 2000000, due: '2026-11-10', paidCents: 0 }], payments: [{ amountCents: 3000000 }], contributions: [] },
  };
  const context = adviceContext(state, 'all', now());
  assert.equal(context.daysToWedding, 88);
  assert.deepEqual(context.guests, { invitations: 3, confirmedSeats: 2, pendingInvitations: 1, pendingSeats: 3, declined: 1, withoutTable: 1 });
  assert.deepEqual(context.tables, { count: 2, capacity: 6, full: 0 });
  assert.deepEqual(context.timeline, { count: 2, notDone: 1 });
  assert.equal(context.finance.remainingBaht, 90000);
  assert.deepEqual(context.finance.overdueBills, [{ title: 'ค่าดอกไม้', due: '2026-11-10', remainingBaht: 20000 }]);
  assert.deepEqual(context.finance.upcomingBills, [{ title: 'ค่าสถานที่', due: '2026-12-01', remainingBaht: 70000 }]);
  const text = JSON.stringify(context);
  for (const personal of ['สมชาย', 'สมหญิง', 'สมศรี', 'โต๊ะ 1', 'พิธีเช้า', 'เลี้ยงเย็น']) assert.ok(!text.includes(personal));
});

test('model discovery uses server configuration and reports unavailable Ollama without a crash', async () => {
  const service = createAdvisor({ env, fetchImpl: async url => { assert.equal(url, 'http://ollama.test:11434/api/tags'); return tags(); } });
  assert.deepEqual(await service.status(), { connected: true, models: ['local-test'], defaultModel: 'local-test', error: null });
  const offline = createAdvisor({ env, fetchImpl: async () => { throw new Error('connection refused'); } });
  assert.equal((await offline.status()).connected, false);
  const invalid = createAdvisor({ env: { OLLAMA_BASE_URL: 'file:///private' }, fetchImpl: async () => { assert.fail('must not request an invalid endpoint'); } });
  assert.equal((await invalid.status()).connected, false);
});

test('Ollama receives a fixed chat request with the selected installed model and scoped plan context', async () => {
  const requests = [];
  const service = createAdvisor({ env, now, fetchImpl: async (url, options) => {
    requests.push({ url, options }); return url.endsWith('/api/tags') ? tags() : answer();
  } });
  const result = await service.advice('ours', sample(), { question: 'ทำอะไรก่อน', topic: 'venue', includeContext: true, model: 'local-test', url: 'https://ignored.test', options: { num_predict: 999999 } });
  assert.equal(result.usedContext, true); assert.equal(result.includedTaskCount, 1); assert.equal(result.model, 'local-test');
  const call = requests[1]; assert.equal(call.url, 'http://ollama.test:11434/api/chat');
  const payload = JSON.parse(call.options.body); assert.equal(payload.stream, false); assert.equal(payload.options.num_predict, 1536);
  assert.ok(payload.messages.some(m => m.content.includes('เชียงใหม่')));
  assert.ok(!JSON.stringify(payload).includes('private-invite')); assert.equal(call.options.redirect, 'error');
  const without = await service.advice('ours', sample(), { question: 'ถามทั่วไป', includeContext: false });
  assert.equal(without.usedContext, false); assert.equal(without.includedTaskCount, 0);
  const last = JSON.parse(requests.at(-1).options.body);
  assert.equal(last.messages.length, 2); assert.ok(!JSON.stringify(last).includes('2027-02-13'));
});

test('validation, missing models, upstream errors and timeouts return useful errors', async () => {
  for (const data of [{ question: '' }, { question: 'ก'.repeat(2001) }, { question: 'test', topic: 'unknown' }, { question: 'test', includeContext: 'false' }, { question: 'test', model: 123 }]) {
    await assert.rejects(createAdvisor({ env }).advice('ours', sample(), data), { status: 400 });
  }
  const missing = createAdvisor({ env, fetchImpl: async () => tags() });
  await assert.rejects(missing.advice('ours', sample(), { question: 'test', model: 'not-installed' }), { status: 400 });
  for (const [response, status] of [[new Response('{}', { status: 500 }), 502], [new Response('{}', { status: 404 }), 400], [new Response('bad json'), 502], [Response.json({ message: { content: '' } }), 502]]) {
    const service = createAdvisor({ env, fetchImpl: async url => url.endsWith('/api/tags') ? tags() : response });
    await assert.rejects(service.advice('ours', sample(), { question: 'test' }), { status });
  }
  const timeout = createAdvisor({ env, fetchImpl: async () => { throw new DOMException('timeout', 'TimeoutError'); } });
  await assert.rejects(timeout.advice('ours', sample(), { question: 'test' }), { status: 504 });
});

test('concurrent requests are bounded and cancellation releases the plan lock', async () => {
  let started, release;
  const entered = new Promise(resolve => { started = resolve; });
  const service = createAdvisor({ env, fetchImpl: async (url, options) => {
    if (url.endsWith('/api/tags')) return tags();
    started(); return new Promise((resolve, reject) => { release = () => resolve(answer()); options.signal.addEventListener('abort', () => reject(new DOMException('cancelled', 'AbortError')), { once: true }); });
  } });
  const controller = new AbortController(); const first = service.advice('ours', sample(), { question: 'first' }, controller.signal);
  await entered;
  await assert.rejects(service.advice('ours', sample(), { question: 'duplicate' }), { status: 429 });
  controller.abort(); await assert.rejects(first, { status: 499 });
  const next = service.advice('ours', sample(), { question: 'next' });
  await new Promise(resolve => setImmediate(resolve)); release(); assert.ok((await next).answer);
});

test('AI HTTP routes require a session, isolate plans and never modify wedding data', async () => {
  const requests = [];
  const server = createApp({ dbPath: ':memory:', scheduleNotifications: false, notificationOptions: { env: {} }, aiOptions: { env, fetchImpl: async (url, options) => {
    if (url.endsWith('/api/tags')) return tags(); requests.push(JSON.parse(options.body)); return answer();
  } } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening'); const origin = `http://127.0.0.1:${server.address().port}`;
  const client = () => { let cookie = ''; return async (path, method = 'GET', body) => {
    const response = await fetch(`${origin}/api/${path}`, { method, headers: { Cookie: cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
    return { status: response.status, data: await response.json() };
  }; };
  try {
    const ours = client(), other = client(), stranger = client();
    assert.equal((await stranger('ai/status')).status, 401); assert.equal((await stranger('ai/advice', 'POST', { question: 'test' })).status, 401);
    for (const api of [ours, other]) await api('start', 'POST', { bride: 'A', groom: 'B', weddingDate: '2027-02-13' });
    await ours('room', 'PATCH', { venue: 'our-only-venue' }); await other('room', 'PATCH', { venue: 'other-private-venue' });
    const before = (await ours('state')).data;
    assert.equal((await ours('ai/status')).data.connected, true);
    const result = await ours('ai/advice', 'POST', { question: 'แนะนำสถานที่', topic: 'venue' }); assert.equal(result.status, 200);
    assert.ok(JSON.stringify(requests[0]).includes('our-only-venue')); assert.ok(!JSON.stringify(requests[0]).includes('other-private-venue'));
    assert.ok(JSON.stringify(requests[0]).includes('guests'));
    const followup = await ours('ai/advice', 'POST', { question: 'ต่อจากคำตอบก่อน', parentId: result.data.id });
    assert.equal(followup.status, 200);
    assert.ok(JSON.stringify(requests[1]).includes('แนะนำสถานที่')); assert.ok(JSON.stringify(requests[1]).includes('ตกลงงบ'));
    assert.equal((await ours('ai/advice', 'POST', { question: 'ถามต่อ', parentId: 'missing' })).status, 404);
    assert.deepEqual((await ours('state')).data, before);
  } finally { await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }); }
});
