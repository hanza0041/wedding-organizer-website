import { statusBadge, highlightedText, statusLegend } from './semantic-ui.js';
import { createOperations } from './operations.js';
import { createGuestTools } from './guest-tools.js';
import { parseMealCounts, mealCountsText, plannedSeats } from './guest-utils.js';
import { createGuestSummary } from './guest-summary.js';
import { visibleMenuGroups, allowedWorkspaceTabs } from './navigation.js';
import { accessRoles, canAccess } from './permissions.js';
import { tableChoices, tableSelectOptions, tableCards } from './table-picker.js';
import { createSeatingViews } from './seating-views.js';
import { publicEventHtml, seatPageHtml, seatResultsHtml, googleRoomsHtml } from './public-pages.js';
import { apiUrl, homePath, appOrigin } from './ui-helpers.js';
export function createWorkspace(c) {
  const { api, esc, toast, openModal } = c;
  const guestSummary = createGuestSummary({ esc, render: c.render });
  let data = null, manageEtag = '', tab = 'guests', loading = false, busy = false, proposal = null, backupKey = '', backupItems = [], publicData = null, publicKind = '', publicToken = '', pendingGoogle = '', generation = 0, dragGuestId = '';
  const roleNames = Object.fromEntries(Object.entries(accessRoles).map(([id, role]) => [id, role.label]));
  const tabEmojis = { readiness: '☑️', daypack: '📁', people: '👥', history: '🕓', portals: '🔗', guests: '👥', import: '📥', catering: '🍽️', followups: '📞', seating: '🪑', 'seating-status': '📋', vendors: '🏛️', timeline: '⏱️', gifts: '🎁', photos: '🗂️', event: '💌', account: '🔐', backups: '🛡️', sync: '🗓️', ai: '✨' };
  const labels = { readiness: 'ความพร้อมวันงาน', daypack: 'ชุดเอกสารวันงาน', people: 'ผู้ช่วยและเงื่อนไขงาน', history: 'ประวัติ/ถังขยะ', portals: 'หน้าผู้ให้บริการ', guests: 'รายชื่อแขก', import: 'นำเข้า/ส่งออกแขก', catering: 'สรุปอาหาร', followups: 'ติดตาม RSVP', seating: 'จัดโต๊ะและที่นั่งร่าง', 'seating-status': 'สถานะแขกแยกตามโต๊ะ', vendors: 'สถานที่/ทีมงาน', timeline: 'กำหนดการวันงาน', gifts: 'ซองและของขวัญ', photos: 'ภาพและเอกสาร', event: 'หน้าเชิญแขก', account: 'บัญชีและสิทธิ์', backups: 'สำรอง/กู้คืน', sync: 'Google Calendar', ai: 'ประวัติและเครื่องมือ AI' };
  const kinds = { guests: 'guests', seating: 'tables', 'seating-status': 'guests', vendors: 'vendors', timeline: 'timeline', gifts: 'gifts' };
  const activeTool = () => c.activePage?.() === 'checkin' ? 'checkin' : tab;
  const guestTools = createGuestTools({ ...c, data: () => data, active: activeTool, changed, showGuests: () => { tab = 'guests'; c.render(); }, canCheckin: () => canAccess(data?.profile.access, 'checkin') });
  const activeOperation = () => c.activePage?.() === 'readiness' ? 'readiness' : c.activePage?.() === 'workspace' ? tab : null;
  const operations = createOperations({ ...c, data: () => data, active: activeOperation, changed, backupKey: () => backupKey, backups: () => backupItems, jump: async value => { if (value === 'calendar') return c.showCalendar(); tab = value; c.showWorkspace(); await load(); } });
  const option = (value, label, selected) => `<option value="${esc(value)}" ${String(value) === String(selected) ? 'selected' : ''}>${esc(label)}</option>`;
  const input = (key, label, value = '', type = 'text', options = null) => `<div class="form-group ${type === 'textarea' ? 'full' : ''}"><label for="x-${key}">${label}</label>${options ? `<select id="x-${key}" name="${key}">${options.map(([v, t]) => option(v, t, value)).join('')}</select>` : type === 'textarea' ? `<textarea id="x-${key}" name="${key}" rows="3" maxlength="${key === 'text' ? 14000 : 4000}">${esc(value)}</textarea>` : type === 'checkbox' ? `<input id="x-${key}" type="checkbox" name="${key}" ${value ? 'checked' : ''}>` : `<input id="x-${key}" name="${key}" type="${type}" value="${esc(value)}" ${type === 'password' ? 'minlength="12" maxlength="256" autocomplete="current-password"' : ''} ${type === 'number' ? 'min="0" step="1"' : ''}>`}</div>`;
  const button = (action, label, id = '', extra = '') => `<button type="button" class="btn" data-action="x-${action}" data-id="${esc(id)}" ${extra}>${label}</button>`;
  const empty = text => `<p class="empty">${text}</p>`;
  const amount = value => new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2 }).format((value || 0) / 100);
  const owner = () => data?.profile.access === 'owner';
  const can = kind => canAccess(data?.profile.access, kind);
  const seatingViews = createSeatingViews({ esc, button, can, render: c.render, guestChip: g => guestChip(g) });
  async function load(render = true) {
    if (loading || busy || c.isDemo() || publicKind) return;
    loading = true;
    const version = generation;
    try {
      const res = await api('manage', 'GET', undefined, { withEtag: true, headers: !render && manageEtag ? { 'If-None-Match': manageEtag } : {} });
      if (version !== generation) return;
      let changed = false;
      if (!res?.__notModified) {
        const hasEnvelope = Boolean(res && Object.hasOwn(res, '__etag'));
        const next = hasEnvelope ? res.data : res;
        manageEtag = hasEnvelope ? (res.__etag || '') : '';
        changed = JSON.stringify(next) !== JSON.stringify(data);
        data = next;
      }
      if (render || changed && c.isVisible()) c.render();
      if (render || changed) syncTableControls();
      await guestTools.load(activeTool(), render);
      await operations.load(activeOperation(), render);
    }
    catch (e) { if (render) toast(e.message, 'danger'); }
    finally { if (version === generation) loading = false; }
  }
  const fullUrl = (kind, token) => `${appOrigin()}/#${kind}=${token}`;
  function share(kind, token) { const url = fullUrl(kind, token); openModal('ลิงก์สำหรับผู้รับ', 'ส่งให้เฉพาะแขกหรือสมาชิกที่ต้องการ', `<input class="share-input" id="x-share-url" readonly value="${esc(url)}"><div class="qr-box">${['event', 'guest'].includes(kind) ? `<img src="${apiUrl(`public/${kind}/${encodeURIComponent(token)}/qr`)}" width="220" height="220" alt="QR code สำหรับเปิดลิงก์">` : ''}</div><p class="hint">ลิงก์แขกใช้ตอบรับและเช็กอินเฉพาะคนนี้ ส่วนลิงก์ผู้ช่วยหนึ่งลิงก์ใช้เข้าได้หลายคนภายใน 7 วัน หรือจนกว่าเจ้าของจะยกเลิกลิงก์</p>${button('copy', 'คัดลอกลิงก์')}`); }
  function form(title, id, content, recordId = '') { openModal(title, 'ตรวจข้อมูลแล้วกดบันทึก', `<form id="x-${id}" data-id="${esc(recordId)}"><div class="form-grid">${content}</div><p class="form-error" role="alert"></p><div class="modal-actions"><button class="btn" type="button" data-modal-action="close">ยกเลิก</button><button class="btn primary" type="submit">บันทึก</button></div></form>`); }
  function draftGuest(formEl) {
    const old = data.guests.find(g => g.id === formEl.dataset.id) || {};
    const field = key => formEl.elements.namedItem(key)?.value;
    return { ...old, seats: Number(field('seats') ?? old.seats ?? 1), rsvp: field('rsvp') ?? old.rsvp ?? 'pending', attending: Number(field('attending') ?? old.attending ?? 1) };
  }
  function syncGuestTableSelect(formEl) {
    const select = formEl.elements.namedItem('tableId');
    if (!select || !data) return true;
    const guest = draftGuest(formEl), selected = select.value;
    const choices = tableChoices(data.tables, data.guests, guest), choice = choices.find(t => t.id === selected);
    select.innerHTML = tableSelectOptions(choices, selected);
    if (selected && !choice) select.insertAdjacentHTML('beforeend', `<option value="${esc(selected)}" selected disabled>ไม่พบโต๊ะนี้ กรุณาเลือกใหม่</option>`);
    const stale = guest.id && Number(formEl.elements.namedItem('version').value) !== guest.version;
    const valid = !stale && (!selected || Boolean(choice?.available));
    const message = stale ? 'ข้อมูลแขกเปลี่ยนจากอีกเครื่องแล้ว กรุณาปิดแบบฟอร์มแล้วเปิดใหม่' : selected && !choice?.available ? `เลือกโต๊ะอื่นก่อนบันทึก: ${choice?.reason || 'ไม่พบโต๊ะนี้'}` : `กลุ่มนี้ใช้ ${plannedSeats(guest)} ที่นั่ง · นับรวมแขกยืนยันและที่นั่งร่าง โต๊ะเต็มหรือที่นั่งไม่พอจะเลือกไม่ได้`;
    select.setCustomValidity(valid ? '' : message);
    const help = formEl.querySelector('[data-table-select-help]');
    if (help) { help.textContent = message; help.className = `table-select-help text-tone-${valid ? 'info' : 'warning'}`; }
    const attending = formEl.elements.namedItem('attending');
    const seats = formEl.elements.namedItem('seats'); if (seats) { seats.min = '1'; seats.max = '20'; }
    if (attending) { attending.min = '1'; attending.max = String(guest.seats); attending.disabled = guest.rsvp !== 'yes'; attending.closest('.form-group').hidden = guest.rsvp !== 'yes'; }
    const save = formEl.querySelector('button[type="submit"]'); if (save) save.disabled = busy || !valid;
    return valid;
  }
  function filterTableCards(formEl) {
    const search = (formEl.querySelector('[data-table-search]')?.value || '').normalize('NFKC').trim().toLowerCase();
    let matches = 0;
    formEl.querySelectorAll('[data-table-choice-name]').forEach(card => { card.hidden = !card.dataset.tableChoiceName.normalize('NFKC').toLowerCase().includes(search); if (!card.hidden) matches++; });
    const empty = formEl.querySelector('[data-table-picker-empty]'); if (empty) { empty.hidden = matches > 0; empty.textContent = search ? 'ไม่มีโต๊ะตรงกับคำค้น ลองค้นชื่ออื่น' : 'ยังไม่มีโต๊ะในแผน'; }
  }
  function syncQuickTablePicker(formEl, rebuild = true) {
    const guest = data?.guests.find(g => g.id === formEl.dataset.id);
    if (!guest) { formEl.querySelector('[data-table-picker-selection]').textContent = 'รายชื่อนี้ถูกลบแล้ว กรุณาปิดหน้าต่างและอัปเดตรายชื่อ'; formEl.querySelector('button[type="submit"]').disabled = true; return false; }
    const selected = formEl.dataset.selected ?? guest.tableId ?? '';
    const choices = tableChoices(data.tables, data.guests, guest), choice = choices.find(t => t.id === selected);
    const stale = Number(formEl.elements.namedItem('version').value) !== guest.version;
    const valid = !stale && (!selected || Boolean(choice?.available));
    if (rebuild) {
      const focus = formEl.querySelector('[name="tableId"]:focus')?.value;
      formEl.querySelector('[data-table-picker-grid]').innerHTML = tableCards(choices, selected);
      if (focus !== undefined) [...formEl.querySelectorAll('[name="tableId"]')].find(input => input.value === focus)?.focus({ preventScroll: true });
      filterTableCards(formEl);
    }
    const summary = formEl.querySelector('[data-table-picker-selection]');
    summary.textContent = stale ? 'ข้อมูลแขกเปลี่ยนแล้ว กดโหลดข้อมูลล่าสุดก่อนเลือกอีกครั้ง' : !selected ? 'ยังไม่จัดโต๊ะ · สามารถเลือกภายหลังได้' : !choice?.available ? `ยังบันทึกไม่ได้: ${choice?.name || 'โต๊ะที่เลือก'} · ${choice?.reason || 'ไม่พบโต๊ะนี้'}` : `เลือก ${choice.name} · กลุ่มนี้ ${choice.required} ที่นั่ง · หลังจัดจะใช้ ${choice.occupied + choice.required}/${choice.capacity} ที่นั่ง`;
    summary.className = `table-picker-selection text-tone-${valid ? 'info' : 'warning'}`;
    const save = formEl.querySelector('button[type="submit"]'); if (save) save.disabled = busy || !valid;
    return valid;
  }
  function syncTableControls() {
    if (typeof document === 'undefined' || !document.getElementById) return;
    const quick = document.getElementById('x-assign-table'); if (quick) syncQuickTablePicker(quick);
    const guestForm = document.getElementById('x-record-guests'); if (guestForm) syncGuestTableSelect(guestForm);
  }
  async function openTablePicker(id) {
    if (!can('guests')) return toast('สิทธิ์นี้เลือกโต๊ะไม่ได้', 'warning');
    await load(false);
    const guest = data.guests.find(g => g.id === id); if (!guest) return toast('ไม่พบแขกนี้ กรุณาอัปเดตรายชื่อ', 'warning');
    form('เลือกโต๊ะให้แขก', 'assign-table', `${input('version', '', guest.version, 'hidden')}<fieldset class="table-picker"><legend>${esc(guest.name)} · ${plannedSeats(guest)} ที่นั่ง</legend><p class="table-picker-intro">${statusBadge('guest', guest.rsvp, { yes: 'ยืนยันแล้ว', pending: 'รอตอบรับ · ร่างที่นั่ง', no: 'ไม่ร่วมงาน · ไม่ใช้ที่นั่ง' }[guest.rsvp])} เลือกโต๊ะจากจำนวนที่ว่าง โดยนับรวมที่นั่งร่างด้วย</p><label class="table-picker-search">ค้นชื่อโต๊ะ<input type="search" data-table-search placeholder="เช่น ญาติเจ้าสาว หรือ Arise" autocomplete="off"></label><div class="table-picker-grid" data-table-picker-grid>${tableCards(tableChoices(data.tables, data.guests, guest), guest.tableId)}</div><p class="table-picker-empty" data-table-picker-empty hidden></p><p data-table-picker-selection role="status" aria-live="polite"></p>${button('picker-reload', 'โหลดข้อมูลล่าสุด', guest.id)}</fieldset>`, id);
    const formEl = document.getElementById('x-assign-table'); formEl.dataset.selected = guest.tableId || ''; syncQuickTablePicker(formEl, false);
  }
  function recordForm(kind, id = '') {
    const row = id ? data[kind].find(r => r.id === id) : {}; if (!row) return;
    let fields = input('version', '', row.version || 0, 'hidden');
    if (kind === 'guests') fields += input('name', 'ชื่อแขก/ครอบครัว', row.name) + input('side', 'ฝ่าย', row.side || 'both', 'text', [['both', 'ทั้งสองฝ่าย'], ['bride', 'เจ้าสาว'], ['groom', 'เจ้าบ่าว']]) + input('seats', 'จำนวนที่เชิญ', row.seats || 1, 'number') + input('rsvp', 'การตอบรับ', row.rsvp || 'pending', 'text', [['pending', 'รอตอบ'], ['yes', 'มา'], ['no', 'ไม่มา']]) + input('attending', 'จำนวนที่มา', row.attending || 1, 'number') + `<div class="form-group full"><label for="x-tableId">เลือกโต๊ะ</label><select id="x-tableId" name="tableId" aria-describedby="guest-table-help">${tableSelectOptions(tableChoices(data.tables, data.guests, { ...row, seats: row.seats || 1, rsvp: row.rsvp || 'pending', attending: row.attending || 1 }), row.tableId || '')}</select><p id="guest-table-help" class="table-select-help" data-table-select-help aria-live="polite"></p></div>` + input('meal', 'ข้อความเมนูเดิม / เมนูของแขกที่มาคนเดียว', row.meal) + input('mealCountsText', 'จำนวนต่อเมนู เช่น ปลา=2 หนึ่งเมนูต่อบรรทัด', mealCountsText(row.mealCounts), 'textarea') + input('dietary', 'แพ้อาหาร/ข้อจำกัด', row.dietary) + input('phone', 'โทรศัพท์', row.phone) + input('email', 'อีเมล', row.email, 'email');
    if (kind === 'tables') fields += input('name', 'ชื่อ/เลขโต๊ะ', row.name) + input('capacity', 'จำนวนที่นั่ง', row.capacity || 10, 'number');
    if (kind === 'vendors') fields += input('name', 'ชื่อสถานที่/ทีมงาน', row.name) + input('category', 'ประเภท', row.category) + input('contact', 'คนติดต่อ/เบอร์/LINE', row.contact) + input('price', 'ราคาแพ็กเกจ (บาท)', (row.priceCents || 0) / 100) + input('capacity', 'รองรับแขก (0 = ไม่ระบุ)', row.capacity || 0, 'number') + input('status', 'สถานะ', row.status || 'shortlist', 'text', [['shortlist', 'สนใจ'], ['contacted', 'ติดต่อแล้ว'], ['quoted', 'ได้รับราคา'], ['booked', 'จองแล้ว'], ['declined', 'ไม่เลือก']]) + input('package', 'รวมอะไร/ไม่รวมอะไร/เงื่อนไข', row.package, 'textarea');
    if (kind === 'timeline') fields += input('title', 'ช่วงพิธี/กิจกรรม', row.title) + input('start', 'เริ่ม (เวลาไทย)', row.start || `${c.getState().room.weddingDate}T08:00`, 'datetime-local') + input('end', 'จบ (เวลาไทย)', row.end || `${c.getState().room.weddingDate}T08:30`, 'datetime-local') + input('responsible', 'ผู้ดูแล', row.responsible) + input('contact', 'เบอร์ติดต่อ', row.contact) + input('location', 'สถานที่', row.location) + input('status', 'สถานะ', row.status || 'planned', 'text', [['planned', 'ยังไม่เริ่ม'], ['active', 'กำลังทำ'], ['done', 'เสร็จแล้ว']]);
    if (kind === 'gifts') fields += input('name', 'ชื่อผู้ให้', row.name) + input('guestId', 'เชื่อมรายชื่อแขก', row.guestId || '', 'text', [['', 'ไม่เชื่อม'], ...data.guests.map(g => [g.id, g.name])]) + input('amount', 'ยอดซอง (บาท)', (row.amountCents || 0) / 100) + input('gift', 'ของขวัญ', row.gift) + input('thanked', 'ขอบคุณแล้ว', row.thanked, 'checkbox');
    fields += input('notes', 'หมายเหตุ', row.notes, 'textarea'); form(id ? 'แก้ไขรายการ' : 'เพิ่มรายการ', `record-${kind}`, fields, id);
    if (kind === 'guests') syncTableControls();
  }
  function guestPage() {
    return guestSummary.page(data, can('guests'), can('checkin'));
  }
  function seatingPage() { return seatingViews.work(data); }
  const guestChip = g => `<button class="guest-chip guest-chip-compact ${g.rsvp === 'yes' ? 'guest-chip-confirmed' : 'guest-chip-draft'}" draggable="${can('guests')}" data-guest="${g.id}" data-action="x-assign-table" data-id="${g.id}" title="${esc(g.name)}" aria-label="${esc(g.name)}: ${plannedSeats(g)} ${g.rsvp === 'yes' ? '\u0e04\u0e19' : '\u0e17\u0e35\u0e48\u0e19\u0e31\u0e48\u0e07'} ${g.rsvp === 'yes' ? '\u0e22\u0e37\u0e19\u0e22\u0e31\u0e19\u0e41\u0e25\u0e49\u0e27' : '\u0e23\u0e2d\u0e15\u0e2d\u0e1a\u0e23\u0e31\u0e1a'}"><span class="guest-chip-label">${esc(g.name)}</span><span class="guest-chip-count">${plannedSeats(g)} ${g.rsvp === 'yes' ? '\u0e04\u0e19' : '\u0e17\u0e35\u0e48'}</span><span class="guest-chip-mark" aria-hidden="true">${g.rsvp === 'yes' ? '\u2713' : '\u25f7'}</span></button>`;
  const vendorStatusNames = { shortlist: 'สนใจ', contacted: 'ติดต่อแล้ว', quoted: 'ได้ราคาแล้ว', booked: 'จองแล้ว', declined: 'ไม่เลือก' };
  const vendorNext = { shortlist: 'contacted', contacted: 'quoted', quoted: 'booked' };
  const timelineStatusNames = { planned: 'ยังไม่เริ่ม', active: 'กำลังทำ', done: 'เสร็จแล้ว' };
  const timelineNext = { planned: ['active', '▶ เริ่มช่วงนี้'], active: ['done', '✓ เสร็จแล้ว'], done: ['planned', '↩ ย้อนเป็นยังไม่เริ่ม'] };
  function vendorPage() {
    const group = st => data.vendors.filter(v => (v.status || 'shortlist') === st);
    const bookedTotal = group('booked').reduce((n, v) => n + (v.priceCents || 0), 0);
    const row = v => { const next = vendorNext[v.status || 'shortlist']; return `<tr><td><strong>${esc(v.name)}</strong><p>${esc(v.category)}</p><p>${esc(v.contact)}</p></td><td>${amount(v.priceCents)}</td><td>${v.capacity || '—'}</td><td class="prewrap">${esc(v.package)}</td><td class="vendor-actions">${can('vendors') ? (next ? button('vendor-status', `เลื่อนเป็น${vendorStatusNames[next]}`, v.id, `data-value="${next}"`) : '') + button('edit', 'แก้ไข', v.id, 'data-kind="vendors"') + button('delete', 'ลบ', v.id, 'data-kind="vendors"') : ''}</td></tr>`; };
    return `${can('vendors') ? button('new', 'เพิ่มสถานที่/ทีมงานเพื่อเทียบ', 'vendors') : ''}<div class="workspace-summary">${highlightedText('success', `จองแล้ว ${group('booked').length} ราย`)} · รวมมูลค่าที่จอง ${amount(bookedTotal)} บาท · ${highlightedText(group('quoted').length ? 'info' : 'neutral', `ได้ราคา ${group('quoted').length}`)} · ติดต่อแล้ว ${group('contacted').length} · สนใจ ${group('shortlist').length}${group('declined').length ? ` · ไม่เลือก ${group('declined').length}` : ''}</div><div class="button-row"><a class="btn primary" href="${apiUrl('documents/vendors')}" target="_blank" rel="noopener">เปิดเอกสาร PDF รวมทุกสถานะ</a></div><p class="hint">เรียงจากจองแล้วลงไป กด “เลื่อนเป็น…” เพื่อขยับสถานะทีละขั้นได้ทันที: สนใจ → ติดต่อแล้ว → ได้ราคาแล้ว → จองแล้ว</p>${['booked', 'quoted', 'contacted', 'shortlist', 'declined'].filter(st => group(st).length).map(st => `<h3 class="vendor-group">${statusBadge('vendor', st, vendorStatusNames[st])} ${group(st).length} ราย${st === 'booked' ? ` · รวม ${amount(bookedTotal)} บาท` : ''}</h3><div class="table-scroll"><table class="schedule-table"><thead><tr><th>ชื่อ</th><th>ราคา</th><th>รองรับ</th><th>แพ็กเกจ/เงื่อนไข</th><th>จัดการ</th></tr></thead><tbody>${group(st).map(row).join('')}</tbody></table></div>`).join('') || empty('เพิ่มสถานที่และทีมงานที่ต้องการเทียบ แล้วเลื่อนสถานะตั้งแต่สนใจจนถึงจองแล้ว')}`;
  }
  function timelinePage() {
    const items = [...data.timeline].sort((a, b) => a.start.localeCompare(b.start));
    const count = st => items.filter(t => t.status === st).length;
    return `${can('timeline') ? button('new', 'เพิ่มช่วงกำหนดการ', 'timeline') : ''}<div class="workspace-summary">ทั้งหมด ${items.length} ช่วง · ${highlightedText('success', `เสร็จ ${count('done')}`)} · ${highlightedText('info', `กำลังทำ ${count('active')}`)} · ${highlightedText(count('planned') ? 'warning' : 'success', `ยังไม่เริ่ม ${count('planned')}`)}${data.conflicts.length ? ` · ${highlightedText('danger', `นัดในแผนซ้อนกัน ${data.conflicts.length} คู่`)}` : ''}</div><div class="button-row"><a class="btn primary" href="${apiUrl('documents/timeline')}" target="_blank" rel="noopener">เปิดเอกสาร PDF กำหนดการ</a></div><p class="hint">วันงานกด “▶ เริ่มช่วงนี้” แล้ว “✓ เสร็จแล้ว” ได้เลย ปุ่ม −15/+15 นาที เลื่อนเฉพาะช่วงนี้ ส่วน “เลื่อนช่วงนี้และช่วงถัดไป…” เลื่อนทุกช่วงที่เหลือตามกัน</p><div class="workspace-list">${items.map(t => { const [next, label] = timelineNext[t.status] || []; return `<article class="timeline-${t.status}"><h3>${esc(t.start.replace('T', ' '))} – ${esc(t.end.slice(11))} · ${esc(t.title)}</h3><p>${esc(t.responsible)} ${esc(t.contact)} · ${esc(t.location)}</p><p>${statusBadge('timeline', t.status, timelineStatusNames[t.status])}${t.status !== 'done' && (!t.responsible || !t.contact) ? ` ${highlightedText('warning', 'ยังขาดผู้ดูแล/เบอร์ติดต่อ')}` : ''}</p><div class="button-row">${can('timeline') ? button('timeline-status', label, t.id, `data-value="${next}"`) + button('quick-shift', '−15 นาที', t.id, 'data-value="-15"') + button('quick-shift', '+15 นาที', t.id, 'data-value="15"') + button('edit', 'แก้ไข', t.id, 'data-kind="timeline"') + button('shift', 'เลื่อนช่วงนี้และช่วงถัดไป…', t.id) + button('delete', 'ลบ', t.id, 'data-kind="timeline"') : ''}</div></article>`; }).join('') || empty('เพิ่มช่วงพิธี ผู้ดูแล และเบอร์ติดต่อสำหรับวันงาน')}</div><h3>นัดหมายในแผนที่ชนกัน</h3>${data.conflicts.map(pair => `<p class="form-error">${pair.titles.map(esc).join(' ↔ ')}</p>`).join('') || '<p>ไม่มีนัดหมายของผู้รับผิดชอบเดียวกันซ้อนกัน</p>'}`;
  }
  function giftsPage() { return `${button('new', 'เพิ่มซอง/ของขวัญ', 'gifts')}<div class="button-row"><a class="btn primary" href="${apiUrl('documents/gifts')}" target="_blank" rel="noopener">เปิด PDF ทะเบียนซอง</a></div><p class="hint">ยอดในหน้านี้เป็นทะเบียนซองแยกจากเงินสมทบ ไม่บวกเข้าเงินกองกลางซ้ำโดยอัตโนมัติ</p><div class="workspace-list">${data.gifts.map(g => `<article><h3>${esc(g.name)} · ${amount(g.amountCents)} บาท</h3><p>${esc(g.gift)} · ${statusBadge('gift', g.thanked ? 'thanked' : 'pending', g.thanked ? 'ขอบคุณแล้ว' : 'ยังไม่ได้ขอบคุณ')}</p>${button('edit', 'แก้ไข/ขอบคุณ', g.id, 'data-kind="gifts"')}${button('delete', 'ลบ', g.id, 'data-kind="gifts"')}</article>`).join('') || empty('ยังไม่มีรายการซองหรือของขวัญ')}</div>`; }
  function invitationPage() {
    const heading = '<div class="page-heading"><div><h1><span class="ui-emoji" aria-hidden="true">💌</span>การ์ดเชิญออนไลน์</h1><p>เชื่อมการ์ดเชิญที่เปิดบนเซิร์ฟเวอร์ของคุณ</p></div></div>';
    if (c.isDemo()) return `${heading}<section class="panel workspace-panel"><p>เข้าแผนงานแต่งเพื่อบันทึกลิงก์การ์ดเชิญของคุณ</p>${button('login', 'เข้าแผนเดิมด้วยบัญชี')}</section>`;
    if (!data) return `${heading}<p>กำลังโหลดข้อมูล…</p>${button('reload', 'โหลดข้อมูล')}`;
    const s = data.settings;
    return `${heading}<section class="panel workspace-panel invitation-card"><h2>ลิงก์การ์ดสำหรับส่งให้แขก</h2>${statusBadge('connection', s.cardUrl ? 'connected' : 'disconnected', s.cardUrl ? 'บันทึกลิงก์การ์ดแล้ว' : 'ยังไม่ได้บันทึกลิงก์การ์ด')}${s.cardUrl ? `<p class="invitation-url">${esc(s.cardUrl)}</p><div class="button-row"><a class="btn primary" id="invitation-open" href="${esc(s.cardUrl)}" target="_blank" rel="noopener noreferrer">เปิดการ์ดเชิญ ↗</a>${button('card-share', 'แชร์ลิงก์การ์ด')}</div>` : '<p class="empty">ยังไม่ได้เพิ่มลิงก์การ์ดเชิญ</p>'}${owner() ? `<form id="x-card"><input type="hidden" name="version" value="${s.version}"><div class="form-group"><label for="x-card-url">URL การ์ดเชิญออนไลน์</label><input id="x-card-url" name="cardUrl" type="url" maxlength="2048" value="${esc(s.cardUrl)}" placeholder="https://card.example.com/our-wedding" aria-describedby="card-url-help"><p class="hint" id="card-url-help">วาง URL ของเว็บการ์ดที่เปิดไว้อีกเซิร์ฟเวอร์ รองรับ HTTP และ HTTPS เว้นว่างแล้วบันทึกเพื่อนำลิงก์ออก</p></div><p class="form-error" role="alert"></p><button type="submit" class="btn primary">บันทึกลิงก์การ์ด</button></form>` : ''}</section><section class="panel workspace-panel"><h2>เชื่อมปุ่มตอบรับบนการ์ด</h2><p>คัดลอกโค้ดปุ่มไปใส่เว็บการ์ด แล้วส่งลิงก์ “การ์ดพร้อมปุ่มตอบรับ” จากรายชื่อแขก แขกจะกลับมาตอบรับข้อมูลชุดเดิม</p>${owner() ? button('bridge-code', 'คัดลอกโค้ดปุ่มตอบรับ') : ''}<p class="hint">เปิดเว็บวางแผนผ่าน URL ที่ให้แขกใช้งานก่อนคัดลอกโค้ด</p></section><section class="panel workspace-panel"><h2>เริ่มใช้ตามลำดับ</h2><ol><li>เปิดเซิร์ฟเวอร์การ์ดเชิญของคุณ แล้วคัดลอก URL</li><li>วางลิงก์และกดบันทึกในหน้านี้</li><li>กดเปิดการ์ดเพื่อตรวจสอบ แล้วแชร์ลิงก์ให้แขก</li></ol><p class="hint">URL แบบ localhost ใช้ทดสอบบนเครื่องเดียวกัน สำหรับส่งให้แขกให้ใช้ URL ที่เปิดผ่านอินเทอร์เน็ตได้</p></section>`;
  }
  function photosPage() { return `<p>รองรับ JPG, PNG, PDF และ TXT ไม่เกิน 3 MB ต่อไฟล์ รวม 100 MB ต่อแผน ไฟล์เก็บในฐานข้อมูลเดียวกันและรวมใน snapshot สำรอง</p><form id="x-upload"><div class="form-grid">${input('kind', 'ประเภท', 'document', 'text', [['document', 'เอกสาร'], ['photo', 'ภาพอัลบั้ม']])}${input('vendor', 'เชื่อมสถานที่/ทีมงาน', '', 'text', [['', 'ไม่เชื่อม'], ...data.vendors.map(v => [v.id, v.name])])}<div class="form-group full"><label for="x-upload-file">ไฟล์</label><input id="x-upload-file" name="file" type="file" accept=".pdf,.txt,.jpg,.jpeg,.png" required></div></div><button class="btn primary">อัปโหลด</button></form><div class="photo-grid">${data.files.map(f => `<article>${f.mime.startsWith('image/') ? `<img loading="lazy" src="${apiUrl(`files/${f.id}`)}" alt="${esc(f.name)}">` : ''}<p>${esc(f.name)} · ${Math.ceil(f.size / 1024)} KB</p><p>${statusBadge('photo', f.status, f.status === 'approved' ? 'อนุมัติแล้ว' : 'รออนุมัติ')} · ${esc(data.vendors.find(v => v.id === f.vendor)?.name || '')}</p><a href="${apiUrl(`files/${f.id}`)}" target="_blank" rel="noopener">เปิด/ดาวน์โหลด</a>${f.kind === 'photo' ? button('moderate', f.status === 'approved' ? 'ซ่อนภาพ' : 'อนุมัติภาพ', f.id) : ''}${button('file-delete', 'ลบไฟล์', f.id)}</article>`).join('')}</div>`; }
  function eventPage() { const s = data.settings; return `${statusBadge('connection', s.published ? 'connected' : 'disabled', s.published ? 'เปิดหน้าเชิญแล้ว' : 'ยังไม่เผยแพร่หน้าเชิญ')}<p>แขกเห็นเฉพาะหน้าเชิญของงาน ข้อมูลตอบรับของตัวเอง และภาพที่อนุมัติแล้ว</p><form id="x-event"><input type="hidden" name="version" value="${s.version}"><div class="form-grid">${input('title', 'ชื่องาน', s.title)}${input('dressCode', 'การแต่งกาย', s.dressCode)}${input('story', 'ข้อความต้อนรับ/เรื่องราว', s.story, 'textarea')}${input('parking', 'ที่จอดรถ/การเดินทาง', s.parking, 'textarea')}${input('faq', 'คำถามที่พบบ่อย', s.faq, 'textarea')}${input('published', 'เปิดหน้าเชิญ', s.published, 'checkbox')}${input('photosEnabled', 'เปิดให้แขกส่งภาพ (ต้องอนุมัติก่อนแสดง)', s.photosEnabled, 'checkbox')}</div><button class="btn primary">บันทึกหน้าเชิญ</button></form>${s.published && s.token ? button('event-link', 'ลิงก์หน้าเชิญและ QR สำหรับอัลบั้ม') : ''}`; }
  const expireLabel = value => new Date(value).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  function accountPage() { const p = data.profile; return `<h3>${p.email ? esc(p.email) : 'ยังไม่ผูกบัญชี'} · ${statusBadge('role', p.access, roleNames[p.access])}${p.googleLinked ? ` · ${statusBadge('connection', 'connected', 'เข้าด้วย Google ได้')}` : ''}</h3><p>${esc(accessRoles[p.access]?.description || '')}</p><div class="button-row">${!p.email ? button('register', 'ผูกอีเมลและรหัสผ่านกับแผนนี้') + (p.googleLogin ? button('google-link', 'ผูกบัญชีด้วย Google กับแผนนี้') : '') : ''}${button('login', 'เข้าสู่ระบบอีกบัญชี')}${p.googleLogin ? button('google-login', 'เข้าสู่ระบบด้วย Google') : ''}${button('recover', 'กู้บัญชีด้วยรหัสกู้คืน')}${button('logout', 'ออกจากแผนนี้')}</div>${owner() ? `<h3>ชวนผู้ช่วยและกำหนดหน้าที่</h3><p>เจ้าบ่าว–เจ้าสาวเป็นเจ้าของงาน สำหรับผู้ช่วยให้เลือกหน้าที่ที่จำเป็น ครอบครัวที่ช่วยดูแลญาติให้เลือก “ผู้ดูแลแขก”</p>${button('member-invite', 'สร้างลิงก์เชิญผู้ช่วย')}<p class="hint">ลิงก์ผู้ช่วยหนึ่งลิงก์ใช้เข้าได้หลายคนภายใน 7 วัน กด “ดูลิงก์อีกครั้ง” เพื่อคัดลอกส่งเพิ่มได้ตลอด จนกว่าลิงก์จะหมดอายุหรือคุณกด “ยกเลิกลิงก์”</p><div class="workspace-list">${p.members.map(m => `<article>${esc(m.email)} · ${statusBadge('role', m.access, roleNames[m.access])}${m.expires ? ` · <small>ลิงก์หมดอายุ ${esc(expireLabel(m.expires))}${Number.isInteger(m.joins) ? ` · ใช้เข้าแล้ว ${m.joins} ครั้ง` : ''}</small>` : ''}<div class="button-row">${m.token ? button('member-link', 'ดูลิงก์อีกครั้ง', m.token) : ''}${button('member-revoke', m.token ? 'ยกเลิกลิงก์' : 'ถอนสิทธิ์', m.id)}</div></article>`).join('')}</div>` : ''}`; }
  function backupPage() { return `<p>การสำรองนี้รวมทุกแผนและไฟล์ในเครื่อง จึงต้องใช้กุญแจผู้ดูแลจาก BACKUP_ADMIN_KEY ใน .env เพื่อป้องกันข้อมูลของคู่คนอื่น</p><form id="x-backup-key">${input('key', 'กุญแจผู้ดูแลเครื่อง', '', 'password')}<button class="btn primary">เปิดรายการสำรอง</button></form><p>สำรองอัตโนมัติทุกชั่วโมง (เก็บย้อนหลัง 7 วัน) และสำรองรายวันทุกวันหลัง 03:00 น. เวลาไทยเมื่อเปิด BACKUP_AUTO และเซิร์ฟเวอร์ทำงาน</p>${backupKey ? button('backup-create', 'สำรองตอนนี้') : ''}<div class="workspace-list">${backupItems.map(b => `<article><h3>${esc(b.created)}</h3><p>${esc(b.reason)}</p>${button('backup-download', 'ดาวน์โหลด', b.id)}${button('backup-restore', 'กู้คืนเป็นฐานใหม่', b.id)}</article>`).join('')}</div><p class="hint">การกู้คืนจะสร้างไฟล์ฐานใหม่แยกจากของเดิม ให้หยุดแอปแล้วเปลี่ยนโฟลเดอร์ข้อมูลตามผลลัพธ์ ระบบไม่เขียนทับฐานที่กำลังใช้อยู่</p>${operations.page('backups')}`; }
  function syncPage() { const s = data.calendar; return `<h3>${statusBadge('connection', s.connected ? 'connected' : 'disconnected', s.connected ? 'เชื่อมต่อ Google Calendar แล้ว' : 'ยังไม่ได้เชื่อมต่อ Google Calendar')}</h3><p>แก้งานในเว็บแล้วอัปเดตใน Google Calendar อัตโนมัติทุกนาที ใช้เฉพาะอีเวนต์ที่เว็บสร้าง ไม่แก้อีเวนต์อื่นในบัญชี</p><p class="hint">การซิงก์เป็นทางเดียวจากเว็บไป Google การแก้ใน Google จะไม่ย้อนกลับมาเว็บ</p>${s.configured ? button('google-connect', s.connected ? 'เชื่อมต่อ Google ใหม่' : 'เชื่อมต่อ Google') : '<p>ตั้ง GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, PUBLIC_BASE_URL และ APP_SECRET ก่อน ตามคู่มือ</p>'}${s.connected ? button('google-enable', s.enabled ? 'หยุดซิงก์' : 'เปิดซิงก์อัตโนมัติ') + button('google-sync', 'ซิงก์ตอนนี้', '', s.enabled ? '' : 'disabled') + button('google-disconnect', 'ตัดการเชื่อมต่อ') : ''}${s.lastSynced ? `<p>ซิงก์ล่าสุด ${esc(s.lastSynced)}</p>` : ''}${s.error ? `<p class="form-error">${esc(s.error)}</p>` : ''}`; }
  function aiPage() { return `<div class="button-row">${button('propose', 'AI แตกเป็นรายการงาน')}${button('quotation', 'AI เทียบใบเสนอราคา')}</div>${proposal ? `<form id="x-apply-proposal" data-proposal="${proposal.id}"><h3>ตรวจงานที่ AI เสนอ แล้วเลือกเฉพาะรายการที่ต้องการเพิ่ม</h3>${proposal.tasks.map((t, i) => `<label class="proposal-row"><input type="checkbox" name="selected" value="${i}"><span>${esc(t.title)} · ${esc(t.due.replace('T', ' '))} · ${esc(t.owner)}</span></label>`).join('')}<button class="btn primary">เพิ่มงานที่เลือกในแผน</button></form>` : ''}<div class="workspace-list">${data.aiHistory.map(h => `<article><h3>${esc(h.question)}</h3><small>${esc(h.created)} · ${esc(h.model)}</small><p class="prewrap ai-history-answer">${esc(h.answer)}</p>${button('ai-follow', 'ถามต่อจากคำแนะนำนี้', h.id)}</article>`).join('') || empty('คำแนะนำใหม่จะถูกเก็บที่นี่ แยกตามแผน')}</div>`; }
  function page() {
    if (c.isDemo()) return `<h1>บัญชีและกู้คืนแผน</h1><section class="panel workspace-panel"><p>เข้าแผนเดิมด้วยบัญชีที่ผูกไว้ หรือใช้รหัสกู้คืนหากลืมรหัสผ่าน</p>${button('login', 'เข้าสู่ระบบ')}${c.getState()?.googleLogin ? button('google-login', 'เข้าสู่ระบบด้วย Google') : ''}${button('recover', 'กู้บัญชี')}<p class="hint">หากยังไม่เคยผูกบัญชี ให้กลับเข้าแผนด้วยลิงก์เชิญเดิมแล้วผูกบัญชีก่อน</p></section>`;
    if (!data) return `<h1>${tab === 'home' ? 'เมนูทั้งหมด' : labels[tab] || 'จัดการงานแต่ง'}</h1><p>กำลังโหลดข้อมูล…</p>${button('reload', 'โหลดข้อมูล')}`;
    const groups = visibleMenuGroups(data.profile.access);
    if (tab === 'home') return `<div class="page-heading"><div><h1><span class="ui-emoji" aria-hidden="true">📑</span>เมนูทั้งหมด</h1><p>เลือกหมวดที่ต้องการจัดการ แต่ละหมวดเปิดเป็นหน้าแยก</p></div></div>${statusLegend()}<div class="menu-directory">${groups.filter(group => group.items.some(item => item.id !== 'workspace')).map(group => `<section class="panel menu-directory-group" aria-labelledby="directory-${group.id}"><h2 id="directory-${group.id}">${group.emoji ? `<span class="ui-emoji" aria-hidden="true">${group.emoji}</span>` : (c.icon?.(group.glyph) || '')}${esc(group.label)}</h2><div class="menu-directory-grid">${group.items.filter(item => item.id !== 'workspace').map(item => `<button type="button" class="menu-directory-card" data-action="${item.action}" data-id="${item.id}"><span class="menu-directory-icon">${c.icon?.(item.glyph) || ''}</span><span><strong>${esc(item.label)}</strong><small>${esc(item.description)}</small></span><span aria-hidden="true">›</span></button>`).join('')}</div></section>`).join('')}</div>`;
    const allowed = allowedWorkspaceTabs(data.profile.access); if (!allowed.includes(tab)) tab = allowed[0];
    const renderers = { readiness: () => operations.page('readiness'), daypack: () => operations.page('daypack'), people: () => operations.page('people'), history: () => operations.page('history'), portals: () => operations.page('portals'), import: () => guestTools.page('import'), catering: () => guestTools.page('catering'), followups: () => guestTools.page('followups'), guests: guestPage, seating: seatingPage, 'seating-status': () => seatingViews.status(data), vendors: vendorPage, timeline: timelinePage, gifts: giftsPage, photos: photosPage, event: eventPage, account: accountPage, backups: backupPage, sync: syncPage, ai: aiPage };
    const selected = groups.flatMap(g => g.items).find(i => i.action === 'x-tab' && i.id === tab);
    return `<div class="page-heading workspace-page-heading"><div><button type="button" class="workspace-back" data-action="nav" data-id="workspace">‹ เมนูทั้งหมด</button><h1>${tabEmojis[tab] ? `<span class="ui-emoji" aria-hidden="true">${tabEmojis[tab]}</span>` : ''}${esc(selected?.label || labels[tab])}</h1><p>${esc(selected?.description || '')}</p></div>${button('reload', 'อัปเดตข้อมูล')}</div><section class="panel workspace-panel" aria-label="${esc(labels[tab])}">${renderers[tab]()}</section>`;
  }
  async function filePayload(file) {
    if (!file || !file.size || file.size > 3 * 1024 * 1024) throw new Error('เลือกไฟล์ไม่เกิน 3 MB');
    const base64 = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1]); reader.onerror = reject; reader.readAsDataURL(file); });
    return { name: file.name, mime: file.type || (file.name.endsWith('.txt') ? 'text/plain' : ''), base64 };
  }
  async function changed() { await load(); await c.refresh(); }
  async function click(buttonEl) {
    const action = (buttonEl.dataset.action || buttonEl.dataset.modalAction).replace(/^x-/, ''), id = buttonEl.dataset.id, kind = buttonEl.dataset.kind;
    if (action.startsWith('seating-')) return seatingViews.click(action);
    if (action.startsWith('summary-')) return guestSummary.click(action, id);
    if (action.startsWith('o-')) return operations.click(buttonEl);
    if (action.startsWith('g-')) return guestTools.click(buttonEl);
    if (action === 'tab') {
      if (!allowedWorkspaceTabs(data?.profile.access || c.getState?.()?.access || 'owner').includes(id)) return toast('สิทธิ์นี้ไม่สามารถเปิดเมนูนี้ได้');
      tab = id;
      if (c.activePage?.() !== 'workspace' && c.showWorkspace) c.showWorkspace(); else c.render();
      if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'instant' });
      if (!data) await load();
      await guestTools.load(id); await operations.load(id); return;
    }
    if (action === 'reload') return load();
    if (action === 'assign-table' || action === 'picker-reload') return openTablePicker(id);
    if (action === 'login' || action === 'register' || action === 'recover') return form({ login: 'เข้าสู่บัญชีและแผนเดิม', register: 'ผูกบัญชีกับแผนที่เปิดอยู่', recover: 'เปลี่ยนรหัสผ่านด้วยรหัสกู้คืน' }[action], action, input('email', 'อีเมล', '', 'email') + (action === 'recover' ? input('code', 'รหัสกู้คืนที่เก็บไว้') : '') + input('password', 'รหัสผ่าน (อย่างน้อย 12 ตัวอักษร)', '', 'password') + (action !== 'recover' && (data?.profile?.googleLogin || c.getState()?.googleLogin) ? `<div class="form-group full"><p class="hint">หรือใช้บัญชี Google ไม่ต้องจำรหัสผ่านเพิ่ม</p>${action === 'login' ? button('google-login', 'เข้าสู่ระบบด้วย Google') : button('google-link', 'ผูกบัญชีด้วย Google กับแผนนี้')}</div>` : ''));
    if (action === 'logout') { await api('account/logout', 'POST', {}); location.href = '/'; return; }
    if (action === 'google-login' || action === 'google-link') { const r = await api('account/google/start', 'POST', { purpose: action === 'google-link' ? 'link' : 'login' }); location.href = r.url; return; }
    if (action === 'google-room') return completeGoogle(await api('account/google/finish', 'POST', { token: pendingGoogle, room: id }));
    if (action === 'member-link') return share('member', id);
    if (action === 'copy') { const el = document.getElementById('x-share-url'); try { await navigator.clipboard.writeText(el.value); toast('คัดลอกแล้ว', 'success'); } catch { el.select(); toast('กด Ctrl+C เพื่อคัดลอก'); } return; }
    if (action === 'new') return recordForm(id);
    if (action === 'edit') { if (!can(kind)) return toast('สิทธิ์นี้อ่านอย่างเดียว'); return recordForm(kind, id); }
    if (action === 'delete' || action === 'file-delete' || action === 'member-revoke') {
      if (buttonEl.dataset.confirm !== 'yes') { buttonEl.dataset.confirm = 'yes'; buttonEl.textContent = 'กดอีกครั้งเพื่อยืนยัน'; return; }
      await api(action === 'delete' ? `manage/${kind}/${id}` : action === 'file-delete' ? `files/${id}` : `members/${id}`, 'DELETE', {}); return changed();
    }
    if (action === 'guest-link') { if (!data.settings.published) throw new Error('เปิดหน้าเชิญในแท็บหน้าเชิญแขกก่อน'); return share('guest', data.guests.find(g => g.id === id).token); }
    if (action === 'bridge-code') { const snippet = '<a data-wedding-rsvp hidden>ยืนยันร่วมงาน</a>\n<p data-wedding-rsvp-status></p>\n<script src="' + appOrigin() + '/invitation-bridge.js" defer referrerpolicy="no-referrer"></script>'; openModal('โค้ดสำหรับเว็บการ์ดเชิญ', 'นำไปวางใน HTML ของการ์ดบนอีกเซิร์ฟเวอร์ แล้วส่งลิงก์ส่วนตัวจากรายชื่อแขก', '<textarea id="x-share-url" readonly rows="6">' + esc(snippet) + '</textarea>' + button('copy', 'คัดลอกโค้ด')); return; }
    if (action === 'guest-card') { const link = await api('guest-tools/links/' + id); if (!link.cardUrl) throw new Error('ตั้ง URL การ์ดในเมนูการ์ดเชิญออนไลน์ก่อน'); openModal('การ์ดพร้อมปุ่มตอบรับเฉพาะแขก', 'ส่งลิงก์นี้ให้ ' + link.name, '<input id="x-share-url" readonly value="' + esc(link.cardUrl) + '"><div class="qr-box"><img src="' + apiUrl('guest-tools/card-qr/' + esc(id)) + '" width="220" height="220" alt="QR การ์ดพร้อมลิงก์ตอบรับ"></div>' + button('copy', 'คัดลอกลิงก์') + '<p class="hint">เว็บการ์ดต้องใส่โค้ดปุ่มตอบรับจากเมนูการ์ดเชิญออนไลน์ไว้ก่อน</p>'); return; }
    if (action === 'event-link') return share('event', data.settings.token);
    if (action === 'card-share') { if (!data?.settings.cardUrl) throw new Error('บันทึก URL การ์ดเชิญก่อนแชร์'); openModal('ลิงก์การ์ดเชิญสำหรับแขก', 'คัดลอกลิงก์นี้เพื่อส่งให้แขก', `<input class="share-input" id="x-share-url" readonly value="${esc(data.settings.cardUrl)}">${button('copy', 'คัดลอกลิงก์')}`); return; }
    if (action === 'checkin') { const g = data.guests.find(g => g.id === id); await api(`manage/guests/${id}/checkin`, 'POST', { checked: !g.checkedInAt }); return changed(); }
    if (action === 'shift') return form('เลื่อนกำหนดการตั้งแต่ช่วงนี้', 'shift', input('minutes', 'นาทีที่เลื่อน (ติดลบเพื่อเร็วขึ้น)', 15), id);
    if (action === 'vendor-status') {
      if (!can('vendors')) return toast('สิทธิ์นี้อ่านอย่างเดียว');
      const v = data.vendors.find(v => v.id === id); if (!v) return toast('ไม่พบรายการนี้แล้ว กรุณากดอัปเดตข้อมูล', 'warning');
      await api(`manage/vendors/${id}`, 'PATCH', { version: v.version, status: buttonEl.dataset.value });
      toast(`เลื่อนสถานะเป็น${vendorStatusNames[buttonEl.dataset.value] || buttonEl.dataset.value}แล้ว`, 'success');
      return changed();
    }
    if (action === 'timeline-status') {
      if (!can('timeline')) return toast('สิทธิ์นี้อ่านอย่างเดียว');
      const t = data.timeline.find(t => t.id === id); if (!t) return toast('ไม่พบช่วงนี้แล้ว กรุณากดอัปเดตข้อมูล', 'warning');
      await api(`manage/timeline/${id}`, 'PATCH', { version: t.version, status: buttonEl.dataset.value });
      toast(`อัปเดตสถานะเป็น${timelineStatusNames[buttonEl.dataset.value] || buttonEl.dataset.value}แล้ว`, 'success');
      return changed();
    }
    if (action === 'quick-shift') {
      if (!can('timeline')) return toast('สิทธิ์นี้อ่านอย่างเดียว');
      const t = data.timeline.find(t => t.id === id); if (!t) return toast('ไม่พบช่วงนี้แล้ว กรุณากดอัปเดตข้อมูล', 'warning');
      const minutes = Number(buttonEl.dataset.value);
      if (!Number.isInteger(minutes) || !minutes) return toast('นาทีที่เลื่อนไม่ถูกต้อง');
      const moved = value => new Date(new Date(`${value}:00+07:00`).getTime() + minutes * 60000 + 7 * 3600000).toISOString().slice(0, 16);
      await api(`manage/timeline/${id}`, 'PATCH', { version: t.version, start: moved(t.start), end: moved(t.end) });
      toast(`เลื่อนช่วงนี้${minutes > 0 ? 'ช้าลง' : 'เร็วขึ้น'} ${Math.abs(minutes)} นาทีแล้ว`, 'success');
      return changed();
    }
    if (action === 'print') return window.print();
    if (action === 'moderate') { const f = data.files.find(f => f.id === id); await api(`files/${id}`, 'PATCH', { status: f.status === 'approved' ? 'pending' : 'approved' }); return changed(); }
    if (action === 'member-invite') return form('สร้างลิงก์เชิญผู้ช่วย (ใช้ซ้ำได้หลายคน)', 'member-invite', input('access', 'ตำแหน่งและหน้าที่', 'guest_manager', 'text', Object.entries(accessRoles).filter(([id]) => id !== 'owner').map(([id, role]) => [id, `${role.label}: ${role.description}`])));
    if (action === 'backup-create') { await api('backups', 'POST', {}, { headers: { 'X-Backup-Key': backupKey } }); backupItems = (await api('backups', 'GET', undefined, { headers: { 'X-Backup-Key': backupKey } })).items; c.render(); await operations.load('backups'); return; }
    if (action === 'backup-restore') { if (buttonEl.dataset.confirm !== 'yes') { buttonEl.dataset.confirm = 'yes'; buttonEl.textContent = 'ยืนยันสร้างสำเนาที่กู้คืน'; return; } const result = await api(`backups/${id}/restore`, 'POST', {}, { headers: { 'X-Backup-Key': backupKey } }); openModal('กู้คืนเป็นฐานใหม่แล้ว', result.message, `<p>ไฟล์: <code>${esc(result.path)}</code></p><p>โฟลเดอร์: <code>${esc(result.dataDir)}</code></p><p>ฐานเดิมยังอยู่ครบ ตรวจสำเนาก่อนเปลี่ยนการตั้งค่า</p>`); return; }
    if (action === 'backup-download') { const response = await fetch(apiUrl(`backups/${encodeURIComponent(id)}`), { headers: { 'X-Backup-Key': backupKey } }); if (!response.ok) throw new Error('ดาวน์โหลดไม่สำเร็จ'); const url = URL.createObjectURL(await response.blob()); const a = document.createElement('a'); a.href = url; a.download = 'wedding-backup.sqlite'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); return; }
    if (action === 'google-connect') { const r = await api('calendar/connect', 'POST', {}); location.href = r.url; return; }
    if (action === 'google-enable') { await api('calendar/configure', 'PATCH', { enabled: !data.calendar.enabled }); return changed(); }
    if (action === 'google-sync') { await api('calendar/sync', 'POST', {}); toast('เริ่มซิงก์แล้ว ตรวจสถานะอีกครั้งในสักครู่'); return; }
    if (action === 'google-disconnect') { await api('calendar', 'DELETE', {}); return changed(); }
    if (action === 'propose') return form('AI ช่วยแตกงานเพื่อให้คุณตรวจเลือก', 'propose', input('question', 'อยากเพิ่มแผนเรื่องอะไร?', '', 'textarea'));
    if (action === 'quotation') return form('AI เทียบใบเสนอราคา', 'quotation', `<div class="form-group full"><p>เลือก PDF/TXT ที่อัปโหลดไว้ไม่เกิน 3 ไฟล์ หรือวางข้อความ (ภาพสแกนต้องถอดข้อความก่อน)</p>${data.files.filter(f => ['application/pdf', 'text/plain'].includes(f.mime)).map(f => `<label><input type="checkbox" name="files" value="${f.id}"> ${esc(f.name)}</label>`).join('')}</div>` + input('text', 'ข้อความใบเสนอราคา', '', 'textarea'));
    if (action === 'ai-follow') { const h = data.aiHistory.find(h => h.id === id); return c.followAi(h); }
  }
  async function submit(formEl) {
    if (formEl.id === 'x-seat-search') {
      const q = String(Object.fromEntries(new FormData(formEl)).q || '').trim(); delete formEl.dataset.dirty;
      if (q.length < 2) return renderSeatResults([]);
      try { const result = await api(`public/seat/${encodeURIComponent(publicToken)}?q=${encodeURIComponent(q)}`); renderSeatResults(result.matches || []); }
      catch (e) { const box = document.getElementById('seat-results'); if (box) box.innerHTML = `<p class="form-error">${esc(e.message)}</p>`; }
      return;
    }
    if (['x-seating-filter', 'x-seating-status-filter'].includes(formEl.id)) { delete formEl.dataset.dirty; seatingViews.apply(formEl.id === 'x-seating-filter' ? 'work' : 'status', Object.fromEntries(new FormData(formEl))); return; }
    if (formEl.getAttribute('id') === 'x-summary-filter') { delete formEl.dataset.dirty; guestSummary.apply(Object.fromEntries(new FormData(formEl))); return; }
    if ((formEl.getAttribute('id') || '').startsWith('x-o-')) return operations.submit(formEl);
    if ((formEl.getAttribute('id') || '').startsWith('x-g-')) return guestTools.submit(formEl);
    if (busy) return; busy = true; const version = generation;
    const b = Object.fromEntries(new FormData(formEl)), id = formEl.dataset.id, type = formEl.getAttribute('id').slice(2);
    const submitButton = formEl.querySelector('button[type="submit"],button:not([type])'); if (submitButton) submitButton.disabled = true;
    try {
      if (type === 'login') { const result = await api('account/login', 'POST', b); if (version !== generation) return; if (result.rooms) { formEl.querySelector('.form-grid').insertAdjacentHTML('beforeend', input('room', 'เลือกแผน', result.rooms[0].id, 'text', result.rooms.map(r => [r.id, r.name]))); return; } document.getElementById('modal').close(); return c.authenticated(); }
      if (type === 'recover') { await api('account/recover', 'POST', b); if (version !== generation) return; document.getElementById('modal').close(); toast('เปลี่ยนรหัสผ่านแล้ว เข้าสู่ระบบด้วยรหัสใหม่'); return click({ dataset: { action: 'x-login' } }); }
      if (type === 'register') { const r = await api('account/register', 'POST', b); if (version !== generation) return; busy = false; await load(); if (version !== generation) return; openModal('เก็บรหัสกู้คืนไว้ก่อนปิดหน้าต่าง', 'แสดงครั้งนี้ครั้งเดียว แต่ละรหัสใช้ได้หนึ่งครั้งสำหรับเปลี่ยนรหัสผ่าน', `<textarea id="x-share-url" readonly rows="7">${esc(r.recoveryCodes.join('\n'))}</textarea>${button('copy', 'คัดลอกรหัสกู้คืน')}<p class="hint">เก็บนอกเครื่องเซิร์ฟเวอร์ อีเมลนี้ใช้เป็นชื่อบัญชี ระบบไม่ได้ส่งอีเมลกู้คืนให้อัตโนมัติ</p>`); return; }
      if (type === 'assign-table') {
        if (!syncQuickTablePicker(formEl, false)) throw new Error('โต๊ะที่เลือกไม่พร้อม กรุณาเลือกโต๊ะอื่นหรือโหลดข้อมูลล่าสุด');
        await api(`manage/guests/${id}`, 'PATCH', { version: Number(b.version), tableId: b.tableId || '' });
      } else if (type.startsWith('record-')) {
        const kind = type.slice(7); b.version = Number(b.version);
        if (kind === 'guests') { if (!syncGuestTableSelect(formEl)) throw new Error('โต๊ะที่เลือกมีที่นั่งไม่พอ กรุณาเลือกใหม่'); b.mealCounts = parseMealCounts(b.mealCountsText || ''); delete b.mealCountsText; }
        for (const key of ['seats', 'attending', 'capacity']) if (key in b) b[key] = Number(b[key]);
        if ('price' in b) { b.priceCents = c.cents(b.price); delete b.price; } if ('amount' in b) { b.amountCents = c.cents(b.amount); delete b.amount; }
        if (kind === 'gifts') b.thanked = b.thanked === 'on';
        await api(`manage/${kind}${id ? '/' + id : ''}`, id ? 'PATCH' : 'POST', b);
      } else if (type === 'event') await api('manage/settings', 'PATCH', { ...b, version: Number(b.version), published: b.published === 'on', photosEnabled: b.photosEnabled === 'on' });
      else if (type === 'card') await api('manage/settings', 'PATCH', { cardUrl: b.cardUrl, version: Number(b.version) });
      else if (type === 'shift') await api(`manage/timeline/${id}/shift`, 'POST', { minutes: Number(b.minutes) });
      else if (type === 'member-invite') { const r = await api('members/invite', 'POST', b); if (version !== generation) return; share('member', r.token); return; }
      else if (type === 'upload') await api('files', 'POST', { ...await filePayload(formEl.elements.file.files[0]), kind: b.kind, vendor: b.vendor });
      else if (type === 'backup-key') { backupKey = b.key; backupItems = (await api('backups', 'GET', undefined, { headers: { 'X-Backup-Key': backupKey } })).items; delete formEl.dataset.dirty; c.render(); await operations.load('backups'); return; }
      else if (type === 'propose') { const result = await api('ai/proposals', 'POST', { question: b.question }); if (version !== generation) return; proposal = result; tab = 'ai'; }
      else if (type === 'apply-proposal') { await api('ai/proposals/apply', 'POST', { id: proposal.id, selected: new FormData(formEl).getAll('selected').map(Number) }); if (version !== generation) return; proposal = null; }
      else if (type === 'quotation') { const r = await api('ai/quotations', 'POST', { text: b.text, files: new FormData(formEl).getAll('files') }); if (version !== generation) return; tab = 'ai'; toast('วิเคราะห์แล้ว ดูผลในประวัติ AI'); }
      else if (type === 'public-rsvp') { const r = await api(`public/guest/${publicToken}/rsvp`, 'POST', { ...b, attending: Number(b.attending), mealCounts: parseMealCounts(b.mealCountsText || '') }); publicData = r; renderPublic(); return; }
      else if (type === 'public-photo') { await api(`public/event/${publicToken}/photos`, 'POST', await filePayload(formEl.elements.file.files[0])); toast('ส่งภาพแล้ว รอเจ้าของงานอนุมัติ', 'success'); formEl.reset(); return; }
      if (version !== generation) return;
      delete formEl.dataset.dirty;
      document.getElementById('modal').close(); busy = false; await changed(); toast('บันทึกแล้ว', 'success');
    } catch (e) {
      if ([404, 409].includes(e.status) && ['assign-table', 'record-guests'].includes(type)) {
        try { const next = await api('manage'); if (version === generation) { data = next; syncTableControls(); } } catch {}
      }
      const target = formEl.querySelector('.form-error'); if (target) target.textContent = e.message; else toast(e.message, 'danger');
    }
    finally {
      if (version === generation) busy = false;
      if (submitButton?.isConnected) submitButton.disabled = type === 'assign-table' ? !syncQuickTablePicker(formEl, false) : type === 'record-guests' ? !syncGuestTableSelect(formEl) : false;
    }
  }
  function renderPublic() {
    document.getElementById('app').innerHTML = publicEventHtml({ publicData, publicToken, esc, input, button });
  }
  function renderSeatPage() {
    document.getElementById('app').innerHTML = seatPageHtml();
  }
  function renderSeatResults(matches) {
    const box = document.getElementById('seat-results'); if (!box) return;
    box.innerHTML = seatResultsHtml(matches, esc);
  }
  async function completeGoogle(result) {
    publicKind = ''; pendingGoogle = ''; history.replaceState(null, '', homePath()); await c.authenticated();
    if (result.recoveryCodes?.length) openModal('เก็บรหัสกู้คืนไว้ก่อนปิดหน้าต่าง', 'บัญชีนี้สร้างด้วย Google และยังไม่ตั้งรหัสผ่าน แต่ละรหัสใช้ได้หนึ่งครั้ง', `<textarea id="x-share-url" readonly rows="7">${esc(result.recoveryCodes.join('\n'))}</textarea>${button('copy', 'คัดลอกรหัสกู้คืน')}<p class="hint">เก็บนอกเครื่องเซิร์ฟเวอร์ เข้าระบบด้วย Google ได้ตลอด และใช้รหัสเหล่านี้ตั้งรหัสผ่านในเมนูกู้บัญชีได้</p>`);
    else toast(`เข้าแผนด้วยบัญชี Google ${result.email} แล้ว`, 'success');
  }
  function renderGoogleRooms(rooms) {
    document.getElementById('app').innerHTML = googleRoomsHtml(rooms, esc, button);
  }
  async function bootPublic() {
    const params = new URLSearchParams(location.hash.slice(1)); publicKind = params.has('guest') ? 'guest' : params.has('event') ? 'event' : params.has('member') ? 'member' : params.has('google') ? 'google' : params.has('vendor') ? 'vendor' : params.has('seat') ? 'seat' : '';
    if (!publicKind) return false;
    publicToken = params.get(publicKind); c.publicMode();
    try {
      if (publicKind === 'seat') { renderSeatPage(); return true; }
      if (publicKind === 'vendor') { await operations.bootVendor(publicToken); return true; }
      if (publicKind === 'member') { await api('members/join', 'POST', { token: publicToken }); publicKind = ''; history.replaceState(null, '', homePath()); await c.authenticated(); return true; }
      if (publicKind === 'google') {
        if (publicToken === 'denied') { document.getElementById('app').innerHTML = `<main class="public-event"><p class="form-error" role="alert">ยกเลิกการเข้าสู่ระบบด้วย Google แล้ว</p><a href="${homePath()}">กลับหน้าแรก</a></main>`; return true; }
        const result = await api('account/google/finish', 'POST', { token: publicToken });
        if (result.rooms) { pendingGoogle = publicToken; renderGoogleRooms(result.rooms); return true; }
        await completeGoogle(result); return true;
      }
      publicData = await api(`public/${publicKind}/${encodeURIComponent(publicToken)}`); renderPublic();
    } catch (e) { document.getElementById('app').innerHTML = `<main class="public-event"><p class="form-error" role="alert">${esc(e.message)}</p><a href="${homePath()}">กลับหน้าแรก</a></main>`; }
    return true;
  }
  function bind() {
    document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('[data-table-search]')) { e.preventDefault(); filterTableCards(e.target.form); } });
    document.addEventListener('input', e => {
      const formEl = e.target.form;
      if (formEl?.id === 'x-assign-table' && e.target.matches('[data-table-search]')) filterTableCards(formEl);
      if (formEl?.id === 'x-record-guests' && ['seats', 'attending'].includes(e.target.name)) syncGuestTableSelect(formEl);
    });
    document.addEventListener('change', e => {
      const formEl = e.target.form;
      if (formEl?.id === 'x-assign-table' && e.target.name === 'tableId') {
        formEl.dataset.selected = e.target.value;
        if (syncQuickTablePicker(formEl, false)) formEl.querySelector('.form-error').textContent = '';
      }
      if (formEl?.id === 'x-record-guests' && ['seats', 'attending', 'rsvp', 'tableId'].includes(e.target.name)) {
        if (e.target.name === 'rsvp' && e.target.value === 'yes') formEl.elements.namedItem('attending').value = formEl.elements.namedItem('seats').value;
        if (syncGuestTableSelect(formEl)) formEl.querySelector('.form-error').textContent = '';
      }
    });
    const markDraft = e => {
      const form = e.target.form;
      if (form?.closest('#app') && (form.getAttribute('id') || '').startsWith('x-') && !publicKind) form.dataset.dirty = 'true';
    };
    document.addEventListener('input', markDraft);
    document.addEventListener('change', markDraft);
    document.addEventListener('dragstart', e => {
      const chip = e.target.closest('[data-guest]'); if (!chip) return;
      if (!can('guests')) { e.preventDefault(); return; }
      dragGuestId = chip.dataset.guest; e.dataTransfer.setData('text/plain', dragGuestId);
      const guest = data.guests.find(g => g.id === dragGuestId); if (!guest) return;
      const choices = tableChoices(data.tables, data.guests, guest);
      document.querySelectorAll('[data-table]').forEach(el => { const disabled = Boolean(el.dataset.table && !choices.find(t => t.id === el.dataset.table)?.available); el.classList.toggle('table-drop-disabled', disabled); el.setAttribute('aria-disabled', String(disabled)); });
    });
    document.addEventListener('dragend', () => { dragGuestId = ''; document.querySelectorAll('[data-table]').forEach(el => { el.classList.remove('table-drop-disabled'); el.removeAttribute('aria-disabled'); }); });
    document.addEventListener('dragover', e => {
      const table = e.target.closest('[data-table]'), guest = data?.guests.find(g => g.id === dragGuestId);
      if (!table || !guest || !can('guests')) return;
      const available = !table.dataset.table || tableChoices(data.tables, data.guests, guest).find(t => t.id === table.dataset.table)?.available;
      if (available) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; } else e.dataTransfer.dropEffect = 'none';
    });
    document.addEventListener('drop', async e => {
      const table = e.target.closest('[data-table]'); if (!table || !can('guests')) return;
      e.preventDefault(); const guest = data.guests.find(g => g.id === e.dataTransfer.getData('text/plain')); if (!guest) return;
      const choice = tableChoices(data.tables, data.guests, guest).find(t => t.id === table.dataset.table);
      if (table.dataset.table && !choice?.available) return toast(`เลือกโต๊ะนี้ไม่ได้: ${choice?.reason || 'ไม่พบโต๊ะ'}`, 'warning');
      try { await api(`manage/guests/${guest.id}`, 'PATCH', { version: guest.version, tableId: table.dataset.table }); await load(); }
      catch (err) { await load(false); toast(err.message, 'danger'); }
    });
  }
  function preserveForms() {
    const version = generation;
    seatingViews.captureOpen(document.getElementById?.('app'));
    const forms = [...document.querySelectorAll('#app form[data-dirty="true"]')];
    return () => {
      if (version !== generation) return;
      for (const form of forms) {
        const fresh = document.getElementById(form.getAttribute('id'));
        if (fresh && fresh.dataset.proposal === form.dataset.proposal) fresh.replaceWith(form);
      }
    };
  }
  return { page, invitationPage, readinessPage: () => `<div class="page-heading"><div><h1><span class="ui-emoji" aria-hidden="true">☑️</span>ความพร้อมวันงาน</h1><p>สรุปรายการที่ต้องตรวจสอบก่อนถึงวันงานจริง</p></div></div><section class="panel workspace-panel">${c.isDemo() ? 'เข้าแผนเพื่อดูข้อมูลความพร้อม' : operations.page('readiness')}</section>`, receptionPage: () => `<div class="page-heading"><div><h1><span class="ui-emoji" aria-hidden="true">🪪</span>เช็กอินหน้างาน</h1><p>ค้นหารายชื่อ สแกน QR และบันทึกจำนวนแขกที่มาถึง</p></div></div><section class="panel workspace-panel">${c.isDemo() ? 'เข้าแผนเพื่อใช้หน้าเช็กอิน' : guestTools.page('checkin')}</section>`, afterRender: guestTools.afterRender, load, preserveForms, click: async el => { try { if ((el.dataset.action || '').includes('public-checkin')) { publicData = { ...publicData, ...await api(`public/guest/${publicToken}/checkin`, 'POST', {}) }; renderPublic(); return; } await click(el); } catch (e) { toast(e.message, 'danger'); } }, submit, bootPublic, bind,
    reset() { seatingViews.reset(); guestSummary.reset(); operations.reset(); guestTools.reset(); generation++; loading = false; busy = false; data = null; manageEtag = ''; proposal = null; backupKey = ''; backupItems = []; publicKind = ''; pendingGoogle = ''; },
    tab(value) { tab = value; }, currentTab: () => tab, publicActive: () => Boolean(publicKind) };
}
