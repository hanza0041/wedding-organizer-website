import { accessRoles } from './permissions.js';

const item = (id, label, glyph, description, action = 'x-tab') => ({ id, label, glyph, description, action });

export const menuGroups = [
  { id: 'start', label: 'ภาพรวมและเริ่มต้น', glyph: 'home', emoji: '💍', items: [
    item('overview', 'ภาพรวมงานแต่ง', 'home', 'วันงาน งานค้าง และงบประมาณในหน้าเดียว', 'nav'),
    item('workspace', 'เมนูทั้งหมด', 'menu', 'เลือกสิ่งที่ต้องการจัดการจากแต่ละหมวด', 'nav'),
    item('guide', 'เริ่มจากตรงไหน', 'book', 'ขั้นตอนเตรียมงานสำหรับคู่บ่าวสาว', 'nav'),
  ] },
  { id: 'planning', label: 'งานและการวางแผน', glyph: 'checklist', emoji: '📋', items: [
    item('checklist', 'งานที่ต้องทำ', 'checklist', 'กำหนดผู้รับผิดชอบและติดตามงานค้าง', 'nav'),
    item('calendar', 'ปฏิทินและนัดหมาย', 'calendar', 'ดูนัดหมายและวันครบกำหนดของงาน', 'nav'),
    item('people', 'ผู้ช่วยและเงื่อนไขงาน', 'users', 'จัดทีมช่วยงานและงานที่ต้องรอกัน'),
    item('chat', 'คุยและจดข้อสรุป', 'chat', 'คุยแยกเรื่องและเก็บสิ่งที่ตกลงกัน', 'nav'),
    item('ai', 'ปรึกษา AI', 'sparkles', 'ถามคำแนะนำโดยใช้ข้อมูลในแผน', 'nav'),
  ] },
  { id: 'guests', label: 'แขกและคำเชิญ', glyph: 'users', emoji: '💌', items: [
    item('guests', 'รายชื่อและสรุปแขก', 'users', 'ตารางสรุป ค้นหา และกรองรายชื่อแขก'),
    item('seating', 'จัดโต๊ะและที่นั่งร่าง', 'building', 'จัดที่นั่งแบบกระชับ โต๊ะเต็มพับเก็บไว้'),
    item('seating-status', 'สถานะแขกแยกตามโต๊ะ', 'check', 'ตรวจการตอบรับของแขกแต่ละคน กรองตามโต๊ะและสถานะ'),
    item('followups', 'ติดตามการตอบรับ', 'clock', 'ติดตามแขกที่ยังไม่ยืนยันร่วมงาน'),
    item('catering', 'สรุปอาหาร', 'book', 'จำนวนอาหารและข้อจำกัดของแขกที่ยืนยัน'),
    item('import', 'นำเข้าและส่งออกแขก', 'download', 'ตรวจรายชื่อก่อนนำเข้าและดาวน์โหลด CSV'),
    item('invitation', 'การ์ดเชิญออนไลน์', 'link', 'ตั้งลิงก์การ์ดและแชร์ให้แขก', 'nav'),
    item('event', 'หน้าเชิญและการตอบรับ', 'heart', 'ข้อความต้อนรับ การแต่งกาย และการเผยแพร่'),
  ] },
  { id: 'eventday', label: 'วันงานและทีมบริการ', glyph: 'calendar', emoji: '🗓️', items: [
    item('readiness', 'ความพร้อมวันงาน', 'checklist', 'ตรวจสิ่งที่ยังต้องเตรียมก่อนถึงวันจริง', 'nav'),
    item('timeline', 'กำหนดการวันงาน', 'clock', 'ลำดับพิธี ช่วงเวลา และผู้ดูแลแต่ละช่วง'),
    item('checkin', 'เช็กอินหน้างาน', 'check', 'ค้นหา สแกน QR และบันทึกแขกที่มาถึง', 'nav'),
    item('vendors', 'สถานที่และทีมบริการ', 'building', 'ข้อมูลติดต่อ แพ็กเกจ และสถานะการจอง'),
    item('portals', 'หน้ารับงานทีมบริการ', 'link', 'แชร์กำหนดการและเอกสารให้ผู้ให้บริการ'),
    item('daypack', 'ชุดเอกสารวันงาน', 'download', 'รวมข้อมูลพร้อมพิมพ์หรือใช้งานออฟไลน์'),
  ] },
  { id: 'finance', label: 'การเงินและความทรงจำ', glyph: 'wallet', emoji: '💼', items: [
    item('finance', 'งบและค่าใช้จ่าย', 'wallet', 'ค่าใช้จ่าย มัดจำ และยอดที่ยังต้องจ่าย', 'nav'),
    item('gifts', 'ซองและของขวัญ', 'heart', 'ลงทะเบียนซอง ของขวัญ และการขอบคุณ'),
    item('photos', 'ภาพและเอกสาร', 'camera', 'อัปโหลดเอกสารและอนุมัติภาพจากแขก'),
  ] },
  { id: 'system', label: 'ตั้งค่าและบัญชี', glyph: 'settings', emoji: '⚙️', items: [
    item('settings', 'ตั้งค่างานแต่ง', 'settings', 'ชื่อคู่บ่าวสาว วันงาน สถานที่ และงบ', 'settings'),
    item('account', 'บัญชีและสิทธิ์', 'users', 'บัญชีผู้ใช้ สมาชิก และสิทธิ์ช่วยงาน'),
    item('notifications', 'แจ้งเตือน LINE', 'chat', 'เชื่อม LINE และตั้งสรุปงานประจำวัน', 'nav'),
    item('sync', 'เชื่อม Google Calendar', 'calendar', 'นำกำหนดงานไปแสดงในปฏิทิน Google'),
    item('history', 'ประวัติและถังขยะ', 'clock', 'ดูสิ่งที่แก้ไขและกู้คืนรายการที่ลบ'),
    item('backups', 'สำรองและกู้คืนข้อมูล', 'download', 'สำรองข้อมูลและดูสถานะสำรองนอกเครื่อง'),
    item('ai', 'ประวัติและเครื่องมือ AI', 'sparkles', 'ดูคำแนะนำเดิม แตกงาน และเทียบใบเสนอราคา'),
  ] },
];

