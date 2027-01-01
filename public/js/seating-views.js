import { plannedSeats } from './guest-utils.js';
import { statusBadge, highlightedText } from './semantic-ui.js';
import { apiUrl } from './ui-helpers.js';

const collator = new Intl.Collator('th', { numeric: true, sensitivity: 'base' });
const normalize = text => String(text || '').normalize('NFKC').trim().toLowerCase();
const statusLabels = { yes: 'ยืนยันแล้ว', pending: 'รอตอบรับ', no: 'ไม่ร่วมงาน' };

export function seatingGroups(data) {
  return [...data.tables].sort((a, b) => collator.compare(a.name, b.name)).map(table => {
    const members = data.guests.filter(g => g.tableId === table.id);
    const active = members.filter(g => g.rsvp !== 'no');
    const used = active.reduce((sum, g) => sum + plannedSeats(g), 0);
    const confirmed = active.filter(g => g.rsvp === 'yes').reduce((sum, g) => sum + g.attending, 0);
    return { ...table, members, active, used, confirmed, draft: used - confirmed, free: Math.max(0, table.capacity - used), full: used === table.capacity, over: used > table.capacity };
  });
}

export function createSeatingViews({ esc, button, can, render, guestChip }) {
  let workSearch = '', monitor = { search: '', rsvp: 'all', table: 'all' };
  const expanded = new Set();
  const option = (value, label, selected) => `<option value="${esc(value)}" ${value === selected ? 'selected' : ''}>${esc(label)}</option>`;
  const byName = guests => [...guests].sort((a, b) => collator.compare(a.name, b.name));
  const matches = (guest, table, search) => !search || normalize(`${guest.name} ${table || ''}`).includes(search);
  const tools = table => can('tables') ? `<details class="seating-table-tools"><summary>จัดการโต๊ะ</summary><div class="button-row">${button('edit', 'แก้โต๊ะ', table.id, 'data-kind="tables"')}${button('delete', 'ลบโต๊ะ', table.id, 'data-kind="tables"')}</div></details>` : '';
  const counts = (table, tag = 'p') => `<${tag} class="seating-counts">${highlightedText('success', `ยืนยัน ${table.confirmed}`)} · ${highlightedText('warning', `ร่าง ${table.draft}`)} · ${highlightedText(table.over ? 'danger' : 'info', `ว่าง ${table.free}`)}${table.over ? ' · เกินความจุ กรุณาย้ายแขก' : ''}</${tag}>`;
  const header = table => `<span class="seating-table-title">${esc(table.name)} (${table.used}/${table.capacity})</span>`;
  const filteredMembers = (table, search) => byName(table.active.filter(g => matches(g, table.name, search)));
  const tableBody = (table, search) => `<div class="seating-table-members">${filteredMembers(table, search).map(guestChip).join('') || '<p class="empty">ยังไม่มีแขกในโต๊ะนี้</p>'}</div>${tools(table)}`;

  return {
    reset() { workSearch = ''; monitor = { search: '', rsvp: 'all', table: 'all' }; expanded.clear(); },
    captureOpen(root) {
      root?.querySelectorAll('[data-seating-disclosure]').forEach(el => { if (el.open) expanded.add(el.dataset.seatingDisclosure); else expanded.delete(el.dataset.seatingDisclosure); });
    },
    apply(view, values) {
      if (view === 'work') workSearch = values.search || '';
      else monitor = { search: values.search || '', rsvp: values.rsvp || 'all', table: values.table || 'all' };
      render();
    },
    click(action) {
      if (action === 'seating-clear') workSearch = '';
      if (action === 'seating-status-clear') monitor = { search: '', rsvp: 'all', table: 'all' };
      render();
    },
    work(data) {
      const all = seatingGroups(data), search = normalize(workSearch);
      const groups = all.filter(t => !search || normalize(t.name).includes(search) || t.active.some(g => matches(g, t.name, search)));
      const open = groups.filter(t => !t.full), full = groups.filter(t => t.full);
      const known = new Set(data.tables.map(t => t.id));
      const unassigned = byName(data.guests.filter(g => !known.has(g.tableId) && g.rsvp !== 'no' && matches(g, 'ยังไม่จัดโต๊ะ', search)));
      const unassignedTotal = data.guests.filter(g => !known.has(g.tableId) && g.rsvp !== 'no').length;
      return `<div class="seating-view-actions">${can('tables') ? button('new', 'เพิ่มโต๊ะ', 'tables') : ''}${button('tab', 'ดูสถานะแขกแยกตามโต๊ะ', 'seating-status')}${can('tables') ? `<a class="btn" href="${apiUrl('documents/seating')}" target="_blank" rel="noopener">เปิด PDF ผังโต๊ะส่งสถานที่</a>` : ''}</div>
        <p class="hint">หน้านี้ใช้จัดที่นั่ง กดชื่อเพื่อเลือกหรือย้ายโต๊ะ หรือลากลงโต๊ะที่ยังมีที่ว่าง โต๊ะเต็มตามร่างจะพับเก็บไว้</p>
        <form id="x-seating-filter" class="seating-filter"><label>ค้นแขกหรือโต๊ะ<input type="search" name="search" value="${esc(workSearch)}" placeholder="ชื่อแขกหรือชื่อโต๊ะ"></label><button type="submit" class="btn primary">ค้นหา</button>${button('seating-clear', 'ล้างค้นหา')}</form>
        <div class="seating-overview" role="status"><span>ยังไม่จัดโต๊ะ <strong>${unassignedTotal}</strong> รายชื่อ</span><span>โต๊ะยังมีที่ว่าง <strong>${all.filter(t => !t.full && !t.over).length}</strong> โต๊ะ</span><span>เต็มตามร่าง <strong>${all.filter(t => t.full).length}</strong> โต๊ะ</span></div>
        <div class="seating-legend compact-legend"><span class="seating-status-confirmed">✓ ยืนยันแล้ว</span><span class="seating-status-draft">◷ รอตอบรับ / ที่นั่งร่าง</span></div>
        <div class="seating-board seating-compact"><div class="seating-workspace">
          <section class="seating-table seating-unassigned" data-table=""><h3>ยังไม่จัดโต๊ะ (${unassigned.length})</h3><div class="seating-table-members">${unassigned.map(guestChip).join('') || '<p class="empty">ไม่มีแขกค้างตามตัวกรอง</p>'}</div></section>
          <div class="seating-tables-area"><h3 class="seating-section-heading">โต๊ะที่ยังต้องจัด (${open.length})</h3><div class="seating-open-tables">${open.map(t => `<section class="seating-table${t.over ? ' seating-over-capacity' : ''}" data-table="${esc(t.id)}"><h3>${header(t)}</h3>${counts(t)}${tableBody(t, search)}</section>`).join('') || `<p class="empty">${search ? 'ไม่พบโต๊ะที่ยังว่างตามคำค้น' : 'ทุกโต๊ะจัดครบตามจำนวนที่นั่งร่างแล้ว'}</p>`}</div>
          ${full.length ? `<details class="seating-complete" data-seating-disclosure="full-tables" ${expanded.has('full-tables') || search ? 'open' : ''}><summary><strong>โต๊ะเต็มตามร่าง (${full.length} โต๊ะ)</strong><span>กดเปิดดูรายชื่อหรือย้ายแขก · รอตอบรับ ${full.reduce((sum, t) => sum + t.draft, 0)} ที่นั่ง</span></summary><p class="hint">เต็มตามจำนวนที่จัดไว้ ไม่ได้หมายความว่าแขกทุกคนตอบรับแล้ว ดูการตอบรับได้ที่หน้าสถานะแขกแยกตามโต๊ะ</p><div class="seating-full-list">${full.map(t => `<details class="seating-table seating-full" data-table="${esc(t.id)}" data-seating-disclosure="table:${esc(t.id)}" ${expanded.has(`table:${t.id}`) || search ? 'open' : ''}><summary>${header(t)}${counts(t, 'span')}</summary><div class="seating-full-body">${tableBody(t, search)}</div></details>`).join('')}</div></details>` : ''}
          </div></div></div>`;
    },
    status(data) {
      const all = seatingGroups(data);
      const known = new Set(data.tables.map(t => t.id));
      const groups = [{ id: 'unassigned', name: 'ยังไม่จัดโต๊ะ', members: data.guests.filter(g => !known.has(g.tableId)) }, ...all];
      const search = normalize(monitor.search);
      const filtered = groups.filter(t => monitor.table === 'all' || monitor.table === t.id).map(t => ({ ...t, visible: t.members.filter(g => (monitor.rsvp === 'all' || g.rsvp === monitor.rsvp) && matches(g, t.name, search)) })).filter(t => t.visible.length);
      const guests = filtered.flatMap(t => t.visible);
      const yes = guests.filter(g => g.rsvp === 'yes').reduce((sum, g) => sum + g.attending, 0), pending = guests.filter(g => g.rsvp === 'pending').reduce((sum, g) => sum + g.seats, 0), no = guests.filter(g => g.rsvp === 'no').reduce((sum, g) => sum + g.seats, 0);
      return `<div class="seating-view-actions">${button('tab', 'กลับไปจัดโต๊ะ', 'seating')}${button('tab', 'ประวัติติดต่อแขก', 'followups')}</div><p class="hint">ดูการตอบรับของแขกแต่ละคนแยกตามโต๊ะ รวมทั้งคนที่แจ้งไม่ร่วมงาน จำนวนที่ใช้ในโต๊ะนับจากแขกทั้งหมดของโต๊ะเสมอ</p>
        <form id="x-seating-status-filter" class="seating-filter"><label>ค้นแขกหรือโต๊ะ<input type="search" name="search" value="${esc(monitor.search)}" placeholder="ชื่อแขกหรือชื่อโต๊ะ"></label><label>ตอบรับ<select name="rsvp">${[['all', 'ทุกสถานะ'], ['pending', 'รอตอบรับ'], ['yes', 'ยืนยันแล้ว'], ['no', 'ไม่ร่วมงาน']].map(([v, l]) => option(v, l, monitor.rsvp)).join('')}</select></label><label>โต๊ะ<select name="table">${[['all', 'ทุกโต๊ะ'], ['unassigned', 'ยังไม่จัดโต๊ะ'], ...all.map(t => [t.id, t.name])].map(([v, l]) => option(v, l, monitor.table)).join('')}</select></label><button type="submit" class="btn primary">ใช้ตัวกรอง</button>${button('seating-status-clear', 'ล้างตัวกรอง')}</form>
        <div class="seating-overview" role="status"><span>แสดง <strong>${guests.length}</strong> จาก ${data.guests.length} รายชื่อ</span><span class="text-tone-success">ยืนยัน ${yes} คน</span><span class="text-tone-warning">รอตอบรับ ${pending} ที่นั่ง</span><span class="text-tone-neutral">ไม่ร่วมงาน ${no} ที่เชิญ</span></div>
        <div class="seating-monitor-grid">${filtered.map(t => `<section class="seating-monitor-card"><header><h3>${esc(t.name)}</h3><p>แสดง ${t.visible.length}/${t.members.length} รายชื่อ${t.capacity ? ` · จัดที่นั่งรวม ${t.used}/${t.capacity}` : ''}</p></header><div class="seating-monitor-scroll"><table><thead><tr><th scope="col">ชื่อ / จำนวน</th><th scope="col">ตอบรับ</th>${can('guests') ? '<th scope="col">จัดการ</th>' : ''}</tr></thead><tbody>${[...t.visible].sort((a, b) => ({ pending: 0, yes: 1, no: 2 })[a.rsvp] - ({ pending: 0, yes: 1, no: 2 })[b.rsvp] || collator.compare(a.name, b.name)).map(g => `<tr data-seating-status-guest="${esc(g.id)}"><th scope="row">${esc(g.name)}<small>${g.rsvp === 'yes' ? `มา ${g.attending} คน` : `เชิญ ${g.seats} ที่นั่ง`}</small></th><td>${statusBadge('guest', g.rsvp, statusLabels[g.rsvp])}</td>${can('guests') ? `<td>${button('edit', 'แก้ตอบรับ', g.id, 'data-kind="guests"')}</td>` : ''}</tr>`).join('')}</tbody></table></div></section>`).join('') || '<p class="empty">ไม่พบรายชื่อตามตัวกรอง ลองเลือกทุกสถานะหรือค้นชื่ออื่น</p>'}</div>`;
    },
  };
}
