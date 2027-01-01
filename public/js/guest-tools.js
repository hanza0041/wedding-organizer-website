import { statusBadge, highlightedText, checkinStatus } from './semantic-ui.js';
import { apiUrl, assetUrl, appOrigin } from './ui-helpers.js';
export function createGuestTools(c) {
  const { api, esc, toast, openModal } = c;
  let preview = null, source = '', imported = null, mappingDirty = false, catering = null, followups = null, reception = null;
  let busy = false, loading = false, generation = 0, search = '', status = 'all', followMode = 'all', followSearch = '';
  let stream = null, cameraVersion = 0, frame, decoder;
  const button = (action, label, id = '') => `<button type="button" class="btn" data-action="x-g-${action}" data-id="${esc(id)}">${label}</button>`;
  const owner = () => c.data()?.profile.access === 'owner';
  const option = (v, label, current) => `<option value="${esc(v)}" ${String(current) === String(v) ? 'selected' : ''}>${esc(label)}</option>`;
  const error = '<p class="form-error" role="alert"></p>';
  const fmt = value => value ? new Date(value).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' }) : '';
  const methodNames = { line: 'LINE', phone: 'โทรศัพท์', email: 'อีเมล', other: 'อื่น ๆ' };
  const outcomeNames = { sent: 'ส่งข้อความแล้ว', called: 'โทรแล้ว', waiting: 'รอคำตอบ', unreachable: 'ติดต่อไม่ได้' };
  async function load(tab, render = true) {
    const endpoint = { catering: 'guest-tools/catering', followups: 'guest-tools/followups', checkin: `checkin?${new URLSearchParams({ search, status })}` }[tab];
    if (!endpoint || loading || busy || c.isDemo()) return;
    const version = generation; loading = true;
    try {
      const next = await api(endpoint); if (version !== generation) return;
      const previous = { catering, followups, checkin: reception }[tab];
      const changed = JSON.stringify(next) !== JSON.stringify(previous);
      if (tab === 'catering') catering = next; if (tab === 'followups') followups = next; if (tab === 'checkin') reception = next;
      if (render || changed && c.active() === tab) c.render();
    } catch (e) { if (render && version === generation) toast(e.message, 'danger'); }
    finally { if (version === generation) loading = false; }
  }
  function importPage() {
    return `<p>ใช้ CSV แบบ UTF-8 จาก Excel หรือ Google Sheets ได้ครั้งละ 1,000 แถว ไม่เกิน 500 KB ตรวจตัวอย่างก่อนเพิ่ม ข้อมูลเดิมจะยังอยู่ครบ</p><div class="button-row"><a class="btn" href="${apiUrl('guest-tools/template')}">ดาวน์โหลดไฟล์ตัวอย่าง</a></div><form id="x-g-import"><label for="g-csv-file">ไฟล์รายชื่อแขก</label><input type="file" id="g-csv-file" name="file" accept=".csv,.tsv,text/csv" required><button class="btn primary" type="submit">แสดงตัวอย่าง</button>${error}</form><h3>ส่งออกรายชื่อ</h3><div class="button-row"><a class="btn primary" href="${apiUrl('documents/guests')}" target="_blank" rel="noopener">เปิดเอกสาร PDF (สรุปยอด + รายชื่อทั้งหมด)</a><a class="btn" href="${apiUrl('documents/guests?download=1')}">ดาวน์โหลด HTML เก็บออฟไลน์</a></div><form id="x-g-export" class="guest-filter"><input name="search" aria-label="ค้นชื่อก่อนส่งออก" placeholder="ชื่อ โทรศัพท์ หรืออีเมล"><select name="rsvp" aria-label="การตอบรับ">${[['all', 'ทุกสถานะ'], ['pending', 'รอตอบ'], ['yes', 'ร่วมงาน'], ['no', 'ไม่ร่วมงาน']].map(([v, t]) => option(v, t, 'all')).join('')}</select><select name="side" aria-label="ฝ่าย">${[['all', 'ทุกฝ่าย'], ['bride', 'เจ้าสาว'], ['groom', 'เจ้าบ่าว'], ['both', 'ทั้งสองฝ่าย']].map(([v, t]) => option(v, t, 'all')).join('')}</select><button class="btn" type="submit">ดาวน์โหลด CSV ตามตัวกรอง</button>${error}</form>${imported ? `<p class="success-message" role="status">เพิ่มแล้ว ${imported.length} รายชื่อ ${button('show-guests', 'เปิดรายชื่อแขก')}</p>` : ''}${preview ? `<h3>จับคู่คอลัมน์</h3><form id="x-g-map"><div class="form-grid">${preview.fields.map(f => `<div class="form-group"><label for="g-map-${f.key}">${esc(f.label)}</label><select name="${f.key}" id="g-map-${f.key}">${option(-1, 'ไม่ใช้คอลัมน์นี้', preview.mapping[f.key])}${preview.headers.map((h, i) => option(i, `${i + 1}. ${h}`, preview.mapping[f.key])).join('')}</select></div>`).join('')}</div><button class="btn" type="submit">อัปเดตตัวอย่างตามคอลัมน์</button>${error}</form><p class="hint">แถวซ้ำจะไม่ถูกเลือกไว้ให้ หากเป็นคนละคนจริงให้เลือกเอง ระบบเพิ่มเป็นรายการใหม่โดยไม่รวมกับคนเดิม</p><form id="x-g-apply"><div class="table-scroll"><table class="schedule-table"><thead><tr><th>เพิ่ม</th><th>แถว</th><th>ชื่อ</th><th>สถานะ</th><th>รายละเอียด</th></tr></thead><tbody>${preview.rows.map(r => `<tr><td><input type="checkbox" name="selected" value="${r.index}" aria-label="เพิ่มแถว ${r.row}" ${r.status === 'valid' ? 'checked' : ''} ${r.status === 'invalid' ? 'disabled' : ''}></td><td>${r.row}</td><td>${esc(r.data?.name || r.name)}</td><td>${statusBadge('import', r.status, { valid: 'พร้อมเพิ่ม', duplicate: 'อาจซ้ำ', invalid: 'ต้องแก้' }[r.status])}</td><td>${esc(r.error || (r.duplicates?.length ? r.duplicates.join(', ') : `${r.data.seats} ที่เชิญ · ${r.data.rsvp}`))}</td></tr>`).join('')}</tbody></table></div><button class="btn primary" type="submit" ${mappingDirty || imported ? 'disabled' : ''}>ยืนยันเพิ่มเฉพาะแถวที่เลือก</button>${error}</form>` : ''}`;
  }
  function cateringPage() {
    if (!catering) return '<p>กำลังสรุปข้อมูลอาหาร…</p>';
    return `<p>ข้อมูล ณ ${esc(fmt(catering.generatedAt))} · นับเฉพาะแขกที่ตอบรับมา</p><div class="workspace-summary">${highlightedText('success', `ร่วมงาน ${catering.attending} คน`)} · ${highlightedText(catering.unallocated ? 'warning' : 'success', `ยังไม่ระบุจำนวนเมนู ${catering.unallocated} คน`)}</div><div class="button-row"><a class="btn primary" href="${apiUrl('documents/catering')}" target="_blank" rel="noopener">เปิดเอกสาร PDF ส่งสถานที่</a><a class="btn" href="${apiUrl('guest-tools/catering/export')}">ดาวน์โหลด CSV ส่งสถานที่</a></div><p class="hint">ครอบครัวหลายคนที่มีเพียงข้อความเมนูเดิมจะแสดงเป็นยังไม่ระบุจำนวน กรุณาเปิดแก้แขกเพื่อใส่จำนวนต่อเมนู ข้อจำกัดอาหารเป็นข้อความของทั้งกลุ่ม ควรยืนยันกับแขกก่อนส่งครัว</p><div class="table-scroll"><table class="schedule-table"><thead><tr><th>เมนู</th><th>จำนวน</th></tr></thead><tbody>${catering.meals.map(m => `<tr><td>${esc(m.name)}</td><td>${m.count}</td></tr>`).join('') || '<tr><td colspan="2">ยังไม่มีจำนวนอาหารที่ยืนยัน</td></tr>'}</tbody></table></div><h3>รายละเอียดตามโต๊ะและแขก</h3><div class="table-scroll"><table class="schedule-table"><thead><tr><th>โต๊ะ</th><th>แขก</th><th>จำนวน</th><th>อาหาร</th><th>ค้างระบุ</th><th>ข้อจำกัดอาหาร</th></tr></thead><tbody>${[...catering.rows].sort((a, b) => a.table.localeCompare(b.table, 'th')).map(r => `<tr><td>${esc(r.table)}</td><td>${esc(r.name)}</td><td>${r.attending}</td><td>${r.meals.map(m => `${esc(m.name)} ${m.count}`).join('<br>')}</td><td>${highlightedText(r.unallocated ? 'warning' : 'success', r.unallocated)}</td><td>${r.dietary ? highlightedText('warning', r.dietary) : '—'}</td></tr>`).join('')}</tbody></table></div>`;
  }
  function followupsPage() {
    if (!followups) return '<p>กำลังโหลดคิวติดตาม…</p>';
    const term = followSearch.normalize('NFKC').trim().toLowerCase();
    const rows = followups.rows.filter(r => (followMode === 'all' || r.due) && (!term || `${r.guest.name} ${r.guest.phone} ${r.guest.email}`.normalize('NFKC').toLowerCase().includes(term)))
      .sort((a, b) => Number(b.due) - Number(a.due) || (a.history[0]?.nextDate || '9999').localeCompare(b.history[0]?.nextDate || '9999') || a.guest.name.localeCompare(b.guest.name, 'th'));
    const canAnswer = c.data()?.profile?.access === 'owner' || c.data()?.profile?.access === 'guest_manager';
    const telHref = value => value.replace(/[^\d+]/g, '');
    const sideNames = { bride: 'ฝ่ายเจ้าสาว', groom: 'ฝ่ายเจ้าบ่าว', both: 'ทั้งสองฝ่าย' };
    const quick = (g, value, label) => `<button type="button" class="followup-quick${g.rsvp === value ? ' followup-quick-current' : ''}" data-action="x-g-quick" data-id="${esc(g.id)}" data-value="${value}">${label}</button>`;
    const rowHtml = r => {
      const g = r.guest, last = r.history[0];
      return `<article class="followup-row${r.due ? ' followup-row-due' : ''}">
<div class="followup-main"><h3>${esc(g.name)}</h3><p class="followup-meta">${esc(sideNames[g.side] || 'ทั้งสองฝ่าย')} · เชิญ ${g.seats} ที่นั่ง · ${last ? `${statusBadge('followup', last.outcome, outcomeNames[last.outcome])}${last.nextDate ? ` ติดตามอีกครั้ง ${esc(last.nextDate)}` : ''}` : 'ยังไม่มีบันทึกการติดต่อ'}</p></div>
<div class="followup-contact">${g.phone ? `<a href="tel:${esc(telHref(g.phone))}">โทร ${esc(g.phone)}</a>` : ''}${g.email ? `<a href="mailto:${esc(g.email)}">เมล ${esc(g.email)}</a>` : ''}${!g.phone && !g.email ? '<span class="hint">ยังไม่มีช่องทางติดต่อในรายชื่อ</span>' : ''}</div>
${canAnswer ? `<div class="followup-answer"><span class="followup-answer-label">บันทึกคำตอบทันที</span><div class="followup-quick-group">${quick(g, 'yes', '✓ มางาน')}${quick(g, 'no', '✗ ไม่มา')}</div><label class="followup-count-label">ถ้ามา<input class="followup-count" type="number" data-guest="${esc(g.id)}" value="${Math.min(g.attending || g.seats || 1, g.seats || 1)}" min="1" max="${g.seats || 1}" step="1" aria-label="จำนวนคนที่คาดว่าจะมาของ ${esc(g.name)}"> คน</label></div>` : ''}
<div class="followup-actions">${button('message', 'ข้อความพร้อมลิงก์', g.id)}${button('follow-log', 'บันทึกการติดต่อ', g.id)}<details><summary>ประวัติการติดต่อ (${r.history.length})</summary>${r.history.map(h => `<p>${esc(fmt(h.created))} · ${methodNames[h.method]} · ${statusBadge('followup', h.outcome, outcomeNames[h.outcome])}<br>${esc(h.note)}</p>`).join('') || '<p>ยังไม่มีประวัติ</p>'}</details></div>
</article>`;
    };
    return `${owner() ? `<form id="x-g-settings"><input type="hidden" name="version" value="${followups.settings.version}"><label for="g-rsvp-deadline">วันปิดตอบรับ (ถึง 23:59 น. เวลาไทยของวันที่เลือก)</label><input id="g-rsvp-deadline" type="date" name="rsvpDeadline" value="${esc(followups.settings.rsvpDeadline)}"><button type="submit" class="btn primary">บันทึกวันปิดตอบรับ</button>${error}</form>` : ''}<div class="workspace-summary">${highlightedText(followups.due ? 'warning' : 'success', `ถึงเวลาติดตาม ${followups.due} รายชื่อ`)} · รอตอบทั้งหมด ${followups.rows.length} รายชื่อ · ${fmt(followups.today)} เป็นต้นไป</div><div class="button-row">${button('follow-all', 'ดูทั้งหมด')}${button('follow-due', 'เฉพาะที่ถึงเวลาติดตาม')}<a class="btn" href="${apiUrl('documents/followups')}" target="_blank" rel="noopener">เปิดเอกสาร PDF คิวติดตาม</a></div><form id="x-g-follow-search" class="guest-filter"><input name="search" value="${esc(followSearch)}" placeholder="ค้นชื่อ โทรศัพท์ หรืออีเมลในคิวติดตาม" aria-label="ค้นแขกในคิวติดตาม"><button class="btn" type="submit">ค้นหา</button>${error}</form><p class="hint">หลังวันปิดตอบรับ แขกเปิดดูข้อมูลได้ ส่วนคู่บ่าวสาวและผู้ช่วยงานยังบันทึกคำตอบแทนแขกได้เสมอ — กด “✓ มางาน” หรือ “✗ ไม่มา” ตรงบรรทัดของแขกได้เลย ไม่ต้องเปิดฟอร์มรายชื่อ แขกที่บันทึกแล้วจะหลุดจากคิวรอตอบทันที</p>${canAnswer ? '' : '<p class="hint">สิทธิ์นี้อ่านอย่างเดียว จึงบันทึกคำตอบแทนแขกไม่ได้ แต่ดูสถานะและประวัติได้</p>'}<div class="followup-queue">${rows.map(rowHtml).join('') || '<p class="empty">ไม่มีแขกค้างในตัวกรองนี้ 🎉</p>'}</div>`;
  }
  function checkinPage() {
    if (!reception) return '<p>กำลังโหลดรายชื่อสำหรับทีมต้อนรับ…</p>';
    const s = c.data()?.settings || {};
    return `<div class="workspace-summary">${highlightedText('success', `มาถึง ${reception.arrived}/${reception.total} คน`)} · ${highlightedText(reception.remaining ? 'warning' : 'success', `ยังไม่มาถึง ${reception.remaining} คน`)}</div>${owner() ? `<form id="x-g-settings"><input type="hidden" name="version" value="${s.version}"><label><input type="checkbox" name="selfCheckinEnabled" ${s.selfCheckinEnabled ? 'checked' : ''}> ให้แขกยืนยันเช็กอินเองจากหน้า RSVP</label><label><input type="checkbox" name="seatLookupEnabled" ${s.seatLookupEnabled ? 'checked' : ''}> เปิดลิงก์ให้แขกค้นหาโต๊ะด้วยตัวเอง (สำหรับพิมพ์ QR ติดหน้างาน)</label><button class="btn" type="submit">บันทึกการตั้งค่า</button>${error}</form>${s.token && s.seatLookupEnabled ? `<div class="seat-lookup-box"><p>ลิงก์ค้นหาโต๊ะพร้อมใช้แล้ว — กดคัดลอกไปส่งในแชต หรือพิมพ์ QR นี้ติดไว้หน้างาน</p><div class="button-row">${button('seat-link', 'คัดลอกลิงก์หาโต๊ะ', s.token)}<a class="btn" href="${apiUrl('guest-tools/seat-qr.svg')}" target="_blank" rel="noopener">เปิด QR สำหรับพิมพ์</a></div></div>` : ''}` : ''}<div class="button-row">${button('camera-start', 'เปิดกล้องสแกน QR')}${button('camera-stop', 'ปิดกล้อง')}</div><video id="g-scanner" muted playsinline aria-label="กล้องสแกน QR" ${stream ? '' : 'hidden'}></video><form id="x-g-scan-image"><label for="g-qr-image">หรือเลือกรูป QR</label><input id="g-qr-image" name="file" type="file" accept="image/*" required><button class="btn" type="submit">อ่าน QR จากภาพ</button>${error}</form><form id="x-g-scan"><label for="g-scan-code">วางลิงก์หรือข้อความจาก QR</label><input id="g-scan-code" name="code" required maxlength="10000"><button class="btn" type="submit">เปิดข้อมูลแขก</button>${error}</form><form id="x-g-checkin-search" class="guest-filter"><input name="search" value="${esc(search)}" placeholder="ค้นชื่อแขก" aria-label="ค้นชื่อแขก"><select name="status" aria-label="สถานะเช็กอิน">${[['all', 'ทุกสถานะ'], ['waiting', 'ยังไม่มา'], ['partial', 'มาบางคน'], ['complete', 'มาครบ']].map(([v, t]) => option(v, t, status)).join('')}</select><button class="btn" type="submit">ค้นหา</button>${error}</form><div class="workspace-list">${reception.guests.map(g => `<article><h3>${esc(g.name)}</h3><p>โต๊ะ ${esc(g.table || 'รอจัดโต๊ะ')} · ${statusBadge('checkin', checkinStatus(g), g.rsvp === 'yes' ? `มาถึง ${g.checkedCount}/${g.attending} คน` : g.rsvp === 'pending' ? 'ยังไม่ยืนยันร่วมงาน' : 'แจ้งไม่ร่วมงาน')}</p>${g.rsvp === 'yes' && c.canCheckin() ? `<div class="checkin-actions">${g.checkedCount < g.attending ? button('arrive-all', g.checkedCount ? `✓ มาครบ ${g.attending} คน` : '✓ เช็กอินทั้งกลุ่ม', g.id) : ''}${g.checkedCount > 0 && g.checkedCount < g.attending ? button('arrive-plus', '+1 คนมาถึง', g.id) : ''}${button('arrive', g.checkedCount === g.attending ? 'แก้จำนวนที่มาถึง' : 'มาบางส่วน…', g.id)}</div>` : ''}</article>`).join('') || '<p>ไม่พบแขกตามตัวกรอง</p>'}</div>`;
  }
  function page(tab) { return ({ import: importPage, catering: cateringPage, followups: followupsPage, checkin: checkinPage })[tab](); }
  function form(title, id, content, guest = '') { openModal(title, 'ตรวจข้อมูลแล้วกดบันทึก', `<form id="x-g-${id}" data-id="${esc(guest)}"><div class="form-grid">${content}</div>${error}<div class="modal-actions"><button class="btn" type="button" data-modal-action="close">ยกเลิก</button><button class="btn primary" type="submit">บันทึก</button></div></form>`); }
  function arriveForm(g) {
    if (!c.canCheckin()) throw new Error('สิทธิ์นี้อ่านอย่างเดียว');
    if (g.rsvp !== 'yes') throw new Error('ยืนยันร่วมงานในรายชื่อแขกก่อนเช็กอิน');
    form(g.checkedCount === g.attending ? 'แขกนี้เช็กอินครบแล้ว' : `เช็กอิน ${g.name}`, 'arrive', `<input type="hidden" name="version" value="${g.version}"><input type="hidden" name="requestId" value="${crypto.randomUUID()}"><p class="full">โต๊ะ ${esc(g.table || 'ยังไม่จัด')} · ขณะนี้มาถึง ${g.checkedCount}/${g.attending} คน</p><label for="g-arrive-count">จำนวนที่มาถึงรวมแล้ว (ไม่ใช่จำนวนที่เพิ่ม)</label><input id="g-arrive-count" type="number" name="count" min="0" max="${g.attending}" step="1" value="${g.checkedCount || g.attending}" required><p class="hint full">ครอบครัวมาไม่พร้อมกัน ให้บันทึกยอดรวมที่มาถึงจริง ใส่ 0 เมื่อต้องการยกเลิกเช็กอิน</p>`, g.id);
  }
  async function qrDecoder() {
    if (window.jsQR) return window.jsQR;
    if (!decoder) decoder = new Promise((resolve, reject) => { const s = document.createElement('script'); s.src = assetUrl('qr-reader.js'); s.onload = () => resolve(window.jsQR); s.onerror = () => { decoder = null; reject(new Error('โหลดตัวอ่าน QR ไม่สำเร็จ')); }; document.head.append(s); });
    return decoder;
  }
  function stopCamera() { cameraVersion++; clearTimeout(frame); stream?.getTracks().forEach(t => t.stop()); stream = null; const v = document.getElementById('g-scanner'); if (v) { v.srcObject = null; v.hidden = true; } }
  function afterRender() { if (c.active() !== 'checkin') { stopCamera(); return; } const v = document.getElementById('g-scanner'); if (v && stream && v.srcObject !== stream) { v.srcObject = stream; v.hidden = false; v.play().catch(() => {}); } }
  async function startCamera() {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new Error('เปิดเว็บผ่าน HTTPS หรือ localhost และอนุญาตกล้อง หรือเลือกภาพ QR / ค้นชื่อแทน');
    stopCamera(); const version = cameraVersion;
    const decode = await qrDecoder();
    let next;
    try { next = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 640 } }, audio: false }); }
    catch (e) { throw new Error(e.name === 'NotAllowedError' ? 'กรุณาอนุญาตกล้องในเบราว์เซอร์ หรือเลือกรูป QR / ค้นชื่อแทน' : 'เปิดกล้องไม่สำเร็จ กรุณาตรวจว่าอุปกรณ์มีกล้องและไม่ได้ใช้อยู่กับโปรแกรมอื่น หรือเลือกรูป QR / ค้นชื่อแทน'); }
    if (version !== cameraVersion || c.active() !== 'checkin') { next.getTracks().forEach(t => t.stop()); return; }
    stream = next; afterRender();
    const canvas = document.createElement('canvas'), context = canvas.getContext('2d', { willReadFrequently: true });
    const tick = async () => {
      if (!stream || version !== cameraVersion) return;
      const v = document.getElementById('g-scanner');
      if (v?.readyState >= 2 && v.videoWidth) {
        canvas.width = Math.min(v.videoWidth, 640); canvas.height = Math.round(canvas.width * v.videoHeight / v.videoWidth); context.drawImage(v, 0, 0, canvas.width, canvas.height);
        const result = decode(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
        if (result) { stopCamera(); try { const current = generation; const g = await api('checkin/scan', 'POST', { code: result.data }); if (current === generation) arriveForm(g); } catch (e) { toast(e.message, 'danger'); } return; }
      }
      frame = setTimeout(tick, 200);
    };
    frame = setTimeout(tick, 200);
  }
  async function click(el) {
    const action = el.dataset.action.replace('x-g-', ''), id = el.dataset.id;
    if (action === 'show-guests') return c.showGuests();
    if (action === 'print') return window.print();
    if (action === 'follow-all' || action === 'follow-due') { followMode = action === 'follow-due' ? 'due' : 'all'; return c.render(); }
    if (action === 'quick') {
      if (busy) return;
      const row = followups?.rows.find(r => r.guest.id === id);
      if (!row) return toast('ไม่พบแขกรายการนี้แล้ว กรุณาอัปเดตข้อมูล', 'warning');
      const g = row.guest, value = el.dataset.value;
      if (!['yes', 'no'].includes(value)) return;
      if (g.rsvp === value) return toast('บันทึกคำตอบนี้ไว้แล้ว', 'success');
      const count = Number(document.querySelector(`.followup-count[data-guest="${id}"]`)?.value || 0);
      const attending = value === 'yes' ? Math.min(Math.max(count || g.seats || 1, 1), g.seats || 1) : 0;
      busy = true; el.disabled = true;
      try {
        await api(`manage/guests/${id}`, 'PATCH', { version: g.version, rsvp: value, attending });
        await c.changed();
        toast(value === 'yes' ? `บันทึกแล้ว · ${g.name} มาร่วมงาน ${attending} คน` : `บันทึกแล้ว · ${g.name} ไม่ร่วมงาน`, 'success');
      } catch (e) { toast(e.message, 'danger'); await load('followups'); }
      finally { busy = false; }
      return;
    }
    if (action === 'arrive-all' || action === 'arrive-plus') {
      const g = reception?.guests.find(x => x.id === id);
      if (!g) return toast('ไม่พบแขกรายการนี้แล้ว กรุณากดอัปเดตข้อมูล', 'warning');
      if (!c.canCheckin()) return toast('สิทธิ์นี้เช็กอินไม่ได้', 'warning');
      if (g.rsvp !== 'yes') return toast('ยืนยันร่วมงานในรายชื่อแขกก่อนเช็กอิน', 'warning');
      const count = action === 'arrive-all' ? g.attending : Math.min(g.attending, g.checkedCount + 1);
      if (busy) return;
      busy = true; el.disabled = true;
      try {
        await api(`checkin/${id}`, 'POST', { version: g.version, count, requestId: crypto.randomUUID() });
        await c.changed();
        toast(count === g.attending ? `เช็กอินครบแล้ว · ${g.name} ${g.attending} คน` : `เช็กอินแล้ว · ${g.name} มาถึง ${count}/${g.attending} คน`, 'success');
      } catch (e) {
        el.disabled = false;
        toast(e.message, 'danger');
        await load('checkin');
      } finally { busy = false; }
      return;
    }
    if (action === 'seat-link') { openModal('ลิงก์ค้นหาโต๊ะสำหรับแขก', 'ส่งลิงก์นี้ให้ทีมหน้างาน หรือฝังใน LINE Official', `<input id="x-share-url" readonly value="${esc(`${appOrigin()}/#seat=${id}`)}"><button class="btn" type="button" data-action="x-copy">คัดลอกลิงก์</button>`); return; }
    if (action === 'message') { const result = await api(`guest-tools/message/${id}`); openModal('ข้อความสำหรับติดตามแขก', 'คัดลอกแล้วเลือกส่งให้แขกด้วยตัวเอง', `<textarea id="x-share-url" readonly rows="7">${esc(result.text)}</textarea><button class="btn" type="button" data-action="x-copy">คัดลอกข้อความ</button>`); return; }
    if (action === 'follow-log') return form('บันทึกการติดตามแขก', 'follow-log', `<label>ช่องทาง<select name="method">${Object.entries(methodNames).map(([v, t]) => option(v, t, 'line')).join('')}</select></label><label>ผลการติดต่อ<select name="outcome">${Object.entries(outcomeNames).map(([v, t]) => option(v, t, 'sent')).join('')}</select></label><label>ติดตามอีกครั้ง<input name="nextDate" type="date"></label><label class="full">บันทึก<textarea name="note" maxlength="1000"></textarea></label>`, id);
    if (action === 'arrive') return arriveForm(reception.guests.find(g => g.id === id));
    if (action === 'camera-start') return startCamera();
    if (action === 'camera-stop') return stopCamera();
  }
  async function submit(formEl) {
    if (busy) return; busy = true; const version = generation, kind = formEl.getAttribute('id').slice(4), b = Object.fromEntries(new FormData(formEl));
    const btn = formEl.querySelector('button[type=submit]'); if (btn) btn.disabled = true;
    try {
      if (kind === 'import' || kind === 'map') {
        if (kind === 'import') { const file = formEl.elements.namedItem('file').files[0]; if (!file || file.size > 500000) throw new Error('เลือก CSV แบบ UTF-8 ไม่เกิน 500 KB'); try { source = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()); } catch { throw new Error('กรุณาบันทึก CSV แบบ UTF-8 ก่อนนำเข้า'); } }
        const next = await api('guest-tools/import/preview', 'POST', { csv: source, ...(kind === 'map' ? { mapping: Object.fromEntries(Object.entries(b).map(([k, v]) => [k, Number(v)])) } : {}) });
        if (version !== generation) return; preview = next; imported = null; mappingDirty = false; delete formEl.dataset.dirty; c.render(); return;
      }
      if (kind === 'apply') { if (mappingDirty) throw new Error('อัปเดตตัวอย่างตามคอลัมน์ก่อนนำเข้า'); const result = await api('guest-tools/import/apply', 'POST', { id: preview.id, selected: new FormData(formEl).getAll('selected').map(Number) }); if (version !== generation) return; imported = result.ids; }
      else if (kind === 'export') { const a = document.createElement('a'); a.href = `${apiUrl('guest-tools/export')}?${new URLSearchParams(b)}`; a.click(); return; }
      else if (kind === 'settings') { const settings = { version: Number(b.version) }; if (formEl.elements.namedItem('rsvpDeadline')) settings.rsvpDeadline = b.rsvpDeadline; if (formEl.elements.namedItem('selfCheckinEnabled')) settings.selfCheckinEnabled = b.selfCheckinEnabled === 'on'; if (formEl.elements.namedItem('seatLookupEnabled')) settings.seatLookupEnabled = b.seatLookupEnabled === 'on'; await api('manage/settings', 'PATCH', settings); }
      else if (kind === 'follow-log') await api(`guest-tools/followups/${formEl.dataset.id}`, 'POST', b);
      else if (kind === 'follow-search') { followSearch = String(b.search || ''); }
      else if (kind === 'checkin-search') { search = b.search; status = b.status; }
      else if (kind === 'scan' || kind === 'scan-image') {
        let code = b.code;
        if (kind === 'scan-image') {
          const file = formEl.elements.namedItem('file').files[0]; if (!file || file.size > 10000000) throw new Error('เลือกรูป QR ไม่เกิน 10 MB');
          const decode = await qrDecoder(), url = URL.createObjectURL(file), img = new Image();
          try { await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = () => reject(new Error('เปิดรูปไม่สำเร็จ')); img.src = url; }); const canvas = document.createElement('canvas'); const scale = Math.min(1, 1600 / Math.max(img.width, img.height)); canvas.width = Math.max(1, Math.round(img.width * scale)); canvas.height = Math.max(1, Math.round(img.height * scale)); const ctx = canvas.getContext('2d'); ctx.drawImage(img, 0, 0, canvas.width, canvas.height); code = decode(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)?.data; if (!code) throw new Error('ไม่พบ QR ในภาพ ลองภาพที่คมชัดขึ้นหรือค้นชื่อแขก'); } finally { URL.revokeObjectURL(url); }
        }
        const g = await api('checkin/scan', 'POST', { code }); if (version !== generation) return; delete formEl.dataset.dirty; arriveForm(g); return;
      } else if (kind === 'arrive') await api(`checkin/${formEl.dataset.id}`, 'POST', { version: Number(b.version), count: Number(b.count), requestId: b.requestId });
      if (version !== generation) return; delete formEl.dataset.dirty; document.getElementById('modal').close(); busy = false; await c.changed(); toast('บันทึกแล้ว', 'success');
    } catch (e) { if (version !== generation) return; const target = formEl.querySelector('.form-error'); if (target) target.textContent = e.message; else toast(e.message, 'danger'); }
    finally { if (version === generation) busy = false; if (btn?.isConnected && !(kind === 'apply' && imported)) btn.disabled = false; }
  }
  document.addEventListener('change', e => { if (e.target.form?.getAttribute('id') === 'x-g-map') { mappingDirty = true; const btn = document.querySelector('#x-g-apply button'); if (btn) btn.disabled = true; } });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopCamera(); });
  return { page, load, click, submit, afterRender, reset() { generation++; loading = false; busy = false; preview = null; source = ''; imported = null; catering = null; followups = null; reception = null; mappingDirty = false; search = ''; status = 'all'; followMode = 'all'; followSearch = ''; stopCamera(); } };
}
