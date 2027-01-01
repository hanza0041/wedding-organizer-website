import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createAdvisor } from '../lib/integrations/ai.mjs';
import { createQuestionInterpreter } from '../lib/integrations/line-questions.mjs';
import { createApp } from '../server.mjs';

const now = () => new Date('2026-11-17T01:00:00Z');
const sample = () => ({
  room: { bride: 'private-bride', groom: 'private-groom', weddingDate: '2027-02-13', budget: 150000, venue: 'สวนของเรา', invite: 'private-invite' },
  tasks: [{ title: 'ดูสถานที่', topic: 'venue', done: false, due: '2026-11-18T10:00', order: 1, owner: 'both', location: 'เชียงใหม่', notes: '' }],
  decisions: { venue: 'งานในสวน' },
  finance: { expenses: [], payments: [] },
});

const geminiModelsPayload = () => Response.json({
  models: [
    { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/gemini-2.5-pro', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
    { name: 'models/gemini-2.0-flash-image-generation', supportedGenerationMethods: ['generateContent'] },
  ],
});

const geminiAnswer = (text = '1. สรุปสถานการณ์\n2. นัดดูสถานที่ก่อน', finishReason = 'STOP') => Response.json({
  candidates: [{ finishReason, content: { parts: [{ text: 'internal thought', thought: true }, { text }] } }],
});

test('Gemini model discovery uses x-goog-api-key header, filters chat models and works even when Ollama is offline', async () => {
  const seen = [];
  const advisor = createAdvisor({
    env: { GEMINI_API_KEY: 'secret-gemini-key', OLLAMA_BASE_URL: 'http://127.0.0.1:1' },
    fetchImpl: async (url, options) => {
      seen.push({ url: String(url), headers: options.headers });
      if (String(url).includes('generativelanguage.googleapis.com/v1beta/models')) return geminiModelsPayload();
      throw new Error('ECONNREFUSED');
    },
  });

  const st = await advisor.status();
  assert.equal(st.connected, true);
  assert.deepEqual(st.models, ['gemini:gemini-2.5-flash', 'gemini:gemini-2.5-pro']);
  assert.equal(st.defaultModel, 'gemini:gemini-2.5-flash');
  assert.equal(st.error, null);

  const geminiReq = seen.find(r => r.url.includes('generativelanguage.googleapis.com'));
  assert.ok(geminiReq);
  assert.ok(!geminiReq.url.includes('secret-gemini-key'), 'API key must stay in header, never in URL');
  assert.equal(geminiReq.headers['x-goog-api-key'], 'secret-gemini-key');
});

test('Gemini and Ollama models can be listed together and explicit GEMINI_MODELS allowlist skips discovery call', async () => {
  const urls = [];
  const advisor = createAdvisor({
    env: {
      GEMINI_API_KEY: 'secret-gemini-key',
      GEMINI_MODELS: 'gemini-2.5-flash, gemini-2.5-pro, ../bad',
      GEMINI_MODEL: 'gemini-2.5-pro',
      OLLAMA_BASE_URL: 'http://ollama.test:11434',
      OLLAMA_MODEL: 'local-test',
    },
    fetchImpl: async url => {
      urls.push(String(url));
      if (String(url) === 'http://ollama.test:11434/api/tags') return Response.json({ models: [{ name: 'local-test' }] });
      assert.fail('must not call Gemini /models when GEMINI_MODELS allowlist is configured');
    },
  });

  const st = await advisor.status();
  assert.equal(st.connected, true);
  assert.deepEqual(st.models, ['gemini:gemini-2.5-flash', 'gemini:gemini-2.5-pro', 'local-test']);
  assert.equal(st.defaultModel, 'gemini:gemini-2.5-pro');
  assert.deepEqual(urls, ['http://ollama.test:11434/api/tags']);
});

test('Gemini generateContent merges consecutive user turns, omits secrets, strips thoughts and supports JSON mode', async () => {
  const requests = [];
  const advisor = createAdvisor({
    env: { GEMINI_API_KEY: 'secret-gemini-key', GEMINI_MODELS: 'gemini-2.5-flash' },
    now,
    fetchImpl: async (url, options) => {
      requests.push({ url: String(url), options, body: JSON.parse(options.body) });
      return geminiAnswer('{"tasks":[{"title":"นัดดูสถานที่","topic":"venue","owner":"both","due":"2026-12-01T10:00"}]}', 'MAX_TOKENS');
    },
  });

  const result = await advisor.advice('room-1', sample(), {
    question: 'แตกงานสถานที่',
    topic: 'venue',
    model: 'gemini:gemini-2.5-flash',
    includeContext: true,
    format: 'json',
    history: [
      { role: 'user', content: 'คำถามก่อนหน้า' },
      { role: 'assistant', content: 'คำตอบก่อนหน้า' },
    ],
  });

  assert.equal(result.model, 'gemini:gemini-2.5-flash');
  assert.equal(result.truncated, true);
  assert.ok(!result.answer.includes('internal thought'));
  assert.equal(requests.length, 1);

  const req = requests[0];
  assert.equal(req.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent');
  assert.equal(req.options.headers['x-goog-api-key'], 'secret-gemini-key');
  assert.equal(req.options.redirect, 'error');
  assert.equal(req.body.generationConfig.responseMimeType, 'application/json');
  assert.ok(req.body.systemInstruction.parts.length >= 2);
  // Consecutive user turns must be merged so roles alternate user -> model -> user
  assert.deepEqual(req.body.contents.map(c => c.role), ['user', 'model', 'user']);
  const serialized = JSON.stringify(req.body);
  assert.ok(serialized.includes('เชียงใหม่'));
  assert.ok(!serialized.includes('private-bride'));
  assert.ok(!serialized.includes('private-invite'));
});

test('Gemini rejects unknown/traversal models and maps auth, quota, timeout and abort errors safely', async () => {
  const baseEnv = { GEMINI_API_KEY: 'secret-gemini-key', GEMINI_MODELS: 'gemini-2.5-flash' };
  const advisor = createAdvisor({ env: baseEnv, fetchImpl: async () => geminiAnswer() });
  await assert.rejects(advisor.advice('r1', sample(), { question: 'test', model: 'gemini:../evil' }), { status: 400 });
  await assert.rejects(advisor.advice('r1', sample(), { question: 'test', model: 'gemini:not-allowed' }), { status: 400 });

  for (const [response, expected] of [
    [new Response('{}', { status: 401 }), 502],
    [new Response('{}', { status: 403 }), 502],
    [new Response('{}', { status: 404 }), 400],
    [new Response('{}', { status: 429 }), 429],
    [new Response('{}', { status: 500 }), 502],
    [new Response('not-json'), 502],
    [Response.json({ candidates: [] }), 502],
  ]) {
    const svc = createAdvisor({ env: baseEnv, fetchImpl: async () => response });
    await assert.rejects(svc.advice('r1', sample(), { question: 'test', model: 'gemini:gemini-2.5-flash' }), { status: expected });
  }

  const timedOut = createAdvisor({ env: baseEnv, fetchImpl: async () => { throw new DOMException('timeout', 'TimeoutError'); } });
  await assert.rejects(timedOut.advice('r1', sample(), { question: 'test', model: 'gemini:gemini-2.5-flash' }), { status: 504 });

  const controller = new AbortController();
  controller.abort();
  await assert.rejects(advisor.advice('r1', sample(), { question: 'test', model: 'gemini:gemini-2.5-flash' }, controller.signal), { status: 499 });
});

test('HTTP AI routes (status, advice, proposals, quotations) work end-to-end with Gemini models', async () => {
  const app = createApp({
    dbPath: ':memory:',
    scheduleNotifications: false,
    notificationOptions: { env: {} },
    calendarOptions: { env: {} },
    aiOptions: {
      env: { GEMINI_API_KEY: 'secret-gemini-key', GEMINI_MODELS: 'gemini-2.5-flash', OLLAMA_BASE_URL: 'http://127.0.0.1:1' },
      fetchImpl: async (url, options) => {
        if (String(url).includes(':generateContent')) {
          const body = JSON.parse(options.body);
          if (body.generationConfig?.responseMimeType === 'application/json') {
            return geminiAnswer('{"tasks":[{"title":"ยืนยันเมนูอาหาร","topic":"guests","owner":"both","due":"2027-01-20T10:00"}]}');
          }
          return geminiAnswer('คำแนะนำจาก Gemini');
        }
        throw new Error('offline');
      },
    },
  });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  const origin = `http://127.0.0.1:${app.address().port}`;
  let cookie = '';
  const req = async (path, method = 'GET', body) => {
    const res = await fetch(`${origin}/api/${path}`, {
      method,
      headers: { Cookie: cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    return { status: res.status, data: await res.json() };
  };

  try {
    await req('start', 'POST', { bride: 'มะลิ', groom: 'ต้น', weddingDate: '2027-02-13' });
    const status = await req('ai/status');
    assert.equal(status.status, 200);
    assert.equal(status.data.connected, true);
    assert.deepEqual(status.data.models, ['gemini:gemini-2.5-flash']);

    const adv = await req('ai/advice', 'POST', { question: 'ควรเริ่มอะไรก่อน', model: 'gemini:gemini-2.5-flash' });
    assert.equal(adv.status, 200);
    assert.equal(adv.data.model, 'gemini:gemini-2.5-flash');
    assert.equal(adv.data.answer, 'คำแนะนำจาก Gemini');

    const prop = await req('ai/proposals', 'POST', { question: 'ช่วยแตกงานแขก' });
    assert.equal(prop.status, 201);
    assert.equal(prop.data.tasks[0].title, 'ยืนยันเมนูอาหาร');

    const applied = await req('ai/proposals/apply', 'POST', { id: prop.data.id, selected: [0] });
    assert.equal(applied.status, 201);
    assert.equal(applied.data.ids.length, 1);

    const quote = await req('ai/quotations', 'POST', { text: 'แพ็กเกจสถานที่ 120,000 บาท มัดจำ 30%', model: 'gemini:gemini-2.5-flash' });
    assert.equal(quote.status, 200);
    assert.equal(quote.data.model, 'gemini:gemini-2.5-flash');

    const hist = await req('ai/history');
    assert.equal(hist.status, 200);
    assert.ok(hist.data.items.every(h => h.model === 'gemini:gemini-2.5-flash'));
  } finally {
    await new Promise(resolve => { app.close(resolve); app.closeAllConnections(); });
  }
});

test('LINE question interpreter falls back to Gemini when Ollama is unavailable', async () => {
  const interpreter = createQuestionInterpreter({
    env: { GEMINI_API_KEY: 'secret-gemini-key', GEMINI_MODEL: 'gemini-2.5-flash', OLLAMA_BASE_URL: 'http://127.0.0.1:1' },
    fetchImpl: async url => {
      if (String(url).includes('generativelanguage.googleapis.com')) {
        return geminiAnswer('{"intent":"tasks","range":"tomorrow","status":"pending","query":""}');
      }
      throw new Error('ECONNREFUSED');
    },
  });
  const command = await interpreter('พรุ่งนี้ต้องจัดการอะไรบ้างนะ');
  assert.deepEqual(command, { intent: 'tasks', range: 'tomorrow', status: 'pending', query: '', page: 0 });
});
