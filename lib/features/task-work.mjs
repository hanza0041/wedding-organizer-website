import { randomUUID } from 'node:crypto';
import { fail, text, integer, datetime } from '../core/records.mjs';
import { createDbHelpers } from '../core/db.mjs';

export function createTaskWork(db, records) {
  const { history, atomic } = records;
  db.exec(`CREATE TABLE IF NOT EXISTS work_people(id TEXT PRIMARY KEY,room TEXT NOT NULL,name TEXT NOT NULL,contact TEXT NOT NULL,role TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS task_shifts(id TEXT PRIMARY KEY,room TEXT NOT NULL,actor TEXT NOT NULL,data TEXT NOT NULL,expires TEXT NOT NULL,applied INTEGER NOT NULL DEFAULT 0);`);
  const { get, all, run } = createDbHelpers(db);
  const live = 'NOT EXISTS(SELECT 1 FROM record_trash x WHERE x.entity=tasks.id AND x.room=tasks.room)';
  const raw = room => all(`SELECT tasks.id,tasks.data,COALESCE(v.version,1) AS version FROM tasks LEFT JOIN task_versions v ON v.task=tasks.id WHERE tasks.room=? AND ${live} ORDER BY tasks.rowid`, room).map(t => ({ id: t.id, data: JSON.parse(t.data), version: t.version }));
  const find = (room, id) => {
    const row = get(`SELECT tasks.id,tasks.data,COALESCE(v.version,1) AS version FROM tasks LEFT JOIN task_versions v ON v.task=tasks.id WHERE tasks.room=? AND tasks.id=? AND ${live}`, room, id);
    return row ? { id: row.id, data: JSON.parse(row.data), version: row.version } : fail(404, 'ไม่พบงานนี้');
  };
  const people = room => all('SELECT id,name,contact,role,version FROM work_people WHERE room=? ORDER BY name,id', room);
  function decorate(room, tasks) {
    const teamMap = new Map(people(room).map(p => [p.id, p.name]));
    const taskMap = new Map(tasks.map(t => [t.id, t]));
    const needsVersions = tasks.some(t => !Number.isInteger(t.version));
    const versionMap = needsVersions ? new Map(all('SELECT v.task,v.version FROM task_versions v JOIN tasks t ON t.id=v.task WHERE t.room=?', room).map(v => [v.task, v.version])) : null;
    return tasks.map(t => ({
      ...t,
      version: Number.isInteger(t.version) ? t.version : (versionMap?.get(t.id) || 1),
      dependsOn: t.dependsOn || [],
      assigneeId: t.assigneeId || '',
      assigneeName: teamMap.get(t.assigneeId) || '',
      blockedBy: (t.dependsOn || [])
        .filter(id => !taskMap.get(id)?.done)
        .map(id => ({ id, title: taskMap.get(id)?.title || 'งานที่ยังไม่พร้อม' })),
    }));
  }
  function validate(room, id, data) {
    const deps = data.dependsOn ?? [];
    if (!Array.isArray(deps) || deps.length > 100 || deps.some(d => typeof d !== 'string') || new Set(deps).size !== deps.length || deps.includes(id)) fail(400, 'เลือกงานที่ต้องเสร็จก่อนไม่เกิน 100 งาน และไม่เลือกงานตัวเองหรือซ้ำ');
    const tasks = raw(room), map = new Map(tasks.map(t => [t.id, t.data])); map.set(id, data);
    for (const dep of deps) if (!map.has(dep)) fail(400, 'ไม่พบงานที่ต้องเสร็จก่อนในแผนนี้');
    const visited = new Set(), active = new Set();
    function visit(key) { if (active.has(key)) fail(400, 'งานรอกันเป็นวงวน กรุณาแก้เงื่อนไขก่อนบันทึก'); if (visited.has(key)) return; active.add(key); for (const d of map.get(key)?.dependsOn || []) visit(d); active.delete(key); visited.add(key); }
    visit(id);
    if (data.assigneeId && !people(room).some(p => p.id === data.assigneeId)) fail(400, 'ไม่พบผู้รับงานในทีมนี้');
    if (data.done && deps.some(d => !map.get(d)?.done)) fail(409, 'ยังมีงานที่ต้องเสร็จก่อน กรุณาทำงานที่รอให้ครบ');
    if (!data.done && tasks.some(t => t.id !== id && t.data.done && t.data.dependsOn?.includes(id))) fail(409, 'มีงานที่พึ่งพางานนี้เสร็จแล้ว กรุณาเปิดงานปลายทางกลับก่อน');
    return data;
  }
  function write(room, id, data, actor, version) {
    return atomic(() => {
      const old = get(`SELECT data FROM tasks WHERE room=? AND id=? AND ${live}`, room, id), previous = old ? find(room, id) : null;
      if (version !== undefined && previous && version !== previous.version) fail(409, 'งานถูกแก้จากอีกเครื่องแล้ว เปิดใหม่เพื่อดูข้อมูลล่าสุด');
      validate(room, id, data);
      if (old) run('UPDATE tasks SET data=? WHERE room=? AND id=?', JSON.stringify(data), room, id); else run('INSERT INTO tasks VALUES(?,?,?)', id, room, JSON.stringify(data));
      const nextVersion = previous ? previous.version + 1 : 1;
      run('INSERT INTO task_versions VALUES(?,?) ON CONFLICT(task) DO UPDATE SET version=excluded.version', id, nextVersion);
      const after = { data, version: nextVersion };
      history.record(room, 'task', id, old ? 'updated' : 'created', previous ? { data: previous.data, version: previous.version } : null, after, actor);
      return after;
    });
  }
  function remove(room, id, actor) {
    return atomic(() => { const old = find(room, id); if (raw(room).some(t => t.data.dependsOn?.includes(id))) fail(409, 'มีงานอื่นรอใช้งานนี้อยู่ กรุณาแก้เงื่อนไขก่อนลบ'); history.archive(room, 'task', id, { data: old.data, version: old.version }, actor); });
  }
  function restore(room, id, actor) {
    return atomic(() => {
      const mark = get("SELECT * FROM record_trash WHERE room=? AND entity=? AND kind='task'", room, id); if (!mark) fail(404, 'ไม่พบงานในถังขยะ');
      const old = get('SELECT data FROM tasks WHERE room=? AND id=?', room, id); if (!old) fail(409, 'ไม่พบงานต้นฉบับ');
      const data = JSON.parse(old.data); validate(room, id, data);
      run('DELETE FROM record_trash WHERE room=? AND entity=?', room, id); const version = (get('SELECT version FROM task_versions WHERE task=?', id)?.version || 1) + 1;
      run('INSERT INTO task_versions VALUES(?,?) ON CONFLICT(task) DO UPDATE SET version=excluded.version', id, version);
      history.record(room, 'task', id, 'restored', null, { data, version }, actor); return { id };
    });
  }
  function undo(room, entry, actor) {
    return atomic(() => {
      const current = find(room, entry.entity);
      if (entry.operation !== 'updated' || !entry.before || JSON.stringify({ data: current.data, version: current.version }) !== JSON.stringify(entry.after)) fail(409, 'งานเปลี่ยนจากประวัตินี้แล้ว กรุณาตรวจรุ่นล่าสุด');
      return write(room, current.id, entry.before.data, actor, current.version);
    });
  }
  function savePerson(room, b, id, actor) {
    return atomic(() => {
      const previous = id ? get('SELECT * FROM work_people WHERE id=? AND room=?', id, room) : null;
      if (id && !previous) fail(404, 'ไม่พบสมาชิกทีม');
      if (previous && b.version !== previous.version) fail(409, 'ข้อมูลทีมเปลี่ยนแล้ว เปิดใหม่ก่อนแก้');
      const name = text(b.name, 'ชื่อผู้รับงาน', 120, false), contact = text(b.contact ?? '', 'ช่องทางติดต่อ', 500), role = text(b.role ?? '', 'หน้าที่', 100);
      if (id) run('UPDATE work_people SET name=?,contact=?,role=?,version=version+1 WHERE id=? AND room=?', name, contact, role, id, room);
      else { id = randomUUID(); run('INSERT INTO work_people VALUES(?,?,?,?,?,1)', id, room, name, contact, role); }
      const result = people(room).find(p => p.id === id); history.record(room, 'team', id, previous ? 'updated' : 'created', previous, result, actor); return result;
    });
  }
  function removePerson(room, id, actor) {
    const old = people(room).find(p => p.id === id); if (!old) fail(404, 'ไม่พบสมาชิกทีม');
    if (all('SELECT data FROM tasks WHERE room=?', room).some(t => JSON.parse(t.data).assigneeId === id)) fail(409, 'สมาชิกนี้ยังมีงานที่มอบหมาย รวมถึงในถังขยะ กรุณาเปลี่ยนผู้รับงานก่อน');
    atomic(() => { run('DELETE FROM work_people WHERE id=? AND room=?', id, room); history.record(room, 'team', id, 'deleted', old, null, actor); });
  }
  function dependentTasks(room, id) {
    const tasks = raw(room); find(room, id);
    const selected = new Set([id]); let changed = true;
    while (changed) { changed = false; for (const t of tasks) if (t.data.dependsOn?.some(d => selected.has(d)) && !selected.has(t.id)) { selected.add(t.id); changed = true; } }
    return tasks.filter(t => selected.has(t.id) && !t.data.done);
  }
  function shiftPreview(s, b) {
    const id = text(b.id, 'งานที่เลื่อน', 100, false), days = integer(b.days, -365, 365, 'จำนวนวันที่เลื่อน');
    const moved = v => datetime(new Date(+new Date(`${v}+07:00`) + days * 86400000 + 7 * 3600000).toISOString().slice(0, 16));
    const items = dependentTasks(s.room, id).map(t => ({ id: t.id, title: t.data.title, version: t.version, before: t.data, after: { ...t.data, due: moved(t.data.due), ...(t.data.end ? { end: moved(t.data.end) } : {}) } }));
    if (!items.length) fail(400, 'ไม่มีงานที่ยังไม่เสร็จให้เลื่อน');
    run('DELETE FROM task_shifts WHERE expires<?', new Date().toISOString());
    const previewId = randomUUID(); run('INSERT INTO task_shifts VALUES(?,?,?,?,?,0)', previewId, s.room, s.account || s.token, JSON.stringify({ root: id, items }), new Date(Date.now() + 1800000).toISOString());
    return { id: previewId, days, items: items.map(t => ({ id: t.id, title: t.title, from: t.before.due, to: t.after.due })) };
  }
  function shiftApply(s, b) {
    return atomic(() => {
      const proposal = get('SELECT * FROM task_shifts WHERE id=? AND room=? AND actor=? AND expires>?', text(b.id, 'รหัสตัวอย่าง', 100, false), s.room, s.account || s.token, new Date().toISOString());
      if (!proposal) fail(404, 'ตัวอย่างหมดอายุ กรุณาแสดงตัวอย่างใหม่'); if (proposal.applied) return { repeated: true };
      const saved = JSON.parse(proposal.data);
      if (Array.isArray(saved)) fail(409, 'กรุณาแสดงตัวอย่างใหม่ก่อนเลื่อนงาน');
      const { items } = saved;
      const currentIds = dependentTasks(s.room, saved.root).map(t => t.id).sort();
      if (JSON.stringify(currentIds) !== JSON.stringify(items.map(t => t.id).sort())) fail(409, 'เงื่อนไขงานเปลี่ยนหลังแสดงตัวอย่าง กรุณาตรวจแผนใหม่ก่อนเลื่อน');
      for (const t of items) { const current = find(s.room, t.id); if (current.version !== t.version || JSON.stringify(current.data) !== JSON.stringify(t.before)) fail(409, 'มีงานเปลี่ยนหลังแสดงตัวอย่าง กรุณาตรวจแผนใหม่ก่อนเลื่อน'); }
      for (const t of items) write(s.room, t.id, t.after, s, t.version);
      run('UPDATE task_shifts SET applied=1 WHERE id=?', proposal.id); return { repeated: false, count: items.length };
    });
  }
  return { raw, find, decorate, people, write, remove, restore, undo, savePerson, removePerson, shiftPreview, shiftApply };
}
