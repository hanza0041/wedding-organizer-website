import { fail } from '../core/records.mjs';
export const guestColumns = ['name', 'side', 'seats', 'rsvp', 'attending', 'meal', 'mealCounts', 'dietary', 'phone', 'email', 'table', 'notes'];
export const columnLabels = { name: 'ชื่อแขก', side: 'ฝ่าย', seats: 'จำนวนที่เชิญ', rsvp: 'การตอบรับ', attending: 'จำนวนที่มา', meal: 'เมนูเดิม', mealCounts: 'จำนวนต่อเมนู', dietary: 'อาหารที่แพ้', phone: 'โทรศัพท์', email: 'อีเมล', table: 'โต๊ะ', notes: 'หมายเหตุ' };
const aliases = { name: ['ชื่อ', 'ชื่อแขก', 'ชื่อแขก/ครอบครัว'], side: ['ฝ่าย'], seats: ['จำนวนที่เชิญ'], rsvp: ['การตอบรับ', 'สถานะตอบรับ'], attending: ['จำนวนที่มา', 'จำนวนผู้ร่วมงาน'], meal: ['เมนู', 'เมนูอาหาร', 'เมนูเดิม'], mealCounts: ['จำนวนต่อเมนู'], dietary: ['อาหารที่แพ้', 'แพ้อาหาร'], phone: ['โทรศัพท์', 'เบอร์โทร'], email: ['อีเมล'], table: ['โต๊ะ', 'ชื่อโต๊ะ'], notes: ['หมายเหตุ'] };
export function parseCsv(source) {
  if (typeof source !== 'string' || Buffer.byteLength(source) > 500000) fail(413, 'CSV ต้องเป็น UTF-8 และไม่เกิน 500 KB');
  const input = source.replace(/^\uFEFF/, '');
  // Count separators only outside quoted fields in the first logical record.
  // A header may itself contain tabs, punctuation, escaped quotes or newlines.
  const separators = { ',': 0, ';': 0, '\t': 0 };
  let inQuotes = false, headerStarted = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '"') {
      headerStarted = true;
      if (inQuotes && input[i + 1] === '"') i++;
      else inQuotes = !inQuotes;
    } else if (!inQuotes) {
      if (ch === '\r' || ch === '\n') { if (headerStarted) break; }
      else { if (ch.trim()) headerStarted = true; if (ch in separators) separators[ch]++; }
    }
  }
  const delimiter = separators['\t'] ? '\t' : separators[';'] > separators[','] ? ';' : ',';
  const rows = []; let row = [], field = '', quoted = false, ended = false;
  const cell = () => { row.push(field); field = ''; ended = false; if (row.length > 32) fail(400, 'CSV รองรับไม่เกิน 32 คอลัมน์'); };
  const line = () => { cell(); if (row.some(v => v.trim())) rows.push(row); row = []; if (rows.length > 1001) fail(400, 'นำเข้าได้ครั้งละไม่เกิน 1000 รายชื่อ'); };
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quoted) { if (ch === '"') { if (input[i + 1] === '"') { field += '"'; i++; } else { quoted = false; ended = true; } } else field += ch; }
    else if (ch === delimiter) cell();
    else if (ch === '\r' || ch === '\n') { if (ch === '\r' && input[i + 1] === '\n') i++; line(); }
    else if (ch === '"') { if (field || ended) fail(400, 'CSV มีเครื่องหมายคำพูดผิดตำแหน่ง'); quoted = true; }
    else { if (ended) { if (ch === ' ') continue; fail(400, 'CSV มีข้อความหลังปิดเครื่องหมายคำพูด'); } field += ch; }
    if (field.length > 6000) fail(400, 'ข้อความในช่อง CSV ยาวเกินไป');
  }
  if (quoted) fail(400, 'CSV ปิดเครื่องหมายคำพูดไม่ครบ');
  if (field || row.length || ended) line();
  if (rows.length < 2) fail(400, 'CSV ต้องมีหัวคอลัมน์และรายชื่ออย่างน้อย 1 แถว');
  const headers = rows.shift().map(v => v.trim());
  if (headers.some(h => !h || h.length > 100)) fail(400, 'หัวคอลัมน์ต้องมีชื่อและไม่เกิน 100 ตัวอักษร');
  if (rows.some(r => r.length !== headers.length)) fail(400, 'จำนวนช่องข้อมูลไม่ตรงกับหัวคอลัมน์');
  return { headers, rows, delimiter };
}
export function defaultMapping(headers) {
  return Object.fromEntries(guestColumns.map(key => [key, headers.findIndex(h => [key.toLowerCase(), ...(aliases[key] || [])].includes(h.toLowerCase()))]));
}
export function csvFile(rows) {
  const cell = value => { let s = String(value ?? ''); if (/^[\s]*[=+@-]/.test(s) || /^[\t\r\n]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
  return '\uFEFF' + rows.map(row => row.map(cell).join(',')).join('\r\n') + '\r\n';
}
