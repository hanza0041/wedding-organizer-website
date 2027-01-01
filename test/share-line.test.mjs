import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sendShareToLine, shareMessages } from '../scripts/service/tunnel/share-line.mjs';

const tokenEnv = { LINE_CHANNEL_ACCESS_TOKEN: 'channel-token' };
const lines = [];

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'wedding-share-line-'));
  const dbPath = join(directory, 'wedding.sqlite');
  const db = new DatabaseSync(dbPath);
  db.exec(`CREATE TABLE rooms(id TEXT PRIMARY KEY,data TEXT);
    CREATE TABLE notification_settings(room TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 0, target TEXT UNIQUE, target_type TEXT, pair_hash TEXT, pair_expires TEXT);
    CREATE TABLE event_settings(room TEXT PRIMARY KEY, data TEXT NOT NULL, token TEXT UNIQUE NOT NULL);`);
  db.prepare('INSERT INTO rooms VALUES(?,?)').run('ours', '{}');
  db.prepare('INSERT INTO rooms VALUES(?,?)').run('second', '{}');
  return { directory, dbPath, db };
}

test('share messages list the base URL, the join path and only rooms that have those links', () => {
  const messages = shareMessages({ url: 'https://our-wedding.trycloudflare.com/', sharePath: '/#join=inv-abc_1',
    rooms: [{ target: 'Cg1', eventToken: 'eventSecret1' }, { target: 'Cg2', eventToken: '' }] });
  assert.deepEqual(messages[0], { to: 'Cg1', text: [
    'ever after. — เปิดลิงก์แชร์งานแต่งแล้ว',
    'แผนงาน: https://our-wedding.trycloudflare.com',
    'ผู้ช่วยเข้าแผน: https://our-wedding.trycloudflare.com/#join=inv-abc_1',
    'หน้าเชิญแขก: https://our-wedding.trycloudflare.com/#event=eventSecret1',
  ].join('\n') });
  assert.equal(messages[1].text, [
    'ever after. — เปิดลิงก์แชร์งานแต่งแล้ว',
    'แผนงาน: https://our-wedding.trycloudflare.com',
    'ผู้ช่วยเข้าแผน: https://our-wedding.trycloudflare.com/#join=inv-abc_1',
  ].join('\n'));
  assert.ok(!messages[1].text.includes('#event'));
});

test('sendShareToLine reads LINE targets and event pages from the database and pushes each link', async () => {
  const { directory, dbPath, db } = fixture();
  try {
    db.prepare('INSERT INTO notification_settings(room,target) VALUES(?,?)').run('ours', 'Cg1' + 'a'.repeat(29));
    db.prepare('INSERT INTO notification_settings(room,target) VALUES(?,?)').run('second', 'Cg2' + 'b'.repeat(29));
    db.prepare('INSERT INTO event_settings VALUES(?,?,?)').run('ours', JSON.stringify({ published: true }), 'eventTokenOurs');
    db.prepare('INSERT INTO event_settings VALUES(?,?,?)').run('second', JSON.stringify({ published: false }), 'eventTokenHidden');
    const calls = [];
    const result = await sendShareToLine({ url: 'https://our-wedding.trycloudflare.com', sharePath: '/#join=inv-abc', env: tokenEnv, dbPath,
      fetchImpl: async (url, request) => { calls.push({ url, auth: request.headers.authorization, body: JSON.parse(request.body) }); return new Response('{}'); }, log: line => lines.push(line) });
    assert.deepEqual(result, { sent: 2, targets: 2, failures: [] });
    assert.equal(calls.length, 2);
    assert.equal(calls[0].url, 'https://api.line.me/v2/bot/message/push');
    assert.equal(calls[0].auth, 'Bearer channel-token');
    assert.ok(calls[0].body.messages[0].text.includes('#event=eventTokenOurs'));
    assert.ok(calls[0].body.messages[0].text.includes('#join=inv-abc'));
    assert.ok(!calls.some(call => JSON.stringify(call.body).includes('eventTokenHidden')));
  } finally { db.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('share sending skips politely without a public URL, token, database or LINE pairing', async () => {
  const { directory, dbPath, db } = fixture();
  try {
    const noFetch = async () => { throw new Error('must not call LINE'); };
    assert.deepEqual(await sendShareToLine({ url: 'http://127.0.0.1:3001', env: tokenEnv, dbPath, fetchImpl: noFetch, log: line => lines.push(line) }), { sent: 0, targets: 0 });
    assert.deepEqual(await sendShareToLine({ url: 'https://our-wedding.trycloudflare.com', env: {}, dbPath, fetchImpl: noFetch, log: line => lines.push(line) }), { sent: 0, targets: 0 });
    assert.deepEqual(await sendShareToLine({ url: 'https://our-wedding.trycloudflare.com', env: tokenEnv, dbPath: join(directory, 'missing.sqlite'), fetchImpl: noFetch, log: line => lines.push(line) }), { sent: 0, targets: 0 });
    assert.deepEqual(await sendShareToLine({ url: 'https://our-wedding.trycloudflare.com', env: tokenEnv, dbPath, fetchImpl: noFetch, log: line => lines.push(line) }), { sent: 0, targets: 0 });
  } finally { db.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('LINE delivery failures are reported without throwing', async () => {
  const { directory, dbPath, db } = fixture();
  try {
    db.prepare('INSERT INTO notification_settings(room,target) VALUES(?,?)').run('ours', 'Cg3' + 'c'.repeat(29));
    const result = await sendShareToLine({ url: 'https://our-wedding.trycloudflare.com', env: tokenEnv, dbPath,
      fetchImpl: async () => new Response('boom', { status: 500 }), log: line => lines.push(line) });
    assert.equal(result.sent, 0);
    assert.equal(result.targets, 1);
    assert.deepEqual(result.failures, ['LINE HTTP 500']);
  } finally { db.close(); rmSync(directory, { recursive: true, force: true }); }
});
