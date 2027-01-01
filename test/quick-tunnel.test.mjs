import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../server.mjs';
import { openQuickTunnel } from '../scripts/service/tunnel/quick-tunnel.mjs';

test('sharing an existing local app starts only cloudflared; stopping the tunnel leaves localhost running', async () => {
  const app = createApp({ dbPath: ':memory:', scheduleNotifications: false });
  app.listen(0, '127.0.0.1'); await once(app, 'listening');
  const origin = `http://127.0.0.1:${app.address().port}`;
  const calls = []; let tunnelStopped = false;
  try {
    const env = { PATH: '/bin', TUNNEL_NAME: 'named', CLOUDFLARE_TUNNEL_TOKEN: 'private' };
    const child = await openQuickTunnel({ origin, env, log() {}, start: (...args) => {
      calls.push(args); return { kill() { tunnelStopped = true; } };
    } });
    assert.deepEqual(calls, [['cloudflared', ['tunnel', '--no-autoupdate', '--url', origin], { PATH: '/bin' }]]);
    child.kill('SIGTERM'); assert.equal(tunnelStopped, true);
    const response = await fetch(`${origin}/api/health`);
    assert.equal(response.ok, true); assert.equal((await response.json()).service, 'everafter');
    assert.equal(app.listening, true);
  } finally { await new Promise(resolve => { app.close(resolve); app.closeAllConnections(); }); }
});

test('missing or unrelated local servers never start a tunnel or launch a replacement app', async () => {
  let starts = 0;
  for (const fetchImpl of [
    async () => { throw new Error('connection refused'); },
    async () => new Response('{}', { status: 503 }),
    async () => Response.json({ ok: true, service: 'different-app' }),
    async () => Response.json({ ok: true }),
  ]) {
    await assert.rejects(openQuickTunnel({ origin: 'http://127.0.0.1:3001', env: {}, fetchImpl, log() {}, start() { starts++; } }), /make start.*make server/);
  }
  assert.equal(starts, 0);
});

test('older wedding-planner servers are recognized without restarting localhost', async () => {
  const requested = []; const started = [];
  await openQuickTunnel({ origin: 'http://127.0.0.1:4000', env: {}, log() {}, start: (...args) => started.push(args), fetchImpl: async url => {
    requested.push(url);
    return Response.json(url.endsWith('/api/health') ? { ok: true } : { room: { weddingDate: '2027-12-01' }, topics: [{ id: 'vision' }], tasks: [] });
  } });
  assert.deepEqual(requested, ['http://127.0.0.1:4000/api/health', 'http://127.0.0.1:4000/api/preview']);
  assert.equal(started.length, 1); assert.equal(started[0][0], 'cloudflared');
});
