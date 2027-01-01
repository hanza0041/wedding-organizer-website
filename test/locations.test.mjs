import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, relative } from 'node:path';
import { createApp } from '../server.mjs';
import { isGoogleMapsUrl, mapUrls, placeLabel, taskPlace, weddingPlace } from '../public/js/locations.js';
import { calendarFile, googleCalendarUrl } from '../public/js/calendar.js';
import { weeklySummary } from '../lib/integrations/notifications.mjs';

test('Google Maps opens the saved pin or safely searches a Thai address without an API key', () => {
  const place = { name: 'สวนริมแม่น้ำ & โรงแรม', address: 'เชียงใหม่ ชั้น 2', mapUrl: '' };
  const links = mapUrls(place);
  const search = new URL(links.search), directions = new URL(links.directions);
  assert.equal(search.searchParams.get('api'), '1'); assert.equal(search.searchParams.get('query'), placeLabel(place));
  assert.equal(directions.searchParams.get('destination'), placeLabel(place));
  assert.equal(directions.searchParams.get('origin'), null);
  assert.equal(mapUrls({ ...place, mapUrl: 'https://maps.app.goo.gl/example' }).search, 'https://maps.app.goo.gl/example');
  assert.deepEqual(mapUrls({ name: '', address: '', mapUrl: '' }), { search: '', directions: '' });
  const onlyPin = mapUrls({ mapUrl: 'https://maps.app.goo.gl/example' });
  assert.equal(onlyPin.directions, ''); assert.ok(onlyPin.search);
  const long = mapUrls({ name: 'ก'.repeat(200), address: 'ข'.repeat(500) });
  assert.ok(long.search.length <= 2048); assert.ok(long.directions.length <= 2048);
  assert.ok(!new URL(long.search).searchParams.get('query').includes('\uFFFD'));
  assert.deepEqual(weddingPlace({ venue: 'สถานที่เก่า' }), { name: 'สถานที่เก่า', address: '', mapUrl: '' });
  assert.deepEqual(taskPlace({}), { name: '', address: '', mapUrl: '' });
});

test('saved Google Maps links reject executable URLs, lookalike domains and unrelated Google pages', () => {
  for (const url of ['https://maps.app.goo.gl/example', 'https://goo.gl/maps/example', 'https://www.google.com/maps/search/?api=1&query=Bangkok', 'https://maps.google.com/?q=Bangkok', 'https://www.google.co.th/maps/place/test']) assert.equal(isGoogleMapsUrl(url), true, url);
  for (const url of ['javascript:alert(1)', 'http://maps.google.com/', 'https://maps.app.goo.gl.evil.com/example', 'https://www.google.com/url?q=https://evil.test', 'https://user:pass@www.google.com/maps', 'https://www.google.com:8443/maps', 'https://example.com/maps', '']) assert.equal(isGoogleMapsUrl(url), false, url);
});

test('wedding and separate appointment locations persist across restart, reject invalid links and remain room-isolated', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'everafter-locations-')); let server, origin;
  const start = async () => { server = createApp({ dbPath: join(directory, 'db.sqlite'), scheduleNotifications: false, notificationOptions: { env: {} } }); server.listen(0, '127.0.0.1'); await once(server, 'listening'); origin = `http://127.0.0.1:${server.address().port}`; };
  const stop = () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  const client = () => {
    let cookie = '';
    return async (path, method = 'GET', body) => {
      const response = await fetch(`${origin}/api/${path}`, { method, headers: { Cookie: cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
      return { status: response.status, data: await response.json() };
    };
  };
  try {
    await start(); const ours = client(), other = client();
    for (const api of [ours, other]) await api('start', 'POST', { bride: 'A', groom: 'B', weddingDate: '2027-12-01' });
    const wedding = { venue: 'โรงแรมจัดงาน', venueAddress: 'เชียงใหม่', venueMapUrl: 'https://maps.app.goo.gl/weddingPin' };
    assert.equal((await ours('room', 'PATCH', wedding)).status, 200);
    const appointment = { title: 'ลองชุด', topic: 'outfits', owner: 'both', due: '2027-11-01T10:00', location: 'ร้านชุด', locationAddress: 'สาขากรุงเทพ ชั้น 3', mapUrl: 'https://maps.app.goo.gl/taskPin' };
    const added = await ours('tasks', 'POST', appointment); assert.equal(added.status, 201);
    assert.equal((await other(`tasks/${added.data.id}`, 'PATCH', { location: 'แก้ข้อมูลคนอื่น' })).status, 404);
    assert.equal((await ours('room', 'PATCH', { venueMapUrl: 'javascript:alert(1)' })).status, 400);
    assert.equal((await ours(`tasks/${added.data.id}`, 'PATCH', { mapUrl: 'https://evil.test' })).status, 400);
    assert.equal((await ours(`tasks/${added.data.id}`, 'PATCH', { locationAddress: 'ก'.repeat(501) })).status, 400);
    await stop(); await start();
    const state = (await ours('state')).data, saved = state.tasks.find(t => t.id === added.data.id);
    assert.deepEqual(weddingPlace(state.room), { name: wedding.venue, address: wedding.venueAddress, mapUrl: wedding.venueMapUrl });
    assert.deepEqual(taskPlace(saved), { name: appointment.location, address: appointment.locationAddress, mapUrl: appointment.mapUrl });
    assert.equal((await other('state')).data.room.venue, '');
    assert.ok((await fetch(`${origin}/js/locations.js`)).headers.get('content-type').includes('javascript'));
    assert.equal((await ours(`tasks/${saved.id}`, 'PATCH', { location: '', locationAddress: '', mapUrl: '' })).status, 200);
    assert.equal((await ours('state')).data.tasks.find(t => t.id === saved.id).mapUrl, '');
  } finally {
    if (server?.listening) await stop();
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    assert.ok(relative(resolve(tmpdir()), resolve(directory)).startsWith('everafter-locations-'));
    rmSync(directory, { recursive: true, force: true });
  }
});

test('Calendar exports and the 7-day LINE summary include the event location', () => {
  const room = { bride: 'A', groom: 'B' };
  const task = { id: 'visit', title: 'ลองชุด', owner: 'both', due: '2026-11-17T10:00', location: 'ร้านชุด', locationAddress: 'เชียงใหม่', mapUrl: 'https://maps.app.goo.gl/eventPin', reminderMinutes: 30, notes: '', done: false };
  const ics = calendarFile([task], room).replace(/\r\n /g, '');
  assert.ok(ics.includes('LOCATION:ร้านชุด · เชียงใหม่'));
  assert.ok(ics.includes(task.mapUrl));
  const google = new URL(googleCalendarUrl(task, room));
  assert.equal(google.searchParams.get('location'), 'ร้านชุด · เชียงใหม่');
  assert.ok(google.searchParams.get('details').includes(task.mapUrl));
  const digest = weeklySummary(room, [task], new Date('2026-11-17T01:00:00Z'));
  assert.ok(digest.includes('สถานที่: ร้านชุด · เชียงใหม่'));
});
