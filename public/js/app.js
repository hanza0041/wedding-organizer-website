import { statusBadge, statusTone, taskStatus, expenseStatus } from './semantic-ui.js';
import { calendarFile, googleCalendarUrl, tasksOverlap } from './calendar.js';
import { weddingPlace, taskPlace, placeLabel, mapUrls } from './locations.js';
import { createWorkspace } from './workspace.js';
import { visibleMenuGroups, isMenuItemActive, allowedWorkspaceTabs } from './navigation.js';
import { accessRoles } from './permissions.js';
import { isMyTask } from './task-filter.js';
import { esc, icon, today, fmt, money, baht, cents, modalMarkup, apiUrl, assetUrl, homePath, appOrigin } from './ui-helpers.js';
const $ = (s, el = document) => el.querySelector(s);
const pageTitles = { overview: 'ภาพรวม', readiness: 'ความพร้อมวันงาน', workspace: 'จัดการงานและแขก', invitation: 'การ์ดเชิญออนไลน์', checkin: 'เช็กอินหน้างาน', checklist: 'งานที่ต้องทำ', calendar: 'ปฏิทินและนัดหมาย', chat: 'คุยและจดข้อสรุป', finance: 'งบและค่าใช้จ่าย', guide: 'เริ่มจากตรงไหน', notifications: 'แจ้งเตือน LINE', ai: 'ปรึกษา AI' };
let expandedMenuGroup = null;
let aiInfo = { checked: false, connected: false, models: [], defaultModel: '', error: '' };
let aiDraft = { question: '', topic: 'all', model: '', includeContext: true };
let aiAnswer = null, aiError = '', aiRequest = null, aiChecking = false, aiVersion = 0, aiCancelled = false;
const planningSteps = [
  ['1. ตกลงเรื่องหลัก', 'คุยงบประมาณ จำนวนแขก วันแต่งงาน และรูปแบบพิธีให้ชัดก่อนจอง', 'เริ่มได้ทันที'],
  ['2. จองสถานที่และทีมงาน', 'เปรียบเทียบราคา อ่านเงื่อนไข แล้วจองสถานที่ ช่างภาพ และช่างแต่งหน้า', '6–9 เดือนก่อนวันงาน'],
  ['3. เตรียมรายละเอียด', 'เลือกชุด แหวน อาหาร ทำการ์ดเชิญ และวางแผนการเดินทาง', '3–6 เดือนก่อนวันงาน'],
  ['4. ยืนยันก่อนวันงาน', 'สรุปแขก ผังที่นั่ง ลำดับพิธี เวลาเข้าทำงาน และยอดเงินที่ต้องจ่าย', '1–3 เดือนก่อนวันงาน'],
  ['5. เช็กของและจัดงาน', 'ส่งกำหนดการให้ทุกคน ซ้อมพิธี ตรวจของ แล้วขอบคุณผู้ร่วมงาน', '2 สัปดาห์สุดท้าย'],
];
let taskSort = 'sequence';
const compareTasks = (a, b) => taskSort === 'date' ? a.due.localeCompare(b.due) || (a.order || 0) - (b.order || 0) : (a.order || 0) - (b.order || 0) || a.due.localeCompare(b.due);
const reminderOptions = [['', 'ไม่เตือนเฉพาะงานนี้'], ['0', 'เมื่อถึงเวลางาน'], ['15', 'ก่อน 15 นาที'], ['30', 'ก่อน 30 นาที'], ['60', 'ก่อน 1 ชั่วโมง'], ['1440', 'ก่อน 1 วัน']];
let expenseSearch = '', expenseFilter = 'all';
let state, demo = false, page = 'overview', topic = 'vision', filter = 'pending', owner = 'all', topicFilter = 'all', search = '', online = true;
let month = today().slice(0, 7), lastState = '', stateEtag = '', busy = false, pendingInvite = new URLSearchParams(location.hash.slice(1)).get('join');
const drafts = new Map();
const modal = $('#modal');
let publicOnly = false, refreshSequence = 0;
const workspace = createWorkspace({ api, esc, icon, toast, openModal, cents, render, refresh, getState: () => state, isDemo: () => demo, activePage: () => page, showWorkspace: () => { page = 'workspace'; expandedMenuGroup = null; render(); }, isVisible: () => ['workspace', 'invitation', 'checkin', 'readiness'].includes(page), publicMode: () => { publicOnly = true; },
  authenticated: async () => { resetAi(); workspace.reset(); publicOnly = false; drafts.clear(); demo = false; stateEtag = ''; lastState = ''; page = 'workspace'; pendingInvite = null; history.replaceState(null, '', homePath()); refreshSequence++; modal.close(); await refresh(true); if (state.access === 'checkin') { page = 'checkin'; render(); } await workspace.load(); },
  followAi: async h => { aiDraft = { ...aiDraft, question: 'ช่วยขยายคำแนะนำนี้และระบุขั้นตอนถัดไป', parentId: h.id }; aiAnswer = { ...h, usedContext: false, includedTaskCount: 0 }; page = 'ai'; render(); if (!aiInfo.checked) await loadAiStatus(); },
  showCalendar: () => { page = 'calendar'; render(); },
});
workspace.bind();

async function api(path, method = 'GET', data, options = {}) {
  const response = await fetch(apiUrl(path), { method, credentials: 'same-origin', signal: options.signal, headers: { ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}), ...options.headers }, ...(data !== undefined ? { body: JSON.stringify(data) } : {}) });
  if (response.status === 304) return { __notModified: true, etag: response.headers.get('etag') || '' };
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error || 'เชื่อมต่อไม่สำเร็จ'), { status: response.status });
  if (options.withEtag) return { data: result, __etag: response.headers.get('etag') || '' };
  return result;
}
let toastTimer;
function toast(text, tone = 'info') { $('#toast').textContent = text; $('#toast').dataset.tone = ['success', 'warning', 'danger', 'neutral', 'info'].includes(tone) ? tone : 'info'; $('#toast').classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('#toast').classList.remove('show'), 3500); }
const name = who => who === 'both' ? 'ด้วยกัน' : state.room[who];
const avatar = who => `<span class="avatar ${who}" title="${esc(name(who))}">${who === 'both' ? icon('heart') : esc(name(who).slice(0, 1))}</span>`;
const pair = () => `<div class="avatar-pair">${avatar('bride')}${avatar('groom')}</div>`;
const findTopic = id => state.topics.find(t => t.id === id);
const topicSymbol = t => `<span class="topic-symbol ${t.color}">${icon(t.icon)}</span>`;
const pending = () => state.tasks.filter(t => !t.done).sort((a, b) => (a.order || 0) - (b.order || 0) || a.due.localeCompare(b.due));
const overdue = t => !t.done && new Date(`${t.due}+07:00`) < new Date();

