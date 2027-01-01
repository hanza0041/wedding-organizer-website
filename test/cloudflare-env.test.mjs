import test from 'node:test';
import assert from 'node:assert/strict';
import { quickTunnelEnv, shareTunnelMode } from '../scripts/service/tunnel/cloudflare-env.mjs';

test('Quick Tunnel ignores named tunnel settings without changing the parent environment', () => {
  const env = {
    PATH: '/bin', HTTPS_PROXY: 'http://proxy:8080', TUNNEL_TRANSPORT_PROTOCOL: 'http2',
    TUNNEL_NAME: 'our-wedding', TUNNEL_HOSTNAME: 'wedding.example.com',
    TUNNEL_TOKEN: 'private-token', CLOUDFLARE_TUNNEL_TOKEN: 'private-token',
    TUNNEL_CRED_FILE: 'credentials.json', TUNNEL_ORIGIN_CERT: 'cert.pem',
    tunnel_name: 'windows-case-insensitive', CF_CONFIG: 'config.yml',
  };
  const original = { ...env };
  assert.deepEqual(quickTunnelEnv(env), {
    PATH: '/bin', HTTPS_PROXY: 'http://proxy:8080', TUNNEL_TRANSPORT_PROTOCOL: 'http2',
  });
  assert.deepEqual(env, original);
});

test('shareTunnelMode selects named tunnel when token/config and real hostname are configured', () => {
  assert.equal(shareTunnelMode({ CLOUDFLARE_TUNNEL_TOKEN: 'tok', TUNNEL_HOSTNAME: 'goosehat.com' }, false), 'named');
  assert.equal(shareTunnelMode({ TUNNEL_HOSTNAME: 'goosehat.com' }, true), 'named');
  assert.equal(shareTunnelMode({ CLOUDFLARE_TUNNEL_TOKEN: 'tok', TUNNEL_HOSTNAME: 'wedding.example.com' }, false), 'quick');
  assert.equal(shareTunnelMode({ CLOUDFLARE_TUNNEL_TOKEN: 'tok', TUNNEL_HOSTNAME: '' }, false), 'quick');
  assert.equal(shareTunnelMode({ TUNNEL_HOSTNAME: 'goosehat.com' }, false), 'quick');
});
