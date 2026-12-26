import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../server.mjs';

const googleEnv = { GOOGLE_CLIENT_ID: 'test-google-client', GOOGLE_CLIENT_SECRET: 'test-secret', PUBLIC_BASE_URL: 'https://wedding.test' };
async function fixture(google = {}, accessOptions = {}) {
  const profile = { aud: 'test-google-client', email: 'google-user@example.com', email_verified: 'true', sub: 'google-sub-1', ...google };
  const tokenCalls = [];
  const server = createApp({ dbPath: ':memory:', scheduleNotifications: false, accessOptions: {
    env: accessOptions.env ?? googleEnv,
    fetchImpl: async (url, options) => {
      if (String(url) === 'https://oauth2.googleapis.com/token') { tokenCalls.push(Object.fromEntries(new URLSearchParams(options.body))); return Response.json({ id_token: 'fake-id-token', access_token: 'fake-access' }); }
      if (String(url).startsWith('https://oauth2.googleapis.com/tokeninfo')) return Response.json(profile);
      throw new Error('unexpected fetch ' + url);
    } } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const client = () => { const jar = new Map(); return async (path, method = 'GET', body) => {
    const response = await fetch(`${origin}/api/${path}`, { method, redirect: 'manual', headers: { Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    for (const cookie of response.headers.getSetCookie()) { const [pair] = cookie.split(';'); const at = pair.indexOf('='); jar.set(pair.slice(0, at), pair.slice(at + 1)); }
    const type = response.headers.get('content-type') || '';
    return { status: response.status, data: type.includes('application/json') ? await response.json() : await response.text(), headers: response.headers };
  }; };
  const owner = client(); await owner('start', 'POST', { bride: 'A', groom: 'B', weddingDate: '2027-02-13' });
  return { owner, client, tokenCalls, close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }) };
}
async function googleRoundTrip(c, purpose = 'login') {
  const start = await c('account/google/start', 'POST', { purpose });
  assert.equal(start.status, 200, JSON.stringify(start.data));
  const auth = new URL(start.data.url), state = auth.searchParams.get('state');
  assert.equal(auth.origin + auth.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(auth.searchParams.get('client_id'), 'test-google-client');
  assert.equal(auth.searchParams.get('redirect_uri'), 'https://wedding.test/api/account/google/callback');
  assert.equal(auth.searchParams.get('scope'), 'openid email');
  assert.equal(auth.searchParams.get('response_type'), 'code');
  const callback = await c(`account/google/callback?code=fake-code&state=${state}`);
  assert.equal(callback.status, 303, JSON.stringify(callback.data));
  const token = new URLSearchParams(new URL(callback.headers.get('location'), 'https://wedding.test').hash.slice(1)).get('google');
  assert.ok(token);
  return c('account/google/finish', 'POST', { token });
}

test('google login signs in the matching email account and marks it linked', async () => {
  const f = await fixture();
  try {
    await f.owner('account/register', 'POST', { email: 'google-user@example.com', password: 'long-password-123' });
    const fresh = f.client();
    const finish = await googleRoundTrip(fresh);
    assert.equal(finish.status, 200, JSON.stringify(finish.data));
    assert.equal(finish.data.email, 'google-user@example.com'); assert.equal(finish.data.recoveryCodes, null);
    assert.equal((await fresh('state')).status, 200);
    const profile = (await fresh('account/profile')).data;
    assert.equal(profile.email, 'google-user@example.com'); assert.equal(profile.access, 'owner');
    assert.equal(profile.googleLinked, true); assert.equal(profile.googleLogin, true);
    const other = f.client();
    assert.equal((await other('account/login', 'POST', { email: 'google-user@example.com', password: 'long-password-123' })).status, 200);
    assert.equal(f.tokenCalls.length, 1); assert.equal(f.tokenCalls[0].code, 'fake-code');
    assert.equal(f.tokenCalls[0].redirect_uri, 'https://wedding.test/api/account/google/callback');
  } finally { await f.close(); }
});

test('google link creates the plan account with recovery codes and blocks password login until recovered', async () => {
  const f = await fixture();
  try {
    const finish = await googleRoundTrip(f.owner, 'link');
    assert.equal(finish.status, 200, JSON.stringify(finish.data));
    assert.equal(finish.data.recoveryCodes.length, 5);
    const profile = (await f.owner('account/profile')).data;
    assert.equal(profile.email, 'google-user@example.com'); assert.equal(profile.access, 'owner'); assert.equal(profile.googleLinked, true);
    const fresh = f.client();
    assert.equal((await fresh('account/login', 'POST', { email: 'google-user@example.com', password: 'any-long-password' })).status, 401);
    assert.equal((await fresh('account/recover', 'POST', { email: 'google-user@example.com', code: finish.data.recoveryCodes[0], password: 'new-long-password-1' })).status, 200);
    assert.equal((await f.client()('account/login', 'POST', { email: 'google-user@example.com', password: 'new-long-password-1' })).status, 200);
  } finally { await f.close(); }
});

test('google link requires a plan session and google routes need configuration', async () => {
  const f = await fixture({}, { env: {} });
  try {
    assert.equal((await f.owner('account/google/start', 'POST', { purpose: 'link' })).status, 503);
    assert.equal((await f.owner('account/profile')).data.googleLogin, false);
    assert.equal((await f.owner('preview')).data.googleLogin, false);
  } finally { await f.close(); }
  const g = await fixture();
  try {
    assert.equal((await g.client()('account/google/start', 'POST', { purpose: 'link' })).status, 401);
    assert.equal((await g.client()('preview')).data.googleLogin, true);
  } finally { await g.close(); }
});

test('unknown google email can login only after an account exists', async () => {
  const f = await fixture({ email: 'stranger@example.com' });
  try {
    const finish = await googleRoundTrip(f.owner);
    assert.equal(finish.status, 403); assert.match(finish.data.error, /ยังไม่มีบัญชี/);
    assert.equal((await f.owner('account/profile')).data.email, null);
    assert.equal((await f.owner('state')).data.access, 'owner');
  } finally { await f.close(); }
});

test('finish needs the flow cookie from the same browser and consumes the token on mismatch', async () => {
  const f = await fixture();
  try {
    await f.owner('account/register', 'POST', { email: 'google-user@example.com', password: 'long-password-123' });
    const attacker = f.client();
    const start = await attacker('account/google/start', 'POST', { purpose: 'login' });
    const state = new URL(start.data.url).searchParams.get('state');
    const callback = await attacker(`account/google/callback?code=fake-code&state=${state}`);
    const token = new URLSearchParams(new URL(callback.headers.get('location'), 'https://wedding.test').hash.slice(1)).get('google');
    const victim = f.client();
    assert.equal((await victim('account/google/finish', 'POST', { token })).status, 403);
    assert.equal((await victim('state')).status, 401);
    assert.equal((await attacker('account/google/finish', 'POST', { token })).status, 404);
  } finally { await f.close(); }
});

test('callback rejects foreign aud, unverified email, bogus state and replayed state', async () => {
  const aud = await fixture({ aud: 'someone-else' });
  try {
    const c = aud.client(); const start = await c('account/google/start', 'POST', { purpose: 'login' });
    const state = new URL(start.data.url).searchParams.get('state');
    assert.equal((await c(`account/google/callback?code=x&state=${state}`)).status, 401);
  } finally { await aud.close(); }
  const unverified = await fixture({ email_verified: 'false' });
  try {
    const c = unverified.client(); const start = await c('account/google/start', 'POST', { purpose: 'login' });
    const state = new URL(start.data.url).searchParams.get('state');
    assert.equal((await c(`account/google/callback?code=x&state=${state}`)).status, 401);
  } finally { await unverified.close(); }
  const f = await fixture();
  try {
    const c = f.client();
    assert.equal((await c('account/google/callback?code=x&state=bogus')).status, 400);
    const start = await c('account/google/start', 'POST', { purpose: 'login' });
    const state = new URL(start.data.url).searchParams.get('state');
    assert.equal((await c(`account/google/callback?code=x&state=${state}`)).status, 303);
    assert.equal((await c(`account/google/callback?code=x&state=${state}`)).status, 400);
    assert.equal((await c('account/google/callback?error=access_denied')).status, 303);
  } finally { await f.close(); }
});

test('google login across multiple plans lists rooms and opens the chosen plan once', async () => {
  const f = await fixture();
  try {
    await f.owner('account/register', 'POST', { email: 'google-user@example.com', password: 'long-password-123' });
    const other = f.client(); await other('start', 'POST', { bride: 'C', groom: 'D', weddingDate: '2027-03-01' });
    const invite = (await other('members/invite', 'POST', { access: 'coordinator' })).data;
    await f.owner('members/join', 'POST', { token: invite.token });
    const fresh = f.client();
    const start = await fresh('account/google/start', 'POST', { purpose: 'login' });
    const state = new URL(start.data.url).searchParams.get('state');
    const callback = await fresh(`account/google/callback?code=fake-code&state=${state}`);
    const token = new URLSearchParams(new URL(callback.headers.get('location'), 'https://wedding.test').hash.slice(1)).get('google');
    const rooms = await fresh('account/google/finish', 'POST', { token });
    assert.equal(rooms.status, 200); assert.equal(rooms.data.rooms.length, 2);
    const target = rooms.data.rooms.find(r => r.name === 'C / D');
    assert.equal((await fresh('account/google/finish', 'POST', { token, room: 'missing-room' })).status, 403);
    assert.equal((await fresh('account/google/finish', 'POST', { token, room: target.id })).status, 200);
    assert.equal((await fresh('state')).data.access, 'coordinator');
    assert.equal((await fresh('account/google/finish', 'POST', { token, room: target.id })).status, 404);
  } finally { await f.close(); }
});

test('pending helper invite links stay visible and reusable to the owner only until revoked', async () => {
  const f = await fixture();
  try {
    const invite = (await f.owner('members/invite', 'POST', { access: 'guest_manager' })).data;
    const pending = (await f.owner('account/profile')).data.members.find(m => m.id === `invite:${invite.id}`);
    assert.equal(pending.token, invite.token); assert.ok(pending.expires > new Date().toISOString()); assert.equal(pending.joins, 0);
    const helper = f.client(); await helper('members/join', 'POST', { token: invite.token });
    assert.deepEqual((await helper('account/profile')).data.members, []);
    assert.equal((await helper('account/profile')).data.googleLogin, true);
    assert.equal((await f.client()('members/join', 'POST', { token: invite.token })).status, 200, 'the same helper link serves more than one person');
    const stillOpen = (await f.owner('account/profile')).data.members.find(m => m.id === `invite:${invite.id}`);
    assert.equal(stillOpen.joins, 2); assert.equal(stillOpen.token, invite.token);
    const second = (await f.owner('members/invite', 'POST', { access: 'checkin' })).data;
    const listed = (await f.owner('manage')).data.profile.members.find(m => m.id === `invite:${second.id}`);
    assert.equal(listed.token, second.token);
    assert.equal((await f.owner(`members/invite:${second.id}`, 'DELETE', {})).status, 200);
    assert.equal((await f.client()('members/join', 'POST', { token: second.token })).status, 404);
  } finally { await f.close(); }
});