async function refresh(force = false) {
  if (demo || busy || publicOnly) return;
  const sequence = ++refreshSequence;
  const res = await api('state', 'GET', undefined, { withEtag: true, headers: !force && stateEtag ? { 'If-None-Match': stateEtag } : {} });
  if (sequence !== refreshSequence) return;
  online = true;
  if (res.__notModified) { updateSync(); return; }
  const next = res && Object.hasOwn(res, '__etag') ? res.data : res;
  stateEtag = res && Object.hasOwn(res, '__etag') ? (res.__etag || '') : '';
  const fingerprint = JSON.stringify(next);
  state = next;
  if (state.access === 'checkin' && !['checkin', 'workspace'].includes(page)) page = 'checkin';
  if (fingerprint !== lastState || force) { lastState = fingerprint; render(); }
  else updateSync();
}
function updateSync() {
  const el = $('.sync');
  if (el) { el.classList.toggle('offline', !online); el.dataset.mode = demo ? 'demo' : online ? 'online' : 'offline'; el.innerHTML = `<span class="dot"></span>${demo ? 'พื้นที่ตัวอย่าง' : online ? 'บันทึกข้อมูลแล้ว' : 'กำลังเชื่อมต่อใหม่'}`; }
}
function render() {
  const role = state.access || 'owner';
  if (role !== 'owner') {
    const allowedPages = visibleMenuGroups(role).flatMap(g => g.items).filter(i => i.action === 'nav').map(i => i.id);
    if (!allowedPages.includes(page)) { page = role === 'checkin' ? 'checkin' : role === 'coordinator' ? 'checklist' : 'workspace'; }
    if (page === 'workspace' && workspace.currentTab() !== 'home' && !allowedWorkspaceTabs(role).includes(workspace.currentTab())) workspace.tab('home');
  }
  const restoreWorkspaceForms = workspace.preserveForms();
  const navigationScroll = $('.navigation')?.scrollTop || 0;
  const sidebarOpen = $('.sidebar')?.classList.contains('open');
  const active = document.activeElement;
  const focus = active?.closest('#app') && active.id ? { id: active.id, value: active.value, start: active.selectionStart, end: active.selectionEnd } : null;
  const scroll = $('.conversation');
  const scrollPosition = scroll && { top: scroll.scrollTop, bottom: scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 80 };
  const privateAccess = !state.access || state.access === 'owner';
  const accessLabel = state.access !== 'owner' ? accessRoles[state.access]?.label : null;
  const navigation = visibleMenuGroups(state.access || 'owner');
  const currentGroup = navigation.find(group => group.items.some(item => isMenuItemActive(item, page, workspace.currentTab())));
  const currentItem = currentGroup?.items.find(item => isMenuItemActive(item, page, workspace.currentTab()));
  const openGroup = expandedMenuGroup || currentGroup?.id || 'start';
  $('#app').innerHTML = `<div class="app-shell">
    <aside class="sidebar" id="app-sidebar" aria-label="เมนูหลัก">
      <div class="brand-wrap"><div class="brand">ever after<span>.</span></div></div>
      <nav class="navigation" aria-label="เมนูแยกตามหมวด">${navigation.map(group => `<details class="menu-group ${currentGroup?.id === group.id ? 'menu-group-active' : ''}" data-menu-group="${group.id}" ${openGroup === group.id ? 'open' : ''}><summary id="menu-group-${group.id}">${group.emoji ? `<span class="ui-emoji" aria-hidden="true">${group.emoji}</span>` : icon(group.glyph)}<span>${esc(group.label)}</span><span class="menu-group-chevron" aria-hidden="true">›</span></summary><div class="menu-group-items">${group.items.map(item => { const active = isMenuItemActive(item, page, workspace.currentTab()); return `<button type="button" class="nav-btn ${active ? 'active' : ''}" id="menu-item-${item.action}-${item.id}" title="${esc(item.description)}" data-action="${item.action}" data-id="${item.id}" ${active ? 'aria-current="page"' : ''}>${icon(item.glyph)}<span>${esc(item.label)}</span>${item.id === 'checklist' ? `<span class="nav-count">${pending().length}</span>` : ''}</button>`; }).join('')}</div></details>`).join('')}</nav>
      <div class="sidebar-bottom">
      <div class="partner-card">${pair()}<div><strong>${esc(state.room.bride)} & ${esc(state.room.groom)}</strong><p class="small muted">${demo ? 'ข้อมูลตัวอย่าง' : accessLabel || `คุณคือ${state.role === 'bride' ? 'เจ้าสาว' : 'เจ้าบ่าว'} · ${esc(name(state.role))}`}</p></div></div></div>
    </aside>
    <div class="main-wrap"><header class="topbar"><div class="breadcrumb"><button type="button" class="mobile-menu" data-action="menu" aria-label="เปิดเมนู" aria-controls="app-sidebar" aria-expanded="false">${icon('menu')}</button><span class="home-crumb">${esc(currentGroup?.label || 'พื้นที่ของเรา')}</span><span class="slash">/</span><b>${esc(currentItem?.label || pageTitles[page])}</b></div><div class="top-actions"><span class="sync"><span class="dot"></span>${demo ? 'พื้นที่ตัวอย่าง' : online ? 'บันทึกข้อมูลแล้ว' : 'กำลังเชื่อมต่อใหม่'}</span>${privateAccess ? `<button class="btn" data-action="${demo ? 'start' : 'invite'}">${icon(demo ? 'plus' : 'link')}${demo ? 'เริ่มวางแผนงานแต่ง' : 'เชิญคู่ของคุณ'}</button>` : ''}${pair()}</div></header>
    <main class="page" id="main-content">${demo ? `<div class="preview-notice"><span>นี่คือข้อมูลตัวอย่าง กดเริ่มวางแผนเพื่อบันทึกข้อมูลของคุณ</span><button data-action="start">เริ่มวางแผน ${icon('arrow')}</button><button data-action="x-login">เข้าแผนเดิมด้วยบัญชี</button></div>` : ''}
    <div class="content-fade">${page === 'readiness' ? workspace.readinessPage() : page === 'checkin' ? workspace.receptionPage() : page === 'invitation' ? workspace.invitationPage() : page === 'workspace' ? workspace.page() : ({ overview, checklist, calendar, chat, finance: financePage, guide, notifications: notificationsPage, ai: aiPage })[page]()}</div>
    </main></div></div>`;
  restoreWorkspaceForms();
  if ($('.navigation')) $('.navigation').scrollTop = navigationScroll;
  if (sidebarOpen) { $('.sidebar')?.classList.add('open'); $('.mobile-menu')?.setAttribute('aria-expanded', 'true'); }
  workspace.afterRender();
  updateSync();
  if (focus) {
    const el = document.getElementById(focus.id);
    if (el) { el.value = focus.value; el.focus({ preventScroll: true }); try { el.setSelectionRange(focus.start, focus.end); } catch {} }
  }
  const conversation = $('.conversation');
  if (conversation) conversation.scrollTop = !scrollPosition || scrollPosition.bottom ? conversation.scrollHeight : scrollPosition.top;
}
function heading(title, subtitle, action = '') {
  return `<div class="page-heading"><div><h1>${title}</h1><p>${subtitle}</p></div>${action || `<span class="date-chip">${icon('calendar')}${fmt(today(), { weekday: 'long', year: 'numeric' })}</span>`}</div>`;
}
function placeInfo(place, compact = false) {
  const links = mapUrls(place);
  if (!placeLabel(place) && !links.search) return '';
  return `<div class="place-info ${compact ? 'compact' : ''}"><span class="place-label">${icon('pin')}${esc(place.name || place.address || 'สถานที่ตามหมุดใน Google Maps')}</span>${place.name && place.address ? `<p>${esc(place.address)}</p>` : ''}<div class="place-links">${links.search ? `<a href="${esc(links.search)}" target="_blank" rel="noopener noreferrer">เปิด Google Maps ↗</a>` : ''}${links.directions ? `<a href="${esc(links.directions)}" target="_blank" rel="noopener noreferrer">ดูเส้นทาง ↗</a>` : ''}</div></div>`;
}
function placeFields(prefix, place, isTask = false) {
  const fields = isTask ? ['location', 'locationAddress', 'mapUrl'] : ['venue', 'venueAddress', 'venueMapUrl'];
  return `<fieldset class="form-group full location-fields"><legend>${isTask ? 'งานนี้ต้องไปทำที่ไหน?' : 'สถานที่จัดงานแต่ง'}</legend>
    ${isTask ? '<p class="hint">แต่ละงานมีสถานที่ของตัวเอง เช่น ร้านชุด โรงแรม หรือสถานที่นัดดูงาน หากไม่ต้องเดินทาง เว้นว่างได้</p><button type="button" class="btn text" data-modal-action="use-wedding-place">ใช้สถานที่เดียวกับงานแต่ง</button>' : ''}
    <label for="${prefix}">ชื่อสถานที่</label><input id="${prefix}" name="${fields[0]}" maxlength="200" value="${esc(place.name)}" placeholder="เช่น โรงแรม ร้านชุด หรือชื่อสวน">
    <label for="${prefix}-address">ที่อยู่ / จุดนัดพบ</label><textarea id="${prefix}-address" name="${fields[1]}" maxlength="500" rows="2" placeholder="ระบุสาขา ถนน จังหวัด อาคาร หรือห้องนัดหมาย">${esc(place.address)}</textarea>
    <label for="${prefix}-map">ลิงก์ Google Maps (ถ้ามี)</label><input id="${prefix}-map" name="${fields[2]}" type="url" maxlength="2048" value="${esc(place.mapUrl)}" placeholder="https://maps.app.goo.gl/…">
    <p class="hint">ค้นหาจากชื่อและที่อยู่ได้ หรือวางลิงก์แชร์จาก Google Maps เพื่อเปิดหมุดที่เลือกไว้ กดบันทึกเพื่อให้คู่ของคุณเห็นข้อมูลเดียวกัน</p><div data-place-preview>${placeInfo(place, true)}</div></fieldset>`;
}
function updatePlacePreview(form) {
  const isTask = form.id === 'task-form';
  const fields = isTask ? ['location', 'locationAddress', 'mapUrl'] : ['venue', 'venueAddress', 'venueMapUrl'];
  const values = fields.map(key => form.elements.namedItem(key)?.value.trim() || '');
  const preview = $('[data-place-preview]', form);
  if (preview) preview.innerHTML = placeInfo({ name: values[0], address: values[1], mapUrl: values[2] }, true);
}
function weddingVenue(compact = false) {
  const place = weddingPlace(state.room);
  if (compact) {
    const links = mapUrls(place);
    const label = place.name || place.address || 'ยังไม่ได้ระบุสถานที่จัดงาน';
    return `<section class="panel wedding-venue wedding-venue-compact"><div class="venue-compact-bar"><div class="venue-compact-info"><span class="ui-emoji" aria-hidden="true">📍</span><strong>สถานที่จัดงาน:</strong><span>${esc(label)}</span>${links.search ? `<a href="${esc(links.search)}" target="_blank" rel="noopener noreferrer">Google Maps ↗</a>` : ''}${links.directions ? `<a href="${esc(links.directions)}" target="_blank" rel="noopener noreferrer">เส้นทาง ↗</a>` : ''}</div><button class="btn text" data-action="settings">${icon('edit')}แก้สถานที่</button></div></section>`;
  }
  return `<section class="panel wedding-venue"><div class="panel-head"><div><h2><span class="ui-emoji" aria-hidden="true">📍</span>สถานที่จัดงานแต่ง</h2><p>สถานที่หลักสำหรับวันแต่งงานของคุณ</p></div><button class="btn text" data-action="settings">${icon('edit')}แก้สถานที่</button></div><div class="venue-content">${placeInfo(place) || '<p class="muted">ยังไม่ได้ระบุสถานที่ กดแก้สถานที่เพื่อเพิ่มชื่อ ที่อยู่ หรือหมุด Google Maps</p>'}</div></section>`;
}
function taskRow(t, detailed = false) {
  const cat = findTopic(t.topic);
  return `<div class="task-row ${t.done ? 'done' : ''}"><button class="check ${t.done ? 'checked' : ''}" data-action="toggle" data-id="${t.id}" role="checkbox" aria-checked="${t.done}" aria-label="${esc(`${t.done ? 'ยกเลิกเสร็จสิ้น' : 'ทำเสร็จแล้ว'}: ${t.title}`)}">${t.done ? icon('check') : ''}</button><span class="task-order" title="ลำดับงาน">${t.order || '—'}</span><div class="task-body"><button class="task-title" data-action="edit-task" data-id="${t.id}">${esc(t.title)}</button><div class="task-meta">${statusBadge('task', taskStatus(t, today()), {done:'เสร็จแล้ว',overdue:'เลยกำหนด',blocked:'ติดรอ',pending:'ยังไม่เสร็จ'}[taskStatus(t, today())])}<span class="pill ${cat.color}">${cat.name}</span><span class="${overdue(t) ? 'overdue' : ''}">${fmt(t.due)}${detailed ? ` · ${t.due.slice(11)} น.` : ''}${overdue(t) ? ' · เลยกำหนด' : ''}</span>${Number.isInteger(t.reminderMinutes) ? `<span class="reminder-tag">เตือน ${t.reminderMinutes ? `ก่อน ${t.reminderMinutes} นาที` : 'เมื่อถึงเวลา'}</span>` : ''}${detailed && t.notes ? `<span title="${esc(t.notes)}">มีบันทึก</span>` : ''}</div>${placeInfo(taskPlace(t), true)}</div>${t.assigneeName ? `<span class="pill">${esc(t.assigneeName)}</span>` : ''}${t.blockedBy?.length ? `${statusBadge('task', 'blocked', 'รอ ' + t.blockedBy.map(b => b.title).join(', '))}` : ''}${avatar(t.owner)}${detailed ? `<button class="icon-btn" data-action="edit-task" data-id="${t.id}" aria-label="แก้ไข ${esc(t.title)}">${icon('edit')}</button>` : ''}</div>`;
}
function overview() {
  const done = state.tasks.filter(t => t.done).length;
  const percent = state.tasks.length ? Math.round(done / state.tasks.length * 100) : 0;
  const days = Math.ceil((new Date(`${state.room.weddingDate}T00:00:00+07:00`) - new Date(`${today()}T00:00:00+07:00`)) / 86400000);
  const weekEnd = new Date(`${today()}T12:00:00+07:00`); weekEnd.setUTCDate(weekEnd.getUTCDate() + 6);
  const week = pending().filter(t => t.due.slice(0, 10) >= today() && new Date(`${t.due}+07:00`) < new Date(`${weekEnd.toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' })}T23:59:59+07:00`)).length;
  const decisions = Object.values(state.decisions).filter(Boolean).length;
  const late = pending().filter(t => overdue(t)).sort((a, b) => a.due.localeCompare(b.due));
  const focus = [...late, ...pending().filter(t => !overdue(t))];
  const next = focus[0];
  const heroNext = late.length ? `<p class="hero-next danger">${icon('clock')}<span>มี <b>${late.length} งานเลยกำหนด</b> เริ่มจาก <button type="button" data-action="edit-task" data-id="${late[0].id}">${esc(late[0].title)}</button> กำหนด ${fmt(late[0].due)} — ทำให้เสร็จหรือกดเพื่อเลื่อนวัน</span></p>`
    : next ? `<p class="hero-next">${icon('sparkles')}<span>งานถัดไป <button type="button" data-action="edit-task" data-id="${next.id}">${esc(next.title)}</button> กำหนด ${fmt(next.due)}${next.assigneeName ? ` · ผู้รับผิดชอบ ${esc(next.assigneeName)}` : ''}</span></p>`
    : `<p class="hero-next">${icon('check')}<span>ทำครบทุกรายการแล้ว เพิ่มงานใหม่ได้เมื่อต้องการ</span></p>`;
  return `${heading(`<span class="ui-emoji" aria-hidden="true">💍</span>วันนี้ควรทำอะไร`, 'งานที่ต้องรีบทำ ความคืบหน้า และเรื่องที่ควรคุยกัน กดแต่ละการ์ดเพื่อไปหน้าที่เกี่ยวข้อง')}
    <section class="hero"><div class="hero-copy"><h2>เตรียมงานแต่งทีละขั้น</h2>${heroNext}<div class="hero-date">${icon('calendar')}<span>${fmt(state.room.weddingDate, { weekday: 'long', year: 'numeric' })}</span><span class="hero-dot" aria-hidden="true">·</span><button data-action="settings" class="hero-venue-btn">${state.room.venue ? esc(state.room.venue) : 'ระบุสถานที่จัดงาน'}</button></div></div><div class="hero-count">${days >= 0 ? `<strong>อีก ${days}</strong> วันถึงวันแต่งงาน` : 'ผ่านวันแต่งงานแล้ว'}</div><img class="hero-art" src="${assetUrl('assets/garden.svg')}" alt="ซุ้มแต่งงานท่ามกลางดอกไม้สีอ่อน"></section>
    <section class="stats" aria-label="ความคืบหน้า"><button type="button" class="stat" data-action="nav" data-id="checklist" aria-label="ดูรายการงานทั้งหมด"><div class="stat-title">${icon('checklist')}งานที่ทำเสร็จ</div><div class="stat-number">${percent}<small>%</small></div><div class="progress"><span style="width:${percent}%"></span></div><div class="stat-bottom">เสร็จ ${done} จาก ${state.tasks.length} รายการ · กดเพื่อดูรายการงาน →</div></button>
    <button type="button" class="stat" data-action="nav" data-id="checklist" aria-label="ดูงานที่เลยกำหนด"><div class="stat-title">${icon('clock')}เลยกำหนด</div><div class="stat-number ${late.length ? 'text-tone-danger' : 'text-tone-success'}">${late.length}<small>รายการ</small></div><div class="stat-bottom">${late.length ? 'งานที่ผ่านวันครบกำหนดแล้ว กดเพื่อไปทำหรือเลื่อนวัน →' : 'ไม่มีงานค้างกำหนด เยี่ยมมาก'}</div></button>
    <button type="button" class="stat" data-action="nav" data-id="calendar" aria-label="ดูปฏิทินงานสัปดาห์นี้"><div class="stat-title">${icon('calendar')}ครบกำหนดใน 7 วันนี้</div><div class="stat-number">${week}<small>รายการ</small></div><div class="stat-bottom">${week ? 'นับเฉพาะงานที่ยังไม่เสร็จ วันนี้ถึงอีก 6 วัน · กดเพื่อดูปฏิทิน →' : 'ยังไม่มีงานครบกำหนดในช่วงนี้ · กดเพื่อดูปฏิทิน →'}</div></button>
    <button type="button" class="stat" data-action="nav" data-id="finance" aria-label="ดูงบประมาณและการจ่ายเงิน"><div class="stat-title">${icon('wallet')}งบประมาณงานแต่ง</div><div class="stat-number" style="font-size:${state.room.budget > 999999 ? '22' : '27'}px">${state.room.budget ? money(state.room.budget) : '—'}<small>บาท</small></div><div class="stat-bottom">จ่ายแล้ว ${baht(state.finance.payments.reduce((sum, p) => sum + p.amountCents, 0))} บาท · กดเพื่อดูการเงิน →</div></button></section>
    ${weddingVenue()}
    <div class="dashboard-grid"><section class="panel"><div class="panel-head"><div><h2>งานที่ต้องทำต่อ</h2><p>งานเลยกำหนดขึ้นก่อน ตามด้วยงานลำดับถัดไป (เลขน้อยทำก่อน) กดที่ชื่องานเพื่อเปิด แก้ หรือเลื่อนกำหนด</p></div><button class="btn text" data-action="add-task">${icon('plus')}เพิ่มรายการ</button></div>${late.length ? `<div class="late-banner" role="status">${icon('clock')}มี ${late.length} งานเลยกำหนด — ทำให้เสร็จ หรือกดเข้าไปเลื่อนวันให้ตรงความจริง</div>` : ''}<div class="task-list">${focus.slice(0, 5).map(t => taskRow(t)).join('') || '<div class="empty">ทำงานครบแล้ว เพิ่มงานใหม่ได้เมื่อต้องการ</div>'}</div><div class="panel-foot"><span>เหลืออีก ${pending().length} รายการที่ยังไม่เสร็จ</span><button class="btn text" data-action="nav" data-id="checklist">ดูทั้งหมด ${icon('arrow')}</button></div></section>
    <section class="panel"><div class="panel-head"><div><h2>เรื่องที่ควรตกลงให้ชัด</h2><p>หัวข้อคือเรื่องใหญ่ที่ต้องตัดสินใจร่วมกัน เริ่มจากรูปแบบงาน สถานที่ และงบประมาณ คุยกันแล้วกด “จดข้อสรุป” เก็บไว้</p></div>${icon('chat')}</div><div class="topic-cards">${['vision', 'venue', 'budget'].map(id => { const t = findTopic(id); const messages = state.messages.filter(m => m.topic === id); const decided = Boolean(state.decisions[id]); return `<button class="topic-card" data-action="topic" data-id="${id}">${topicSymbol(t)}<div class="topic-info"><strong>${t.name}</strong><p>${esc(decided ? `ข้อสรุป: ${state.decisions[id]}` : messages.at(-1)?.body || t.description)}</p></div>${decided ? statusBadge('task', 'done', 'สรุปแล้ว') : statusBadge('task', 'pending', 'รอคุย')}${icon('chevron')}</button>`; }).join('')}</div><p class="topics-hint">${icon('heart')}จดข้อสรุปแล้ว ${decisions} จาก ${state.topics.length} หัวข้อ · ${state.messages.length} ข้อความ</p><div class="panel-foot"><span>กดหัวข้อเพื่อเปิดแชต คุยกันแล้วกด “จดข้อสรุป” เก็บไว้กันลืม</span><button class="btn text" data-action="nav" data-id="chat">ไปคุยและจดข้อสรุป ${icon('arrow')}</button></div></section>
    <section class="panel journey"><div class="panel-head"><div><h2>ลำดับเตรียมงานแต่ง</h2><p>ไทม์ไลน์แนะนำโดยประมาณนับจากวันแต่งงานของคุณ ทำเรื่องหลักให้ชัดก่อน แล้วค่อยเตรียมรายละเอียด</p></div><button class="btn text" data-action="nav" data-id="guide">อ่านคำอธิบายแต่ละขั้น ${icon('arrow')}</button></div><div class="journey-line">${planningSteps.map(([title, detail, when]) => `<div class="milestone"><span class="milestone-when">${when}</span><h3>${title}</h3><p>${detail}</p></div>`).join('')}</div></section></div>`;
}
function checklist() {
  const mine = { email: state.email, role: state.role, people: state.people || [] };
  const tasks = state.tasks.filter(t => (filter === 'all' || (filter === 'done' ? t.done : !t.done)) && (owner === 'all' || (owner === 'mine' ? isMyTask(t, mine) : t.owner === owner)) && (topicFilter === 'all' || t.topic === topicFilter) && `${t.title} ${t.notes}`.toLowerCase().includes(search.toLowerCase())).sort(compareTasks);
  return `${heading('<span class="ui-emoji" aria-hidden="true">📋</span>งานที่ต้องทำตามลำดับ', 'เริ่มจากเลขน้อยก่อน แก้ลำดับและตั้งเวลาได้เมื่อเปิดแต่ละงาน', `<button class="btn primary" data-action="add-task">${icon('plus')}เพิ่มรายการ</button>`)}
    <div class="toolbar"><div class="search-field">${icon('search')}<input id="search" placeholder="ค้นหาชื่องานหรือรายละเอียด…" value="${esc(search)}" aria-label="ค้นหารายการ"></div><select id="owner-filter" aria-label="กรองผู้รับผิดชอบ">${[['all', 'ทุกคน'], ['mine', 'งานของฉัน'], ['both', 'ทั้งสองคน'], ['bride', `เจ้าสาว · ${state.room.bride}`], ['groom', `เจ้าบ่าว · ${state.room.groom}`]].map(([id, title]) => `<option value="${id}" ${owner === id ? 'selected' : ''}>${esc(title)}</option>`).join('')}</select><select id="topic-filter" aria-label="กรองหมวดหมู่"><option value="all">ทุกหมวดหมู่</option>${state.topics.map(t => `<option value="${t.id}" ${topicFilter === t.id ? 'selected' : ''}>${t.name}</option>`).join('')}</select></div>
    <div class="toolbar"><div class="filter-tabs">${[['pending', 'ยังไม่เสร็จ'], ['done', 'เสร็จแล้ว'], ['all', 'ทั้งหมด']].map(([id, title]) => `<button class="${filter === id ? 'selected' : ''}" data-action="filter" data-id="${id}">${title} (${state.tasks.filter(t => id === 'all' || (id === 'done' ? t.done : !t.done)).length})</button>`).join('')}</div><label class="sort-label">เรียงตาม <select id="task-sort"><option value="sequence" ${taskSort === 'sequence' ? 'selected' : ''}>ลำดับที่ต้องทำ</option><option value="date" ${taskSort === 'date' ? 'selected' : ''}>วันและเวลา</option></select></label><span class="small muted">พบ ${tasks.length} รายการ</span></div><section class="panel all-tasks"><div class="task-list">${tasks.map(t => taskRow(t, true)).join('') || '<div class="empty">ไม่พบงานตามตัวกรองนี้<br>ลองเปลี่ยนตัวกรองหรือเพิ่มงานใหม่</div>'}</div></section>`;
}
function calendar() {
  const first = new Date(`${month}-01T12:00:00Z`);
  const start = new Date(first); start.setUTCDate(1 - (first.getUTCDay() + 6) % 7);
  const end = new Date(first); end.setUTCMonth(end.getUTCMonth() + 1); end.setUTCDate(0);
  const cells = Math.ceil(((first.getUTCDay() + 6) % 7 + end.getUTCDate()) / 7) * 7;
  const monthTasks = state.tasks.filter(t => t.due.startsWith(month)).sort((a, b) => a.due.localeCompare(b.due));
  let grid = '';
  for (let i = 0; i < cells; i++) {
    const d = new Date(start); d.setUTCDate(d.getUTCDate() + i); const key = d.toISOString().slice(0, 10);
    const tasks = state.tasks.filter(t => t.due.startsWith(key)).sort((a, b) => a.due.localeCompare(b.due));
    const bills = state.finance.expenses.filter(e => e.due === key && expensePaid(e.id) < e.amountCents);
    grid += `<div class="calendar-cell ${key.startsWith(month) ? '' : 'other'}"><span class="calendar-day ${key === today() ? 'today' : ''}">${d.getUTCDate()}</span>${key === state.room.weddingDate ? '<div class="calendar-event wedding">♡ วันแต่งงานของเรา</div>' : ''}${tasks.slice(0, 3).map(t => `<button class="calendar-event ${t.done ? 'done' : ''} text-tone-${statusTone('task', taskStatus(t, today()))}" title="${esc(`${t.due.slice(11)} ${t.title}`)}" data-action="edit-task" data-id="${t.id}">${t.due.slice(11)} ${esc(t.title)} ${t.done ? '✓' : overdue(t) ? '!' : ''}</button>`).join('')}${tasks.length > 3 ? `<button class="calendar-event" data-action="day-tasks" data-id="${key}">+ อีก ${tasks.length - 3} รายการ</button>` : ''}${bills.map(e => `<button class="calendar-event bill" data-action="edit-expense" data-id="${e.id}" title="${esc(e.title)} · ค้าง ${baht(e.amountCents - expensePaid(e.id))} บาท">฿ ${esc(e.title)}</button>`).join('')}</div>`;
  }
  return `${heading('<span class="ui-emoji" aria-hidden="true">🗓️</span>ปฏิทินงานและนัดหมาย', 'กำหนดวันและเวลา ตั้งเตือน แล้วเพิ่มลงปฏิทินส่วนตัวได้', `<button class="btn primary" data-action="add-task">${icon('plus')}เพิ่มนัดหมาย</button>`)}${notificationCard()}${weddingVenue(true)}<section class="panel"><div class="calendar-header"><h2>${fmt(`${month}-01`, { month: 'long', year: 'numeric', day: undefined })}</h2><div class="controls"><button class="btn text" data-action="month-today">เดือนนี้</button><button class="icon-btn" data-action="month-prev" aria-label="เดือนก่อน">${icon('left')}</button><button class="icon-btn" data-action="month-next" aria-label="เดือนถัดไป">${icon('chevron')}</button></div></div><div class="calendar-grid">${['จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.', 'อา.'].map(d => `<div class="weekday">${d}</div>`).join('')}${grid}</div></section><p class="calendar-note">เวลาในตารางเป็นเวลาประเทศไทย (Asia/Bangkok) · กดที่รายการเพื่อเปลี่ยนวัน เวลา หรือผู้รับผิดชอบ</p><section class="panel agenda"><div class="panel-head"><div><h2>กำหนดการเดือนนี้</h2><p>${monthTasks.length} งานในเดือนนี้</p></div><button class="btn text" data-action="export-calendar">${icon('download')}เพิ่มงานที่ยังไม่เสร็จในปฏิทิน (.ics)</button></div>${monthTasks.length ? `<div style="overflow-x:auto"><table class="schedule-table"><thead><tr><th>วัน / เวลา</th><th>งานที่ต้องทำ</th><th class="hide-mobile">ผู้รับผิดชอบ</th><th>เสร็จแล้ว</th></tr></thead><tbody>${monthTasks.map(t => `<tr><td class="date-cell">${fmt(t.due)}<br>${t.due.slice(11)} น.</td><td><button class="task-title" data-action="edit-task" data-id="${t.id}">${esc(t.title)}</button>${placeInfo(taskPlace(t), true)}</td><td class="hide-mobile">${esc(t.assigneeName || name(t.owner))}</td><td><button class="check ${t.done ? 'checked' : ''}" role="checkbox" aria-checked="${t.done}" data-action="toggle" data-id="${t.id}" aria-label="${esc(`ทำเสร็จ: ${t.title}`)}">${t.done ? icon('check') : ''}</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">ยังไม่มีงานในเดือนนี้<br>กดเพิ่มนัดหมายเพื่อตั้งวันและเวลา</div>'}</section>`;
}
function chat() {
  const t = findTopic(topic);
  const messages = state.messages.filter(m => m.topic === topic);
  return `${heading('<span class="ui-emoji" aria-hidden="true">💬</span>คุยแยกเรื่อง แล้วจดข้อสรุป', 'เลือกหัวข้อ พิมพ์ข้อความ และบันทึกสิ่งที่ตกลงกันแล้ว')}
    <section class="panel chat-layout"><div class="chat-topics"><p>เลือกหัวข้อ</p>${state.topics.map(t => `<button class="chat-topic ${topic === t.id ? 'active' : ''}" data-action="topic" data-id="${t.id}">${topicSymbol(t)}<span><strong>${t.name}</strong><small>${state.messages.filter(m => m.topic === t.id).length} ข้อความ ${state.decisions[t.id] ? statusBadge('task', 'done', 'มีข้อสรุปแล้ว') : ''}</small></span></button>`).join('')}</div><div class="chat-main"><div class="chat-head">${topicSymbol(t)}<div><h2>${t.name}</h2><p>${t.description}</p></div><button class="btn text" data-action="add-topic-task" style="margin-left:auto">${icon('plus')}เพิ่มงาน</button></div>
    <div class="conversation" role="log" aria-label="บทสนทนา"><div class="prompt-card"><strong>${icon('sparkles')}คำถามช่วยเริ่มคุย</strong>${t.prompt}</div>${messages.length ? messages.map(m => `<div class="message ${m.role === state.role ? 'mine' : ''}">${avatar(m.role)}<div class="message-content"><div class="message-name">${esc(name(m.role))} · ${m.role === 'bride' ? 'เจ้าสาว' : 'เจ้าบ่าว'}</div><div class="message-bubble">${esc(m.body)}</div><div class="message-time">${fmt(m.created, { hour: '2-digit', minute: '2-digit' })}</div></div></div>`).join('') : '<div class="empty">ยังไม่มีข้อความในหัวข้อนี้<br>พิมพ์ข้อความด้านล่างเพื่อเริ่มคุย</div>'}</div>
    <div class="decision"><div class="decision-head"><span>${icon('pin')}ข้อสรุปร่วมกัน</span><button class="btn text" data-action="decision" >${icon('edit')}${state.decisions[topic] ? 'แก้ไข' : 'จดข้อสรุป'}</button></div><p>${esc(state.decisions[topic] || 'ยังไม่ได้จดข้อสรุป กดจดข้อสรุปหลังตกลงกันแล้ว')}</p></div>
    <form class="composer" id="message-form"><textarea id="message-draft" aria-label="ข้อความถึงคู่ของคุณ" placeholder="พิมพ์ข้อความเกี่ยวกับหัวข้อนี้…" maxlength="4000" rows="1" required>${esc(drafts.get(topic) || '')}</textarea><button class="btn primary" type="submit" aria-label="ส่งข้อความ">${icon('send')}<span>ส่งข้อความ</span></button></form></div></section>`;
}
const expensePaid = id => state.finance.payments.filter(p => p.expense === id).reduce((sum, p) => sum + p.amountCents, 0);
const contributorName = who => ['bride', 'groom'].includes(who) ? `${state.finance.contributors.find(c => c.id === who).name} · ${name(who)}` : state.finance.contributors.find(c => c.id === who)?.name || who;
const paymentStates = { unpaid: 'ยังไม่จ่าย', deposit_paid: 'จ่ายมัดจำแล้ว', partial: 'จ่ายบางส่วนแล้ว', paid: 'จ่ายครบแล้ว' };
const paymentKinds = { payment: 'จ่ายทั่วไป', deposit: 'มัดจำ', installment: 'จ่ายเป็นงวด', final: 'จ่ายส่วนที่เหลือ' };
const financeActionNames = { payment_classified: 'เปลี่ยนประเภทการจ่าย', expense_created: 'เพิ่มค่าใช้จ่าย', expense_updated: 'แก้ไขค่าใช้จ่าย', expense_deleted: 'ลบค่าใช้จ่าย', payment_recorded: 'บันทึกการจ่าย', payment_reversed: 'ยกเลิกการบันทึกจ่าย', contribution_recorded: 'เพิ่มเงินที่ได้รับสำหรับงานแต่ง', contribution_reversed: 'ยกเลิกเงินที่ได้รับสำหรับงานแต่ง' };
function financePage() {
  const f = state.finance;
  const total = f.expenses.reduce((sum, e) => sum + e.amountCents, 0), paid = f.payments.reduce((sum, p) => sum + p.amountCents, 0), funds = f.contributions.reduce((sum, p) => sum + p.amountCents, 0);
  const deposits = f.payments.filter(p => p.kind === 'deposit');
  const depositPaid = deposits.reduce((sum, p) => sum + p.amountCents, 0);
  const budget = Math.round(state.room.budget * 100);
  const expenses = f.expenses.filter(e => `${e.title} ${e.vendor} ${e.notes}`.toLowerCase().includes(expenseSearch.toLowerCase()) && (expenseFilter === 'all' || (expenseFilter === 'paid' ? expensePaid(e.id) >= e.amountCents && e.amountCents > 0 : expensePaid(e.id) < e.amountCents || !e.amountCents))).sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
  const ledger = [...f.payments.map(p => ({ ...p, type: 'payments', title: f.expenses.find(e => e.id === p.expense)?.title || 'ค่าใช้จ่าย', incoming: false })), ...f.contributions.map(c => ({ ...c, type: 'contributions', title: c.notes || 'เงินเตรียมงานแต่ง', incoming: true }))].sort((a, b) => b.date.localeCompare(a.date) || b.created.localeCompare(a.created));
  return `${heading('<span class="ui-emoji" aria-hidden="true">💼</span>งบประมาณและค่าใช้จ่าย', 'เริ่มจากตั้งงบ เพิ่มค่าใช้จ่าย แล้วบันทึกเงินที่จ่ายจริง', `<button class="btn primary" data-action="add-expense">${icon('plus')}เพิ่มค่าใช้จ่าย</button>`)}
    <section class="stats finance-stats"><div class="stat"><div class="stat-title">${icon('wallet')}งบประมาณทั้งหมด</div><div class="stat-number">${budget ? baht(budget) : '—'}<small>บาท</small></div><div class="stat-bottom"><button data-action="settings">แก้งบประมาณ →</button></div></div><div class="stat"><div class="stat-title">${icon('checklist')}ค่าใช้จ่ายทั้งหมด</div><div class="stat-number">${baht(total)}<small>บาท</small></div><div class="stat-bottom">${f.expenses.length} รายการ · รวมยอดที่จ่ายแล้ว</div></div><div class="stat"><div class="stat-title">${icon('check')}จ่ายแล้วทั้งหมด</div><div class="stat-number text-tone-success" id="finance-paid">${baht(paid)}<small>บาท</small></div><div class="stat-bottom">รวมมัดจำและการจ่ายทุกงวด · ${f.payments.length} ครั้ง</div></div><div class="stat"><div class="stat-title">${icon('wallet')}จ่ายมัดจำแล้วทั้งหมด</div><div class="stat-number text-tone-info" id="finance-deposit-paid">${baht(depositPaid)}<small>บาท</small></div><div class="stat-bottom">${deposits.length} ครั้ง · เป็นส่วนหนึ่งของยอดจ่ายแล้วทั้งหมด</div></div><div class="stat"><div class="stat-title">${icon('clock')}ยังต้องจ่าย</div><div class="stat-number text-tone-${total > paid ? 'warning' : 'success'}">${baht(total - paid)}<small>บาท</small></div><div class="stat-bottom">ยอดรวมที่วางไว้ − จ่ายแล้ว</div></div></section>
    ${budget && total > budget ? `<div class="finance-alert">${icon('wallet')}ค่าใช้จ่ายทั้งหมดเกินงบ ${baht(total - budget)} บาท ลองทบทวนรายการด้วยกัน</div>` : budget ? `<p class="finance-note">งบที่ยังเหลือ ${baht(budget - total)} บาท · คิดจากงบรวม − ค่าใช้จ่ายทั้งหมด</p>` : '<p class="finance-note">ยังไม่ได้ตั้งงบรวม ตั้งได้จากตั้งค่างานแต่ง</p>'}
    <div class="toolbar"><div class="search-field">${icon('search')}<input id="expense-search" value="${esc(expenseSearch)}" placeholder="ค้นหาค่าใช้จ่าย หรือชื่อผู้ให้บริการ…" aria-label="ค้นหาค่าใช้จ่าย"></div><select id="expense-filter" aria-label="กรองสถานะการจ่าย">${[['all', 'ทุกรายการ'], ['pending', 'ยังจ่ายไม่ครบ'], ['paid', 'จ่ายครบแล้ว']].map(([id, label]) => `<option value="${id}" ${expenseFilter === id ? 'selected' : ''}>${label}</option>`).join('')}</select><button class="btn" data-action="finance-csv">${icon('download')}CSV</button>${demo ? '' : `<a class="btn primary" href="${apiUrl('documents/finance')}" target="_blank" rel="noopener">${icon('download')}เปิดเอกสาร PDF</a>`}</div>
    <section class="panel expense-panel"><div class="panel-head"><div><h2>ค่าใช้จ่ายของเรา</h2><p>แยกยอดรวมกับยอดจ่ายจริง บันทึกมัดจำและงวดถัดไปในรายการเดียวกัน</p></div></div>${expenses.length ? `<div class="finance-table-wrap"><table class="schedule-table expense-table"><thead><tr><th>รายการ / กำหนดจ่าย</th><th>ยอดรวม</th><th>จ่ายแล้ว</th><th>ยังต้องจ่าย</th><th>จัดการ</th></tr></thead><tbody>${expenses.map(e => { const p = expensePaid(e.id), remaining = e.amountCents - p; return `<tr><td><button class="task-title" data-action="edit-expense" data-id="${e.id}">${esc(e.title)}</button><div class="finance-meta"><span class="payment-state">${statusBadge('payment', expenseStatus(e, today()), paymentStates[e.paymentStatus] || 'ยังไม่จ่าย')}${statusBadge('service', e.serviceStatus, e.serviceStatus === 'complete' ? 'งานเรียบร้อยแล้ว' : 'งานยังไม่เรียบร้อย')}</span><span>${esc(e.vendor || f.categories.find(c => c.id === e.category).name)}</span><span class="${e.due && e.due < today() && remaining ? 'overdue' : ''}">${e.due ? `กำหนด ${fmt(e.due)}` : 'ยังไม่กำหนดวัน'}</span></div></td><td class="amount-cell">${baht(e.amountCents)}</td><td class="amount-cell paid-amount">${baht(p)}</td><td class="amount-cell text-tone-${remaining > 0 ? (e.due && e.due < today() ? 'danger' : 'warning') : 'success'}">${baht(remaining)}</td><td>${remaining > 0 ? `<button class="btn text" data-action="add-payment" data-id="${e.id}">บันทึกจ่าย</button>` : `<span class="pill ${e.amountCents ? 'green' : 'orange'}">${e.amountCents ? 'จ่ายครบแล้ว' : 'รอระบุยอด'}</span>`}<button class="icon-btn" data-action="edit-expense" data-id="${e.id}" aria-label="แก้ไข ${esc(e.title)}">${icon('edit')}</button></td></tr>`; }).join('')}</tbody></table></div>` : '<div class="empty">เริ่มจากค่าใช้จ่ายก้อนแรกของเรา<br>เช่น สถานที่ ช่างภาพ ชุด หรือแหวน</div>'}</section>
    <div class="finance-grid"><section class="panel"><div class="panel-head"><div><h2>เงินที่เตรียมไว้</h2><p>บันทึกเงินที่รับเข้ามาแล้ว แยกจากงบที่ตั้งไว้</p></div><button class="btn text" data-action="add-contribution">${icon('plus')}เงินที่ได้รับสำหรับงานแต่ง</button></div><div class="funds-summary"><div><span>เงินที่ได้รับสำหรับงานแต่งที่บันทึก</span><strong>${baht(funds)} <small>บาท</small></strong></div><div><span>คงเหลือหลังหักจ่ายทั้งหมด</span><strong class="${funds - paid < 0 ? 'overdue' : ''}">${baht(funds - paid)} <small>บาท</small></strong></div><p>หากติดลบ อาจยังบันทึกเงินรับไม่ครบ ยอดนี้คำนวณจากข้อมูลในเว็บ ไม่ได้เชื่อมบัญชีธนาคาร</p></div></section><section class="panel"><div class="panel-head"><div><h2>งบไปอยู่ตรงไหนบ้าง?</h2><p>ยอดค่าใช้จ่ายทั้งหมด แบ่งตามหมวด</p></div></div><div class="category-bars">${f.categories.map(c => { const value = f.expenses.filter(e => e.category === c.id).reduce((s, e) => s + e.amountCents, 0); return value ? `<div><p><span>${c.name}</span><b>${baht(value)} ฿</b></p><div class="progress"><span style="width:${total ? value / total * 100 : 0}%"></span></div></div>` : ''; }).join('') || '<p class="muted small">เมื่อเพิ่มค่าใช้จ่าย จะเห็นสัดส่วนแต่ละหมวดตรงนี้</p>'}</div></section></div>
    <section class="panel agenda"><div class="panel-head"><div><h2>บันทึกเงินเข้าและเงินจ่าย</h2><p>เก็บทุกงวด ใครจ่าย เมื่อไร และหมายเหตุการโอน</p></div><button class="btn text" data-action="finance-audit">ประวัติการแก้ไข ${icon('clock')}</button></div>${ledger.length ? `<div class="finance-table-wrap"><table class="schedule-table ledger-table"><thead><tr><th>วันที่ / รายการ</th><th>แหล่งเงิน / ผู้จ่าย</th><th>จำนวนเงิน</th><th></th></tr></thead><tbody>${ledger.map(p => `<tr><td><span class="pill ${p.incoming ? 'green' : 'purple'}">${p.incoming ? 'เงินที่ได้รับสำหรับงานแต่งเข้า' : 'จ่ายค่าใช้จ่าย'}</span><p class="ledger-title">${esc(p.title)}${!p.incoming ? ` · ${paymentKinds[p.kind] || 'จ่ายทั่วไป'}` : ''}</p>${!p.incoming ? `<button class="btn text" data-action="finance-kind" data-id="${p.id}">แก้ประเภทการจ่าย</button>` : ''}<small class="muted">${fmt(p.date)}${!p.incoming && p.notes ? ` · ${esc(p.notes)}` : ''}</small></td><td>${esc(contributorName(p.payer))}</td><td class="amount-cell ${p.incoming ? 'paid-amount' : ''}">${p.incoming ? '+' : '−'}${baht(p.amountCents)}</td><td><button class="btn text" data-action="reverse-finance" data-type="${p.type}" data-id="${p.id}">ยกเลิกบันทึก</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">ยังไม่มีการเคลื่อนไหว<br>เพิ่มเงินที่ได้รับสำหรับงานแต่ง หรือกด “บันทึกจ่าย” ที่ค่าใช้จ่ายด้านบน</div>'}</section>`;
}

const aiPrompts = {
  next: ['all', 'จากแผนงานแต่งของเรา ควรเริ่มทำอะไร 5 อย่างก่อน เรียงลำดับพร้อมเหตุผลและคนรับผิดชอบ'],
  week: ['all', 'ช่วยสรุปงานใน 7 วันข้างหน้า แยกงานเลยกำหนด และแนะนำสิ่งที่ควรเตรียมก่อนถึงวันนัด'],
  budget: ['budget', 'ช่วยตรวจงบและค่าใช้จ่ายในแผน มีรายการไหนต้องถามรายละเอียดหรือกันเงินสำรองเพิ่มบ้าง'],
  venue: ['venue', 'ช่วยทำรายการคำถามที่ต้องถามสถานที่จัดงานก่อนจอง เช่น จำนวนแขก อาหาร การเดินทาง และเงื่อนไขมัดจำ'],
};
const aiModelLabel = model => model.startsWith('gemini:') ? `Gemini (Cloud) · ${model.slice(7)}` : `Ollama (เครื่องนี้) · ${model}`;
function aiPage() {
  const waiting = Boolean(aiRequest);
  const selectedIsGemini = (aiDraft.model || '').startsWith('gemini:');
  return `${heading('<span class="ui-emoji" aria-hidden="true">✨</span>ปรึกษา AI ช่วยเตรียมงานแต่ง', 'ถามเรื่องลำดับงาน งบประมาณ สถานที่ หรือสิ่งที่ยังตัดสินใจไม่ได้')}
    <section class="panel ai-panel"><div class="panel-head"><div><h2>ผู้ช่วย AI (Ollama / Gemini)</h2><p>${statusBadge('connection', aiChecking ? 'checking' : aiInfo.connected ? 'connected' : aiInfo.checked ? 'disconnected' : 'disabled', aiChecking ? 'กำลังตรวจการเชื่อมต่อ…' : aiInfo.connected ? `เชื่อมต่อแล้ว · มี ${aiInfo.models.length} โมเดล` : aiInfo.checked ? 'ยังเชื่อมต่อผู้ช่วย AI ไม่ได้' : 'ตรวจการเชื่อมต่อเพื่อเลือกโมเดลที่พร้อมใช้งาน')}</p></div><button class="btn" data-action="ai-check" ${aiChecking ? 'disabled' : ''}>ตรวจการเชื่อมต่อ</button></div>
    <div class="ai-body">${aiInfo.error ? `<p class="form-error" role="alert">${esc(aiInfo.error)}</p>` : ''}${aiInfo.connected && !aiInfo.models.length ? '<p>ยังไม่มีโมเดลให้เลือก ติดตั้งโมเดลใน Ollama หรือตั้ง GEMINI_API_KEY ใน .env แล้วกดตรวจการเชื่อมต่ออีกครั้ง</p>' : ''}
    <div class="ai-prompt-buttons">${[['next', 'ควรเริ่มอะไรก่อน'], ['week', 'งานใน 7 วัน'], ['budget', 'ช่วยดูงบ'], ['venue', 'คำถามก่อนจองสถานที่']].map(([id, label]) => `<button class="btn" data-action="ai-prompt" data-id="${id}" ${waiting ? 'disabled' : ''}>${label}</button>`).join('')}</div>
    <form id="ai-form"><div class="form-grid"><div class="form-group"><label for="ai-model">โมเดล AI</label><select id="ai-model" name="model" ${waiting ? 'disabled' : ''} required>${aiInfo.models.length ? aiInfo.models.map(model => `<option value="${esc(model)}" ${model === aiDraft.model ? 'selected' : ''}>${esc(aiModelLabel(model))}</option>`).join('') : '<option value="">ยังไม่มีโมเดลให้เลือก</option>'}</select></div><div class="form-group"><label for="ai-topic">หัวข้อที่ต้องการคำแนะนำ</label><select id="ai-topic" name="topic" ${waiting ? 'disabled' : ''}><option value="all">ภาพรวมทุกเรื่อง</option>${state.topics.map(t => `<option value="${t.id}" ${t.id === aiDraft.topic ? 'selected' : ''}>${t.name}</option>`).join('')}</select></div>
    <div class="form-group full"><label for="ai-question">อยากให้ AI ช่วยคิดเรื่องอะไร?</label><textarea id="ai-question" name="question" rows="5" maxlength="2000" placeholder="เช่น เหลือเวลา 3 เดือน ควรทำอะไรก่อนและควรแบ่งหน้าที่อย่างไร?" ${waiting ? 'disabled' : ''} required>${esc(aiDraft.question)}</textarea></div>
    <div class="form-group full"><label class="toggle-label"><input id="ai-context" type="checkbox" name="includeContext" ${aiDraft.includeContext ? 'checked' : ''} ${waiting ? 'disabled' : ''}>ใช้ข้อมูลจากแผนงานแต่งนี้ประกอบคำแนะนำ</label><p class="hint">${selectedIsGemini ? 'โมเดล Gemini ทำงานบน Google Cloud — ระบบส่งเฉพาะวันที่ งบ สถานที่ งานค้าง และยอดสรุป (ไม่ส่งชื่อบุคคลจริงหรือรายชื่อแขก) คุณปิดตัวเลือกนี้ได้' : 'ส่งวันที่ งบ สถานที่ งานที่ยังไม่เสร็จ และข้อสรุปของแผนนี้ไปยัง Ollama ที่ผู้ดูแลตั้งไว้ คุณปิดตัวเลือกนี้เพื่อถามโดยไม่ใช้ข้อมูลในแผนได้'}</p></div></div>
    <div class="button-row"><button class="btn primary" type="submit" ${waiting || !aiInfo.connected || !aiInfo.models.length || demo ? 'disabled' : ''}>${icon('sparkles')}${waiting ? 'กำลังคิดคำแนะนำ…' : 'ขอคำแนะนำ'}</button>${waiting ? '<button class="btn" type="button" data-action="ai-cancel">ยกเลิกการรอ</button>' : ''}</div></form>
    ${waiting ? '<p class="hint" role="status">กำลังให้โมเดลช่วยคิด ครั้งแรกอาจใช้เวลาโหลดโมเดล คุณเปิดหน้าอื่นในเว็บระหว่างรอได้</p>' : ''}${aiError ? `<p class="${aiCancelled ? 'notice-neutral' : 'form-error'}" role="${aiCancelled ? 'status' : 'alert'}">${esc(aiError)}</p>` : ''}</div></section>
    ${aiAnswer ? `<section class="panel ai-panel"><div class="panel-head"><div><h2>คำแนะนำล่าสุด</h2><p>${esc(aiModelLabel(aiAnswer.model))} · ${aiAnswer.usedContext ? `ใช้บริบทแผนและงาน ${aiAnswer.includedTaskCount} รายการ` : 'ตอบจากคำถามอย่างเดียว'}</p></div><button class="btn text" data-action="ai-copy">คัดลอกคำแนะนำ</button></div><div class="ai-body"><div class="ai-answer" tabindex="0">${esc(aiAnswer.answer)}</div>${aiAnswer.truncated ? '<p class="hint">คำตอบถึงขีดจำกัดความยาวแล้ว ลองถามเจาะจงทีละเรื่องเพื่อรับรายละเอียดเพิ่ม</p>' : ''}<p class="hint">คำตอบนี้เป็นข้อเสนอให้คุณพิจารณา นำไปเพิ่มหรือแก้งานในแผนได้ตามต้องการ</p><button class="btn" data-action="nav" data-id="checklist">ไปที่งานที่ต้องทำ ${icon('arrow')}</button></div></section>` : ''}`;
}
function resetAi() {
  aiVersion++; aiRequest?.abort(); aiRequest = null; aiChecking = false;
  aiAnswer = null; aiError = ''; aiCancelled = false; aiDraft = { question: '', topic: 'all', model: '', includeContext: true };
  aiInfo = { checked: false, connected: false, models: [], defaultModel: '', error: '' };
}
async function loadAiStatus() {
  if (demo || aiChecking) return;
  const version = aiVersion; aiChecking = true; if (page === 'ai') render();
  try {
    const info = await api('ai/status'); if (version !== aiVersion) return;
    aiInfo = { ...info, checked: true };
    if (!info.models.includes(aiDraft.model)) aiDraft.model = info.defaultModel;
  } catch (err) { if (version === aiVersion) aiInfo = { ...aiInfo, checked: true, connected: false, error: err.message }; }
  finally { if (version === aiVersion) { aiChecking = false; if (page === 'ai') render(); } }
}
async function askAi(form) {
  if (demo) return startModal();
  if (aiRequest) return;
  const data = new FormData(form);
  aiDraft = { question: data.get('question'), topic: data.get('topic'), model: data.get('model'), includeContext: data.has('includeContext'), parentId: aiDraft.parentId };
  const controller = new AbortController(); aiRequest = controller; aiError = ''; aiCancelled = false; render();
  try { const answer = await api('ai/advice', 'POST', aiDraft, { signal: controller.signal }); if (aiRequest === controller) aiAnswer = answer; }
  catch (err) { if (aiRequest === controller) { aiCancelled = controller.signal.aborted; aiError = aiCancelled ? 'ยกเลิกการรอคำแนะนำแล้ว' : err.message; } }
  finally { if (aiRequest === controller) { aiRequest = null; if (page === 'ai') render(); } }
}
function notificationCard() {
  const n = state.notifications || {};
  const label = n.enabled && n.connected ? 'เปิดสรุปประจำวันแล้ว' : n.connected ? 'เชื่อมต่อ LINE แล้ว · ยังไม่เปิดสรุป' : 'ยังไม่ได้เชื่อมต่อ LINE';
  return `<section class="panel notification-card"><div>${statusBadge('connection', 'checking', 'ทุกวัน 08:00 น. · เวลาไทย')}<h2>สรุปงาน 7 วันข้างหน้าทาง LINE</h2><p>${statusBadge('connection', n.connected ? (n.enabled ? 'connected' : 'disabled') : 'disconnected', label)} · รวมเฉพาะงานที่ยังไม่เสร็จ</p></div><button class="btn" data-action="nav" data-id="notifications">ตั้งค่าการแจ้งเตือน ${icon('arrow')}</button></section>`;
}
function notificationsPage() {
  const n = state.notifications || {};
  const chat = n.chat || {};
  return `${heading('<span class="ui-emoji" aria-hidden="true">🔔</span>ตั้งค่าแจ้งเตือน LINE', 'รับสรุปงานทุกเช้า และเตือนนัดหมายตามเวลาที่คุณเลือก')}
    ${notificationCard()}
    <section class="panel setup-panel"><h2>เชื่อมต่อครั้งเดียว แล้วเปิดแจ้งเตือน</h2><ol class="setup-steps">
    <li><strong>เตรียมบัญชี LINE ของแอป</strong><p>${n.configured ? 'ตั้งค่าบัญชี LINE บนเซิร์ฟเวอร์แล้ว' : 'ผู้ดูแลต้องตั้งค่า LINE Official Account, Channel access token และ Channel secret ตามคู่มือ README ก่อน'}</p>${n.webhookUrl ? `<label for="webhook-url">Webhook URL สำหรับ LINE Developers</label><input id="webhook-url" readonly value="${esc(n.webhookUrl)}">` : '<p>ใช้ URL สาธารณะของเว็บ ตามด้วย <code>/api/line/webhook</code> เป็น Webhook URL และเปิด Use webhook ใน LINE Developers</p>'}</li>
    <li><strong>เชิญบัญชี LINE ของแอปเข้ากลุ่มของคุณสองคน</strong><p>เปิด Allow bot to join group chats ใน LINE Developers แล้วเชิญบัญชีนี้เข้ากลุ่ม กดรับรหัสและส่งข้อความรหัสนั้นในกลุ่ม หากต้องการรับส่วนตัว ให้ส่งรหัสในแชตกับบัญชีนี้แทน</p><button class="btn" data-action="line-pair" ${!n.configured ? 'disabled' : ''}>${n.connected ? 'เปลี่ยนกลุ่มที่รับข้อความ' : 'รับรหัสเชื่อมต่อกลุ่ม'}</button><p class="connection-status">${statusBadge('connection', n.pairingPending ? 'checking' : n.connected ? 'connected' : 'disconnected', n.pairingPending ? 'กำลังรอรหัสจากแชตใหม่' : n.connected ? `เชื่อมต่อ${n.targetType === 'user' ? 'แชตส่วนตัว' : 'กลุ่ม LINE'}แล้ว` : 'ยังไม่ได้เชื่อมต่อกลุ่ม')}</p></li>
    <li><strong>เปิดสรุปงานทุกเช้า 08:00 น.</strong><p>สรุปงานตั้งแต่วันนี้ถึงอีก 6 วัน เรียงตามวันและเวลา แยกงานเลยกำหนดไว้ด้านบน งานที่ทำเสร็จแล้วจะไม่แจ้ง</p><div class="button-row"><button class="btn ${n.enabled ? '' : 'primary'}" data-action="line-enable" ${!n.connected ? 'disabled' : ''}>${n.enabled ? 'ปิดสรุปและเตือน LINE' : 'เปิดสรุปและเตือน LINE'}</button><button class="btn" data-action="line-test" ${!n.connected ? 'disabled' : ''}>ส่งสรุปทดสอบตอนนี้</button>${n.connected ? '<button class="btn text" data-action="line-disconnect">ยกเลิกการเชื่อมต่อ</button>' : ''}</div></li>
    <li><strong>ตั้งเตือนแต่ละงานในปฏิทิน</strong><p>เปิดงาน เลือกวันและเวลา แล้วเลือกเตือนเมื่อถึงเวลา ก่อน 15 นาที 30 นาที 1 ชั่วโมง หรือ 1 วัน</p><button class="btn text" data-action="nav" data-id="calendar">ไปที่ปฏิทิน ${icon('arrow')}</button></li></ol>
    ${n.lastSent ? `<p>LINE รับข้อความล่าสุดเมื่อ ${fmt(n.lastSent, { hour: '2-digit', minute: '2-digit' })} น.</p>` : ''}${n.lastError ? `<p class="form-error" role="alert">${esc(n.lastError)}</p>` : ''}
    <p class="hint">ต้องเปิดเซิร์ฟเวอร์และเชื่อมต่ออินเทอร์เน็ตไว้ตอนส่ง หากเปิดหลัง 08:00 น. ระบบจะส่งสรุปของวันนั้นเมื่อกลับมาทำงาน โดยไม่ส่งซ้ำสรุปที่ LINE รับแล้ว การแจ้งเตือนบนมือถือขึ้นอยู่กับการตั้งค่า LINE และโควตาของบัญชี</p></section>
    <section class="panel setup-panel"><h2>ถามข้อมูลแผนงานใน LINE</h2><p>ถามในกลุ่มที่เชื่อมไว้ บอตอ่านข้อมูลล่าสุดชุดเดียวกับเว็บ และช่วยค้นข้อมูลโดยไม่แก้รายการ</p><div class="setup-steps"><label><input id="line-chat-enabled" type="checkbox" ${chat.enabled ? 'checked' : ''}> เปิดถามตอบในแชตที่เชื่อมไว้</label><label><input id="line-chat-finance" type="checkbox" ${chat.financeEnabled ? 'checked' : ''}> อนุญาตถามการเงิน — ทุกคนในแชตนี้เห็นยอดที่ตอบ</label><label><input id="line-chat-ai" type="checkbox" ${chat.aiEnabled ? 'checked' : ''}> ใช้ Ollama ช่วยตีความคำถามที่ยังไม่เข้าใจ</label></div><p class="hint">คำถามทั่วไปใช้ได้ทันทีโดยไม่ต้องเปิด Ollama เมื่อเลือกช่วยตีความ ระบบส่งเฉพาะคำถามไป Ollama บนเซิร์ฟเวอร์ ส่วนยอดเงิน จำนวนคน และวันเวลาคำนวณจากข้อมูลจริง</p><button class="btn primary" data-action="line-chat-save" ${!n.connected ? 'disabled' : ''}>บันทึกการถามตอบ</button><p id="line-chat-status">${statusBadge('connection', chat.enabled ? 'connected' : 'disabled', chat.enabled ? 'เปิดถามตอบแล้ว' : 'ยังปิดถามตอบ')}</p><div class="workspace-list"><article><h3>ลองพิมพ์ถาม</h3><p class="prewrap">บอท พรุ่งนี้ต้องทำอะไร\nงานไหนติดรอ\nแขกยังไม่ตอบมีใครบ้าง\nเหลือจ่ายอีกเท่าไร\nคุณสมชายอยู่โต๊ะไหน\nสรุปอาหาร / กำหนดการวันงาน\nติดต่อช่างภาพ / สถานที่จัดงานอยู่ไหน</p></article></div><p>ถามต่อได้ว่า “แล้วสัปดาห์หน้าล่ะ” หรือ “ดูต่อ” ระบบจำหัวข้อล่าสุดของแต่ละคน 10 นาที พิมพ์ “บอท ช่วยเหลือ” เพื่อดูตัวอย่าง</p>${chat.lastError ? `<p class="form-error">${esc(chat.lastError)}</p>` : ''}</section>`;
}
async function linePairModal() {
  const pair = await api('notifications/pair', 'POST', {});
  openModal('ส่งรหัสนี้ในกลุ่ม LINE', 'เชิญบัญชี LINE ของแอปเข้ากลุ่มของคุณสองคนก่อน แล้วส่งรหัสในกลุ่มนั้น', `<ol class="setup-steps"><li>คัดลอกข้อความด้านล่าง แล้วส่งทั้งข้อความในกลุ่ม LINE</li><li>กลับมาที่เว็บแล้วกด “ตรวจการเชื่อมต่อ”</li><li>เมื่อเชื่อมต่อแล้ว กดเปิดสรุปประจำวัน</li></ol><input id="pair-message" class="pair-message" readonly value="${esc(pair.message)}"><p class="hint">รหัสใช้ได้ครั้งเดียว ภายใน 10 นาที ส่งเฉพาะในแชตที่ต้องการรับข้อมูล</p><div class="modal-actions"><button class="btn" data-modal-action="copy-pair">คัดลอกข้อความ</button><button class="btn primary" data-modal-action="check-line">ตรวจการเชื่อมต่อ</button></div><p class="form-error" role="alert"></p>`);
}
function guide() {
  return `${heading('<span class="ui-emoji" aria-hidden="true">📖</span>เริ่มเตรียมงานแต่งจากตรงไหน', 'อ่านลำดับด้านล่าง แล้วเลือกงานที่ต้องทำในแผนของคุณ')}
    <section class="panel setup-panel"><h2>ทำตามลำดับนี้ได้เลย</h2><ol class="planning-steps">${planningSteps.map(([title, detail]) => `<li><strong>${title}</strong><p>${detail}</p></li>`).join('')}</ol><p>รายการงานมีเลขลำดับให้แล้ว คุณแก้ลำดับ วัน เวลา และผู้รับผิดชอบได้ในแต่ละงาน เริ่มจากงานที่ยังไม่เสร็จและเลขน้อยที่สุด แล้วติดตามวันครบกำหนดในปฏิทิน</p><button class="btn primary" data-action="nav" data-id="checklist">ดูงานตามลำดับ ${icon('arrow')}</button></section>
    <div class="source-grid">${state.sources.map((s, i) => `<article class="panel source-card"><div class="topic-symbol ${['purple', 'green', 'pink'][i]}">${icon(['checklist', 'book', 'heart'][i])}</div><h2>${esc(s.title)}</h2><p>${esc(s.detail)}</p><a href="${s.url}" target="_blank" rel="noopener noreferrer">อ่านข้อมูลเพิ่มเติม ↗</a></article>`).join('')}</div>
    <article class="panel guide"><h2>วิธีใช้แผนนี้</h2><p><strong>เริ่มจากสิ่งที่ต้องตัดสินใจร่วมกัน</strong> — ภาพงาน งบ จำนวนแขก วัน และสถานที่ จากนั้นจองทีมที่ต้องใช้วันเดียวกับเรา เช่น ช่างภาพ ช่างแต่งหน้า และดนตรี</p><p><strong>เตรียมรายละเอียดหลังจองแล้ว</strong> — ชุด แหวน การ์ด อาหาร และที่พัก ก่อนใกล้งานจึงยืนยันจำนวนแขก ผังที่นั่ง กำหนดการวันงาน ยอดจ่าย และแผนสำรอง</p><p><strong>พิธีไทยเลือกให้เหมาะกับครอบครัว</strong> — คุยกับผู้ใหญ่เรื่องพิธีสงฆ์ ขันหมาก สวมแหวน ไหว้ผู้ใหญ่ รดน้ำสังข์ หรือยกน้ำชา แล้วเตรียมของเฉพาะพิธีที่เลือก เวลาและลำดับขึ้นอยู่กับธรรมเนียมและฤกษ์ของแต่ละครอบครัว</p><p><strong>รายการเริ่มต้นเป็นแนวทาง</strong> — ระบบใส่ 28 งานพร้อมกำหนดเวลาโดยอิงวันแต่งงาน รายการที่ควรเริ่มไปแล้วจะเริ่มวันนี้ แก้วัน เวลา ผู้รับผิดชอบ เพิ่ม หรือลบได้ตามจริง หากเปลี่ยนวันแต่งงาน สามารถเลือกเลื่อนงานที่ยังไม่เสร็จไปพร้อมกัน</p><p><strong>เอกสารและการจดทะเบียน</strong> — หากต้องการ ให้เพิ่มเป็นงานของเราและสอบถามสำนักงานเขต/อำเภอที่จะไปโดยตรง โดยเฉพาะกรณีมีเอกสารต่างประเทศ</p><p class="small">ค้นและสรุปข้อมูล: 17 พฤศจิกายน 2569 · สรุปและจัดลำดับใหม่เพื่อใช้พูดคุยร่วมกัน แหล่งข้อมูลไม่ได้เป็นผู้ให้บริการเว็บนี้</p><button class="btn" data-action="nav" data-id="checklist">เริ่มดูงานที่ต้องทำ ${icon('arrow')}</button></article>`;
}

function openModal(title, subtitle, content) {
  modal.innerHTML = modalMarkup(title, subtitle, content);
  if (!modal.open) modal.showModal();
}
function errorInModal(err) { let el = $('.form-error', modal); if (!el) { el = document.createElement('p'); el.className = 'form-error'; el.setAttribute('role', 'alert'); $('.modal-body', modal).append(el); } el.textContent = err.message; }
const buttons = (save = 'บันทึก', extra = '') => `<p class="form-error" role="alert"></p><div class="modal-actions">${extra}<button type="button" class="btn" data-modal-action="close">ยกเลิก</button><button class="btn primary" type="submit">${save}</button></div>`;
function expenseModal(id) {
  if (demo) return startModal();
  const e = id ? state.finance.expenses.find(e => e.id === id) : { title: '', category: 'venue', vendor: '', amountCents: 0, due: '', notes: '', version: 1 };
  if (!e) return toast('รายการนี้ถูกลบแล้ว');
  openModal(id ? 'รายละเอียดค่าใช้จ่าย' : 'เพิ่มค่าใช้จ่าย', 'ใส่ยอดรวมทั้งรายการ แล้วบันทึกการจ่ายแต่ละงวดแยกกัน', `<form id="expense-form" data-id="${id || ''}"><input type="hidden" name="version" value="${e.version}"><div class="form-grid"><div class="form-group full"><label for="expense-title">รายการค่าใช้จ่าย</label><input id="expense-title" name="title" value="${esc(e.title)}" maxlength="200" placeholder="เช่น แพ็กเกจสถานที่และอาหาร" required></div><div class="form-group"><label for="expense-amount">ยอดรวม (บาท)</label><input id="expense-amount" name="amount" type="number" min="0" max="10000000000" step="0.01" value="${e.amountCents / 100}" required></div><div class="form-group"><label for="expense-deposit">ยอดมัดจำที่ตกลง (บาท)</label><input id="expense-deposit" name="deposit" type="number" min="0" step="0.01" value="${(e.depositCents || 0) / 100}"></div><div class="form-group"><label for="expense-service">สถานะงาน/บริการ</label><select id="expense-service" name="serviceStatus"><option value="pending" ${e.serviceStatus !== 'complete' ? 'selected' : ''}>ยังไม่เรียบร้อย</option><option value="complete" ${e.serviceStatus === 'complete' ? 'selected' : ''}>เรียบร้อยแล้ว</option></select></div><div class="form-group"><label for="expense-due">กำหนดจ่ายถัดไป</label><input id="expense-due" name="due" type="date" value="${e.due}" max="2100-12-31"></div><div class="form-group full"><label for="expense-category">หมวดค่าใช้จ่าย</label><select id="expense-category" name="category">${state.finance.categories.map(c => `<option value="${c.id}" ${e.category === c.id ? 'selected' : ''}>${c.name}</option>`).join('')}</select></div><div class="form-group full"><label for="expense-vendor">ผู้ให้บริการ / ร้าน</label><input id="expense-vendor" name="vendor" value="${esc(e.vendor)}" maxlength="200" placeholder="ชื่อร้านหรือคนที่เราติดต่อ"></div><div class="form-group full"><label for="expense-notes">หมายเหตุ / เงื่อนไขการจ่าย</label><textarea id="expense-notes" name="notes" maxlength="2000" placeholder="เช่น มัดจำ 30% ที่เหลือจ่ายก่อนงาน 7 วัน">${esc(e.notes)}</textarea></div></div>${id ? `<p class="finance-note">จ่ายแล้ว ${baht(expensePaid(id))} บาท · ยังต้องจ่าย ${baht(e.amountCents - expensePaid(id))} บาท</p>` : ''}${buttons('บันทึกค่าใช้จ่าย', id ? `<button type="button" class="btn danger" data-modal-action="delete-expense" data-id="${id}">ลบรายการ</button>` : '')}</form>`);
}
function moneyEntryModal(expenseId) {
  if (demo) return startModal();
  const e = expenseId && state.finance.expenses.find(e => e.id === expenseId);
  if (expenseId && !e) return toast('รายการนี้ถูกลบแล้ว');
  const remaining = e ? e.amountCents - expensePaid(e.id) : 0;
  openModal(e ? 'บันทึกการจ่ายเงินจริง' : 'บันทึกเงินที่ได้รับ', e ? `${e.title} · ยังต้องจ่าย ${baht(remaining)} บาท` : 'ใส่เฉพาะเงินที่ได้รับหรือเตรียมเข้ากองงานแต่งแล้ว', `<form id="money-entry-form" data-type="${e ? 'payments' : 'contributions'}"><input type="hidden" name="id" value="${crypto.randomUUID()}">${e ? `<input type="hidden" name="expense" value="${e.id}">` : ''}<div class="form-grid"><div class="form-group"><label for="entry-amount">จำนวนเงิน (บาท)</label><input id="entry-amount" name="amount" type="number" min="0.01" step="0.01" max="${e ? remaining / 100 : 10000000000}" ${e ? `value="${remaining / 100}"` : ''} required></div>${e ? `<div class="form-group"><label for="entry-kind">ประเภทการจ่าย</label><select id="entry-kind" name="kind"><option value="payment">จ่ายทั่วไป</option><option value="deposit">มัดจำ</option><option value="installment">จ่ายเป็นงวด</option><option value="final">จ่ายส่วนที่เหลือ</option></select></div>` : ''}<div class="form-group"><label for="entry-date">วันที่${e ? 'จ่ายจริง' : 'รับเงิน'}</label><input id="entry-date" name="date" type="date" value="${today()}" max="${today()}" required></div><div class="form-group full"><label for="entry-payer">${e ? 'จ่ายจากเงินของใคร' : 'แหล่งเงิน'}</label><select id="entry-payer" name="payer">${state.finance.contributors.map(c => `<option value="${c.id}">${esc(contributorName(c.id))}</option>`).join('')}</select></div><div class="form-group full"><label for="entry-notes">หมายเหตุ / เลขอ้างอิง</label><textarea id="entry-notes" name="notes" maxlength="2000" placeholder="${e ? 'เช่น มัดจำงวดแรก / เลขอ้างอิงการโอน' : 'เช่น เงินเก็บสำหรับงาน หรือเงินช่วยจากครอบครัว'}"></textarea></div></div><p class="finance-note">บันทึกข้อมูลเท่านั้น ไม่มีการโอนเงินจริง สามารถยกเลิกบันทึกที่ผิดได้ และมีประวัติการแก้ไขเก็บไว้</p>${buttons(e ? 'ยืนยันบันทึกจ่าย' : 'บันทึกเงินที่ได้รับสำหรับงานแต่ง')}</form>`);
}
function auditModal() {
  openModal('ประวัติการรับและจ่ายเงิน', '100 การเปลี่ยนแปลงล่าสุด พร้อมคนที่บันทึกและเวลา', `<div class="audit-list">${state.finance.audit.map(a => { const data = a.data; const label = data.title || data.after?.title || state.finance.expenses.find(e => e.id === data.expense)?.title || 'รายการเงิน'; const detail = data.after ? `${baht(data.before.amountCents)} → ${baht(data.after.amountCents)} บาท` : data.amountCents !== undefined ? `${baht(data.amountCents)} บาท` : ''; return `<article><span class="pill">${financeActionNames[a.action]}</span><strong>${esc(label)}</strong><p>${esc(detail)}</p><small>${esc(name(a.role))} · ${fmt(a.created, { hour: '2-digit', minute: '2-digit' })}</small></article>`; }).join('') || '<p class="empty">ยังไม่มีการเปลี่ยนแปลง</p>'}</div>`);
}
function financeCsv() {
  const rows = [['รายการ', 'หมวด', 'ผู้ให้บริการ', 'ยอดรวม (บาท)', 'จ่ายแล้ว (บาท)', 'ยังต้องจ่าย (บาท)', 'กำหนดจ่าย', 'หมายเหตุ'], ...state.finance.expenses.map(e => [e.title, state.finance.categories.find(c => c.id === e.category).name, e.vendor, (e.amountCents / 100).toFixed(2), (expensePaid(e.id) / 100).toFixed(2), ((e.amountCents - expensePaid(e.id)) / 100).toFixed(2), e.due, e.notes])];
  const quote = value => { let s = String(value); if (/^[\s]*[=+@-]/.test(s) || /^[\t\r\n]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
  const url = URL.createObjectURL(new Blob(['\ufeff' + rows.map(row => row.map(quote).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a'); a.href = url; a.download = 'our-wedding-finance.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function startModal() {
  const d = new Date(today() + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + 180);
  openModal('เริ่มวางแผนงานแต่ง', '1. ใส่ชื่อ  2. เลือกวันแต่งงาน  3. ส่งลิงก์เชิญให้คู่ของคุณ', `<form id="start-form"><div class="form-grid"><div class="form-group"><label for="bride">ชื่อเจ้าสาว</label><input id="bride" name="bride" placeholder="ชื่อเล่นเจ้าสาว" maxlength="60" required></div><div class="form-group"><label for="groom">ชื่อเจ้าบ่าว</label><input id="groom" name="groom" placeholder="ชื่อเล่นเจ้าบ่าว" maxlength="60" required></div><div class="form-group full"><label for="weddingDate">วันแต่งงาน (เปลี่ยนได้ภายหลัง)</label><input id="weddingDate" name="weddingDate" type="date" value="${d.toISOString().slice(0, 10)}" required min="${today()}" max="2100-12-31"></div><div class="form-group full"><label>คุณคือใคร?</label><div class="role-choices"><label class="role-choice"><input type="radio" name="role" value="bride" checked>เจ้าสาว</label><label class="role-choice"><input type="radio" name="role" value="groom">เจ้าบ่าว</label></div><p class="hint">ข้อมูลเก็บร่วมกันบนเซิร์ฟเวอร์ ไม่ต้องสมัครบัญชี<br>เก็บลิงก์เชิญไว้สำหรับเข้าจากเครื่องอื่นด้วยนะ</p></div></div>${buttons('สร้างแผนงานแต่ง')}</form>`);
}
function joinModal() {
  openModal('เข้าร่วมแผนงานแต่ง', 'เลือกบทบาทของคุณ เพื่อใช้งานและแก้ไขแผนร่วมกัน', `<form id="join-form"><div class="form-group"><label>เลือกตัวคุณในพื้นที่นี้</label><div class="role-choices"><label class="role-choice"><input type="radio" name="role" value="bride">เจ้าสาว</label><label class="role-choice"><input type="radio" name="role" value="groom" checked>เจ้าบ่าว</label></div><p class="hint">ลิงก์นี้เป็นกุญแจเข้าพื้นที่ร่วมกัน ควรเก็บไว้เฉพาะเราสองคน${!demo ? '<br>การเข้าร่วมจะสลับจากพื้นที่ที่คุณเปิดอยู่ตอนนี้' : ''}</p></div>${buttons('เข้าร่วมแผนนี้')}</form>`);
}
async function inviteModal() {
  const result = await api('invite');
  const link = `${appOrigin()}/#join=${result.invite}`;
  openModal('เชิญคู่ของคุณเข้าร่วมแผน', 'ส่งลิงก์นี้ให้คู่ของคุณ แล้วเลือกเจ้าบ่าวหรือเจ้าสาวตอนเข้าร่วม', `<p class="invite-info">เปิดคนละเครื่องก็คุยเรื่องเดียวกันได้ ทั้งข้อความ ข้อสรุป และสิ่งที่เช็กแล้วจะอัปเดตให้กันอัตโนมัติ</p><div class="invite-link"><input id="invite-url" value="${esc(link)}" readonly aria-label="ลิงก์เชิญ"><button class="btn primary" data-modal-action="copy">${icon('link')}คัดลอก</button></div><p class="invite-info">เก็บลิงก์นี้ไว้กลับเข้าพื้นที่เมื่อเปลี่ยนเครื่องหรือ URL คนที่มีลิงก์จะอ่านและแก้ไขข้อมูลของเราได้</p><div class="modal-actions"><button class="btn text" data-modal-action="rotate">เปลี่ยนลิงก์เชิญ</button><button class="btn" data-modal-action="close">เรียบร้อย</button></div>`);
}
function settingsModal() {
  if (demo) return startModal();
  const r = state.room;
  openModal('ตั้งค่างานแต่ง', 'แก้ชื่อ วันงาน งบประมาณ และสถานที่', `<form id="settings-form"><div class="form-grid"><div class="form-group"><label for="bride">ชื่อเจ้าสาว</label><input id="bride" name="bride" value="${esc(r.bride)}" maxlength="60" required></div><div class="form-group"><label for="groom">ชื่อเจ้าบ่าว</label><input id="groom" name="groom" value="${esc(r.groom)}" maxlength="60" required></div><div class="form-group"><label for="weddingDate">วันแต่งงาน</label><input id="weddingDate" name="weddingDate" type="date" value="${r.weddingDate}" max="2100-12-31" required></div><div class="form-group"><label for="budget">งบรวม (บาท)</label><input id="budget" name="budget" type="number" min="0" max="10000000000" step="1" value="${r.budget}" required></div>${placeFields('venue', weddingPlace(r))}<div class="form-group full"><label class="toggle-label"><input type="checkbox" name="reschedule" checked>เมื่อเปลี่ยนวันแต่ง ให้เลื่อนกำหนดงานที่ยังไม่เสร็จตามด้วย</label><span class="hint">งานที่เสร็จแล้วจะเก็บวันเดิม</span></div></div>${buttons('บันทึกรายละเอียด', `<a class="btn text" href="${apiUrl('export')}" download="our-wedding.json">ดาวน์โหลดข้อมูล</a>`)}</form>`);
}
function taskModal(id, prefillTopic = topicFilter === 'all' ? 'vision' : topicFilter, prefillDate = '') {
  if (demo) return startModal();
  const nextOrder = Math.max(state.tasks.length, 0, ...state.tasks.map(t => t.order || 0)) + 1;
  if (!id && nextOrder > 10000) return toast('ลำดับงานเต็มถึง 10000 แล้ว กรุณาจัดลำดับงานเดิมใหม่ก่อนเพิ่มงาน');
  const t = id ? state.tasks.find(t => t.id === id) : { title: '', due: `${prefillDate || today()}T10:00`, topic: prefillTopic, owner: 'both', notes: '', order: nextOrder, reminderMinutes: null };
  if (!t) return toast('ไม่พบงานนี้ อาจถูกลบแล้ว');
  openModal(id ? 'แก้ไขงานและตั้งเวลาเตือน' : 'เพิ่มงานหรือนัดหมาย', 'ใส่ชื่องาน เลือกลำดับ วันและเวลา แล้วระบุผู้รับผิดชอบ', `<form id="task-form" data-id="${id || ''}"><input type="hidden" name="version" value="${t.version || 1}"><div class="form-grid">
    <div class="form-group full"><label for="task-title">ชื่องาน</label><input id="task-title" name="title" value="${esc(t.title)}" maxlength="200" required placeholder="เช่น นัดดูสถานที่จัดงาน"></div>
    <div class="form-group"><label for="task-order">ลำดับงาน (เลขน้อยทำก่อน)</label><input id="task-order" name="order" type="number" min="1" max="10000" value="${t.order || nextOrder}" required></div>
    <div class="form-group"><label for="task-due">วันและเวลา (เวลาไทย)</label><input id="task-due" type="datetime-local" name="due" value="${t.due}" max="2100-12-31T23:59" required></div>
    <div class="form-group full"><label for="task-reminder">เตือนงานนี้ทาง LINE / ปฏิทิน</label><select id="task-reminder" name="reminderMinutes">${reminderOptions.map(([value, label]) => `<option value="${value}" ${String(t.reminderMinutes ?? '') === value ? 'selected' : ''}>${label}</option>`).join('')}</select><p class="hint">LINE ต้องเชื่อมต่อและเปิดแจ้งเตือนก่อน ส่วนปฏิทินให้ดาวน์โหลด .ics แล้วนำเข้า การแก้ในเว็บจะไม่อัปเดตปฏิทินส่วนตัวอัตโนมัติ</p></div>
    <div class="form-group"><label for="task-end">เวลาจบ (เว้นว่าง = ใช้เวลา 1 ชั่วโมง)</label><input id="task-end" name="end" type="datetime-local" value="${t.end || ''}" max="2100-12-31T23:59"></div><div class="form-group"><label for="task-owner">ผู้รับผิดชอบ</label><select id="task-owner" name="owner">${[['both', 'ทั้งสองคน'], ['bride', `เจ้าสาว · ${state.room.bride}`], ['groom', `เจ้าบ่าว · ${state.room.groom}`]].map(([value, label]) => `<option value="${value}" ${t.owner === value ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></div>
    <div class="form-group"><label for="task-topic">หมวดงาน</label><select id="task-topic" name="topic">${state.topics.map(cat => `<option value="${cat.id}" ${t.topic === cat.id ? 'selected' : ''}>${cat.name}</option>`).join('')}</select></div>
    <div class="form-group full"><label for="task-assignee">มอบหมายผู้รับงานรายคน</label><select id="task-assignee" name="assigneeId"><option value="">ใช้ผู้รับผิดชอบเจ้าสาว/เจ้าบ่าวตามเดิม</option>${(state.people || []).map(p => `<option value="${esc(p.id)}" ${t.assigneeId === p.id ? 'selected' : ''}>${esc(p.name)} · ${esc(p.role)}</option>`).join('')}</select><p class="hint">เพิ่มรายชื่อที่จัดการงานและแขก → ผู้ช่วยและเงื่อนไขงาน</p></div><fieldset class="form-group full ops-choices"><legend>งานที่ต้องเสร็จก่อนงานนี้</legend>${state.tasks.filter(x => x.id !== id).map(x => `<label><input type="checkbox" name="dependsOn" value="${esc(x.id)}" ${(t.dependsOn || []).includes(x.id) ? 'checked' : ''}> ${esc(x.title)} ${x.done ? '(เสร็จแล้ว)' : ''}</label>`).join('')}</fieldset>${placeFields('task-location', taskPlace(t), true)}<div class="form-group full"><label for="task-notes">รายละเอียดที่ต้องทำ</label><textarea id="task-notes" name="notes" maxlength="3000" placeholder="ระบุสิ่งที่ต้องเตรียม ที่นัดหมาย และข้อมูลติดต่อ">${esc(t.notes)}</textarea></div></div>
    ${id ? '<button type="button" class="btn text" data-modal-action="google-calendar">เพิ่มใน Google Calendar</button><p class="hint">บันทึกการแก้ไขก่อนเพิ่มใน Google Calendar และตรวจเวลาเตือนใน Google อีกครั้ง</p>' : ''}
    <p id="task-conflicts" class="conflict-warning" role="status"></p>${buttons(id ? 'บันทึกงาน' : 'เพิ่มงาน', id ? `<button type="button" class="btn danger" data-modal-action="delete-task" data-id="${id}">ลบงาน</button>` : '')}</form>`);
  updateTaskConflicts();
}
function updateTaskConflicts() {
  const form = $('#task-form', modal), target = $('#task-conflicts', modal); if (!form || !target) return;
  const task = { due: form.elements.due.value, end: form.elements.end.value, owner: form.elements.owner.value, done: false };
  const overlaps = state.tasks.filter(t => t.id !== form.dataset.id && tasksOverlap(t, task));
  target.textContent = overlaps.length ? `มีนัดหมายซ้อนกัน ${overlaps.length} งาน: ${overlaps.slice(0, 3).map(t => t.title).join(', ')} ตรวจเวลาและผู้รับผิดชอบก่อนบันทึก` : '';
}

function decisionModal() {
  if (demo) return startModal();
  openModal(`ข้อสรุป · ${findTopic(topic).name}`, 'จดสิ่งที่เราตกลงกันไว้ ทั้งสองคนอ่านและแก้ไขได้', `<form id="decision-form" data-topic="${topic}"><div class="form-group"><label for="decision-body">สิ่งที่ตกลงกันแล้ว</label><textarea id="decision-body" name="body" rows="6" maxlength="3000" placeholder="เช่น เราอยากจัดงานเล็ก ๆ ในสวน ใช้ดอกไม้สีขาวและเขียว…">${esc(state.decisions[topic] || '')}</textarea></div>${buttons('บันทึกข้อสรุป')}</form>`);
}

$('#app').addEventListener('click', async event => {
  const button = event.target.closest('[data-action]'); if (!button) return;
  const { action, id } = button.dataset;
  if (action.startsWith('x-')) { if (action === 'x-tab') { expandedMenuGroup = null; $('.sidebar')?.classList.remove('open'); } return await workspace.click(button); }
  try {
    if (action === 'menu') { const open = $('.sidebar').classList.toggle('open'); button.setAttribute('aria-expanded', String(open)); return; }
    if (action === 'nav' || action === 'topic') {
      page = action === 'topic' ? 'chat' : id;
      expandedMenuGroup = null;
      $('.sidebar')?.classList.remove('open');
      if (page === 'workspace') workspace.tab('home');
      if (action === 'topic') topic = id;
      render(); window.scrollTo({ top: 0, behavior: 'instant' }); if (page === 'ai' && !aiInfo.checked) await loadAiStatus(); if (['workspace', 'invitation', 'checkin', 'readiness'].includes(page)) await workspace.load(); return;
    }
    if (action === 'start') return startModal();
    if (action === 'settings') return settingsModal();
    if (action === 'ai-check') { if (demo) return startModal(); return await loadAiStatus(); }
    if (action === 'ai-cancel') { aiRequest?.abort(); return; }
    if (action === 'ai-prompt') { const [topic, question] = aiPrompts[id]; aiDraft = { ...aiDraft, topic, question, parentId: undefined }; render(); $('#ai-question')?.focus(); return; }
    if (action === 'ai-copy' && aiAnswer) {
      try { await navigator.clipboard.writeText(aiAnswer.answer); toast('คัดลอกคำแนะนำแล้ว'); }
      catch { const range = document.createRange(); range.selectNodeContents($('.ai-answer')); const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range); toast('เลือกคำตอบไว้แล้ว กด Ctrl+C เพื่อคัดลอก'); }
      return;
    }
    if (action.startsWith('line-') && demo) return startModal();
    if (action === 'line-pair') { button.disabled = true; return await linePairModal(); }
    if (action === 'line-enable') { await api('notifications', 'PATCH', { enabled: !state.notifications.enabled }); await refresh(true); return toast(state.notifications.enabled ? 'เปิดแจ้งเตือน LINE แล้ว' : 'ปิดแจ้งเตือน LINE แล้ว', state.notifications.enabled ? 'success' : 'neutral'); }
    if (action === 'line-chat-save') { button.disabled = true; await api('notifications/chat', 'PATCH', { enabled: $('#line-chat-enabled').checked, financeEnabled: $('#line-chat-finance').checked, aiEnabled: $('#line-chat-ai').checked }); await refresh(true); return toast('บันทึกการถามตอบ LINE แล้ว'); }
    if (action === 'line-test') { button.disabled = true; await api('notifications/test', 'POST', {}); await refresh(true); return toast('LINE รับข้อความทดสอบแล้ว กรุณาตรวจในแชต'); }
    if (action === 'line-disconnect') { await api('notifications', 'DELETE', {}); await refresh(true); return toast('ยกเลิกการเชื่อมต่อ LINE แล้ว'); }
    if (action === 'filter') { filter = id; return render(); }
    if (action === 'month-today') { month = today().slice(0, 7); return render(); }
    if (action === 'month-prev' || action === 'month-next') { const d = new Date(`${month}-01T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + (action === 'month-prev' ? -1 : 1)); month = d.toISOString().slice(0, 7); return render(); }
    if (action === 'day-tasks') {
      openModal(`งานที่ต้องทำ · ${fmt(id)}`, 'ทุกรายการที่นัดกันไว้ในวันนี้', `<div class="task-list">${state.tasks.filter(t => t.due.startsWith(id)).map(t => taskRow(t, true)).join('')}</div>`); return;
    }
    if (action === 'export-calendar') return exportCalendar();
    if (action === 'finance-csv') return financeCsv();
    if (demo) return startModal();
    if (action === 'add-expense') return expenseModal();
    if (action === 'edit-expense') return expenseModal(id);
    if (action === 'add-payment') return moneyEntryModal(id);
    if (action === 'add-contribution') return moneyEntryModal();
    if (action === 'finance-audit') return auditModal();
    if (action === 'finance-kind') { const p = state.finance.payments.find(p => p.id === id); openModal('แก้ประเภทการจ่าย', 'ไม่เปลี่ยนยอดเงินเดิม', `<form id="payment-kind-form" data-id="${id}"><div class="form-group"><label for="payment-kind">ประเภท</label><select id="payment-kind" name="kind">${Object.entries(paymentKinds).map(([key, label]) => `<option value="${key}" ${p.kind === key ? 'selected' : ''}>${label}</option>`).join('')}</select></div>${buttons('บันทึกประเภท')}</form>`); return; }
    if (action === 'reverse-finance') {
      openModal('ยกเลิกรายการที่บันทึกผิด?', 'ใช้สำหรับแก้การลงข้อมูลผิด รายการนี้จะถูกนำออกจากยอดสรุป แต่ยังมีประวัติการยกเลิกเก็บไว้', `<p class="invite-info">หากเป็นเงินคืนจริงจากร้าน ควรเก็บรายละเอียดแยกไว้ก่อน รุ่นนี้ยังไม่มีรายการรับเงินคืนโดยเฉพาะ</p><div class="modal-actions"><button class="btn" data-modal-action="close">ยกเลิก</button><button class="btn danger" data-modal-action="reverse-finance" data-type="${button.dataset.type}" data-id="${id}">ยืนยันยกเลิกบันทึก</button></div>`); return;
    }
    if (action === 'invite') return await inviteModal();
    if (action === 'add-task') return taskModal();
    if (action === 'add-topic-task') return taskModal(null, topic);
    if (action === 'edit-task') return taskModal(id);
    if (action === 'decision') return decisionModal();
    if (action === 'toggle') {
      const t = state.tasks.find(t => t.id === id); if (!t) return;
      button.disabled = true; busy = true;
      await api(`tasks/${id}`, 'PATCH', { done: !t.done, version: t.version });
      busy = false; await refresh(true); toast(t.done ? 'เปลี่ยนเป็นยังไม่เสร็จแล้ว' : 'บันทึกว่างานเสร็จแล้ว', t.done ? 'info' : 'success');
    }
  } catch (err) { toast(err.message, 'danger'); } finally { busy = false; if (button.isConnected) button.disabled = false; }
});
$('#app').addEventListener('input', e => {
  if (e.target.id === 'ai-question') aiDraft.question = e.target.value;
  if (e.target.id === 'search') { search = e.target.value; render(); }
  if (e.target.id === 'message-draft') drafts.set(topic, e.target.value);
  if (e.target.id === 'expense-search') { expenseSearch = e.target.value; render(); }
});
$('#app').addEventListener('change', e => {
  if (e.target.id === 'ai-model') { aiDraft.model = e.target.value; render(); }
  if (e.target.id === 'ai-topic') aiDraft.topic = e.target.value;
  if (e.target.id === 'ai-context') aiDraft.includeContext = e.target.checked;
  if (e.target.id === 'task-sort') { taskSort = e.target.value; render(); }
  if (e.target.id === 'owner-filter') { owner = e.target.value; render(); }
  if (e.target.id === 'topic-filter') { topicFilter = e.target.value; render(); }
  if (e.target.id === 'expense-filter') { expenseFilter = e.target.value; render(); }
});
$('#app').addEventListener('keydown', e => {
  if (e.target.id === 'message-draft' && e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#message-form').requestSubmit(); }
});
$('#app').addEventListener('submit', async event => {
  if ((event.target.getAttribute('id') || '').startsWith('x-')) { event.preventDefault(); return await workspace.submit(event.target); }
  if (event.target.id === 'ai-form') { event.preventDefault(); return await askAi(event.target); }
  if (event.target.id !== 'message-form') return;
  event.preventDefault();
  if (demo) return startModal();
  if (busy) return;
  const draft = $('#message-draft'); const body = draft.value.trim(); if (!body) return;
  const sendingTopic = topic;
  const button = $('button[type=submit]', event.target); button.disabled = true; busy = true;
  try { await api('messages', 'POST', { topic: sendingTopic, body }); drafts.set(sendingTopic, ''); draft.value = ''; busy = false; await refresh(true); const scroll = $('.conversation'); if (scroll) scroll.scrollTop = scroll.scrollHeight; }
  catch (err) { toast(err.message, 'danger'); }
  finally { busy = false; if (button.isConnected) button.disabled = false; }
});

modal.addEventListener('click', async event => {
  const button = event.target.closest('[data-modal-action], [data-action]'); if (!button) return;
  const action = button.dataset.modalAction || button.dataset.action;
  if (action.startsWith('x-')) return await workspace.click(button);
  try {
    if (action === 'close') return modal.close();
    if (action === 'use-wedding-place') {
      const place = weddingPlace(state.room);
      if (!placeLabel(place) && !place.mapUrl) return toast('ยังไม่ได้ระบุสถานที่จัดงานแต่ง ให้เพิ่มในตั้งค่างานแต่งก่อน');
      const form = $('#task-form', modal);
      for (const [key, value] of Object.entries({ location: place.name, locationAddress: place.address, mapUrl: place.mapUrl })) form.elements.namedItem(key).value = value;
      updatePlacePreview(form); return;
    }
    if (action === 'google-calendar') {
      const t = state.tasks.find(t => t.id === $('#task-form', modal).dataset.id);
      if (t) window.open(googleCalendarUrl(t, state.room), '_blank', 'noopener,noreferrer');
      return;
    }
    if (action === 'copy-pair') {
      const input = $('#pair-message', modal);
      try { await navigator.clipboard.writeText(input.value); toast('คัดลอกแล้ว ส่งข้อความนี้ใน LINE ได้เลย'); }
      catch { input.focus(); input.select(); toast('กด Ctrl+C เพื่อคัดลอกข้อความที่เลือกไว้'); }
      return;
    }
    if (action === 'check-line') {
      const n = await api('notifications');
      if (!n.connected || n.pairingPending) throw new Error('ยังไม่ได้รับรหัสใหม่ กรุณาส่งข้อความรหัสในกลุ่ม LINE และตรวจว่าเปิด Use webhook แล้ว');
      modal.close(); page = 'notifications'; await refresh(true); return toast('เชื่อมต่อแล้ว กดเปิดสรุปประจำวันได้เลย');
    }
    if (action === 'copy') {
      const input = $('#invite-url');
      try { await navigator.clipboard.writeText(input.value); toast('คัดลอกลิงก์แล้ว ส่งให้คู่ของคุณได้เลย'); }
      catch { input.focus(); input.select(); toast('เลือกลิงก์ไว้แล้ว กด Ctrl+C หรือคัดลอกด้วยตนเอง'); }
    }
    if (action === 'rotate') {
      if (button.dataset.confirm !== 'yes') { button.dataset.confirm = 'yes'; button.textContent = 'ยืนยันเปลี่ยน? ลิงก์เดิมจะเข้าไม่ได้'; return; }
      await api('invite', 'POST', {}); await inviteModal(); toast('เปลี่ยนลิงก์แล้ว คนที่เข้าร่วมอยู่ยังใช้งานได้');
    }
    if (action === 'delete-task') {
      if (button.dataset.confirm !== 'yes') { button.dataset.confirm = 'yes'; button.textContent = 'กดอีกครั้งเพื่อยืนยันลบ'; return; }
      await api(`tasks/${button.dataset.id}`, 'DELETE', {}); modal.close(); await refresh(true); toast('ลบรายการแล้ว');
    }
    if (action === 'delete-expense') {
      if (button.dataset.confirm !== 'yes') { button.dataset.confirm = 'yes'; button.textContent = 'ยืนยันลบค่าใช้จ่ายนี้'; return; }
      button.disabled = true;
      await api(`finance/expenses/${button.dataset.id}`, 'DELETE', {}); modal.close(); await refresh(true); toast('ลบค่าใช้จ่ายแล้ว มีประวัติเก็บไว้');
    }
    if (action === 'reverse-finance') {
      button.disabled = true;
      await api(`finance/${button.dataset.type}/${button.dataset.id}`, 'DELETE', {}); modal.close(); await refresh(true); toast('ยกเลิกบันทึกและปรับยอดแล้ว');
    }
    if (action === 'edit-task') taskModal(button.dataset.id);
    if (action === 'toggle') {
      if (demo) return startModal();
      const t = state.tasks.find(t => t.id === button.dataset.id);
      button.disabled = true;
      await api(`tasks/${t.id}`, 'PATCH', { done: !t.done, version: t.version }); await refresh(true); modal.close(); toast('อัปเดตรายการแล้ว');
    }
  } catch (err) { if (button.isConnected) button.disabled = false; errorInModal(err); }
});
modal.addEventListener('input', event => {
  if (event.target.closest('.location-fields') && event.target.form) updatePlacePreview(event.target.form);
  if (['task-due', 'task-end'].includes(event.target.id)) updateTaskConflicts();
});
modal.addEventListener('change', event => { if (event.target.id === 'task-owner') updateTaskConflicts(); });
modal.addEventListener('submit', async event => {
  event.preventDefault();
  if ((event.target.getAttribute('id') || '').startsWith('x-')) return await workspace.submit(event.target);
  const form = event.target;
  const formId = form.getAttribute('id');
  if (busy) return;
  const data = Object.fromEntries(new FormData(form));
  const button = $('button[type=submit]', form); button.disabled = true; busy = true;
  try {
    if (formId === 'start-form') {
      workspace.reset();
      resetAi();
      await api('start', 'POST', data); drafts.clear(); demo = false; stateEtag = ''; lastState = ''; page = 'overview'; busy = false; await refresh(true); modal.close(); toast('สร้างแผนแล้ว ส่งลิงก์ให้คู่ของคุณได้เลย'); await inviteModal();
    } else if (formId === 'join-form') {
      workspace.reset();
      resetAi();
      await api('join', 'POST', { invite: pendingInvite, role: data.role }); drafts.clear(); demo = false; stateEtag = ''; lastState = ''; pendingInvite = null; history.replaceState(null, '', location.pathname); page = 'overview'; busy = false; await refresh(true); modal.close(); toast('เข้าร่วมแผนงานแต่งแล้ว');
    } else {
      if (formId === 'expense-form') {
        const { amount, deposit, ...details } = data;
        await api(`finance/expenses${form.dataset.id ? '/' + form.dataset.id : ''}`, form.dataset.id ? 'PATCH' : 'POST', { ...details, version: Number(data.version), amountCents: cents(amount), depositCents: cents(deposit || '0') });
      }
      if (formId === 'money-entry-form') {
        const { amount, ...details } = data;
        await api(`finance/${form.dataset.type}`, 'POST', { ...details, amountCents: cents(amount) });
      }
      if (formId === 'task-form') await api(form.dataset.id ? `tasks/${form.dataset.id}` : 'tasks', form.dataset.id ? 'PATCH' : 'POST', { ...data, version: Number(data.version), dependsOn: new FormData(form).getAll('dependsOn'), order: Number(data.order), reminderMinutes: data.reminderMinutes === '' ? null : Number(data.reminderMinutes) });
      if (formId === 'settings-form') await api('room', 'PATCH', { ...data, budget: Number(data.budget), reschedule: data.reschedule === 'on' });
      if (formId === 'decision-form') await api('decisions', 'POST', { topic: form.dataset.topic, body: data.body });
      if (formId === 'payment-kind-form') await api(`finance/payments/${form.dataset.id}`, 'PATCH', data);
      modal.close(); busy = false; await refresh(true); toast('บันทึกข้อมูลแล้ว');
    }
  } catch (err) { errorInModal(err); }
  finally { busy = false; if (button.isConnected) button.disabled = false; }
});

function exportCalendar() {
  const url = URL.createObjectURL(new Blob([calendarFile(state.tasks, state.room)], { type: 'text/calendar;charset=utf-8' }));
  const a = document.createElement('a'); a.href = url; a.download = 'our-wedding.ics'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast('ดาวน์โหลดแล้ว นำเข้า Google หรือ Apple Calendar เพื่อใช้เวลาเตือนที่ตั้งไว้');
}

async function boot() {
  if (await workspace.bootPublic()) return;
  try {
    try { state = await api('state'); lastState = JSON.stringify(state); }
    catch (err) { if (err.status !== 401) throw err; demo = true; state = await api('preview'); }
    if (state.access === 'checkin') { page = 'checkin'; await workspace.load(); }
    render(); if (page === 'workspace') await workspace.load(); if (pendingInvite) joinModal();
    const calendarResult = new URLSearchParams(location.hash.slice(1)).get('calendar');
    if (calendarResult && !demo) { page = 'workspace'; workspace.tab('sync'); await workspace.load(); toast(calendarResult === 'connected' ? 'เชื่อมต่อ Google แล้ว เปิดซิงก์เมื่อพร้อม' : 'ยกเลิกการเชื่อมต่อ Google แล้ว'); history.replaceState(null, '', homePath()); }
  } catch (err) { $('#app').innerHTML = `<div class="error-page"><div class="brand">ever after.</div><p>${esc(err.message)}</p><button class="btn primary" id="retry">เชื่อมต่ออีกครั้ง</button></div>`; $('#retry').addEventListener('click', boot); }
}
setInterval(async () => {
  if (document.hidden || demo || !state || busy || publicOnly) return;
  try { await refresh(); }
  catch (err) { online = false; updateSync(); if (err.status === 401) toast('เซสชันหมดอายุ เปิดลิงก์เชิญเพื่อกลับเข้าพื้นที่'); }
}, 3000);
setInterval(() => { if (!document.hidden && ['workspace', 'invitation', 'checkin', 'readiness'].includes(page) && !publicOnly) workspace.load(false); }, 5000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && !demo && state && !publicOnly) refresh().catch(() => { online = false; updateSync(); }); });
window.addEventListener('hashchange', () => { pendingInvite = new URLSearchParams(location.hash.slice(1)).get('join'); if (pendingInvite && state) joinModal(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') { $('.sidebar')?.classList.remove('open'); $('.mobile-menu')?.setAttribute('aria-expanded', 'false'); } });
document.addEventListener('click', e => {
  const summary = e.target.closest('.menu-group > summary');
  if (summary) {
    const group = summary.parentElement;
    expandedMenuGroup = group.open ? 'none' : group.dataset.menuGroup;
    document.querySelectorAll('.menu-group').forEach(other => { if (other !== group) other.open = false; });
  }
  if (!e.target.closest('.sidebar, .mobile-menu')) { $('.sidebar')?.classList.remove('open'); $('.mobile-menu')?.setAttribute('aria-expanded', 'false'); }
});
boot();
