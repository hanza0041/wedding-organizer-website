import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { statusBadge, checkinStatus, expenseStatus } from '../../public/js/semantic-ui.js';
import { mealCountsText } from '../../public/js/guest-utils.js';

const semanticCss = readFileSync(new URL('../../public/styles/semantic.css', import.meta.url), 'utf8');
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const renderCell = v => v && typeof v === 'object' && Object.hasOwn(v, 'status') ? statusBadge(v.domain, v.status, v.label) : esc(v);
const badge = (domain, status, label) => ({ domain, status, label });
const money = cents => ((cents || 0) / 100).toLocaleString('th-TH', { minimumFractionDigits: 2 });
const bangkokDay = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
const stamp = value => value ? new Date(value).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' }) : '';
const sum = (items, key) => items.reduce((n, item) => n + (key(item) || 0), 0);

export const docTable = (headers, rows) => `<table><thead><tr>${headers.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(v => `<td>${renderCell(v)}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${headers.length}">ไม่มีรายการ</td></tr>`}</tbody></table>`;

// One shared theme for every exported document so the couple can print or save any report as PDF and get the same look.
const themeCss = `body{font:15px/1.68 'Noto Sans Thai','Sarabun','Segoe UI',Tahoma,sans-serif;color:#1e1b24;max-width:1120px;margin:24px auto;padding:0 20px;font-variant-numeric:tabular-nums}h1,h2{color:#513660}h1{font-size:24px;line-height:1.38}h2{margin-top:32px;font-size:17px;padding-left:10px;border-left:3px solid #6a4c7a}table{width:100%;border-collapse:collapse;margin:15px 0;font-size:14px}th,td{border:1px solid #d9d0e0;padding:10px 12px;text-align:left;vertical-align:top;white-space:pre-wrap;overflow-wrap:anywhere}th{background:#f2ecf7;color:#30243b;font-weight:700;border-bottom:2px solid #c2b4ce}tbody tr:nth-child(even){background:#fbf9fd}.notice{padding:14px 18px;background:#f5f0f9;border:1px solid #dcd4e3;border-radius:8px;line-height:1.7}.meta{font-size:13px;color:#5d5668}.doc-summary{display:flex;flex-wrap:wrap;gap:12px;margin:18px 0}.doc-stat{flex:1 1 150px;border:1px solid #dcd4e3;border-top:3px solid #6a4c7a;border-radius:10px;padding:13px 15px;background:#fcfafd}.doc-stat strong{display:block;font-size:22px;color:#513660;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}.doc-stat span{font-size:13px;color:#5d5668}.doc-stat.tone-success{border-top-color:var(--status-success)}.doc-stat.tone-success strong{color:var(--status-success)}.doc-stat.tone-warning{border-top-color:var(--status-warning)}.doc-stat.tone-warning strong{color:var(--status-warning)}.doc-stat.tone-danger{border-top-color:var(--status-danger)}.doc-stat.tone-danger strong{color:var(--status-danger)}.doc-stat.tone-info{border-top-color:var(--status-info)}.doc-stat.tone-info strong{color:var(--status-info)}.doc-stat.tone-neutral{border-top-color:var(--status-neutral)}.doc-stat.tone-neutral strong{color:var(--status-neutral)}footer{margin-top:36px;font-size:12px;color:#6c6575;border-top:1px solid #dcd4e3;padding-top:10px}button{padding:11px 18px;border:1px solid #6a4c7a;border-radius:8px;background:#6a4c7a;color:#fff;font-weight:600;cursor:pointer}@media print{button{display:none}body{margin:0;font-size:11.5px;padding:0}tr{break-inside:avoid}thead{display:table-header-group}h2{break-after:avoid}.doc-summary{gap:8px}@page{size:A4 __PAGE__;margin:12mm}}`;

