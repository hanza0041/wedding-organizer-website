import { createHash } from 'node:crypto';
import { parseQuestion, answerQuestion, questionHelp, createQuestionInterpreter, validCommand } from './line-questions.mjs';
const hash = value => createHash('sha256').update(value).digest('hex');
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const sourceId = source => { const id = source?.type === 'group' ? source.groupId : source?.type === 'room' ? source.roomId : source?.type === 'user' ? source.userId : ''; return typeof id === 'string' && /^[UCR][a-f\d]{32}$/i.test(id) ? id : ''; };

export function createLineChat(db, getData, { env = process.env, fetchImpl = fetch, now = () => new Date(), interpreter = createQuestionInterpreter(), onLeave = () => {} } = {}) {
  db.exec(`CREATE TABLE IF NOT EXISTS line_chat_settings(room TEXT PRIMARY KEY,target TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 0,finance INTEGER NOT NULL DEFAULT 0,ai INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS line_chat_events(id TEXT PRIMARY KEY,room TEXT NOT NULL,target TEXT NOT NULL,created TEXT NOT NULL,status TEXT NOT NULL,error TEXT);
    CREATE INDEX IF NOT EXISTS line_chat_recent ON line_chat_events(room,created);
    CREATE TABLE IF NOT EXISTS line_chat_context(room TEXT NOT NULL,target TEXT NOT NULL,sender TEXT NOT NULL,data TEXT NOT NULL,expires TEXT NOT NULL,PRIMARY KEY(room,target,sender));`);
  const get = (sql, ...args) => db.prepare(sql).get(...args), run = (sql, ...args) => db.prepare(sql).run(...args);
  const controller = new AbortController(), chains = new Map(); let closed = false, pending = 0;
  function status(room) {
    const connection = get('SELECT target FROM notification_settings WHERE room=?', room), s = get('SELECT * FROM line_chat_settings WHERE room=?', room);
    const current = Boolean(connection?.target && s?.target === connection.target), last = get('SELECT created,status,error FROM line_chat_events WHERE room=? ORDER BY rowid DESC LIMIT 1', room);
    return { enabled: current && Boolean(s.enabled), financeEnabled: current && Boolean(s.finance), aiEnabled: current && Boolean(s.ai), lastReply: last?.status === 'sent' ? last.created : null, lastError: last?.error || null };
  }
  function configure(room, b) {
    if (!b || !['enabled', 'financeEnabled', 'aiEnabled'].every(key => typeof b[key] === 'boolean')) fail(400, 'เลือกเปิด/ปิดถามตอบ การเงิน และการช่วยตีความให้ครบ');
    const connection = get('SELECT target FROM notification_settings WHERE room=?', room);
    if (!connection?.target || !env.LINE_CHANNEL_ACCESS_TOKEN || !env.LINE_CHANNEL_SECRET) fail(400, 'เชื่อมต่อกลุ่ม LINE ให้เสร็จก่อนเปิดถามตอบ');
    run('INSERT INTO line_chat_settings VALUES(?,?,?,?,?) ON CONFLICT(room) DO UPDATE SET target=excluded.target,enabled=excluded.enabled,finance=excluded.finance,ai=excluded.ai', room, connection.target, Number(b.enabled), Number(b.financeEnabled), Number(b.aiEnabled));
    run('DELETE FROM line_chat_context WHERE room=?', room); return status(room);
  }
  function disconnect(room) { run('DELETE FROM line_chat_settings WHERE room=?', room); run('DELETE FROM line_chat_context WHERE room=?', room); }
  function current(room, target) { return get('SELECT c.* FROM line_chat_settings c JOIN notification_settings n ON n.room=c.room AND n.target=c.target WHERE c.room=? AND c.target=? AND c.enabled=1', room, target); }
  async function processEvent(event, room, target, sender) {
    if (closed || !current(room, target) || typeof event.timestamp === 'number' && +now() - event.timestamp > 55000) return;
    const context = get('SELECT data FROM line_chat_context WHERE room=? AND target=? AND sender=? AND expires>?', room, target, sender, now().toISOString());
    const parsed = parseQuestion(event.message.text, context ? JSON.parse(context.data) : null);
    if (!parsed.commands.length && !parsed.addressed) return;
    const key = hash(target + ':' + (event.webhookEventId || event.message.id || event.replyToken));
    if (get('SELECT id FROM line_chat_events WHERE id=?', key)) return;
    const recent = get('SELECT COUNT(*) AS n FROM line_chat_events WHERE room=? AND target=? AND created>?', room, target, new Date(+now() - 60000).toISOString()).n;
    if (recent >= 15) return;
    run('DELETE FROM line_chat_events WHERE created<?', new Date(+now() - 7 * 86400000).toISOString());
    run('DELETE FROM line_chat_context WHERE expires<?', now().toISOString());
    run("INSERT INTO line_chat_events VALUES(?,?,?,?,'processing',NULL)", key, room, target, now().toISOString());
    try {
      let settings = current(room, target); if (!settings || closed) return;
      let commands = parsed.commands;
      if (!commands.length && settings.ai) {
        let interpreted; try { interpreted = validCommand(await interpreter(parsed.text, controller.signal)); } catch { /* Local parsing and help remain available if Ollama is down. */ }
        if (closed) return;
        if (interpreted) commands = [interpreted];
      }
      settings = current(room, target); if (!settings || closed) return;
      const data = getData(room, Boolean(settings.finance)), options = { now: now(), financeEnabled: Boolean(settings.finance) };
      const answer = commands.length ? commands.map(command => answerQuestion(data, command, options)).join('\n\n') : 'ยังไม่แน่ใจว่าต้องการถามเรื่องไหน ลองระบุงาน แขก การเงิน หรือชื่อรายการ\n\n' + questionHelp;
      const footer = `\n\nข้อมูลล่าสุด ${now().toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' })} น. (เวลาไทย)`;
      // Reply tokens are used in memory only; no question text, answer or token is stored in the event ledger.
      const response = await fetchImpl('https://api.line.me/v2/bot/message/reply', { method: 'POST', redirect: 'error', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]), headers: { Authorization: `Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ replyToken: event.replyToken, messages: [{ type: 'text', text: answer.slice(0, 4400) + footer, quickReply: { items: ['บอท ช่วยเหลือ', 'บอท วันนี้ต้องทำอะไร', 'บอท แขกรอตอบมีใครบ้าง', 'บอท เหลือจ่ายเท่าไร', 'ดูต่อ'].map(text => ({ type: 'action', action: { type: 'message', label: text.slice(0, 20), text } })) } }] }) });
      if (closed) return;
      if (!response.ok) { run("UPDATE line_chat_events SET status='failed',error=? WHERE id=?", `ตอบ LINE ไม่สำเร็จ (${response.status}) กรุณาถามใหม่`, key); return; }
      run("UPDATE line_chat_events SET status='sent' WHERE id=?", key);
      if (commands.length === 1 && commands[0].intent !== 'help' && (commands[0].intent !== 'finance' || settings.finance) && current(room, target)) run('INSERT INTO line_chat_context VALUES(?,?,?,?,?) ON CONFLICT(room,target,sender) DO UPDATE SET data=excluded.data,expires=excluded.expires', room, target, sender, JSON.stringify(commands[0]), new Date(+now() + 10 * 60000).toISOString());
    } catch { if (!closed) run("UPDATE line_chat_events SET status='failed',error='ตอบ LINE ไม่สำเร็จ กรุณาถามใหม่' WHERE id=?", key); }
  }
  async function receive(events) {
    if (closed || !Array.isArray(events)) return;
    const jobs = [];
    for (const event of events) {
      if (event?.type === 'leave') { const target = sourceId(event.source), connection = target && get('SELECT room FROM notification_settings WHERE target=?', target); if (connection) { disconnect(connection.room); onLeave(connection.room); } continue; }
      if (event?.type === 'unsend') { const target = sourceId(event.source); if (target) run('DELETE FROM line_chat_context WHERE target=?', target); continue; }
      if (pending >= 24 || event?.type !== 'message' || event.mode === 'standby' || event.message?.type !== 'text' || typeof event.message.text !== 'string' || event.message.text.length > 1000 || /^(?:เชื่อมต่อ|connect)\s/i.test(event.message.text.trim()) || typeof event.replyToken !== 'string' || !event.replyToken || event.replyToken.length > 256) continue;
      if (typeof event.timestamp === 'number' && (+now() - event.timestamp > 60000 || event.timestamp > +now() + 60000)) continue;
      const target = sourceId(event.source); if (!target) continue;
      const connection = get('SELECT room FROM notification_settings WHERE target=?', target); if (!connection || !current(connection.room, target)) continue;
      const sender = hash(event.source.userId || event.replyToken), chainKey = `${target}:${sender}`; pending++;
      const job = (chains.get(chainKey) || Promise.resolve()).then(() => processEvent(event, connection.room, target, sender)).catch(() => {}).finally(() => { pending--; if (chains.get(chainKey) === job) chains.delete(chainKey); });
      chains.set(chainKey, job); jobs.push(job);
    }
    await Promise.all(jobs);
  }
  return { status, configure, disconnect, receive, stop() { closed = true; controller.abort(); } };
}
