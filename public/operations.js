import { statusBadge } from './semantic-ui.js';
export function createOperations(c) {
  const { api, esc, toast, openModal } = c;
  let people = [], history = null, portals = null, readiness = null, offsite = null, shift = null, publicData = null, publicToken = '';
  let busy = false, loading = false, generation = 0;
  const button = (action, label, id = '', extra = '') => `<button type="button" class="btn" data-action="x-o-${action}" data-id="${esc(id)}" ${extra}>${label}</button>`;
  const error = '<p class="form-error" role="alert"></p>';
  const fmt = value => value ? new Date(value).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' }) : 'ยังไม่มี';
  const owner = () => c.data()?.profile.access === 'owner';
  const canWork = () => ['owner', 'coordinator'].includes(c.data()?.profile.access);
  const option = (value, label, current) => `<option value="${esc(value)}" ${value === current ? 'selected' : ''}>${esc(label)}</option>`;
  const backupOptions = () => ({ headers: { 'X-Backup-Key': c.backupKey() } });
  async function load(tab, render = true) {
    const endpoint = { people: 'operations/people', history: 'operations/history', portals: 'operations/portals', readiness: 'operations/readiness', backups: 'backups/offsite/status' }[tab];
    if (!endpoint || loading || busy || c.isDemo() || tab === 'backups' && !c.backupKey()) return;
    const version = generation; loading = true;
    try {
      const next = await api(endpoint, 'GET', undefined, tab === 'backups' ? backupOptions() : {}); if (version !== generation) return;
      const previous = { people: { people }, history, portals, readiness, backups: offsite }[tab], changed = JSON.stringify(previous) !== JSON.stringify(next);
      if (tab === 'people') people = next.people; if (tab === 'history') history = next; if (tab === 'portals') portals = next; if (tab === 'readiness') readiness = next; if (tab === 'backups') offsite = next;
      if (render || changed && c.active() === tab) c.render();
    } catch (e) { if (render && version === generation) toast(e.message, 'danger'); }
    finally { if (version === generation) loading = false; }
  }
  function peoplePage() {
    return `<p>ระบุชื่อผู้รับงานและช่องทางติดต่อ แล้วเลือกในฟอร์มงานเดิมได้ สิทธิ์เข้าเว็บยังจัดการที่แท็บบัญชีและสิทธิ์</p>${canWork() ? button('person-new', 'เพิ่มผู้ช่วยงาน') + button('shift', 'เลื่อนงานพร้อมงานที่รออยู่') : ''}<div class="workspace-list">${people.map(p => `<article><h3>${esc(p.name)}</h3><p>${esc(p.role)} · ${esc(p.contact)}</p>${canWork() ? button('person-edit', 'แก้ไข', p.id) + button('person-delete', 'ลบ', p.id) : ''}</article>`).join('') || '<p class="empty">ยังไม่มีรายชื่อผู้ช่วยงาน</p>'}</div>${shift ? `<form id="x-o-shift-apply"><h3>ตรวจงานที่จะเลื่อน</h3><div class="workspace-list">${shift.items.map(t => `<article><strong>${esc(t.title)}</strong><p>${esc(t.from.replace('T', ' '))} → ${esc(t.to.replace('T', ' '))}</p></article>`).join('')}</div><label><input type="checkbox" name="confirmed" required> ยืนยันเลื่อนเฉพาะงานในรายการนี้</label><button class="btn primary" type="submit">ยืนยันเลื่อนงาน</button>${error}</form>` : ''}`;
  }
  const kindNames = { task: 'งาน', guests: 'แขก', tables: 'โต๊ะ', timeline: 'กำหนดการ', vendors: 'ผู้ให้บริการ', gifts: 'ซอง/ของขวัญ', team: 'ผู้ช่วยงาน', portal: 'หน้าผู้ให้บริการ' };
  const actions = { created: 'เพิ่ม', updated: 'แก้ไข', deleted: 'ย้ายออก', restored: 'กู้คืน', checkin: 'เช็กอิน', undo: 'ย้อนการแก้ไข', acknowledged: 'รับทราบกำหนดการ', revoked: 'ยกเลิกลิงก์' };
  const title = h => h.after?.data?.title || h.after?.data?.name || h.before?.data?.title || h.before?.data?.name || h.after?.name || h.before?.name || kindNames[h.kind] || 'รายการ';
  function historyPage() {
    if (!history) return '<p>กำลังโหลดประวัติ…</p>';
    return `<h3>ถังขยะ</h3><p>รายการที่ลบจะเก็บไว้ให้กู้คืน โดยตรวจข้อมูลอ้างอิงและจำนวนที่นั่งก่อน</p><div class="workspace-list">${history.trash.map(t => `<article><h3>${esc(t.snapshot.data.title || t.snapshot.data.name)}</h3><p>${kindNames[t.kind]} · ${esc(t.actor)} · ${esc(fmt(t.deleted))}</p>${button('restore', 'กู้คืนรายการ', t.entity)}</article>`).join('') || '<p>ไม่มีรายการในถังขยะ</p>'}</div><h3>ประวัติล่าสุด 200 รายการ</h3><div class="workspace-list">${history.items.map(h => `<article><h3>${esc(title(h))}</h3><p>${kindNames[h.kind] || 'ข้อมูล'} · ${statusBadge('history', h.operation, actions[h.operation] || h.operation)} · ${esc(h.actor)} · ${esc(fmt(h.created))}</p>${button('history-view', 'ดูการเปลี่ยนแปลง', h.id)}${h.operation === 'updated' && ['task', 'guests', 'tables', 'timeline', 'vendors', 'gifts'].includes(h.kind) ? button('undo', 'ย้อนการแก้ไขครั้งนี้', h.id) : ''}</article>`).join('') || '<p>การแก้ไขใหม่จะถูกบันทึกที่นี่</p>'}</div>`;
  }
  function portalsPage() {
    if (!portals) return '<p>กำลังโหลดหน้าผู้ให้บริการ…</p>';
    return `${button('portal-new', 'สร้างหน้ารับงานผู้ให้บริการ')}<p>เลือกเฉพาะงาน กำหนดการ เอกสาร และข้อมูลติดต่อที่จะส่ง ตั้งวันหมดอายุได้ การแก้กำหนดการจะทำให้ต้องรับทราบรุ่นใหม่</p><div class="workspace-list">${portals.portals.map(p => `<article><h3>${esc(p.title)} · ${esc(p.vendorName)}</h3><p>หมดอายุ ${esc(fmt(p.expires))}</p><p>${statusBadge('portal', p.expired ? 'expired' : p.unavailable ? 'unavailable' : p.acknowledged ? 'acknowledged' : 'pending', p.expired ? 'ลิงก์หมดอายุ' : p.unavailable ? 'ผู้ให้บริการถูกลบ' : p.acknowledged ? `รับทราบแล้ว ${fmt(p.acknowledgedAt)}` : 'รอรับทราบรุ่นล่าสุด')}${p.missingItems ? ` · มีรายการถูกนำออก ${p.missingItems} รายการ` : ''}</p>${button('portal-edit', 'แก้รายการที่แชร์', p.id)}${button('portal-revoke', 'ยกเลิกลิงก์', p.id)}</article>`).join('') || '<p>ยังไม่ได้สร้างหน้ารับงาน</p>'}</div>`;
  }
  function daypackPage() {
    return `<p>รวมรายชื่อแขก โต๊ะ กำหนดการ ผู้ติดต่อ และงานค้างตามสิทธิ์ของคุณ มีวันเวลาและรุ่นเอกสารกำกับ</p><div class="button-row"><a class="btn primary" href="/api/operations/daypack" target="_blank" rel="noopener">เปิดดู / พิมพ์เป็น PDF</a><a class="btn" href="/api/operations/daypack?download=1">ดาวน์โหลด HTML เก็บออฟไลน์</a></div><p>ดาวน์โหลดก่อนออกจากบ้าน แล้วเปิดไฟล์ที่บันทึกไว้ได้เมื่อไม่มีอินเทอร์เน็ต หากแผนเปลี่ยนให้ดาวน์โหลดรุ่นใหม่</p><p class="hint">ทีมต้อนรับได้รับเฉพาะรายชื่อ โต๊ะ และจำนวนแขก เอกสารไม่มีลิงก์ตอบรับส่วนตัวหรือแชตคู่บ่าวสาว</p>`;
  }
  function readinessPage() {
    if (!readiness) return '<p>กำลังตรวจข้อมูลความพร้อม…</p>';
    if (readiness.scope === 'checkin') return `<p>มาถึง ${readiness.arrived} คน · ยังไม่มาถึง ${readiness.remaining} คน</p>`;
    const cards = [ ['รอตอบรับ', readiness.pendingGuests.length, 'followups'], ['แขกยังไม่มีโต๊ะ', readiness.unseated.reduce((n, g) => n + g.attending, 0), 'seating'], ['ยังไม่ระบุจำนวนอาหาร', readiness.unallocatedMeals, 'catering'], ['งานที่ติดรอ', readiness.blockedTasks.length, 'people'], ['นัดหมายซ้อน', readiness.conflicts.length, 'calendar'], ['ช่วงงานขาดผู้ดูแล/ติดต่อ', readiness.timelineNeedsContact.length, 'timeline'] ];
    return `<p>ตรวจจากข้อมูลที่บันทึกไว้ ณ ${esc(fmt(readiness.generatedAt))}</p><div class="ops-cards">${cards.map(([label, count, tab]) => `<article><strong class="text-tone-${count ? (tab === 'calendar' ? 'danger' : 'warning') : 'success'}">${count}</strong><h3>${label}</h3>${button('jump', 'เปิดรายการ', tab)}</article>`).join('')}</div>${readiness.rsvpDeadline ? `<p>กำหนดตอบรับ ${esc(readiness.rsvpDeadline)} · ${statusBadge('connection', readiness.rsvpClosed ? 'disabled' : 'connected', readiness.rsvpClosed ? 'ปิดตอบรับแล้ว' : 'ยังเปิดตอบรับ')}</p>` : ''}<h3>งานที่ติดรอ</h3><div class="workspace-list">${readiness.blockedTasks.map(t => `<article><strong>${esc(t.title)}</strong><p>รอ ${t.blockedBy.map(b => esc(b.title)).join(', ')}</p><button class="btn" type="button" data-action="edit-task" data-id="${esc(t.id)}">เปิดงาน</button></article>`).join('') || '<p>ไม่มีงานติดเงื่อนไข</p>'}</div><h3>นัดหมายซ้อนกัน</h3>${readiness.conflicts.map(t => `<p class="form-error">${t.titles.map(esc).join(' ↔ ')}</p>`).join('') || '<p>ไม่มีนัดหมายซ้อนของผู้รับผิดชอบเดียวกัน</p>'}${readiness.paymentsDue ? `<h3>ค่าใช้จ่ายค้างที่ถึงกำหนดภายใน 7 วัน</h3><div class="workspace-list">${readiness.paymentsDue.map(e => `<article><strong>${esc(e.title)}</strong><p>${esc(e.due)} · ค้าง ${(e.remainingCents / 100).toLocaleString('th-TH', { minimumFractionDigits: 2 })} บาท ${statusBadge('payment', e.overdue ? 'overdue' : 'unpaid', e.overdue ? 'เลยกำหนด' : 'ใกล้ครบกำหนด')}</p><button class="btn" type="button" data-action="edit-expense" data-id="${esc(e.id)}">เปิดค่าใช้จ่าย</button></article>`).join('') || '<p>ไม่มีรายการตามวันครบกำหนดที่บันทึกไว้</p>'}</div><h3>ผู้ให้บริการรอรับทราบ</h3>${readiness.unacknowledgedVendors.map(p => `<p>${esc(p.vendorName)} · ${esc(p.title)} ${p.expired ? '(ลิงก์หมดอายุ)' : ''}</p>`).join('') || '<p>ไม่มีรายการค้าง</p>'}${button('jump', 'จัดการหน้าผู้ให้บริการ', 'portals')}<h3>ผู้ให้บริการที่จองแล้วยังไม่มีเอกสารแนบ</h3>${readiness.vendorsMissingDocuments.map(v => `<p>${esc(v.name)}</p>`).join('') || '<p>ไม่มีรายการค้าง</p>'}<h3>การสำรองข้อมูล</h3><p>สำรองในเครื่องล่าสุด ${esc(fmt(readiness.backup.lastLocal))}<br>ตรวจสำเนานอกเครื่องล่าสุด ${esc(fmt(readiness.backup.lastOffsite))}${statusBadge('backup', readiness.backup.needsAttention ? 'error' : readiness.backup.lastLocal ? 'verified' : 'pending', readiness.backup.needsAttention ? 'ควรตรวจสถานะการสำรอง' : readiness.backup.lastLocal ? 'มีสำเนาในเครื่องแล้ว' : 'ยังไม่มีสำเนาในเครื่อง')}</p>${button('jump', 'เปิดสำรอง/กู้คืน', 'backups')}` : ''}<div class="button-row">${button('jump', 'ชุดเอกสารวันงาน', 'daypack')}</div>`;
  }
  function offsitePage() {
    if (!c.backupKey()) return '<p class="hint">เปิดรายการสำรองด้วยกุญแจผู้ดูแลก่อนดูสถานะสำรองนอกเครื่อง</p>';
    if (!offsite) return '<p>กำลังตรวจการตั้งค่าสำรองนอกเครื่อง…</p>';
    const ready = offsite.configured && offsite.enabled && !offsite.active, latest = offsite.latest;
    return `<section class="offsite-panel"><h3>สำรองนอกเครื่องแบบเข้ารหัส</h3><p>${statusBadge('backup', offsite.lastError || offsite.setupError ? 'error' : offsite.active ? 'active' : !offsite.enabled ? 'disabled' : offsite.latest?.verified ? 'verified' : 'pending', offsite.active ? 'กำลังทำงาน' : offsite.enabled ? 'เปิดใช้งาน' : 'เตรียมระบบไว้ ยังไม่เปิดส่งข้อมูล')} · ${offsite.mode === 'webdav' ? 'WebDAV' : 'โฟลเดอร์ปลายทาง'}</p>${offsite.destination ? `<p class="prewrap">${esc(offsite.destination)}</p>` : ''}${offsite.setupError ? `<p class="form-error">${esc(offsite.setupError)}</p>` : ''}${offsite.lastError ? `<p class="form-error">${esc(offsite.lastError)}</p>` : ''}<p>ส่งสำเนาแบบ AES-256-GCM แล้วอ่านกลับมาตรวจฐานข้อมูลก่อนบันทึกว่าตรวจผ่าน</p>${offsite.directorySyncNotice ? `<p class="hint">${esc(offsite.directorySyncNotice)}</p>` : ''}${button('offsite-send', 'ส่งสำเนาล่าสุดนอกเครื่อง', '', ready && c.backups().length ? '' : 'disabled')}${latest ? `<p>ล่าสุด ${esc(fmt(latest.created))} · ${statusBadge('backup', latest.verified ? 'verified' : 'pending', latest.verified ? `ตรวจผ่าน ${fmt(latest.verified)}` : 'ยังไม่ได้ตรวจสำเนา')}</p>${button('offsite-verify', 'ตรวจสำเนาปลายทางอีกครั้ง', latest.id, offsite.active ? 'disabled' : '')}${button('offsite-restore', 'กู้สำเนานอกเครื่องเป็นฐานใหม่', latest.id, offsite.active ? 'disabled' : '')}` : ''}<p class="hint">ตั้งปลายทางและกุญแจใน .env ตาม docs/operations.md เก็บกุญแจไว้อีกแห่งเพื่อใช้เมื่อเครื่องเซิร์ฟเวอร์เสีย</p></section>`;
  }
  function page(tab) { return ({ people: peoplePage, history: historyPage, portals: portalsPage, daypack: daypackPage, readiness: readinessPage, backups: offsitePage })[tab](); }
  function form(title, id, content, recordId = '') { openModal(title, 'ตรวจข้อมูลแล้วกดบันทึก', `<form id="x-o-${id}" data-id="${esc(recordId)}"><div class="form-grid">${content}</div>${error}<div class="modal-actions"><button class="btn" type="button" data-modal-action="close">ยกเลิก</button><button type="submit" class="btn primary">บันทึก</button></div></form>`); }
  const input = (key, label, value = '', type = 'text') => `<label class="${type === 'textarea' ? 'full' : ''}">${label}${type === 'textarea' ? `<textarea name="${key}" rows="4" maxlength="4000">${esc(value)}</textarea>` : `<input name="${key}" type="${type}" value="${esc(value)}">`}</label>`;
  function portalForm(id) {
    const p = portals.portals.find(p => p.id === id) || {}, expires = p.expires ? new Date(+new Date(p.expires) + 7 * 3600000).toISOString().slice(0, 16) : new Date(Date.now() + 7 * 86400000 + 7 * 3600000).toISOString().slice(0, 16);
    const choices = (key, label, items, selected = []) => `<fieldset class="full ops-choices"><legend>${label}</legend>${items.map(t => `<label><input type="checkbox" name="${key}" value="${esc(t.id)}" ${selected.includes(t.id) ? 'checked' : ''}> ${esc(t.title || t.name)}</label>`).join('') || '<p>ยังไม่มีรายการให้เลือก</p>'}</fieldset>`;
    form(id ? 'แก้หน้าผู้ให้บริการ' : 'สร้างหน้ารับงานผู้ให้บริการ', 'portal', `<input type="hidden" name="version" value="${p.version || 0}"><label>ผู้ให้บริการ<select name="vendorId" required>${portals.vendors.map(v => option(v.id, v.name, p.vendorId)).join('')}</select></label>${input('title', 'ชื่อหน้า', p.title || 'กำหนดการและรายละเอียดงาน')}${input('expires', 'หมดอายุ (เวลาไทย)', expires, 'datetime-local')}${input('contactName', 'ผู้ประสานงาน', p.contactName)}${input('contactPhone', 'ช่องทางติดต่อ', p.contactPhone)}${input('instructions', 'ข้อความที่ให้ผู้ให้บริการอ่าน', p.instructions, 'textarea')}${choices('taskIds', 'งานที่แชร์', portals.tasks, p.taskIds)}${choices('timelineIds', 'ช่วงกำหนดการที่แชร์', portals.timeline, p.timelineIds)}${choices('fileIds', 'ไฟล์ที่อนุญาตให้ดาวน์โหลด', portals.files, p.fileIds)}`, id);
  }
  function historyDetails(entry) {
    const before = entry.before?.data || entry.before || {}, after = entry.after?.data || entry.after || {};
    const labels = { title: 'ชื่อ', name: 'ชื่อ', due: 'กำหนดเริ่ม', end: 'กำหนดจบ', start: 'เริ่ม', notes: 'บันทึก', done: 'เสร็จแล้ว', owner: 'ผู้รับผิดชอบ', dependsOn: 'งานที่ต้องเสร็จก่อน', assigneeId: 'ผู้รับงาน', attending: 'จำนวนที่มา', seats: 'จำนวนที่เชิญ', rsvp: 'ตอบรับ', tableId: 'โต๊ะ', meal: 'เมนูเดิม', mealCounts: 'จำนวนต่อเมนู', dietary: 'ข้อจำกัดอาหาร', phone: 'โทรศัพท์', email: 'อีเมล', capacity: 'จำนวนที่นั่ง', checkedCount: 'มาถึง', checkedInAt: 'เวลาเช็กอิน', location: 'สถานที่', locationAddress: 'ที่อยู่', mapUrl: 'แผนที่', status: 'สถานะ', responsible: 'ผู้ดูแล', contact: 'ช่องทางติดต่อ', priceCents: 'ราคา (สตางค์)', amountCents: 'ยอด (สตางค์)', thanked: 'ขอบคุณแล้ว', instructions: 'รายละเอียด', contactName: 'ผู้ประสานงาน', contactPhone: 'ติดต่อ', expires: 'หมดอายุ', role: 'หน้าที่', taskIds: 'งานที่แชร์', timelineIds: 'กำหนดการที่แชร์', fileIds: 'ไฟล์ที่แชร์' };
    const value = (key, v) => {
      if (v === undefined || v === null || v === '') return '—';
      if (typeof v === 'boolean') return v ? 'ใช่' : 'ไม่';
      if (key === 'owner') return ({ bride: 'เจ้าสาว', groom: 'เจ้าบ่าว', both: 'ทั้งคู่' })[v] || v;
      if (key === 'rsvp') return ({ yes: 'ร่วมงาน', no: 'ไม่ร่วมงาน', pending: 'รอตอบ' })[v] || v;
      if (key === 'assigneeId') return c.getState().people?.find(p => p.id === v)?.name || 'ผู้รับงานเดิม';
      if (key === 'tableId') return c.data()?.tables.find(t => t.id === v)?.name || 'โต๊ะเดิม';
      if (key === 'mealCounts') return v.map(m => `${m.name} ${m.count}`).join(', ');
      if (Array.isArray(v)) return v.map(id => c.getState().tasks.find(t => t.id === id)?.title || c.data()?.files.find(f => f.id === id)?.name || 'รายการที่เลือก').join(', ');
      return String(v);
    };
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(k => labels[k] && JSON.stringify(before[k]) !== JSON.stringify(after[k]));
    return `<p>${esc(entry.actor)} · ${esc(fmt(entry.created))}</p><div class="table-scroll"><table class="schedule-table"><thead><tr><th>ข้อมูล</th><th>ก่อน</th><th>หลัง</th></tr></thead><tbody>${keys.map(k => `<tr><td>${labels[k]}</td><td class="prewrap">${esc(value(k, before[k]))}</td><td class="prewrap">${esc(value(k, after[k]))}</td></tr>`).join('') || '<tr><td colspan="3">ไม่มีค่าที่เปลี่ยนให้แสดง</td></tr>'}</tbody></table></div>`;
  }
  async function click(el) {
    const action = el.dataset.action.replace('x-o-', ''), id = el.dataset.id;
    if (action === 'jump') return c.jump(id);
    if (action === 'person-new' || action === 'person-edit') { const p = people.find(p => p.id === id) || {}; return form('ข้อมูลผู้ช่วยงาน', 'person', `<input name="version" type="hidden" value="${p.version || 0}">${input('name', 'ชื่อ', p.name)}${input('role', 'หน้าที่', p.role)}${input('contact', 'ช่องทางติดต่อ', p.contact)}`, id); }
    if (action === 'portal-new' || action === 'portal-edit') return portalForm(id);
    if (action === 'history-view') { const h = history.items.find(h => h.id === id); return openModal(title(h), 'ประวัติการเปลี่ยนแปลง', historyDetails(h)); }
    if (action === 'shift') return form('เลื่อนงานและงานที่ต้องรอต่อกัน', 'shift-preview', `<label>งานเริ่มต้น<select name="id">${c.getState().tasks.filter(t => !t.done).map(t => option(t.id, t.title, '')).join('')}</select></label>${input('days', 'จำนวนวันที่เลื่อน (ติดลบเพื่อเร็วขึ้น)', 1, 'number')}<p class="hint full">ขั้นถัดไปจะแสดงงานที่ได้รับผล ให้ตรวจแล้วกดยืนยันอีกครั้ง งานที่เสร็จแล้วคงเวลาเดิม</p>`);
    if (['person-delete', 'portal-revoke', 'restore', 'undo', 'offsite-restore'].includes(action)) {
      if (el.dataset.confirm !== 'yes') { el.dataset.confirm = 'yes'; el.textContent = 'กดอีกครั้งเพื่อยืนยัน'; return; }
      if (action === 'person-delete') await api(`operations/people/${id}`, 'DELETE', {});
      if (action === 'portal-revoke') await api(`operations/portals/${id}`, 'DELETE', {});
      if (action === 'restore' || action === 'undo') await api(`operations/${action}/${id}`, 'POST', {});
      if (action === 'offsite-restore') { const r = await api(`backups/offsite/${id}/restore`, 'POST', {}, backupOptions()); openModal('สร้างฐานที่กู้คืนแล้ว', r.message, `<p>ไฟล์ <code>${esc(r.path)}</code></p><p>ตั้ง DATA_DIR เป็น <code>${esc(r.dataDir)}</code> หลังหยุดแอปและตรวจไฟล์แล้ว</p>`); }
      await c.changed(); await load(c.active()); return toast('บันทึกแล้ว', 'success');
    }
    if (action === 'offsite-send' || action === 'offsite-verify') { el.disabled = true; try { await api(action === 'offsite-send' ? 'backups/offsite/send' : `backups/offsite/${id}/verify`, 'POST', action === 'offsite-send' ? { id: c.backups()[0]?.id } : {}, backupOptions()); await load('backups'); toast('ตรวจสำเนาเสร็จแล้ว'); } finally { if (el.isConnected) el.disabled = false; } return; }
    if (action === 'vendor-reload') { publicData = await api(`public/vendor/${publicToken}`); return renderVendor(); }
    if (action === 'vendor-ack') { try { publicData = await api(`public/vendor/${publicToken}/ack`, 'POST', { revision: publicData.revision }); renderVendor(); toast('บันทึกรับทราบแล้ว'); } catch (e) { toast(e.message, 'danger'); } }
  }
  async function submit(formEl) {
    if (busy) return; busy = true; const version = generation, type = formEl.getAttribute('id').slice(4), b = Object.fromEntries(new FormData(formEl)), id = formEl.dataset.id;
    const btn = formEl.querySelector('button[type=submit]'); if (btn) btn.disabled = true;
    try {
      if (type === 'person') await api(`operations/people${id ? '/' + id : ''}`, id ? 'PATCH' : 'POST', { ...b, version: Number(b.version) });
      if (type === 'portal') {
        const result = await api(`operations/portals${id ? '/' + id : ''}`, id ? 'PATCH' : 'POST', { ...b, version: Number(b.version), expires: new Date(b.expires + '+07:00').toISOString(), taskIds: new FormData(formEl).getAll('taskIds'), timelineIds: new FormData(formEl).getAll('timelineIds'), fileIds: new FormData(formEl).getAll('fileIds') });
        if (version !== generation) return;
        if (result.token) { busy = false; await c.changed(); openModal('ลิงก์รับงานผู้ให้บริการ', 'เก็บลิงก์นี้ไว้ส่งให้ผู้ให้บริการ หากหายให้สร้างใหม่และยกเลิกอันเดิม', `<input id="x-share-url" readonly value="${esc(location.origin + '/#vendor=' + result.token)}"><button class="btn" type="button" data-action="x-copy">คัดลอกลิงก์</button>`); return; }
      }
      if (type === 'shift-preview') { const result = await api('operations/tasks/shift-preview', 'POST', { id: b.id, days: Number(b.days) }); if (version !== generation) return; shift = result; }
      if (type === 'shift-apply') { if (b.confirmed !== 'on') throw new Error('ตรวจและยืนยันรายการก่อน'); await api('operations/tasks/shift-apply', 'POST', { id: shift.id }); shift = null; }
      if (version !== generation) return; delete formEl.dataset.dirty; document.getElementById('modal').close(); busy = false; await c.changed(); await load(c.active()); toast('บันทึกแล้ว', 'success');
    } catch (e) { if (version === generation) { const target = formEl.querySelector('.form-error'); if (target) target.textContent = e.message; else toast(e.message, 'danger'); } }
    finally { if (version === generation) busy = false; if (btn?.isConnected) btn.disabled = false; }
  }
  function renderVendor() {
    const p = publicData;
    document.getElementById('app').innerHTML = `<main class="public-event"><section class="panel workspace-panel"><h1>${esc(p.title)}</h1><h2>${esc(p.vendorName)}</h2><p>รุ่น ${esc(p.revision.slice(0, 12))} · ใช้ได้ถึง ${esc(fmt(p.expires))}</p><p class="prewrap">${esc(p.instructions)}</p><p>ผู้ประสานงาน ${esc(p.contactName)} · ${esc(p.contactPhone)}</p>${p.missingItems ? '<p class="form-error">มีบางรายการถูกนำออก กรุณาตรวจข้อมูลล่าสุดกับผู้ประสานงาน</p>' : ''}<h3>งานที่ได้รับมอบหมาย</h3>${p.tasks.map(t => `<article><h4>${esc(t.title)}</h4><p>${esc(t.due.replace('T', ' '))}${t.end ? ` ถึง ${esc(t.end.replace('T', ' '))}` : ''}</p><p>${esc(t.location)} ${esc(t.locationAddress)}</p>${t.mapUrl ? `<a href="${esc(t.mapUrl)}" target="_blank" rel="noopener noreferrer">เปิดแผนที่</a>` : ''}</article>`).join('') || '<p>ไม่มีรายการงานที่แชร์</p>'}<h3>กำหนดการ</h3>${p.timeline.map(t => `<article><h4>${esc(t.title)}</h4><p>${esc(t.start.replace('T', ' '))} ถึง ${esc(t.end.replace('T', ' '))}</p><p>${esc(t.location)} · ${esc(t.responsible)} ${esc(t.contact)}</p></article>`).join('') || '<p>ไม่มีช่วงกำหนดการที่แชร์</p>'}<h3>เอกสารที่ให้ดาวน์โหลด</h3>${p.files.map(f => `<p><a href="/api/public/vendor/${publicToken}/file/${f.id}" target="_blank" rel="noopener">${esc(f.name)}</a></p>`).join('') || '<p>ไม่มีเอกสารที่แชร์</p>'}<p class="workspace-summary">${statusBadge('portal', p.acknowledged ? 'acknowledged' : 'pending', p.acknowledged ? 'รับทราบรุ่นนี้แล้ว ' + fmt(p.acknowledgedAt) : 'โปรดตรวจข้อมูลแล้วกดรับทราบรุ่นนี้')}</p>${button('vendor-ack', p.acknowledged ? 'รับทราบแล้ว' : 'รับทราบกำหนดการรุ่นนี้', '', p.acknowledged ? 'disabled' : '')}${button('vendor-reload', 'โหลดรุ่นล่าสุด')}</section></main>`;
  }
  return { page, load, click, submit, async bootVendor(token) { publicToken = token; publicData = await api(`public/vendor/${encodeURIComponent(token)}`); renderVendor(); }, reset() { generation++; loading = false; busy = false; people = []; history = null; portals = null; readiness = null; offsite = null; shift = null; publicData = null; publicToken = ''; } };
}
