import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { once } from 'node:events';
import { createApp } from '../server.mjs';

async function appFixture() {
  const app = createApp({ dbPath: ':memory:', scheduleNotifications: false, notificationOptions: { env: {} } });
  app.listen(0, '127.0.0.1'); await once(app, 'listening');
  const origin = `http://127.0.0.1:${app.address().port}`; let cookie = '';
  const api = async (path, method = 'GET', body) => {
    const response = await fetch(`${origin}/api/${path}`, { method, headers: { Cookie: cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
    return { status: response.status, body: await response.json() };
  };
  return { origin, api, close: () => new Promise(resolve => { app.close(resolve); app.closeAllConnections(); }) };
}

test('Thai JSON text survives HTTP chunks split inside a UTF-8 code point', async () => {
  const app = await appFixture();
  try {
    const bride = 'มะลิ'; const body = Buffer.from(JSON.stringify({ bride, groom: 'ต้น', weddingDate: '2027-12-01' }));
    const split = body.indexOf(Buffer.from(bride)) + 1;
    const result = await new Promise((resolve, reject) => {
      const req = request(`${app.origin}/api/start`, { method: 'POST', headers: { 'Content-Type': 'application/json' } }, res => {
        res.resume(); res.on('end', () => resolve({ status: res.statusCode, cookie: res.headers['set-cookie'][0].split(';')[0] }));
      });
      req.on('error', reject); req.write(body.subarray(0, split)); setTimeout(() => req.end(body.subarray(split)), 20);
    });
    assert.equal(result.status, 201);
    const state = await (await fetch(`${app.origin}/api/state`, { headers: { Cookie: result.cookie } })).json();
    assert.equal(state.room.bride, bride); assert.equal(state.room.groom, 'ต้น');
  } finally { await app.close(); }
});

test('new tasks append after the highest task order, even after deleting and reordering work', async () => {
  const app = await appFixture();
  try {
    await app.api('start', 'POST', { bride: 'A', groom: 'B', weddingDate: '2027-12-01' });
    const initial = (await app.api('state')).body;
    await app.api(`tasks/${initial.tasks[0].id}`, 'PATCH', { order: 100 });
    await app.api(`tasks/${initial.tasks[1].id}`, 'DELETE', {});
    const created = await app.api('tasks', 'POST', { title: 'งานใหม่', due: '2027-11-01T09:00', topic: 'vision', owner: 'both' });
    assert.equal(created.status, 201);
    const next = (await app.api('state')).body.tasks.find(t => t.id === created.body.id);
    assert.equal(next.order, 101);
  } finally { await app.close(); }
});

test('oversized JSON is rejected with HTTP 413 and the server remains available', async () => {
  const app = await appFixture();
  try {
    const response = await app.api('start', 'POST', { bride: 'ก'.repeat(8000), groom: 'B', weddingDate: '2027-12-01' });
    assert.equal(response.status, 413);
    assert.equal((await app.api('health')).status, 200);
  } finally { await app.close(); }
});
