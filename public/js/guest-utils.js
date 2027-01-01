// Pending invitations reserve their invited seats; declined invitations reserve none.
export const plannedSeats = guest => guest.rsvp === 'yes' ? guest.attending : guest.rsvp === 'pending' ? guest.seats : 0;

export function mealCountsText(items = []) { return items.map(m => `${m.name}=${m.count}`).join('\n'); }
export function parseMealCounts(value) {
  const rows = value.trim() ? value.trim().split(/\r?\n|;/) : [];
  if (rows.length > 20) throw new Error('ระบุอาหารไม่เกิน 20 เมนู');
  return rows.map(line => {
    const m = line.trim().match(/^(.+)=\s*(\d+)$/);
    if (!m || !m[1].trim() || m[1].trim().length > 100 || Number(m[2]) < 1 || Number(m[2]) > 20) throw new Error('จำนวนต่อเมนูใช้รูปแบบ เมนู=จำนวน เช่น ปลา=2 หนึ่งเมนูต่อบรรทัด');
    return { name: m[1].trim(), count: Number(m[2]) };
  });
}
export function guestTokenFromCode(value) {
  if (typeof value !== 'string' || value.length > 10000) return null;
  if (/^[A-Za-z0-9_-]{32}$/.test(value.trim())) return value.trim();
  try {
    const url = new URL(value.trim()); if (!['http:', 'https:'].includes(url.protocol)) return null;
    const guest = new URLSearchParams(url.hash.slice(1)).get('guest');
    if (guest && /^[A-Za-z0-9_-]{32}$/.test(guest)) return guest;
    const rsvp = url.searchParams.get('rsvp');
    if (rsvp) { const inner = new URL(rsvp); if (!['http:', 'https:'].includes(inner.protocol)) return null; const token = new URLSearchParams(inner.hash.slice(1)).get('guest'); return token && /^[A-Za-z0-9_-]{32}$/.test(token) ? token : null; }
  } catch {}
  return null;
}
