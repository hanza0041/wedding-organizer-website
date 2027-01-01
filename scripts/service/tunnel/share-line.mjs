import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const clean = url => String(url || '').replace(/\/+$/, '');

// One Thai message per LINE destination: base URL plus every usable path link.
export function shareMessages({ url, sharePath = '', rooms = [] }) {
  const base = clean(url);
  const path = String(sharePath || '').replace(/^\/+/, '');
  return rooms.map(room => {
    const lines = ['ever after. — เปิดลิงก์แชร์งานแต่งแล้ว', `แผนงาน: ${base}`];
    if (path) lines.push(`ผู้ช่วยเข้าแผน: ${base}/${path}`);
    if (room.eventToken) lines.push(`หน้าเชิญแขก: ${base}/#event=${room.eventToken}`);
    return { to: room.target, text: lines.join('\n') };
  });
}

export async function sendShareToLine({ url, sharePath = '', env = process.env, dbPath, fetchImpl = fetch, log = console.log } = {}) {
  const base = clean(url);
  if (!/^https:\/\/[a-z0-9.-]+(?:\/[a-z0-9/_-]+)?$/i.test(base)) { log('Tunnel ยังไม่มี URL สาธารณะ จึงไม่ส่งลิงก์ไป LINE'); return { sent: 0, targets: 0 }; }
  if (!env.LINE_CHANNEL_ACCESS_TOKEN) { log('ยังไม่ได้ตั้ง LINE_CHANNEL_ACCESS_TOKEN ใน .env จึงข้ามการส่งลิงก์ไป LINE'); return { sent: 0, targets: 0 }; }
  if (!dbPath || !existsSync(dbPath)) { log('ไม่พบฐานข้อมูลแผนงาน จึงยังไม่ส่งลิงก์ไป LINE'); return { sent: 0, targets: 0 }; }
  let rooms;
  try {
    const db = new DatabaseSync(dbPath);
    try {
      db.exec('PRAGMA busy_timeout=3000; PRAGMA query_only=ON;');
      rooms = db.prepare('SELECT room, target FROM notification_settings WHERE target IS NOT NULL').all().map(row => {
        // The invitation path only works once the couple publishes the event page, so hide it otherwise.
        const event = db.prepare('SELECT data, token FROM event_settings WHERE room=?').get(row.room);
        const published = event ? Boolean(JSON.parse(event.data).published) : false;
        return { target: row.target, eventToken: published ? event.token : '' };
      });
    } finally { db.close(); }
  } catch (err) { log(`เปิดฐานข้อมูลเพื่อส่งลิงก์ LINE ไม่สำเร็จ: ${err.message}`); return { sent: 0, targets: 0 }; }
  const messages = shareMessages({ url: base, sharePath, rooms });
  if (!messages.length) { log('ยังไม่ได้เชื่อมต่อ LINE ในแผนงานนี้ จึงยังไม่ส่งลิงก์ (ใช้ปุ่ม “เชื่อมต่อ LINE” ในหน้าการแจ้งเตือนก่อน)'); return { sent: 0, targets: 0 }; }
  let sent = 0; const failures = [];
  for (const message of messages) {
    try {
      const response = await fetchImpl('https://api.line.me/v2/bot/message/push', {
        method: 'POST', signal: AbortSignal.timeout(10000),
        headers: { 'content-type': 'application/json', authorization: `Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}` },
        body: JSON.stringify({ to: message.to, messages: [{ type: 'text', text: message.text }], notificationDisabled: false }),
      });
      if (!response.ok) throw new Error(`LINE HTTP ${response.status}`);
      sent++;
    } catch (err) { failures.push(err.message); }
  }
  log(sent ? `ส่งลิงก์แชร์ไป LINE แล้ว ${sent}/${messages.length} ปลายทาง` : `ส่งลิงก์ไป LINE ไม่สำเร็จ: ${failures.join('; ')}`);
  return { sent, targets: messages.length, failures };
}
