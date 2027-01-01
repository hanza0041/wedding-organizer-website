const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const symbols = { success: '✓', warning: '◷', danger: '!', info: 'i', accent: '◆', neutral: '—' };
const tones = {
  guest: { yes: 'success', pending: 'warning', no: 'neutral' },
  task: { done: 'success', overdue: 'danger', blocked: 'warning', pending: 'info' },
  payment: { paid: 'success', unpaid: 'warning', deposit_paid: 'warning', partial: 'warning', overdue: 'danger' },
  service: { complete: 'success', pending: 'warning' },
  vendor: { booked: 'success', contacted: 'info', quoted: 'info', shortlist: 'neutral', declined: 'neutral' },
  timeline: { done: 'success', active: 'info', planned: 'warning' },
  import: { valid: 'success', duplicate: 'warning', invalid: 'danger' },
  followup: { sent: 'info', called: 'info', waiting: 'warning', unreachable: 'warning' },
  connection: { connected: 'success', checking: 'info', disconnected: 'warning', disabled: 'neutral', error: 'danger' },
  portal: { acknowledged: 'success', pending: 'warning', expired: 'warning', unavailable: 'danger' },
  backup: { verified: 'success', pending: 'warning', active: 'info', disabled: 'neutral', error: 'danger' },
  photo: { approved: 'success', pending: 'warning', rejected: 'neutral' },
  gift: { thanked: 'success', pending: 'warning' },
  history: { created: 'info', updated: 'info', deleted: 'neutral', restored: 'success', checkin: 'success', undo: 'info', acknowledged: 'success', revoked: 'neutral' },
  checkin: { complete: 'success', partial: 'info', waiting: 'warning', declined: 'neutral' },
  seating: { open: 'success', full: 'info' },
  role: { owner: 'accent', coordinator: 'info', guest_manager: 'accent', checkin: 'info' },
};
export const statusTone = (domain, value) => Object.hasOwn(tones, domain) && Object.hasOwn(tones[domain], value) ? tones[domain][value] : 'neutral';
export function statusBadge(domain, value, label) {
  const tone = statusTone(domain, value);
  return `<span class="status-badge tone-${tone}" data-status-domain="${escape(domain)}" data-status-value="${escape(value)}"><span class="status-symbol" aria-hidden="true">${symbols[tone]}</span><span>${escape(label)}</span></span>`;
}
export function highlightedText(tone, label) {
  const safeTone = Object.hasOwn(symbols, tone) ? tone : 'neutral';
  return `<strong class="text-tone-${safeTone}">${escape(label)}</strong>`;
}
export function taskStatus(task, today) {
  if (task.done) return 'done';
  if (task.due?.slice(0, 10) < today) return 'overdue';
  return task.blockedBy?.length ? 'blocked' : 'pending';
}
export function expenseStatus(expense, today) {
  if (expense.paymentStatus === 'paid') return 'paid';
  if (expense.due && expense.due < today && expense.amountCents > (expense.paidCents || 0)) return 'overdue';
  return expense.paymentStatus || 'unpaid';
}
export const checkinStatus = guest => guest.rsvp === 'no' ? 'declined' : guest.rsvp !== 'yes' || !(guest.checkedCount ?? (guest.checkedInAt ? guest.attending : 0)) ? 'waiting' : (guest.checkedCount ?? guest.attending) >= guest.attending ? 'complete' : 'partial';

export function statusLegend() {
  return `<div class="semantic-legend" aria-label="ความหมายของสีสถานะ">${statusBadge('task', 'done', 'ยืนยัน / เสร็จแล้ว')}${statusBadge('guest', 'pending', 'รอ / ต้องติดตาม')}${statusBadge('import', 'invalid', 'ผิดพลาด / เกินกำหนด')}${statusBadge('connection', 'checking', 'กำลังดำเนินการ')}${statusBadge('guest', 'no', 'ยกเลิก / ไม่ใช้งาน')}</div>`;
}
