import { checkinStatus } from '../../public/js/semantic-ui.js';
import { documentHtml, docTable as table } from './documents.mjs';

// The day pack shares the document theme with every other export so printed pages look identical.
export function daypackHtml(data) {
  const sections = data.guests ? [`<h2>รายชื่อแขกและโต๊ะ</h2>${table(['แขก', 'โต๊ะ', 'ตอบรับ', 'มาถึง', ...(data.contacts ? ['โทรศัพท์', 'ข้อจำกัดอาหารของกลุ่ม'] : [])], data.guests.map(g => [g.name, g.table || 'รอจัดโต๊ะ', {domain:'guest',status:g.rsvp,label:g.rsvp === 'yes' ? g.attending + ' คน' : g.rsvp === 'no' ? 'ไม่ร่วมงาน' : 'รอตอบ'}, {domain:'checkin',status:checkinStatus(g),label:`${g.checkedCount}/${g.attending}`}, ...(data.contacts ? [g.phone, g.dietary] : [])]))}`] : [];
  if (data.timeline) sections.unshift(`<h2>กำหนดการวันงาน</h2>${table(['กิจกรรม', 'เริ่ม', 'จบ', 'สถานที่', 'ผู้ดูแล', 'ติดต่อ', 'สถานะ'], data.timeline.map(t => [t.title, t.start.replace('T', ' '), t.end.replace('T', ' '), t.location, t.responsible, t.contact, {domain:'timeline',status:t.status,label:{ planned: 'ยังไม่เริ่ม', active: 'กำลังทำ', done: 'เสร็จแล้ว' }[t.status]}]))}`);
  if (data.vendors) sections.push(`<h2>ติดต่อสถานที่และทีมงาน</h2>${table(['ผู้ให้บริการ', 'ประเภท', 'ติดต่อ', 'สถานะ'], data.vendors.map(v => [v.name, v.category, v.contact, {domain:'vendor',status:v.status,label:{ shortlist: 'สนใจ', contacted: 'ติดต่อแล้ว', quoted: 'ได้ราคาแล้ว', booked: 'จองแล้ว', declined: 'ไม่เลือก' }[v.status]}]))}`);
  if (data.people) sections.push(`<h2>ผู้ช่วยงาน</h2>${table(['ชื่อ', 'หน้าที่', 'ติดต่อ'], data.people.map(p => [p.name, p.role, p.contact]))}`);
  if (data.tasks) sections.push(`<h2>งานที่ยังไม่เสร็จ</h2>${table(['งาน', 'วันเวลา', 'ผู้รับงาน', 'รอให้งานใดเสร็จก่อน'], data.tasks.map(t => [t.title, t.due.replace('T', ' '), t.assigneeName || data.room[t.owner] || 'ทั้งคู่', t.blockedBy.map(b => b.title).join(', ')]))}`);
  if (data.meals) sections.push(`<h2>สรุปอาหาร</h2><p>ยังไม่ระบุจำนวนเมนู ${data.meals.unallocated} คน</p>${table(['เมนู', 'จำนวน'], data.meals.meals.map(m => [m.name, m.count]))}`);
  return documentHtml({ title: 'ชุดเอกสารวันงาน', room: { ...data.room, venue: data.room.venue || '' }, access: data.access, notice: 'เอกสารนี้เปิดอ่านได้เมื่อไม่มีอินเทอร์เน็ต เก็บข้อมูลตามเวลาที่ดาวน์โหลด หากมีการแก้แผนให้ดาวน์โหลดรุ่นใหม่ก่อนส่งทีมงาน', sections, landscape: true });
}
