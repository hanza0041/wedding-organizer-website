import { taskPlace, placeLabel, mapUrls } from './locations.js';
const stamp = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
const owner = (room, task) => task.assigneeName || (task.owner === 'both' ? 'ทั้งสองคน' : room[task.owner]);
const description = (room, task) => {
  const link = mapUrls(taskPlace(task)).search;
  return `ผู้รับผิดชอบ: ${owner(room, task)}\n${task.notes || ''}${link ? `\nGoogle Maps: ${link}` : ''}`;
};
export function tasksOverlap(a, b) {
  const samePerson = a.assigneeId || b.assigneeId ? Boolean(a.assigneeId && a.assigneeId === b.assigneeId) : a.owner === b.owner || a.owner === 'both' || b.owner === 'both';
  if (a.done || b.done || !samePerson) return false;
  const startA = +new Date(`${a.due}+07:00`), startB = +new Date(`${b.due}+07:00`);
  const endA = a.end ? +new Date(`${a.end}+07:00`) : startA + 3600000, endB = b.end ? +new Date(`${b.end}+07:00`) : startB + 3600000;
  return startA < endB && startB < endA;
}
export function googleCalendarUrl(task, room) {
  const start = new Date(`${task.due}+07:00`);
  const params = new URLSearchParams({ action: 'TEMPLATE', text: task.title, dates: `${stamp(start)}/${stamp(task.end ? new Date(`${task.end}+07:00`) : new Date(+start + 3600000))}`, details: description(room, task), ctz: 'Asia/Bangkok' });
  const location = placeLabel(taskPlace(task)) || mapUrls(taskPlace(task)).search;
  if (location) params.set('location', location);
  return `https://calendar.google.com/calendar/render?${params}`;
}
export function calendarFile(tasks, room, now = new Date()) {
  const escape = value => String(value).replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
  const events = tasks.filter(t => !t.done).map(t => {
    const start = new Date(`${t.due}+07:00`);
    return ['BEGIN:VEVENT', `UID:${t.id}@everafter.local`, `DTSTAMP:${stamp(now)}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(t.end ? new Date(`${t.end}+07:00`) : new Date(+start + 3600000))}`,
      `SUMMARY:${escape(t.title)}`, `DESCRIPTION:${escape(description(room, t))}`,
      ...(placeLabel(taskPlace(t)) || mapUrls(taskPlace(t)).search ? [`LOCATION:${escape(placeLabel(taskPlace(t)) || mapUrls(taskPlace(t)).search)}`] : []), 'STATUS:CONFIRMED',
      ...(Number.isInteger(t.reminderMinutes) ? ['BEGIN:VALARM', 'ACTION:DISPLAY', `TRIGGER:-PT${t.reminderMinutes}M`, `DESCRIPTION:${escape(t.title)}`, 'END:VALARM'] : []), 'END:VEVENT'].join('\r\n');
  });
  const text = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Ever After//Wedding Planner//TH', 'CALSCALE:GREGORIAN', 'X-WR-TIMEZONE:Asia/Bangkok', ...events, 'END:VCALENDAR', ''].join('\r\n');
  // Fold UTF-8 content without splitting a Thai code point (RFC 5545).
  return text.split('\r\n').map(line => {
    const lines = []; let part = '', bytes = 0;
    for (const char of line) {
      const length = new TextEncoder().encode(char).length;
      if (bytes + length > 74) { lines.push(part); part = ' '; bytes = 1; }
      part += char; bytes += length;
    }
    lines.push(part); return lines.join('\r\n');
  }).join('\r\n');
}
