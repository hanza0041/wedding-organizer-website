import { statusBadge } from './semantic-ui.js';
import { mealCountsText } from './guest-utils.js';
import { apiUrl, homePath } from './ui-helpers.js';

export function publicEventHtml({ publicData, publicToken, esc, input, button }) {
  const e = publicData.event;
  const g = publicData.guest;
  return `<main class="public-event"><a href="${homePath()}">ever after.</a><section class="panel workspace-panel"><h1>${esc(e.title || `${e.bride} & ${e.groom}`)}</h1><p>${esc(e.weddingDate)} · ${esc(e.venue)} ${esc(e.venueAddress)}</p>${e.venueMapUrl ? `<p><a href="${esc(e.venueMapUrl)}" target="_blank" rel="noopener noreferrer">เปิดแผนที่สถานที่จัดงาน</a></p>` : ''}<p class="prewrap">${esc(e.story)}</p>${e.cardUrl ? `<p><a class="btn primary" href="${esc(e.cardUrl)}" target="_blank" rel="noopener noreferrer" data-invitation-card>เปิดการ์ดเชิญออนไลน์ ↗</a></p>` : ''}<h3>การแต่งกาย</h3><p>${esc(e.dressCode || 'ไม่ระบุ')}</p><h3>ที่จอดรถ/การเดินทาง</h3><p class="prewrap">${esc(e.parking)}</p><h3>คำถามที่พบบ่อย</h3><p class="prewrap">${esc(e.faq)}</p></section>${g ? `<section class="panel workspace-panel"><h2>ตอบรับสำหรับ ${esc(g.name)}</h2><form id="x-public-rsvp"><div class="form-grid">${input('rsvp', 'ร่วมงานหรือไม่?', g.rsvp, 'text', [['pending', 'ยังไม่ยืนยัน'], ['yes', 'ร่วมงาน'], ['no', 'ไม่ร่วมงาน']])}${input('attending', `จำนวนผู้ร่วมงาน (ไม่เกิน ${g.seats})`, g.attending || 1, 'number')}${input('meal', 'เมนูเดิม / เมนูกรณีมาคนเดียว', g.meal)}${input('mealCountsText', 'จำนวนต่อเมนู เช่น ปลา=2 หรือ มังสวิรัติ=1 หนึ่งเมนูต่อบรรทัด', mealCountsText(g.mealCounts), 'textarea')}${input('dietary', 'อาหารที่แพ้/ข้อจำกัด', g.dietary)}</div><button class="btn primary" ${e.rsvpClosed ? 'disabled' : ''}>บันทึกการตอบรับ</button>${e.rsvpDeadline ? `<p class="hint">กำหนดตอบรับ ${esc(e.rsvpDeadline)} (เวลาไทย)${e.rsvpClosed ? statusBadge('connection', 'disabled', 'ปิดตอบรับแล้ว กรุณาติดต่อคู่บ่าวสาวเพื่อแก้ข้อมูล') : ''}</p>` : ''}<p class="form-error"></p></form><p>${statusBadge('guest', g.rsvp, { yes: 'ยืนยันร่วมงานแล้ว', pending: 'รอตอบรับ', no: 'ไม่ร่วมงาน' }[g.rsvp])} โต๊ะ: ${esc(g.table || 'รอจัดโต๊ะ')}</p>${g.rsvp === 'yes' && e.selfCheckinEnabled !== false ? button('public-checkin', g.checkedInAt ? 'เช็กอินแล้ว' : 'ฉันมาถึงงานแล้ว', '', g.checkedInAt ? 'disabled' : '') : ''}</section>` : ''}${!g && e.photosEnabled ? `<section class="panel workspace-panel"><h2>ส่งภาพแห่งความทรงจำ</h2><form id="x-public-photo"><input name="file" type="file" accept="image/jpeg,image/png" required><button class="btn primary">ส่งภาพให้คู่บ่าวสาว</button><p class="form-error"></p></form><p class="hint">JPG/PNG ไม่เกิน 3 MB เจ้าของงานต้องอนุมัติก่อนแสดง</p><div class="photo-grid">${(publicData.photos || []).map(f => `<img loading="lazy" src="${apiUrl(`public/event/${encodeURIComponent(publicToken)}/file/${encodeURIComponent(f.id)}`)}" alt="${esc(f.name)}">`).join('')}</div></section>` : ''}</main>`;
}

export function seatPageHtml() {
  return `<main class="public-event"><a href="${homePath()}">ever after.</a><section class="panel workspace-panel"><h1>หาโต๊ะนั่งของฉัน ♡</h1><p>พิมพ์ชื่อหรือชื่อครอบครัวตามที่เจ้าภาพบันทึกไว้ ระบบจะแสดงเลขโต๊ะสำหรับแจ้งทีมต้อนรับหน้างาน</p><form id="x-seat-search"><label for="seat-q">ชื่อแขก</label><div class="guest-filter"><input id="seat-q" name="q" required minlength="2" maxlength="60" autocomplete="off" placeholder="เช่น สมชาย หรือ ครอบครัวใจดี"><button class="btn primary" type="submit">ค้นหาโต๊ะ</button></div></form><div id="seat-results"><p class="hint">ผลการค้นหาแสดงเฉพาะชื่อที่ตรงกับการพิมพ์ เพื่อความเป็นส่วนตัวของแขกท่านอื่น</p></div></section></main>`;
}

export function seatResultsHtml(matches, esc) {
  return matches.length
    ? `<div class="workspace-list">${matches.map(m => `<article><h3>${esc(m.name)}</h3><p>${m.table ? `นั่ง <strong>โต๊ะ ${esc(m.table)}</strong>` : 'เจ้าภาพยังไม่กำหนดโต๊ะ — แจ้งชื่อที่จุดต้อนรับหน้างาน'}</p><p>ตอบรับมา ${m.attending} คน</p></article>`).join('')}</div><p class="hint">แจ้งชื่อนี้กับทีมต้อนรับเพื่อตรวจสอบอีกครั้ง</p>`
    : '<p class="form-error">ไม่พบชื่อในรายชื่อที่ตอบรับแล้ว ลองพิมพ์เฉพาะชื่อต้น หรือสอบถามทีมต้อนรับหน้างาน</p>';
}

export function googleRoomsHtml(rooms, esc, button) {
  return `<main class="public-event"><a href="${homePath()}">ever after.</a><section class="panel workspace-panel"><h1>เลือกแผนงานแต่ง</h1><p>บัญชี Google นี้เข้าได้หลายแผน เลือกแผนที่ต้องการเปิด</p><div class="workspace-list">${rooms.map(r => `<article><h3>${esc(r.name)}</h3>${button('google-room', 'เปิดแผนนี้', r.id)}</article>`).join('')}</div></section></main>`;
}
