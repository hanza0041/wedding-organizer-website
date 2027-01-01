import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { backgroundTunnel, tunnelDetails } from '../scripts/service/tunnel/background-tunnel.mjs';

test('URL discovery handles split log chunks and waits for registration', () => {
  const output = 'Quick Tunnel: https://our-wedding.trycloudflare.com\n';
  assert.deepEqual(tunnelDetails(output, 'quick'), { url: 'https://our-wedding.trycloudflare.com', connected: false });
  assert.equal(tunnelDetails(output + 'Registered tunnel connection connIndex=0', 'quick').connected, true);
  assert.equal(tunnelDetails('Registered tunnel connection', 'named', 'wedding.example.org').url, 'https://wedding.example.org');
  assert.equal(tunnelDetails('', 'named').url, null);
});

function fixture(source) {
  const root = mkdtempSync(join(tmpdir(), 'wedding-tunnel-'));
  mkdirSync(join(root, 'scripts/service'), { recursive: true });
  writeFileSync(join(root, 'scripts/service/cli.mjs'), `
    import { existsSync, unlinkSync } from 'node:fs';
    import { join } from 'node:path';
    const request = join(process.cwd(), '.cloudflared', 'stop-' + process.pid);
    setInterval(() => {
      if (existsSync(request)) { unlinkSync(request); process.exit(0); }
    }, 20).unref();
    ${source}
  `);
  return root;
}

test('launcher returns while detached worker survives; repeat/status reuse URL; stop preserves unrelated server', async () => {
  const root = fixture(`
    console.log('https://background-test.trycloudflare.com');
    setTimeout(() => console.log('Registered tunnel connection'), 100);
    setInterval(() => {}, 1000);
  `);
  const unrelated = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });
  await once(unrelated, 'spawn');
  const options = { root, origin: 'http://127.0.0.1:3001', log() {} };
  try {
    // Use a short-lived launcher to prove that closing it does not stop the worker.
    const launcher = spawn(process.execPath, ['--input-type=module', '-e', `
      import { backgroundTunnel } from ${JSON.stringify(new URL('../scripts/service/tunnel/background-tunnel.mjs', import.meta.url).href)};
      await backgroundTunnel(${JSON.stringify({ ...options, command: 'quick' })});
    `], { stdio: 'ignore', windowsHide: true });
    const [code] = await once(launcher, 'exit');
    assert.equal(code, 0);
    const initial = JSON.parse(readFileSync(join(root, '.cloudflared/background.json'), 'utf8'));
    process.kill(initial.pid, 0);
    const again = await backgroundTunnel({ ...options, command: 'quick' });
    assert.equal(again.pid, initial.pid);
    assert.equal(again.url, 'https://background-test.trycloudflare.com');
    const lines = [];
    await backgroundTunnel({ ...options, command: 'tunnel-status', log: line => lines.push(line) });
    assert.match(lines.join(''), /URL: https:\/\/background-test.trycloudflare.com/);
    const shared = [];
    for (const command of ['quick', 'tunnel-status']) {
      await backgroundTunnel({ ...options, command, sharePath: '/#join=test-invite_123', log: line => shared.push(line) });
    }
    assert.equal(shared.length, 2);
    for (const line of shared) assert.match(line, /URL: https:\/\/background-test.trycloudflare.com\/#join=test-invite_123\n/);
    await assert.rejects(backgroundTunnel({ ...options, command: 'quick', sharePath: '//other.example' }), /SHARE_PATH/);
    await assert.rejects(backgroundTunnel({ ...options, command: 'named' }), /different tunnel/);
    await backgroundTunnel({ ...options, command: 'tunnel-stop' });
    assert.equal(existsSync(join(root, '.cloudflared/background.json')), false);
    process.kill(unrelated.pid, 0);
  } finally {
    await backgroundTunnel({ ...options, command: 'tunnel-stop' });
    unrelated.kill();
    rmSync(root, { recursive: true, force: true });
  }
});

test('startup failure and timeout remove state; an allocated URL alone is not success', async () => {
  for (const source of [
    "console.error('cloudflared not installed'); process.exit(1);",
    "console.log('https://not-ready.trycloudflare.com'); setInterval(() => {}, 1000);",
  ]) {
    const root = fixture(source);
    try {
      await assert.rejects(backgroundTunnel({ root, command: 'quick', origin: 'http://127.0.0.1:3001', timeout: 800, log() {} }), /exited before connecting|did not connect/);
      assert.equal(existsSync(join(root, '.cloudflared/background.json')), false);
      assert.equal(existsSync(join(root, '.cloudflared/background.lock')), false);
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
});

test('onConnected shares the fresh URL once and its failure never breaks the tunnel', async () => {
  const root = fixture("console.log('https://notify-test.trycloudflare.com'); setTimeout(() => console.log('Registered tunnel connection'), 100); setInterval(() => {}, 1000);");
  const events = [];
  const options = { root, origin: 'http://127.0.0.1:3001', log() {} };
  try {
    await backgroundTunnel({ ...options, command: 'quick', sharePath: '/#join=inv-abc_123', onConnected: async event => { events.push(event); throw new Error('LINE unreachable'); } });
    await backgroundTunnel({ ...options, command: 'quick', onConnected: () => { throw new Error('must not fire for an already running tunnel'); } });
    assert.deepEqual(events, [{ url: 'https://notify-test.trycloudflare.com', sharePath: '/#join=inv-abc_123' }]);
  } finally {
    await backgroundTunnel({ ...options, command: 'tunnel-stop' });
    rmSync(root, { recursive: true, force: true });
  }
});
