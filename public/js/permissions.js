export const accessRoles = {
  owner: { label: 'เจ้าของงาน — เจ้าบ่าว / เจ้าสาว', description: 'จัดการทุกเมนู รวมการเงิน ตั้งค่า และสิทธิ์สมาชิก' },
  coordinator: { label: 'ผู้ประสานงาน', description: 'งาน ปฏิทิน ผู้ช่วย กำหนดการ และสถานที่/ทีมบริการ' },
  guest_manager: { label: 'ผู้ดูแลแขก', description: 'รายชื่อ นำเข้า–ส่งออก ติดตามตอบรับ จัดโต๊ะ และสรุปอาหาร' },
  checkin: { label: 'ทีมต้อนรับ', description: 'ค้นชื่อ ดูโต๊ะ และเช็กอินเท่านั้น' },
};

const areas = {
  coordinator: ['tasks', 'timeline', 'vendors', 'daypack'],
  guest_manager: ['guests', 'tables'],
  checkin: ['checkin'],
};
export const canAccess = (role, area) => role === 'owner' || Boolean(Object.hasOwn(areas, role) && areas[role].includes(area));
