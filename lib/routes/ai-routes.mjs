import { randomUUID } from 'node:crypto';
import { fail } from '../shared/errors.mjs';
import { text, integer, datetime } from '../shared/validate.mjs';

const allowedProposalTopics = new Set(['vision', 'budget', 'venue', 'guests', 'ceremony', 'outfits', 'vendors', 'day']);
const allowedProposalOwners = new Set(['bride', 'groom', 'both']);

export function createAiRoutes({ get, run, records, taskWork, media, advisor, state, session, owner, history, saveAdvice }) {
  return async function aiRoute(req, url, s, json, body, parts) {
    const path = url.pathname;
    if (parts[1] !== 'ai') return false;
    if (['history', 'quotations'].includes(parts[2]) && parts.length !== 3) {
      fail(404, 'ไม่พบคำสั่ง AI นี้');
    }

    if (parts[2] === 'history' && req.method === 'GET') {
      owner(s);
      return json(200, { items: history(s.room) });
    }

    if (parts[2] === 'proposals' && req.method === 'POST') {
      if (!['/api/ai/proposals', '/api/ai/proposals/apply'].includes(path)) {
        fail(404, 'ไม่พบคำสั่งข้อเสนองานนี้');
      }
      owner(s);
      const data = await body(req);

      if (parts[3] === 'apply') {
        const record = get("SELECT * FROM ai_history WHERE id=? AND room=? AND kind='tasks'", text(data.id, 'รหัสข้อเสนอ', 100, false), s.room);
        if (!record) fail(404, 'ไม่พบข้อเสนองาน');
        if (record.applied) fail(409, 'เพิ่มข้อเสนอนี้แล้ว');
        const proposed = JSON.parse(record.proposal);
        if (!Array.isArray(data.selected) || !data.selected.length) fail(400, 'เลือกรายการก่อนเพิ่ม');
        const selected = [...new Set(data.selected)].map(i => {
          integer(i, 0, proposed.length - 1, 'ลำดับ');
          return proposed[i];
        });
        const items = [];
        records.atomic(() => {
          if (!run('UPDATE ai_history SET applied=1 WHERE id=? AND applied=0', record.id).changes) {
            fail(409, 'เพิ่มข้อเสนอนี้แล้ว');
          }
          let order = get("SELECT MAX(COALESCE(MAX(json_extract(data,'$.order')),0),COUNT(*)) AS n FROM tasks WHERE room=? AND NOT EXISTS(SELECT 1 FROM record_trash x WHERE x.entity=tasks.id AND x.room=tasks.room)", s.room).n;
          if (order + selected.length > 10000) fail(400, 'ลำดับงานเต็มถึง 10000 แล้ว กรุณาจัดลำดับใหม่ก่อนเพิ่มงาน');
          for (const t of selected) {
            const id = randomUUID();
            taskWork.write(s.room, id, { ...t, order: ++order, done: false, reminderMinutes: null, notes: '', location: '', locationAddress: '', mapUrl: '' }, s);
            items.push(id);
          }
        });
        return json(201, { ids: items });
      }

      const result = await advisor.advice(s.room, state(s), {
        ...data,
        question: `${text(data.question, 'คำถาม', 1200, false)}\nตอบเป็น JSON เท่านั้น รูปแบบ {"tasks":[{"title":"งาน","topic":"vision","owner":"both","due":"YYYY-MM-DDTHH:mm"}]} ไม่เกิน 10 งาน`,
        format: 'json',
      });
      owner(session(req));

      let parsed;
      try { parsed = JSON.parse(result.answer.replace(/^```(?:json)?\s*|\s*```$/g, '')); }
      catch { fail(502, 'โมเดลไม่ได้ส่งรายการงานรูปแบบ JSON ลองถามสั้นลง'); }
      if (!Array.isArray(parsed?.tasks) || !parsed.tasks.length || parsed.tasks.length > 10) {
        fail(502, 'รายการงานจากโมเดลไม่ถูกต้อง');
      }

      let proposal;
      try {
        proposal = parsed.tasks.map(t => {
          if (!t || typeof t !== 'object' || Array.isArray(t)) fail(400, 'รายการงานไม่ถูกต้อง');
          return {
            title: text(t.title, 'ชื่องาน', 200, false),
            topic: allowedProposalTopics.has(t.topic) ? t.topic : 'vision',
            owner: allowedProposalOwners.has(t.owner) ? t.owner : 'both',
            due: datetime(t.due),
          };
        });
      } catch {
        fail(502, 'โมเดลส่งชื่องานหรือวันเวลาไม่ถูกต้อง กรุณาลองขอข้อเสนอใหม่');
      }

      return json(201, { id: saveAdvice(s.room, data.question, result, 'tasks', proposal), tasks: proposal });
    }

    if (parts[2] === 'quotations' && req.method === 'POST') {
      owner(s);
      const data = await body(req, 60000);
      const ids = data.files ?? [];
      if (!Array.isArray(ids) || ids.length > 3 || ids.some(id => typeof id !== 'string')) {
        fail(400, 'เลือกเอกสารไม่เกิน 3 ไฟล์');
      }
      let content = text(data.text ?? '', 'ข้อความใบเสนอราคา', 14000);
      for (const id of ids) {
        content += `\nเอกสาร: ${media.read(s.room, id).name}\n${await media.extract(s.room, id)}`;
      }
      if (!content.trim()) fail(400, 'เลือกเอกสาร PDF/TXT หรือวางข้อความใบเสนอราคา');
      const result = await advisor.advice(s.room, state(s), {
        question: 'เปรียบเทียบใบเสนอราคา แยกราคา สิ่งที่รวม/ไม่รวม เงื่อนไขมัดจำ และคำถามที่ยังขาด อย่าสร้างตัวเลขที่ไม่มีในเอกสาร',
        model: data.model,
        includeContext: true,
        documentText: content.slice(0, 18000),
      });
      owner(session(req));
      return json(200, { ...result, id: saveAdvice(s.room, 'วิเคราะห์ใบเสนอราคา', result, 'quotation') });
    }

    return false;
  };
}