export function allowedWorkspaceTabs(access = 'owner') {
  if (access === 'owner') return ['readiness', 'daypack', 'people', 'history', 'portals', 'guests', 'import', 'catering', 'followups', 'seating', 'seating-status', 'vendors', 'timeline', 'gifts', 'photos', 'event', 'account', 'backups', 'sync', 'ai'];
  if (access === 'coordinator') return ['people', 'vendors', 'timeline', 'daypack', 'account'];
  if (access === 'guest_manager') return ['guests', 'import', 'followups', 'seating', 'seating-status', 'catering', 'account'];
  if (access === 'checkin') return ['account'];
  return [];
}

export function visibleMenuGroups(access = 'owner') {
  if (!Object.hasOwn(accessRoles, access)) return [];
  const tabs = allowedWorkspaceTabs(access);
  return menuGroups.map(group => ({ ...group, items: group.items.filter(i => {
    if (i.action === 'x-tab') return tabs.includes(i.id);
    if (i.action === 'settings') return access === 'owner';
    if (access === 'owner') return true;
    if (i.id === 'workspace') return true;
    if (access === 'coordinator') return ['checklist', 'calendar'].includes(i.id);
    if (access === 'checkin') return i.id === 'checkin';
    return false;
  }) })).filter(group => group.items.length);
}

export const isMenuItemActive = (item, page, tab) => item.action === 'x-tab' ? page === 'workspace' && tab === item.id : item.action === 'nav' && item.id === page && (page !== 'workspace' || tab === 'home');
