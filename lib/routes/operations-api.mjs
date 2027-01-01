import { fail } from '../core/records.mjs';
import { createGuestOps } from '../features/guest-ops.mjs';
import { createVendorPortals } from '../features/vendor-portals.mjs';
import { daypackHtml } from '../features/daypack.mjs';
import { tasksOverlap } from '../../public/js/calendar.js';
export function createOperationsApi({ db, records, access, taskWork, media, backups, state, guestOps: sharedGuestOps, portalOptions = {} }) {
  const guestOps = sharedGuestOps || createGuestOps(db, records), portals = createVendorPortals(db, records, taskWork, media, portalOptions);
  const owner = s => access.requireAccess(s, 'private');
  function daypack(s) {
    const r = state(s).room;
    const room = { bride: r.bride, groom: r.groom, weddingDate: r.weddingDate, venue: r.venue, venueAddress: r.venueAddress || '' };
    const original = s.access === 'owner' ? records.list(s.room, 'guests') : [];
    return daypackHtml({ room, access: s.access, contacts: s.access === 'owner', ...(s.access === 'owner' ? { guests: guestOps.reception(s.room).guests.map(g => ({ ...g, phone: original.find(x => x.id === g.id)?.phone || '', dietary: original.find(x => x.id === g.id)?.dietary || '' })), meals: guestOps.catering(s.room) } : {}), timeline: records.list(s.room, 'timeline'), vendors: records.list(s.room, 'vendors').map(v => ({ name: v.name, category: v.category, contact: v.contact, status: v.status })), people: taskWork.people(s.room), tasks: state(s).tasks.filter(t => !t.done) });
  }
  function readiness(s) {
    const reception = guestOps.reception(s.room);
    if (s.access === 'checkin') return { scope: 'checkin', arrived: reception.arrived, remaining: reception.remaining };
    const data = records.state(s.room), tasks = state(s).tasks.filter(t => !t.done), catering = guestOps.catering(s.room);
    const conflicts = []; for (let i = 0; i < tasks.length; i++) for (let j = i + 1; j < tasks.length; j++) if (tasksOverlap(tasks[i], tasks[j])) conflicts.push({ first: tasks[i].id, second: tasks[j].id, titles: [tasks[i].title, tasks[j].title] });
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' }), end = new Date(Date.now() + 7 * 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
    const result = { scope: s.access, generatedAt: new Date().toISOString(), pendingGuests: data.guests.filter(g => g.rsvp === 'pending').map(g => ({ id: g.id, name: g.name })), unseated: data.guests.filter(g => g.rsvp === 'yes' && !g.tableId).map(g => ({ id: g.id, name: g.name, attending: g.attending })), unallocatedMeals: catering.unallocated, blockedTasks: tasks.filter(t => t.blockedBy.length).map(t => ({ id: t.id, title: t.title, blockedBy: t.blockedBy })), conflicts, timelineNeedsContact: data.timeline.filter(t => t.status !== 'done' && (!t.responsible || !t.contact)).map(t => ({ id: t.id, title: t.title })), arrived: reception.arrived, remaining: reception.remaining, rsvpDeadline: data.settings.rsvpDeadline, rsvpClosed: Boolean(data.settings.rsvpDeadline && today > data.settings.rsvpDeadline) };
    if (s.access === 'owner') {
      const expenses = state(s).finance.expenses;
      result.paymentsDue = expenses.filter(e => e.amountCents > e.paidCents && e.due && e.due <= end).map(e => ({ id: e.id, title: e.title, due: e.due, remainingCents: e.amountCents - e.paidCents, overdue: e.due < today }));
      const shared = portals.list(s.room);
      result.unacknowledgedVendors = shared.filter(p => !p.acknowledged || p.expired || p.unavailable).map(p => ({ id: p.id, title: p.title, vendorName: p.vendorName, expired: p.expired, unavailable: p.unavailable }));
      const files = media.list(s.room);
      result.vendorsMissingDocuments = data.vendors.filter(v => v.status === 'booked' && !files.some(f => f.kind === 'document' && (f.vendor === v.id || shared.some(p => p.vendorId === v.id && p.fileIds.includes(f.id))))).map(v => ({ id: v.id, name: v.name }));
      const offsite = backups.offsite.status(); result.backup = { lastLocal: backups.list()[0]?.created || null, offsiteEnabled: offsite.enabled, lastOffsite: offsite.latest?.verified || null, needsAttention: Boolean(offsite.lastError || offsite.enabled && !offsite.configured) };
    }
    return result;
  }
  async function publicRoute(req, res, url, json, body) {
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[1] !== 'public' || parts[2] !== 'vendor') return false;
    const token = parts[3];
    if (req.method === 'GET' && parts.length === 4) return json(200, portals.publicView(token));
    if (req.method === 'POST' && parts.length === 5 && parts[4] === 'ack') return json(200, portals.acknowledge(token, (await body(req)).revision));
    if (req.method === 'GET' && parts.length === 6 && parts[4] === 'file') { const file = portals.file(token, parts[5]); res.writeHead(200, { 'Content-Type': file.mime, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`, 'Cache-Control': 'private, no-store' }); res.end(Buffer.from(file.bytes)); return true; }
    fail(404, 'ไม่พบคำสั่งผู้ให้บริการ');
  }
  async function route(req, res, url, s, json, body) {
    const path = url.pathname, parts = path.split('/').filter(Boolean);
    if (parts[1] !== 'operations') return false;
    if (path === '/api/operations/daypack' && req.method === 'GET') {
      access.requireAccess(s, 'daypack', false);
      const html = daypack(s); res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'", ...(url.searchParams.get('download') === '1' ? { 'Content-Disposition': 'attachment; filename="wedding-day-pack.html"' } : {}) }); res.end(html); return true;
    }
    if (path === '/api/operations/readiness' && req.method === 'GET') { owner(s); return json(200, readiness(s)); }
    if (parts[2] === 'people') {
      access.requireAccess(s, 'tasks', req.method !== 'GET');
      if (parts.length === 3 && req.method === 'GET') return json(200, { people: taskWork.people(s.room) });
      if (parts.length === 3 && req.method === 'POST') return json(201, taskWork.savePerson(s.room, await body(req), '', s));
      if (parts.length === 4 && req.method === 'PATCH') return json(200, taskWork.savePerson(s.room, await body(req), parts[3], s));
      if (parts.length === 4 && req.method === 'DELETE') { await body(req); taskWork.removePerson(s.room, parts[3], s); return json(200, { ok: true }); }
    }
    if (path === '/api/operations/tasks/shift-preview' && req.method === 'POST') { access.requireAccess(s, 'tasks'); return json(200, taskWork.shiftPreview(s, await body(req))); }
    if (path === '/api/operations/tasks/shift-apply' && req.method === 'POST') { access.requireAccess(s, 'tasks'); return json(200, taskWork.shiftApply(s, await body(req))); }
    owner(s);
    if (path === '/api/operations/history' && req.method === 'GET') return json(200, { items: records.history.list(s.room), trash: records.history.trash(s.room) });
    if (parts.length === 4 && parts[2] === 'restore' && req.method === 'POST') { await body(req); const mark = records.history.trash(s.room).find(t => t.entity === parts[3]); if (!mark) fail(404, 'ไม่พบข้อมูลในถังขยะ'); return json(200, mark.kind === 'task' ? taskWork.restore(s.room, parts[3], s) : records.restore(s.room, parts[3], s)); }
    if (parts.length === 4 && parts[2] === 'undo' && req.method === 'POST') { await body(req); const entry = records.history.entry(s.room, parts[3]); if (entry.kind === 'task') return json(200, taskWork.undo(s.room, entry, s)); if (!['guests', 'tables', 'vendors', 'timeline', 'gifts'].includes(entry.kind)) fail(400, 'รายการนี้ใช้ดูประวัติเท่านั้น'); return json(200, records.undo(s.room, entry, s)); }
    if (path === '/api/operations/portals' && req.method === 'GET') return json(200, { portals: portals.list(s.room), tasks: state(s).tasks, timeline: records.list(s.room, 'timeline'), vendors: records.list(s.room, 'vendors'), files: media.list(s.room) });
    if (path === '/api/operations/portals' && req.method === 'POST') return json(201, portals.save(s, await body(req)));
    if (parts.length === 4 && parts[2] === 'portals' && req.method === 'PATCH') return json(200, portals.save(s, await body(req), parts[3]));
    if (parts.length === 4 && parts[2] === 'portals' && req.method === 'DELETE') { await body(req); portals.revoke(s, parts[3]); return json(200, { ok: true }); }
    fail(404, 'ไม่พบคำสั่งจัดการงานนี้');
  }
  return { route, publicRoute, readiness, portals };
}
