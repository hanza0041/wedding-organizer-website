import { randomUUID } from 'node:crypto';
import { fail, text, integer, dateOnly, checkedCount } from '../core/records.mjs';
import { createDbHelpers } from '../core/db.mjs';
import { parseCsv, defaultMapping, guestColumns, columnLabels, csvFile } from './guest-csv.mjs';
import { parseMealCounts, mealCountsText, guestTokenFromCode } from '../../public/js/guest-utils.js';

export function createGuestOps(db, records) {
  db.exec(`CREATE TABLE IF NOT EXISTS guest_imports(id TEXT PRIMARY KEY,room TEXT NOT NULL REFERENCES rooms(id),actor TEXT NOT NULL,source TEXT NOT NULL,preview TEXT NOT NULL,expires TEXT NOT NULL,result TEXT);
    CREATE TABLE IF NOT EXISTS guest_followups(id TEXT PRIMARY KEY,room TEXT NOT NULL REFERENCES rooms(id),guest TEXT NOT NULL REFERENCES extra_records(id) ON DELETE CASCADE,actor TEXT NOT NULL,method TEXT NOT NULL,outcome TEXT NOT NULL,note TEXT NOT NULL,nextDate TEXT NOT NULL,created TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS followups_room_guest ON guest_followups(room,guest,created);
    CREATE TABLE IF NOT EXISTS guest_checkins(id TEXT PRIMARY KEY,room TEXT NOT NULL REFERENCES rooms(id),guest TEXT NOT NULL,actor TEXT NOT NULL,count INTEGER NOT NULL,result TEXT NOT NULL,created TEXT NOT NULL);`);
  const { get, all, run } = createDbHelpers(db);
  const actor = s => s.account || s.token;
  const day = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
  const normalize = s => String(s || '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
  function duplicate(a, b) { const phoneA = String(a.phone || '').replace(/\D/g, ''), phoneB = String(b.phone || '').replace(/\D/g, ''); return normalize(a.name) === normalize(b.name) || phoneA.length >= 7 && phoneA === phoneB || a.email && b.email && normalize(a.email) === normalize(b.email); }
  function importPreview(s, b) {
    const parsed = parseCsv(b.csv), mapping = b.mapping ?? defaultMapping(parsed.headers);
    if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping)) fail(400, 'การจับคู่คอลัมน์ไม่ถูกต้อง');
    for (const key of guestColumns) if (mapping[key] !== undefined) integer(mapping[key], -1, parsed.headers.length - 1, 'คอลัมน์');
    const existing = records.list(s.room, 'guests'), tables = records.list(s.room, 'tables'), seen = [];
    const rows = parsed.rows.map((row, i) => {
      try {
        const field = key => mapping[key] >= 0 ? row[mapping[key]].trim() : '';
        const side = ({ 'เจ้าสาว': 'bride', 'เจ้าบ่าว': 'groom', 'ทั้งสองฝ่าย': 'both' })[field('side')] || field('side') || 'both';
        const rsvp = ({ 'มา': 'yes', 'ร่วมงาน': 'yes', 'ไม่มา': 'no', 'ไม่ร่วมงาน': 'no', 'รอตอบ': 'pending', 'ยังไม่ยืนยัน': 'pending' })[field('rsvp')] || field('rsvp') || 'pending';
        const table = field('table'), matches = table ? tables.filter(t => normalize(t.name) === normalize(table) || t.id === table) : [];
        if (table && matches.length !== 1) fail(400, 'ไม่พบโต๊ะหรือชื่อโต๊ะซ้ำ กรุณาจัดโต๊ะในระบบก่อน');
        const input = { name: field('name'), side, rsvp, seats: field('seats') ? Number(field('seats')) : 1, meal: field('meal'), mealCounts: parseMealCounts(field('mealCounts')), dietary: field('dietary'), phone: field('phone').replace(/^'(?=\+)/, ''), email: field('email'), notes: field('notes'), tableId: matches[0]?.id || '' };
        if (field('attending')) input.attending = Number(field('attending'));
        const data = records.validate(s.room, 'guests', input);
        const duplicates = [...existing, ...seen].filter(g => duplicate(g, data)).map(g => g.name);
        seen.push(data);
        return { index: i, row: i + 2, status: duplicates.length ? 'duplicate' : 'valid', duplicates, data };
      } catch (e) { if (!e.status && !e.message.includes('เมนู')) throw e; return { index: i, row: i + 2, status: 'invalid', error: e.message, name: String(row[mapping.name] || '').slice(0, 120) }; }
    });
    run('DELETE FROM guest_imports WHERE expires<?', new Date().toISOString());
    const id = randomUUID(); run('INSERT INTO guest_imports VALUES(?,?,?,?,?,?,NULL)', id, s.room, actor(s), b.csv, JSON.stringify(rows), new Date(Date.now() + 3600000).toISOString());
    return { id, headers: parsed.headers, mapping, fields: guestColumns.map(key => ({ key, label: columnLabels[key] })), rows };
  }
  function importApply(s, b) {
    const preview = get('SELECT * FROM guest_imports WHERE id=? AND room=? AND actor=? AND expires>?', text(b.id, 'รหัสนำเข้า', 100, false), s.room, actor(s), new Date().toISOString());
    if (!preview) fail(404, 'ตัวอย่างนำเข้าหมดอายุ กรุณาเลือกไฟล์ใหม่');
    const rows = JSON.parse(preview.preview);
    if (!Array.isArray(b.selected) || !b.selected.length || b.selected.length > 1000) fail(400, 'เลือกแถวที่ต้องการนำเข้า');
    const selected = [...new Set(b.selected)].map(i => { integer(i, 0, rows.length - 1, 'แถว'); const row = rows[i]; if (row.status === 'invalid') fail(400, 'มีแถวไม่ถูกต้อง กรุณาแก้ CSV ก่อน'); return row; });
    const selection = selected.map(r => r.index).sort((a, b) => a - b);
    if (preview.result) { const stored = JSON.parse(preview.result); if (!Array.isArray(stored) && JSON.stringify(stored.selected) !== JSON.stringify(selection)) fail(409, 'ตัวอย่างนี้นำเข้าแล้ว หากเลือกแถวอื่นให้สร้างตัวอย่างใหม่'); return { ids: Array.isArray(stored) ? stored : stored.ids, repeated: true }; }
    return records.atomic(() => {
      const ids = [];
      for (const row of selected) {
        if (row.status !== 'duplicate' && records.list(s.room, 'guests').some(g => duplicate(g, row.data))) fail(409, 'มีรายชื่อซ้ำเพิ่มหลังแสดงตัวอย่าง กรุณาสร้างตัวอย่างใหม่');
        ids.push(records.save(s.room, 'guests', row.data, '', s).id);
      }
      run('UPDATE guest_imports SET result=? WHERE id=?', JSON.stringify({ ids, selected: selection }), preview.id);
      return { ids, repeated: false };
    });
  }
  function filtered(room, query = {}) {
    const search = normalize(query.search || ''), status = query.rsvp || 'all', side = query.side || 'all';
    if (!['all', 'pending', 'yes', 'no'].includes(status) || !['all', 'bride', 'groom', 'both'].includes(side)) fail(400, 'ตัวกรองแขกไม่ถูกต้อง');
    return records.list(room, 'guests').filter(g => (status === 'all' || g.rsvp === status) && (side === 'all' || g.side === side) && (!search || normalize(`${g.name} ${g.phone} ${g.email}`).includes(search)));
  }
  function guestsCsv(room, query) {
    const tableMap = new Map(records.list(room, 'tables').map(t => [t.id, t.name]));
    return csvFile([guestColumns, ...filtered(room, query).map(g => guestColumns.map(key => key === 'table' ? tableMap.get(g.tableId) || '' : key === 'mealCounts' ? mealCountsText(g.mealCounts) : g[key]))]);
  }
  function links(room, id, origin) {
    const g = records.find(room, 'guests', id), settings = records.settings(room);
    if (!settings.published) fail(400, 'เปิดหน้าเชิญแขกก่อนสร้างลิงก์ตอบรับ');
    const rsvpUrl = `${origin}/#guest=${g.token}`;
    let cardUrl = null;
    if (settings.cardUrl) { const url = new URL(settings.cardUrl); url.searchParams.set('rsvp', rsvpUrl); cardUrl = url.href; }
    return { name: g.name, rsvpUrl, cardUrl };
  }
  function catering(room) {
    const tableMap = new Map(records.list(room, 'tables').map(t => [t.id, t.name]));
    const rows = filtered(room, { rsvp: 'yes' }).map(g => {
      const meals = g.mealCounts?.length ? g.mealCounts : g.attending === 1 && g.meal ? [{ name: g.meal, count: 1 }] : [];
      return { id: g.id, name: g.name, attending: g.attending, table: tableMap.get(g.tableId) || 'ยังไม่จัดโต๊ะ', meals, unallocated: g.attending - meals.reduce((n, m) => n + m.count, 0), dietary: g.dietary, legacyMeal: g.meal };
    });
    const totals = new Map(); for (const row of rows) for (const m of row.meals) totals.set(m.name, (totals.get(m.name) || 0) + m.count);
    return { generatedAt: new Date().toISOString(), attending: rows.reduce((n, r) => n + r.attending, 0), unallocated: rows.reduce((n, r) => n + r.unallocated, 0), meals: [...totals].map(([name, count]) => ({ name, count })), rows };
  }
  function cateringCsv(room) {
    const data = catering(room);
    return csvFile([['รายงานอาหาร ณ', data.generatedAt], ['ชื่อแขก', 'โต๊ะ', 'จำนวนที่มา', 'จำนวนต่อเมนู', 'ยังไม่ระบุเมนู', 'ข้อจำกัดอาหารของกลุ่ม', 'ข้อความเมนูเดิม'], ...data.rows.map(r => [r.name, r.table, r.attending, mealCountsText(r.meals), r.unallocated, r.dietary, r.legacyMeal])]);
  }
  function followups(room) {
    const historyByGuest = new Map();
    for (const row of all('SELECT guest,id,method,outcome,note,nextDate,created FROM guest_followups WHERE room=? ORDER BY created DESC,rowid DESC', room)) {
      let entries = historyByGuest.get(row.guest);
      if (!entries) { entries = []; historyByGuest.set(row.guest, entries); }
      if (entries.length < 20) {
        const { guest, ...entry } = row;
        entries.push(entry);
      }
    }
    const rows = records.list(room, 'guests').filter(g => g.rsvp === 'pending').map(g => {
      const history = historyByGuest.get(g.id) || [];
      return { guest: g, history, due: !history[0]?.nextDate || history[0].nextDate <= day() };
    });
    return { rows, today: day(), due: rows.filter(r => r.due).length, settings: records.settings(room) };
  }
  function followup(s, id, b) {
    records.find(s.room, 'guests', id);
    if (!['line', 'phone', 'email', 'other'].includes(b.method) || !['sent', 'called', 'waiting', 'unreachable'].includes(b.outcome)) fail(400, 'เลือกช่องทางและผลการติดต่อ');
    run('INSERT INTO guest_followups VALUES(?,?,?,?,?,?,?,?,?)', randomUUID(), s.room, id, actor(s), b.method, b.outcome, text(b.note ?? '', 'บันทึกการติดต่อ', 1000), dateOnly(b.nextDate ?? '', 'วันที่ติดตามครั้งถัดไป'), new Date().toISOString());
    return { ok: true };
  }
  function message(room, id, origin) {
    const g = records.find(room, 'guests', id), s = records.settings(room), link = links(room, id, origin), r = JSON.parse(get('SELECT data FROM rooms WHERE id=?', room).data);
    const closed = s.rsvpDeadline && day() > s.rsvpDeadline;
    return { text: `สวัสดีคุณ${g.name} ขอรบกวนยืนยันการร่วมงานแต่งของ ${r.bride} และ ${r.groom} วันที่ ${r.weddingDate}${s.rsvpDeadline ? `\nกำหนดตอบรับ ${s.rsvpDeadline}` : ''}\n${closed ? 'เลยกำหนดตอบรับแล้ว รบกวนติดต่อคู่บ่าวสาวเพื่อยืนยันหรือแก้ข้อมูล' : 'ตอบรับได้ที่ลิงก์ส่วนตัวนี้'}\n${link.cardUrl || link.rsvpUrl}\nขอบคุณมากค่ะ/ครับ` };
  }
  function receptionGuest(room, g, tableMap) {
    const tableName = tableMap ? (tableMap.get(g.tableId) || '') : (records.list(room, 'tables').find(t => t.id === g.tableId)?.name || '');
    return { id: g.id, name: g.name, rsvp: g.rsvp, seats: g.seats, attending: g.attending, checkedCount: checkedCount(g), checkedInAt: g.checkedInAt || null, version: g.version, table: tableName };
  }
  function reception(room, query = {}) {
    const list = records.list(room, 'guests'), total = list.filter(g => g.rsvp === 'yes').reduce((n, g) => n + g.attending, 0), arrived = list.reduce((n, g) => n + checkedCount(g), 0);
    const search = normalize(query.search || ''), status = query.status || 'all';
    if (!['all', 'waiting', 'partial', 'complete'].includes(status)) fail(400, 'ตัวกรองเช็กอินไม่ถูกต้อง');
    const tableMap = new Map(records.list(room, 'tables').map(t => [t.id, t.name]));
    const guests = list.filter(g => (!search || normalize(g.name).includes(search)) && (status === 'all' || g.rsvp === 'yes' && (status === 'waiting' ? !checkedCount(g) : status === 'partial' ? checkedCount(g) > 0 && checkedCount(g) < g.attending : checkedCount(g) === g.attending))).map(g => receptionGuest(room, g, tableMap));
    return { total, arrived, remaining: total - arrived, guests };
  }
  function scan(room, code) {
    const token = guestTokenFromCode(code); if (!token) fail(400, 'QR นี้ไม่ใช่ลิงก์ตอบรับของแขก');
    const row = get("SELECT id FROM extra_records WHERE room=? AND kind='guests' AND token=?", room, token); if (!row) fail(404, 'ไม่พบแขกในแผนนี้');
    return receptionGuest(room, records.find(room, 'guests', row.id));
  }
  function arrive(s, id, b) {
    if (typeof b.requestId !== 'string' || !/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(b.requestId)) fail(400, 'รหัสการเช็กอินไม่ถูกต้อง');
    return records.atomic(() => {
      const previous = get('SELECT * FROM guest_checkins WHERE id=?', b.requestId);
      if (previous) { if (previous.room !== s.room || previous.guest !== id || previous.count !== b.count) fail(409, 'รหัสการเช็กอินนี้ถูกใช้แล้ว'); return { ...JSON.parse(previous.result), repeated: true }; }
      const g = records.find(s.room, 'guests', id);
      if (b.version !== g.version) fail(409, 'จำนวนแขกเปลี่ยนจากอีกเครื่องแล้ว กรุณาค้นชื่อหรือสแกนใหม่');
      integer(b.count, 0, g.attending, 'จำนวนที่มาถึง');
      const next = records.checkin(s.room, id, b.count > 0, b.count, s), result = receptionGuest(s.room, next);
      run('INSERT INTO guest_checkins VALUES(?,?,?,?,?,?,?)', b.requestId, s.room, id, actor(s), b.count, JSON.stringify(result), new Date().toISOString());
      return { ...result, repeated: false };
    });
  }
  function seatLookup(room, query) {
    if (typeof query !== 'string' || query.length > 200) return [];
    const q = normalize(query).replace(/\s+/g, '').replace(/^(?:คุณนาย|คุณ|khun)/, '');
    if (q.length < 2 || q.length > 60) return [];
    const tableMap = new Map(records.list(room, 'tables').map(t => [t.id, t.name]));
    return records.list(room, 'guests')
      .filter(g => g.rsvp === 'yes' && normalize(g.name).replace(/\s+/g, '').includes(q))
      .slice(0, 5)
      .map(g => ({ name: g.name, attending: g.attending, table: tableMap.get(g.tableId) || '' }));
  }
  return { importPreview, importApply, guestsCsv, links, catering, cateringCsv, followups, followup, message, reception, scan, arrive, seatLookup };
}
