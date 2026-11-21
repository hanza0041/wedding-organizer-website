import { plannedSeats } from './guest-utils.js';

const collator = new Intl.Collator('th', { numeric: true, sensitivity: 'base' });
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function tableChoices(tables, guests, guest) {
  const required = plannedSeats(guest);
  const valid = Number.isSafeInteger(required) && ['pending', 'yes', 'no'].includes(guest.rsvp) && Number.isSafeInteger(guest.seats) && guest.seats >= 1 && guest.seats <= 20 && (guest.rsvp === 'no' || required >= 1) && required <= guest.seats;
  const used = new Map();
  for (const g of guests) if (!guest.id || g.id !== guest.id) used.set(g.tableId, (used.get(g.tableId) || 0) + plannedSeats(g));
  return tables.map(table => {
    const occupied = used.get(table.id) || 0, free = Math.max(0, table.capacity - occupied), current = guest.tableId === table.id;
    const old = guests.find(g => g.id === guest.id && g.tableId === table.id);
    const vacant = Math.max(0, table.capacity - occupied - (old ? plannedSeats(old) : 0));
    const available = valid && (required > 0 || current) && required <= free;
    const reason = !valid ? 'ระบุจำนวนแขกก่อน' : !required && !current ? 'แขกไม่ร่วมงาน ไม่ต้องสำรองที่นั่ง' : free === 0 && required > 0 ? 'เต็มแล้ว' : required > free ? `ไม่พอ ขาด ${required - free} ที่นั่ง` : '';
    return { ...table, occupied, free, vacant, required, current, available, reason };
  }).sort((a, b) => Number(b.current) - Number(a.current) || Number(b.available) - Number(a.available) || collator.compare(a.name, b.name));
}

export function tableSelectOptions(choices, selected = '') {
  const render = choice => `<option value="${escape(choice.id)}" ${choice.id === selected ? 'selected' : ''} ${choice.available ? '' : 'disabled'}>${escape(choice.name)}${choice.current ? ` · โต๊ะเดิม · ว่างจริง ${choice.vacant}/${choice.capacity} · รองรับกลุ่มนี้ ${choice.free} ที่นั่ง` : ` · ว่าง ${choice.free}/${choice.capacity} ที่นั่ง`}${choice.reason ? ' · ' + escape(choice.reason) : ''}</option>`;
  return `<option value="" ${selected ? '' : 'selected'}>ยังไม่จัดโต๊ะ / นำออกจากโต๊ะ</option><optgroup label="โต๊ะที่มีที่นั่งพอ">${choices.filter(t => t.available).map(render).join('')}</optgroup><optgroup label="โต๊ะที่เลือกไม่ได้">${choices.filter(t => !t.available).map(render).join('')}</optgroup>`;
}

export function tableCards(choices, selected = '') {
  return `<label class="table-choice table-choice-unassigned"><input type="radio" name="tableId" value="" ${selected ? '' : 'checked'}><span><strong>ยังไม่จัดโต๊ะ</strong><small>เลือกภายหลัง หรือนำแขกออกจากโต๊ะเดิม</small></span></label>${choices.map((t, index) => `<label class="table-choice ${t.available ? '' : 'table-choice-disabled'} ${t.current ? 'table-choice-current' : ''}" data-table-choice-name="${escape(t.name)}"><input type="radio" name="tableId" value="${escape(t.id)}" id="table-choice-${index}" ${selected === t.id ? 'checked' : ''} ${t.available ? '' : 'disabled'}><span><strong>${escape(t.name)}</strong><small>${t.current ? `โต๊ะเดิม · ว่างจริง ${t.vacant}` : `ว่าง ${t.free}`} จาก ${t.capacity} ที่นั่ง</small><small class="${t.available ? 'text-tone-success' : 'text-tone-warning'}">${escape(t.reason || `รองรับกลุ่มนี้ ${t.required} ที่นั่ง${t.current ? ' · รวมที่นั่งเดิมของกลุ่มนี้' : ''}`)}</small></span></label>`).join('')}`;
}