export function documentHtml({ title, room, access, summary = [], notice = '', sections = [], landscape = false, created = new Date() }) {
  const version = createHash('sha256').update(JSON.stringify({ title, room, summary, notice, sections })).digest('hex').slice(0, 12);
  const stats = summary.map(item => `<div class="doc-stat${item.tone ? ` tone-${['success', 'warning', 'danger', 'info', 'accent', 'neutral'].includes(item.tone) ? item.tone : 'neutral'}` : ''}"><strong>${esc(item.value)}</strong><span>${esc(item.label)}</span></div>`).join('');
  return `<!doctype html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>${esc(title)} ${esc(room.weddingDate)}</title><style>${semanticCss}${themeCss.replace('__PAGE__', landscape ? 'landscape' : 'portrait')}</style></head><body><h1>${esc(title)} · ${esc(room.bride)} และ ${esc(room.groom)}</h1><p>${esc(room.weddingDate)}${room.venue ? ` · ${esc(room.venue)}` : ''}</p>${room.venueAddress ? `<p>${esc(room.venueAddress)}</p>` : ''}<p class="meta">รุ่น ${version} · ข้อมูล ณ ${esc(new Date(created).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' }))} (เวลาไทย) · สิทธิ์ ${esc(access)}</p>${stats ? `<div class="doc-summary">${stats}</div>` : ''}${notice ? `<p class="notice">${esc(notice)}</p>` : ''}<button onclick="window.print()">พิมพ์ / บันทึกเป็น PDF</button>${sections.join('')}<footer>รุ่น ${version} · ${esc(created.toISOString())}</footer></body></html>`;
}

const sideNames = { bride: 'ฝ่ายเจ้าสาว', groom: 'ฝ่ายเจ้าบ่าว', both: 'ทั้งสองฝ่าย' };
const methodNames = { line: 'LINE', phone: 'โทรศัพท์', email: 'อีเมล', other: 'อื่น ๆ' };
const outcomeNames = { sent: 'ส่งข้อความแล้ว', called: 'โทรแล้ว', waiting: 'รอคำตอบ', unreachable: 'ติดต่อไม่ได้' };
const vendorStatusNames = { shortlist: 'สนใจ', contacted: 'ติดต่อแล้ว', quoted: 'ได้ราคาแล้ว', booked: 'จองแล้ว', declined: 'ไม่เลือก' };
const timelineStatusNames = { planned: 'ยังไม่เริ่ม', active: 'กำลังทำ', done: 'เสร็จแล้ว' };
const paymentStates = { unpaid: 'ยังไม่จ่าย', deposit_paid: 'จ่ายมัดจำแล้ว', partial: 'จ่ายบางส่วนแล้ว', paid: 'จ่ายครบแล้ว' };
const paymentKinds = { payment: 'จ่ายทั่วไป', deposit: 'มัดจำ', installment: 'จ่ายเป็นงวด', final: 'จ่ายส่วนที่เหลือ' };

export const documentAreas = { guests: 'guests', catering: 'guests', followups: 'guests', seating: 'tables', gifts: 'private', timeline: 'timeline', vendors: 'vendors', finance: 'private', readiness: 'private', closing: 'private' };

const checkinCount = g => Number.isInteger(g.checkedCount) ? g.checkedCount : g.checkedInAt ? g.attending : 0;

