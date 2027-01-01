import { statusBadge } from './semantic-ui.js';
import { plannedSeats } from './guest-utils.js';

const sides = { bride: 'ฝ่ายเจ้าสาว', groom: 'ฝ่ายเจ้าบ่าว', both: 'ทั้งสองฝ่าย' };
const statuses = { yes: 'ยืนยันแล้ว', pending: 'รอตอบรับ', no: 'ไม่ร่วมงาน' };
const collator = new Intl.Collator('th', { numeric: true, sensitivity: 'base' });
const normalize = value => String(value || '').normalize('NFKC').trim().toLocaleLowerCase('th');
const arrived = guest => guest.checkedCount ?? (guest.checkedInAt ? guest.attending : 0);
const defaults = () => ({ search: '', side: 'all', rsvp: 'all', table: 'all', checkin: 'all', group: 'table', sort: 'name', direction: 'asc' });
const tableKey = guest => guest.tableId || 'unassigned';

export function selectGuests(guests, tables, filters = {}) {
  const f = { ...defaults(), ...filters }, names = new Map(tables.map(t => [t.id, t.name]));
  const search = normalize(f.search);
  const value = (g, key) => ({ name: g.name, side: sides[g.side], rsvp: statuses[g.rsvp], table: names.get(g.tableId) || 'ยังไม่จัดโต๊ะ', seats: g.seats, attending: g.attending, planned: plannedSeats(g), checked: arrived(g) })[key];
  return guests.filter(g =>
    (f.side === 'all' || g.side === f.side) &&
    (f.rsvp === 'all' || g.rsvp === f.rsvp) &&
    (f.table === 'all' || tableKey(g) === f.table) &&
    (f.checkin === 'all' || (f.checkin === 'arrived' ? arrived(g) > 0 : arrived(g) === 0)) &&
    (!search || normalize([g.name, g.phone, g.email, g.notes, names.get(g.tableId)].join(' ')).includes(search)))
    .sort((a, b) => {
      const av = value(a, f.sort), bv = value(b, f.sort);
      const comparison = typeof av === 'number' && typeof bv === 'number' ? av - bv : collator.compare(String(av ?? ''), String(bv ?? ''));
      return (f.direction === 'desc' ? -comparison : comparison) || collator.compare(a.name, b.name);
    });
}

export function summarizeGuests(guests, tables, group = 'table') {
  const tableMap = new Map(tables.map(t => [t.id, t]));
  const groups = new Map();
  for (const g of guests) {
    const key = group === 'table' ? tableKey(g) : g[group];
    if (!groups.has(key)) groups.set(key, { key, label: group === 'table' ? tableMap.get(key)?.name || 'ยังไม่จัดโต๊ะ' : (group === 'side' ? sides : statuses)[key] || key, records: 0, invited: 0, confirmed: 0, draft: 0, declined: 0, checked: 0 });
    const row = groups.get(key);
    row.records++; row.invited += g.seats;
    row.confirmed += g.rsvp === 'yes' ? g.attending : 0;
    row.draft += g.rsvp === 'pending' ? g.seats : 0;
    row.declined += g.rsvp === 'no' ? g.seats : 0;
    row.checked += arrived(g);
  }
  return [...groups.values()].map(row => ({ ...row, capacity: group === 'table' ? tableMap.get(row.key)?.capacity : undefined }));
}