export function createDocuments({ records, guestOps, state, readiness }) {
  function guestsDoc(roomId, room, access) {
    const guests = records.list(roomId, 'guests'), tables = records.list(roomId, 'tables'), settings = records.settings(roomId);
    const confirmed = guests.filter(g => g.rsvp === 'yes'), pending = guests.filter(g => g.rsvp === 'pending'), declined = guests.filter(g => g.rsvp === 'no');
    const arrived = guests.reduce((n, g) => n + checkinCount(g), 0);
    const rows = [...guests].sort((a, b) => (a.side || 'both').localeCompare(b.side || 'both') || a.name.localeCompare(b.name, 'th'));
    return documentHtml({ title: 'สรุปรายชื่อแขกและการตอบรับ', room, access, landscape: true,
      summary: [
        { label: 'รายชื่อทั้งหมด (กลุ่ม)', value: guests.length },
        { label: 'ที่นั่งที่เชิญ', value: sum(guests, g => g.seats) },
        { label: 'ยืนยันร่วมงาน (คน)', value: sum(confirmed, g => g.attending), tone: 'success' },
        { label: 'รอตอบรับ (กลุ่ม)', value: pending.length, tone: pending.length ? 'warning' : 'success' },
        { label: 'ไม่ร่วมงาน (กลุ่ม)', value: declined.length, tone: 'neutral' },
        { label: 'เช็กอินแล้ว (คน)', value: arrived, tone: arrived ? 'info' : 'neutral' },
      ],
      notice: settings.rsvpDeadline ? `วันปิดตอบรับ ${settings.rsvpDeadline} (ถึง 23:59 น. เวลาไทย)${settings.rsvpDeadline < bangkokDay() ? ' — เลยกำหนดแล้ว แขกยังเปิดดูข้อมูลได้ ให้ทีมช่วยบันทึกลคำตอบแทน' : ''}` : 'ยังไม่ได้กำหนดวันปิดตอบรับ',
      sections: [`<h2>รายชื่อแขกทั้งหมด</h2>${docTable(['ชื่อแขก/ครอบครัว', 'ฝ่าย', 'เชิญ', 'ตอบรับ', 'มา (คน)', 'โต๊ะ', 'โทรศัพท์', 'อีเมล', 'เมนู/จำนวนต่อเมนู', 'แพ้อาหาร/ข้อจำกัด'], rows.map(g => [g.name, sideNames[g.side] || 'ทั้งสองฝ่าย', g.seats, badge('guest', g.rsvp, g.rsvp === 'yes' ? 'ร่วมงาน' : g.rsvp === 'no' ? 'ไม่ร่วมงาน' : 'รอตอบ'), g.rsvp === 'yes' ? g.attending : '—', tables.find(t => t.id === g.tableId)?.name || (g.rsvp === 'no' ? '—' : 'รอจัดโต๊ะ'), g.phone, g.email, g.rsvp === 'yes' && g.mealCounts?.length ? mealCountsText(g.mealCounts) : g.meal, g.dietary]))}`] });
  }
  function cateringDoc(roomId, room, access) {
    const data = guestOps.catering(roomId);
    return documentHtml({ title: 'สรุปอาหารส่งสถานที่จัดงาน', room, access,
      summary: [
        { label: 'แขกร่วมงาน (คน)', value: data.attending, tone: 'success' },
        { label: 'ยังไม่ระบุจำนวนเมนู (คน)', value: data.unallocated, tone: data.unallocated ? 'warning' : 'success' },
        { label: 'เมนูที่ยืนยันแล้ว', value: data.meals.length, tone: 'info' },
      ],
      notice: 'นับเฉพาะแขกที่ตอบรับร่วมงาน ครอบครัวที่ยังไม่แยกจำนวนต่อเมนูจะนับเป็น “ยังไม่ระบุจำนวนเมนู” กรุณายืนยันกับแขกก่อนส่งครัว และตรวจข้อจำกัดอาหารของทั้งกลุ่มอีกครั้ง',
      sections: [`<h2>ยอดรวมต่อเมนู</h2>${docTable(['เมนู', 'จำนวน (ที่)'], data.meals.map(m => [m.name, m.count]))}`,
        `<h2>รายละเอียดตามโต๊ะและแขก</h2>${docTable(['โต๊ะ', 'แขก', 'จำนวน (คน)', 'อาหาร', 'ค้างระบุ', 'ข้อจำกัดอาหารของกลุ่ม'], [...data.rows].sort((a, b) => a.table.localeCompare(b.table, 'th')).map(r => [r.table, r.name, r.attending, r.meals.map(m => `${m.name} ${m.count}`).join('\n'), r.unallocated ? badge('import', 'invalid', `${r.unallocated} คน`) : badge('import', 'valid', 'ครบแล้ว'), r.dietary]))}`] });
  }
  function followupsDoc(roomId, room, access) {
    const data = guestOps.followups(roomId);
    const rows = [...data.rows].sort((a, b) => Number(b.due) - Number(a.due) || (a.history[0]?.nextDate || '9999').localeCompare(b.history[0]?.nextDate || '9999') || a.guest.name.localeCompare(b.guest.name, 'th'));
    return documentHtml({ title: 'คิวติดตามการตอบรับ (RSVP)', room, access,
      summary: [
        { label: 'รอตอบรับ (กลุ่ม)', value: data.rows.length, tone: 'warning' },
        { label: 'ถึงเวลาติดตาม', value: data.due, tone: data.due ? 'danger' : 'success' },
        { label: 'วันปิดตอบรับ', value: data.settings.rsvpDeadline || 'ยังไม่กำหนด' },
      ],
      notice: 'เรียงรายการที่ถึงเวลาติดตามไว้ด้านบน โทรหรือส่งข้อความตามช่องทางที่บันทึกไว้ แล้วจดผลในเว็บเพื่อไม่ให้ติดตามซ้ำ',
      sections: [`<h2>คิวติดตามรายคน</h2>${docTable(['ชื่อ', 'ฝ่าย', 'เชิญ', 'ช่องทางติดต่อ', 'ติดต่อล่าสุด', 'นัดติดตามถัดไป', 'สถานะ'], rows.map(r => { const last = r.history[0]; return [r.guest.name, sideNames[r.guest.side] || 'ทั้งสองฝ่าย', r.guest.seats, [r.guest.phone, r.guest.email].filter(Boolean).join('\n'), last ? `${stamp(last.created)} · ${methodNames[last.method] || last.method} · ${outcomeNames[last.outcome] || last.outcome}` : 'ยังไม่มีการติดต่อ', last?.nextDate || '—', r.due ? badge('followup', 'waiting', 'ถึงเวลาติดตาม') : badge('followup', 'sent', 'รอถึงนัด')]; }))}`] });
  }
  function timelineDoc(roomId, room, access) {
    const items = [...records.list(roomId, 'timeline')].sort((a, b) => a.start.localeCompare(b.start));
    const count = st => items.filter(t => t.status === st).length;
    const needsContact = items.filter(t => t.status !== 'done' && (!t.responsible || !t.contact)).length;
    return documentHtml({ title: 'กำหนดการวันงาน', room, access,
      summary: [
        { label: 'ช่วงงานทั้งหมด', value: items.length },
        { label: 'เสร็จแล้ว', value: count('done'), tone: 'success' },
        { label: 'กำลังทำ', value: count('active'), tone: 'info' },
        { label: 'ยังไม่เริ่ม', value: count('planned'), tone: 'warning' },
        { label: 'ขาดผู้ดูแล/ติดต่อ', value: needsContact, tone: needsContact ? 'danger' : 'success' },
      ],
      notice: 'แจกเอกสารนี้ให้ผู้ดูแลแต่ละช่วงก่อนวันงาน ตรวจว่าทุกช่วงมีผู้ดูแลและเบอร์ติดต่อครบ',
      sections: [`<h2>ลำดับช่วงงาน</h2>${docTable(['กิจกรรม', 'เริ่ม (เวลาไทย)', 'จบ', 'สถานที่', 'ผู้ดูแล', 'ติดต่อ', 'สถานะ'], items.map(t => [t.title, t.start.replace('T', ' '), t.end.replace('T', ' '), t.location, t.responsible, t.contact, badge('timeline', t.status, timelineStatusNames[t.status])]))}`] });
  }
  function vendorsDoc(roomId, room, access) {
    const vendors = records.list(roomId, 'vendors');
    const by = st => vendors.filter(v => (v.status || 'shortlist') === st);
    const bookedTotal = sum(by('booked'), v => v.priceCents);
    const section = st => by(st).length ? [`<h2>${vendorStatusNames[st]} (${by(st).length})</h2>${docTable(['ชื่อ', 'ประเภท', 'ติดต่อ', 'ราคา (บาท)', 'รองรับแขก', 'แพ็กเกจ/เงื่อนไข'], by(st).map(v => [v.name, v.category, v.contact, v.priceCents ? money(v.priceCents) : '—', v.capacity || '—', v.package]))}`] : [];
    return documentHtml({ title: 'สถานที่และทีมงานบริการ', room, access, landscape: true,
      summary: [
        { label: 'จองแล้ว', value: `${by('booked').length} ราย`, tone: 'success' },
        { label: 'มูลค่าที่จอง (บาท)', value: money(bookedTotal), tone: bookedTotal ? 'info' : 'neutral' },
        { label: 'ได้ราคาแล้ว', value: by('quoted').length, tone: by('quoted').length ? 'warning' : 'neutral' },
        { label: 'ติดต่อแล้ว', value: by('contacted').length },
        { label: 'สนใจ/เทียบราคา', value: by('shortlist').length },
      ],
      notice: 'เรียงตามสถานะจากจองแล้วลงไป ใช้เทียบราคาและตรวจว่ายังค้างถามรายไหนก่อนวันงาน',
      sections: ['booked', 'quoted', 'contacted', 'shortlist', 'declined'].flatMap(section) });
  }
  function financeDoc(s, room, access) {
    const f = state(s).finance, today = bangkokDay();
    const budget = Math.round((room.budget || 0) * 100);
    const total = sum(f.expenses, e => e.amountCents), paid = sum(f.payments, p => p.amountCents), funds = sum(f.contributions, c => c.amountCents);
    const expenses = [...f.expenses].sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
    const contributor = id => f.contributors.find(c => c.id === id)?.name || id;
    const ledger = [...f.payments.map(p => ({ ...p, incoming: false, title: f.expenses.find(e => e.id === p.expense)?.title || 'ค่าใช้จ่าย' })), ...f.contributions.map(c => ({ ...c, incoming: true, title: c.notes || 'เงินเตรียมงานแต่ง' }))].sort((a, b) => b.date.localeCompare(a.date) || b.created.localeCompare(a.created));
    return documentHtml({ title: 'สรุปการเงินงานแต่ง', room, access, landscape: true,
      summary: [
        { label: 'งบประมาณ (บาท)', value: budget ? money(budget) : 'ยังไม่ตั้ง' },
        { label: 'ค่าใช้จ่ายทั้งหมด (บาท)', value: money(total) },
        { label: 'จ่ายแล้ว (บาท)', value: money(paid), tone: 'success' },
        { label: 'ยังต้องจ่าย (บาท)', value: money(total - paid), tone: total > paid ? 'warning' : 'success' },
        { label: 'เงินที่เตรียมไว้ (บาท)', value: money(funds), tone: 'info' },
        { label: 'คงเหลือหลังหักจ่าย (บาท)', value: money(funds - paid), tone: funds - paid < 0 ? 'danger' : 'success' },
      ],
      notice: budget && total > budget ? `ค่าใช้จ่ายทั้งหมดเกินงบที่ตั้งไว้ ${money(total - budget)} บาท ลองทบทวนรายการหรือกันเงินสำรองเพิ่ม` : budget ? `งบคงเหลือหลังหักค่าใช้จ่ายทั้งหมด ${money(budget - total)} บาท` : 'ยังไม่ได้ตั้งงบประมาณรวม',
      sections: [`<h2>ค่าใช้จ่ายทั้งหมด</h2>${docTable(['รายการ', 'หมวด', 'ผู้ให้บริการ', 'ยอดรวม (บาท)', 'จ่ายแล้ว (บาท)', 'ยังต้องจ่าย (บาท)', 'กำหนดจ่าย', 'สถานะจ่าย', 'สถานะงาน'], expenses.map(e => [e.title, f.categories.find(c => c.id === e.category)?.name || e.category, e.vendor, money(e.amountCents), money(e.paidCents), money(e.amountCents - e.paidCents), e.due || 'ยังไม่กำหนด', badge('payment', expenseStatus(e, today), e.due && e.due < today && e.amountCents > e.paidCents ? 'เลยกำหนด' : paymentStates[e.paymentStatus] || 'ยังไม่จ่าย'), badge('service', e.serviceStatus, e.serviceStatus === 'complete' ? 'เรียบร้อย' : 'ยังไม่เรียบร้อย')]))}`,
        `<h2>งบไปอยู่หมวดไหนบ้าง</h2>${docTable(['หมวด', 'ยอดรวม (บาท)', 'สัดส่วน'], f.categories.map(c => ({ name: c.name, value: sum(f.expenses.filter(e => e.category === c.id), e => e.amountCents) })).filter(c => c.value).map(c => [c.name, money(c.value), `${total ? Math.round(c.value / total * 100) : 0}%`]))}`,
        `<h2>บันทึกเงินเข้าและเงินจ่าย</h2>${docTable(['วันที่', 'รายการ', 'ประเภท', 'แหล่งเงิน/ผู้จ่าย', 'จำนวน (บาท)'], ledger.map(p => [p.date, p.title, p.incoming ? 'เงินเตรียมงานเข้า' : paymentKinds[p.kind] || 'จ่ายทั่วไป', contributor(p.payer), `${p.incoming ? '+' : '−'}${money(p.amountCents)}`]))}`] });
  }
  function readinessDoc(s, room, access) {
    const r = readiness(s);
    const unseatedPeople = sum(r.unseated, g => g.attending);
    return documentHtml({ title: 'ตรวจความพร้อมก่อนวันงาน', room, access,
      summary: [
        { label: 'รอตอบรับ (กลุ่ม)', value: r.pendingGuests.length, tone: r.pendingGuests.length ? 'warning' : 'success' },
        { label: 'แขกยืนยันไม่มีโต๊ะ (คน)', value: unseatedPeople, tone: unseatedPeople ? 'warning' : 'success' },
        { label: 'ค้างระบุเมนู (คน)', value: r.unallocatedMeals, tone: r.unallocatedMeals ? 'warning' : 'success' },
        { label: 'งานที่ติดรอ', value: r.blockedTasks.length, tone: r.blockedTasks.length ? 'warning' : 'success' },
        { label: 'นัดหมายซ้อน', value: r.conflicts.length, tone: r.conflicts.length ? 'danger' : 'success' },
        { label: 'ช่วงงานขาดผู้ดูแล', value: r.timelineNeedsContact.length, tone: r.timelineNeedsContact.length ? 'warning' : 'success' },
      ],
      notice: `ตรวจจากข้อมูลที่บันทึกไว้ ณ ${stamp(r.generatedAt)}${r.rsvpDeadline ? ` · วันปิดตอบรับ ${r.rsvpDeadline}${r.rsvpClosed ? ' (ปิดรับแล้ว)' : ''}` : ''} · สำรองข้อมูลล่าสุด ${r.backup?.lastLocal || 'ยังไม่มี'}${r.backup?.needsAttention ? ' — มีจุดต้องตรวจในระบบสำรอง' : ''}`,
      sections: [`<h2>แขกที่ยังรอตอบรับ</h2>${docTable(['ชื่อ'], r.pendingGuests.map(g => [g.name]))}`,
        `<h2>แขกยืนยันที่ยังไม่มีโต๊ะ</h2>${docTable(['ชื่อ', 'จำนวน (คน)'], r.unseated.map(g => [g.name, g.attending]))}`,
        `<h2>งานที่ติดรอ</h2>${docTable(['งาน', 'รอให้งานใดเสร็จก่อน'], r.blockedTasks.map(t => [t.title, t.blockedBy.map(b => b.title).join(', ')]))}`,
        `<h2>นัดหมายที่ซ้อนกัน</h2>${docTable(['คู่ที่เวลาซ้อนกัน'], r.conflicts.map(c => [c.titles.join(' ↔ ')]))}`,
        `<h2>ช่วงงานที่ขาดผู้ดูแลหรือช่องทางติดต่อ</h2>${docTable(['ช่วงงาน'], r.timelineNeedsContact.map(t => [t.title]))}`,
        `<h2>ค่าใช้จ่ายค้างที่ถึงกำหนดภายใน 7 วัน</h2>${docTable(['รายการ', 'กำหนดจ่าย', 'ค้าง (บาท)', 'สถานะ'], (r.paymentsDue || []).map(e => [e.title, e.due, money(e.remainingCents), badge('payment', e.overdue ? 'overdue' : 'unpaid', e.overdue ? 'เลยกำหนด' : 'ใกล้ครบกำหนด')]))}`,
        `<h2>ผู้ให้บริการที่ยังไม่รับทราบหน้าแชร์</h2>${docTable(['ผู้ให้บริการ', 'หน้าแชร์', 'สถานะลิงก์'], (r.unacknowledgedVendors || []).map(p => [p.vendorName, p.title, p.expired ? 'ลิงก์หมดอายุ' : p.unavailable ? 'ผู้ให้บริการถูกลบ' : 'รอรับทราบรุ่นล่าสุด']))}`,
        `<h2>ผู้ให้บริการที่จองแล้วยังไม่มีเอกสารแนบ</h2>${docTable(['ผู้ให้บริการ'], (r.vendorsMissingDocuments || []).map(v => [v.name]))}`] });
  }
  function seatingDoc(roomId, room, access) {
    const tables = records.list(roomId, 'tables'), guests = records.list(roomId, 'guests');
    const planned = g => g.rsvp === 'yes' ? g.attending : g.rsvp === 'pending' ? g.seats : 0;
    const seated = t => guests.filter(g => g.tableId === t.id);
    const used = t => seated(t).reduce((n, g) => n + planned(g), 0);
    const unseated = guests.filter(g => g.rsvp !== 'no' && !tables.some(t => t.id === g.tableId));
    const confirmedSeats = guests.filter(g => g.rsvp === 'yes').reduce((n, g) => n + g.attending, 0);
    const draftSeats = guests.filter(g => g.rsvp === 'pending').reduce((n, g) => n + g.seats, 0);
    const fullTables = tables.filter(t => t.capacity && used(t) >= t.capacity).length;
    const unseatedPeople = unseated.filter(g => g.rsvp === 'yes').reduce((n, g) => n + g.attending, 0);
    const guestLabel = g => g.rsvp === 'yes' ? badge('guest', 'yes', 'ยืนยันแล้ว') : g.rsvp === 'pending' ? badge('guest', 'pending', 'ที่นั่งร่าง') : badge('guest', 'no', 'ไม่ร่วมงาน');
    return documentHtml({ title: 'ผังโต๊ะและที่นั่ง', room, access, landscape: true,
      summary: [
        { label: 'โต๊ะทั้งหมด', value: tables.length },
        { label: 'ที่นั่งรวม (ที่)', value: sum(tables, t => t.capacity) },
        { label: 'ยืนยันแล้ว (คน)', value: confirmedSeats, tone: 'success' },
        { label: 'ที่นั่งร่าง รอยืนยัน', value: draftSeats, tone: draftSeats ? 'warning' : 'neutral' },
        { label: 'โต๊ะเต็มตามร่าง', value: fullTables, tone: 'info' },
        { label: 'แขกยืนยันยังไม่มีโต๊ะ (คน)', value: unseatedPeople, tone: unseatedPeople ? 'danger' : 'success' },
      ],
      notice: 'ที่นั่งร่างคือครอบครัวที่ยังรอตอบรับและถูกกันที่นั่งไว้แล้ว วันงานกรุณานับตามจำนวนที่ยืนยันจริง โต๊ะที่เต็มตามร่างไม่ควรเพิ่มแขกโดยไม่ย้ายก่อน',
      sections: [`<h2>รายชื่อแขกตามโต๊ะ</h2>${docTable(['โต๊ะ', 'ความจุ (ที่)', 'ใช้ (ยืนยัน+ร่าง)', 'แขกบนโต๊ะ', 'สถานะ', 'หมายเหตุ'], tables.map(t => [t.name, t.capacity, used(t), seated(t).map(g => `${g.name} · ${planned(g)} คน`).join('\n') || '—', used(t) >= t.capacity ? badge('seating', 'full', 'เต็มตามร่าง') : badge('seating', 'open', `ว่าง ${t.capacity - used(t)} ที่`), t.notes]))}`,
        `<h2>แขกที่ยังไม่ได้จัดโต๊ะ</h2>${docTable(['ชื่อแขก/ครอบครัว', 'สถานะ', 'จำนวนที่ใช้ (คน/ที่ร่าง)'], unseated.map(g => [g.name, guestLabel(g), planned(g)]))}`] });
  }
  function giftsDoc(roomId, room, access) {
    const gifts = records.list(roomId, 'gifts'), guests = records.list(roomId, 'guests');
    const guestName = id => guests.find(g => g.id === id)?.name || '—';
    const total = sum(gifts, g => g.amountCents);
    const unthanked = gifts.filter(g => !g.thanked).length;
    return documentHtml({ title: 'ทะเบียนซองและของขวัญ', room, access,
      summary: [
        { label: 'รายการทั้งหมด', value: gifts.length },
        { label: 'ยอดซองรวม (บาท)', value: money(total) },
        { label: 'ยังไม่ได้ขอบคุณ', value: unthanked, tone: unthanked ? 'warning' : 'success' },
      ],
      notice: 'ยอดทะเบียนซองเก็บแยกจากเงินกองกลางและเงินเตรียมงาน ใช้ตรวจจำนวนซองและรายการขอบคุณหลังงาน',
      sections: [`<h2>รายการซองและของขวัญ</h2>${docTable(['ผู้ให้', 'ยอดซอง (บาท)', 'ของขวัญ', 'เชื่อมรายชื่อแขก', 'การขอบคุณ', 'หมายเหตุ'], gifts.map(g => [g.name, g.amountCents ? money(g.amountCents) : '—', g.gift || '—', guestName(g.guestId), badge('gift', g.thanked ? 'thanked' : 'pending', g.thanked ? 'ขอบคุณแล้ว' : 'ยังไม่ได้ขอบคุณ'), g.notes]))}`] }
    );
  }
  function closingDoc(s, room, access) {
    const st = state(s), guests = records.list(s.room, 'guests'), tables = records.list(s.room, 'tables'), gifts = records.list(s.room, 'gifts'), timeline = records.list(s.room, 'timeline');
    const tasks = st.tasks || [], f = st.finance || { expenses: [] };
    const confirmed = guests.filter(g => g.rsvp === 'yes');
    const arrived = guests.reduce((n, g) => n + checkinCount(g), 0);
    const unthanked = gifts.filter(g => !g.thanked);
    const outstanding = f.expenses.filter(e => e.amountCents > e.paidCents);
    const openTasks = tasks.filter(t => !t.done);
    return documentHtml({ title: 'รายงานสรุปหลังงาน', room, access,
      summary: [
        { label: 'กลุ่มยืนยันร่วมงาน', value: confirmed.length, tone: 'success' },
        { label: 'ผู้ร่วมงานยืนยัน (คน)', value: sum(confirmed, g => g.attending), tone: 'success' },
        { label: 'เช็กอินแล้ว (คน)', value: arrived, tone: arrived ? 'info' : 'neutral' },
        { label: 'ซองรวม (บาท)', value: money(sum(gifts, g => g.amountCents)), tone: 'info' },
        { label: 'ยังไม่ขอบคุณ (รายการ)', value: unthanked.length, tone: unthanked.length ? 'warning' : 'success' },
        { label: 'งานค้างในแผน', value: openTasks.length, tone: openTasks.length ? 'warning' : 'success' },
      ],
      notice: `สรุป ณ ${stamp(new Date().toISOString())} — ใช้ปิดงาน: เทียบยอดเช็กอินจริงกับจำนวนยืนยัน ตรวจรายการขอบคุณซอง และเคลียร์งานค้างกับยอดจ่ายที่ยังเหลือ`,
      sections: [`<h2>การมาตามโต๊ะ</h2>${docTable(['โต๊ะ', 'ยืนยัน (คน)', 'เช็กอิน (คน)', 'ยังไม่บันทึก'], tables.map(t => { const gs = confirmed.filter(g => g.tableId === t.id); return [t.name, sum(gs, g => g.attending), sum(gs, g => checkinCount(g)), sum(gs, g => g.attending - checkinCount(g))]; }))}`,
        `<h2>แขกยืนยันที่ยังไม่เช็กอิน</h2>${docTable(['ชื่อแขก/ครอบครัว', 'โต๊ะ', 'ยืนยัน (คน)', 'เช็กอินแล้ว'], confirmed.filter(g => checkinCount(g) < g.attending).map(g => [g.name, tables.find(t => t.id === g.tableId)?.name || 'รอจัดโต๊ะ', g.attending, checkinCount(g)]))}`,
        `<h2>ซองและของขวัญที่ต้องขอบคุณ</h2>${docTable(['ผู้ให้', 'ยอดซอง (บาท)', 'ของขวัญ', 'หมายเหตุ'], unthanked.map(g => [g.name, g.amountCents ? money(g.amountCents) : '—', g.gift || '—', g.notes]))}`,
        `<h2>งานที่ยังค้างในแผน</h2>${docTable(['งาน', 'กำหนด', 'ผู้รับผิดชอบ'], openTasks.map(t => [t.title, (t.due || '').slice(0, 10) || 'ไม่ระบุ', t.assigneeName || ({ bride: room.bride, groom: room.groom })[t.owner] || 'ทั้งคู่']))}`,
        `<h2>ยอดจ่ายที่ยังค้าง</h2>${docTable(['รายการ', 'ผู้ให้บริการ', 'กำหนดจ่าย', 'ยังต้องจ่าย (บาท)'], outstanding.map(e => [e.title, e.vendor, e.due || '—', money(e.amountCents - e.paidCents)]))}`,
        `<h2>ช่วงกำหนดการที่ยังไม่ปิด</h2>${docTable(['ช่วงงาน', 'เวลา', 'สถานะ'], timeline.filter(t => t.status !== 'done').map(t => [t.title, `${t.start.replace('T', ' ')} – ${t.end.replace('T', ' ')}`, badge('timeline', t.status, timelineStatusNames[t.status])]))}`] });
  }
  function build(kind, s) {
    const st = state(s), room = { bride: st.room.bride, groom: st.room.groom, weddingDate: st.room.weddingDate, venue: st.room.venue || '', venueAddress: st.room.venueAddress || '' };
    if (kind === 'guests') return guestsDoc(s.room, room, s.access);
    if (kind === 'catering') return cateringDoc(s.room, room, s.access);
    if (kind === 'followups') return followupsDoc(s.room, room, s.access);
    if (kind === 'seating') return seatingDoc(s.room, room, s.access);
    if (kind === 'gifts') return giftsDoc(s.room, room, s.access);
    if (kind === 'timeline') return timelineDoc(s.room, room, s.access);
    if (kind === 'vendors') return vendorsDoc(s.room, room, s.access);
    if (kind === 'finance') return financeDoc(s, room, s.access);
    if (kind === 'readiness') return readinessDoc(s, room, s.access);
    if (kind === 'closing') return closingDoc(s, room, s.access);
    throw Object.assign(new Error('ไม่พบเอกสารนี้'), { status: 404 });
  }
  return { areas: documentAreas, build };
}