export function createGuestSummary({ esc, render }) {
  let filters = defaults(), groupSort = 'label', groupDirection = 'asc';
  const option = (value, label, current) => `<option value="${esc(value)}" ${value === current ? 'selected' : ''}>${esc(label)}</option>`;
  const button = (action, label, id = '', extra = '') => `<button type="button" class="btn" data-action="x-${action}" data-id="${esc(id)}" ${extra}>${label}</button>`;
  const select = (key, label, options) => `<label>${label}<select name="${key}">${options.map(([v, l]) => option(v, l, filters[key])).join('')}</select></label>`;
  const sortHead = (key, label, grouped = false) => {
    const active = (grouped ? groupSort : filters.sort) === key;
    const direction = grouped ? groupDirection : filters.direction;
    return `<th scope="col" aria-sort="${active ? direction === 'asc' ? 'ascending' : 'descending' : 'none'}">${button(grouped ? 'summary-group-sort' : 'summary-sort', `${label}${active ? direction === 'asc' ? ' ↑' : ' ↓' : ' ↕'}`, key)}</th>`;
  };
  return {
    reset() { filters = defaults(); groupSort = 'label'; groupDirection = 'asc'; },
    apply(values) { filters = { ...defaults(), ...values }; render(); },
    click(action, id) {
      if (action === 'summary-clear') { filters = defaults(); groupSort = 'label'; groupDirection = 'asc'; }
      else if (action === 'summary-sort') { filters.direction = filters.sort === id && filters.direction === 'asc' ? 'desc' : 'asc'; filters.sort = id; }
      else if (action === 'summary-group-sort') { groupDirection = groupSort === id && groupDirection === 'asc' ? 'desc' : 'asc'; groupSort = id; }
      else if (action === 'summary-drill') filters[filters.group] = id;
      render();
    },
    page(data, canEdit, canCheckin = false) {
      const rows = selectGuests(data.guests, data.tables, filters);
      const tables = new Map(data.tables.map(t => [t.id, t]));
      const total = summarizeGuests(rows, [], 'side').reduce((a, r) => ({ records: a.records + r.records, invited: a.invited + r.invited, confirmed: a.confirmed + r.confirmed, draft: a.draft + r.draft, declined: a.declined + r.declined, checked: a.checked + r.checked }), { records: 0, invited: 0, confirmed: 0, draft: 0, declined: 0, checked: 0 });
      const used = new Map();
      for (const g of data.guests) used.set(g.tableId, (used.get(g.tableId) || 0) + plannedSeats(g));
      const groups = summarizeGuests(rows, data.tables, filters.group).sort((a, b) => {
        const value = typeof a[groupSort] === 'number' ? a[groupSort] - b[groupSort] : collator.compare(String(a[groupSort]), String(b[groupSort]));
        return (groupDirection === 'desc' ? -value : value) || collator.compare(a.label, b.label);
      });
      const summaryHead = [['label', 'กลุ่ม'], ['records', 'รายชื่อ'], ['invited', 'ที่เชิญ'], ['confirmed', 'ยืนยัน (คน)'], ['draft', 'ร่าง (ที่นั่ง)'], ['declined', 'ไม่มา (ที่เชิญ)'], ['checked', 'เช็กอิน (คน)']];
      const detailHead = [['name', 'ชื่อแขก / ครอบครัว'], ['side', 'ฝ่าย'], ['table', 'โต๊ะ'], ['rsvp', 'ตอบรับ'], ['seats', 'ที่เชิญ'], ['attending', 'ยืนยัน (คน)'], ['checked', 'เช็กอิน (คน)']];
      const status = g => `<span class="guest-status-wrap">${statusBadge('guest', g.rsvp, statuses[g.rsvp])}</span>`;
      const actions = g => canEdit ? `${button('assign-table', g.tableId ? 'ย้ายโต๊ะ' : 'เลือกโต๊ะ', g.id)}${button('edit', 'แก้ไข', g.id, 'data-kind="guests"')}<details class="guest-row-actions"><summary>เพิ่มเติม</summary><div>${button('guest-link', 'ลิงก์ตอบรับ / QR', g.id)}${button('guest-card', 'การ์ดตอบรับ', g.id)}${canCheckin && g.rsvp === 'yes' ? button('checkin', g.checkedInAt ? 'ยกเลิกเช็กอิน' : 'เช็กอิน', g.id) : ''}${button('delete', 'ลบ', g.id, 'data-kind="guests"')}</div></details>` : 'อ่านอย่างเดียว';
      const activeExtraFilters = ['side', 'rsvp', 'table', 'checkin'].filter(k => filters[k] !== 'all').length + (filters.group !== 'table' ? 1 : 0);
      return `<div class="guest-summary-stats"><div><strong>${total.invited}</strong><span>ที่เชิญ</span></div><div><strong>${total.confirmed}</strong><span>ยืนยันแล้ว (คน)</span></div><div><strong>${total.draft}</strong><span>ร่างรอตอบ (ที่นั่ง)</span></div><div><strong>${total.checked}</strong><span>เช็กอินแล้ว (คน)</span></div></div>
      <form id="x-summary-filter" class="guest-summary-filters"><div class="guest-filter-primary"><label class="guest-summary-search">ค้นหา<input name="search" value="${esc(filters.search)}" placeholder="ชื่อ เบอร์โทร อีเมล หรือหมายเหตุ"></label><div class="button-row"><button type="submit" class="btn primary">ใช้ตัวกรอง</button>${button('summary-clear', 'ล้างตัวกรอง')}</div></div><details class="guest-filter-more"${activeExtraFilters ? ' open' : ''}><summary>ตัวกรองเพิ่มเติม (ฝ่าย, สถานะ, โต๊ะ, เช็กอิน)${activeExtraFilters ? ` <span class="filter-count-badge">${activeExtraFilters}</span>` : ''}</summary><div class="guest-filter-grid">${select('side', 'ฝ่าย', [['all', 'ทุกฝ่าย'], ...Object.entries(sides)])}${select('rsvp', 'ตอบรับ', [['all', 'ทุกสถานะ'], ...Object.entries(statuses)])}${select('table', 'โต๊ะ', [['all', 'ทุกโต๊ะ'], ['unassigned', 'ยังไม่จัดโต๊ะ'], ...[...data.tables].sort((a, b) => collator.compare(a.name, b.name)).map(t => [t.id, t.name])])}${select('checkin', 'เช็กอิน', [['all', 'ทั้งหมด'], ['arrived', 'มาถึงแล้วอย่างน้อย 1 คน'], ['waiting', 'ยังไม่เช็กอิน']])}${select('group', 'สรุปแยกตาม', [['table', 'โต๊ะ'], ['side', 'ฝ่าย'], ['rsvp', 'สถานะตอบรับ']])}</div></details><input type="hidden" name="sort" value="${esc(filters.sort)}"><input type="hidden" name="direction" value="${esc(filters.direction)}"></form>
      <p class="guest-result-count" role="status">แสดง ${rows.length} จาก ${data.guests.length} รายชื่อ · ยอดสรุปด้านบนนับตามตัวกรอง</p>
      <h3>ตารางสรุปตามกลุ่ม</h3><p class="hint">กดหัวคอลัมน์เพื่อเรียงขึ้นหรือลง หรือกดชื่อกลุ่มเพื่อกรองรายชื่อ ${filters.group === 'table' ? 'ที่ว่างคำนวณจากแขกทั้งหมดของโต๊ะ รวมแขกที่ถูกซ่อนด้วยตัวกรอง' : ''}</p>
      <div class="table-scroll guest-summary-scroll" role="region" aria-label="ตารางสรุปแขกตามกลุ่ม" tabindex="0"><table class="schedule-table guest-summary-table"><caption class="sr-only">สรุปแขกตามตัวกรอง</caption><thead><tr>${summaryHead.map(([k, l]) => sortHead(k, l, true)).join('')}${filters.group === 'table' ? '<th scope="col">ว่าง / ความจุ</th>' : ''}</tr></thead><tbody>${groups.map(g => `<tr><th scope="row">${button('summary-drill', esc(g.label), g.key)}</th>${['records', 'invited', 'confirmed', 'draft', 'declined', 'checked'].map(k => `<td>${g[k]}</td>`).join('')}${filters.group === 'table' ? `<td>${g.capacity === undefined ? '—' : `${g.capacity - (used.get(g.key) || 0)} / ${g.capacity}`}</td>` : ''}</tr>`).join('') || `<tr><td colspan="${filters.group === 'table' ? 8 : 7}">ไม่พบแขกตามตัวกรอง</td></tr>`}</tbody><tfoot><tr><th scope="row">รวมตามตัวกรอง</th>${['records', 'invited', 'confirmed', 'draft', 'declined', 'checked'].map(k => `<td>${total[k]}</td>`).join('')}${filters.group === 'table' ? '<td>—</td>' : ''}</tr></tfoot></table></div>
      <div class="guest-detail-heading"><h3>รายละเอียดรายชื่อแขก</h3>${canEdit ? button('new', 'เพิ่มแขก', 'guests') : ''}</div><div class="table-scroll guest-summary-scroll" role="region" aria-label="ตารางรายชื่อแขก" tabindex="0"><table class="schedule-table guest-detail-table"><caption class="sr-only">รายชื่อแขกตามตัวกรอง กดหัวคอลัมน์เพื่อเรียงข้อมูล</caption><thead><tr>${detailHead.map(([k, l]) => sortHead(k, l)).join('')}<th scope="col">ติดต่อ / หมายเหตุ</th><th scope="col">จัดการ</th></tr></thead><tbody>${rows.map(g => `<tr class="guest-row-${g.rsvp}" data-summary-guest="${esc(g.id)}"><th scope="row">${esc(g.name)}</th><td>${esc(sides[g.side])}</td><td>${esc(tables.get(g.tableId)?.name || 'ยังไม่จัดโต๊ะ')}</td><td>${status(g)}</td><td>${g.seats}</td><td>${g.rsvp === 'yes' ? g.attending : 0}</td><td>${arrived(g)}</td><td><details><summary>ดูรายละเอียด</summary><p>${esc([g.phone, g.email].filter(Boolean).join(' · ') || 'ยังไม่มีข้อมูลติดต่อ')}</p><p class="prewrap">${esc(g.notes || '')}</p><p>${esc([g.meal, g.dietary].filter(Boolean).join(' · '))}</p></details></td><td>${actions(g)}</td></tr>`).join('') || '<tr><td colspan="9">ไม่พบแขกตามตัวกรอง ลองล้างตัวกรองหรือเพิ่มรายชื่อแขก</td></tr>'}</tbody></table></div>`;
    },
  };
}
