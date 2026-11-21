# ผลตรวจบั๊กและเพิ่มชุดทดสอบ — 19 พฤศจิกายน 2026

## ผลตรวจ

- ก่อนแก้: Node test suite ผ่าน 87 รายการ
- หลังแก้: ผ่าน 135 รายการ เพิ่ม 48 รายการ ไม่มี fail/skip
- Coverage ของไฟล์ที่ Node test suite โหลด: lines 98.25%, branches 85.92%, functions 91.86% (ก่อนแก้ 97.54%, 84.16%, 91.15%)
- Chrome QA ผ่านทั้ง desktop/mobile รวมการตอบรับและ QR จากเซิร์ฟเวอร์การ์ดแยก การเช็กอินบางคน/ครบคน และเครื่องมือวันงาน
- Docker QA ผ่านการ build, สร้าง container ใหม่, อ่านสำเนาเข้ารหัสกลับ และสลับ Docker → Node → Docker โดยข้อมูลและ session คงอยู่
- Migration check บนสำเนา snapshot ล่าสุดผ่าน ทุกแถวของตารางเดิมตรงกับต้นฉบับ และต้นฉบับไม่เปลี่ยน

Coverage ข้างต้นไม่ใช่เปอร์เซ็นต์ของทั้ง repository: UI modules เช่น `app.js`, `workspace.js`, `guest-tools.js` และ `operations.js` ตรวจด้วย browser QA ส่วนการเชื่อมต่อภายนอกใช้บริการจำลอง ไม่ได้ส่ง LINE จริง เรียก Ollama จริง หรือเขียน Google Calendar จริง และไม่ได้เปิด public tunnel จริง

## บั๊กที่แก้และมี regression test

| ปัญหา | พฤติกรรมหลังแก้ |
| --- | --- |
| CSV นับ tab/comma/semicolon ภายใน quoted header เป็นตัวคั่น | ตรวจเฉพาะตัวคั่นนอกข้อความ quoted รวม header ที่มี newline และ escaped quote |
| สมัครบัญชีต่อหลัง session/membership ถูกถอนระหว่าง hash รหัสผ่าน | ตรวจ session และสิทธิ์ล่าสุดก่อนเขียน ไม่สร้างบัญชีบางส่วน ไม่คืนสิทธิ์ที่ถูกถอน และตอบ 401 |
| ผูกบัญชีเดิมเพิ่ม membership แต่ browser ยังเป็น anonymous session | ผูก session กับบัญชีด้วย กู้รหัสผ่านแล้วถอน session ที่ผูกนี้ได้ และยังเข้าแผนเดิมด้วยสิทธิ์ตาม membership |
| ตัวอย่างเลื่อนงานไม่ตรวจ dependent task ที่เพิ่มหลัง preview | ตรวจชุดงานที่เกี่ยวข้องอีกครั้งก่อน apply ปฏิเสธทั้งชุดเมื่อเปลี่ยน แต่เพิ่มงานที่ไม่เกี่ยวข้องยัง apply ได้ |
| ค่า string `"false"` ของสถานะขอบคุณถูกแปลงเป็น true | รับ boolean เท่านั้น และไม่บันทึกแถวผิดรูปแบบ |
| Google OAuth ตอบช้าหลัง disconnect หรือหลังเชื่อมบัญชีใหม่ | ผลเก่าไม่เขียนทับสถานะล่าสุด ตอบ 409 และต้องเริ่มเชื่อมต่อใหม่ |
| AI บันทึกผลหลัง session ออกจากระบบแล้ว | ตรวจ session/สิทธิ์อีกครั้งหลังรอผล ครอบคลุม advice, proposals และ quotations |
| เปลี่ยนโฟลเดอร์สำรองแล้วกู้สำเนาเก่าไม่ได้ | ใช้ตำแหน่งเดิมที่บันทึกไว้ และรองรับตำแหน่งใหม่เมื่อย้ายไฟล์หรือสลับ Docker mount |
| ขอไฟล์สำรองที่ไม่มีอยู่ทำให้ส่ง HTTP headers ซ้ำ | อ่าน/ตรวจไฟล์ก่อนส่ง header ตอบ 404 ตามปกติ; static files ใช้ลำดับเดียวกัน |

แก้ browser QA ให้รอ dialog เช็กอินเปิดจริงก่อนกรอก ไม่อ้าง input ของ dialog เก่าที่ปิดแล้ว

## ขอบเขตฟีเจอร์ที่ตรวจ

| กลุ่ม | การตรวจ |
| --- | --- |
| แผนร่วม/แชต/ข้อสรุป/งาน | แยกแผน, persistence, order, version conflicts, dependencies/cycles, undo/trash/restore, ผู้รับงานและเลื่อนวัน |
| การเงิน | จำนวนเงินเป็นสตางค์, มัดจำ/งวด/ส่วนที่เหลือ, ไม่จ่ายเกินยอด, retry, rollback, audit, สิทธิ์และข้อมูลข้ามแผน |
| บัญชี/สมาชิก | ลงทะเบียน, login, ผูกบัญชี, recovery codes, session revocation, invite ใช้ครั้งเดียว และสิทธิ์ทั้ง 5 บทบาท |
| แขก/หน้าเชิญ/RSVP | CSV quoted/UTF-8/formula escaping, validation, duplicates, import atomicity, deadline, followups, private links, seating/capacity, gifts |
| อาหาร/เช็กอิน | จำนวนต่อเมนู, ครอบครัวที่ยังไม่ระบุเมนู, QR decoding, เช็กอินบางคน/ครบ, idempotency, stale version, reception permissions |
| กำหนดการ/สถานที่/ปฏิทิน | Bangkok/leap-day validation, เริ่ม–จบ, นัดซ้อน, Maps URLs, ICS UTF-8 folding/escaping, OAuth expiry/isolation/races, sync create/update/delete |
| ไฟล์/ภาพ | MIME/signature, ขนาด, moderation, extraction, deletion, PDF จริง, ป้องกันอ่านไฟล์ข้ามแผน |
| AI | model validation/errors, timeout/cancel/concurrency, context privacy, history/followup, proposal confirmation/retry, quotations, logout ระหว่างรอ |
| LINE | webhook signatures, pairing, digest/reminders/retries, Bangkok dates, durable delivery, questions/permissions/privacy |
| วันงาน | supplier scopes/revisions/expiry/revocation, readiness, offline HTML escaping/role limits |
| สำรอง/กู้คืน | admin key + ownership, missing files, local snapshots, AES-GCM, readback/hash/integrity, wrong keys/tampering, WebDAV จำลอง, ย้ายปลายทาง |
| การรันและแชร์ | Quick Tunnel environment isolation, app detection, detached worker, URL discovery, reuse/status/stop, startup failure/timeout |

## รันซ้ำ

```sh
npm test
npm run test:coverage
npm run test:browser
npm run test:docker
```

PowerShell ที่ปิดการรัน `.ps1` ให้ใช้ `npm.cmd` แทน `npm` โดยไม่ต้องเปลี่ยน execution policy

Migration check ใช้ snapshot ที่ระบุ สร้างฐานชั่วคราวใน `test-artifacts/` และไม่แก้ต้นฉบับ:

```sh
node scripts/migration-check.mjs backups/<snapshot>.sqlite
```

Chrome QA ใช้ฐานและ profile ชั่วคราว ภาพอยู่ใน `test-artifacts/` ส่วน Docker QA ใช้ project ชื่อสุ่มแยกจากแอปที่เปิดอยู่ ไม่ใช่การทดสอบด้วยข้อมูลใช้งานจริง ผลผ่านยืนยันกรณีที่ตรวจ ไม่ได้ยืนยันว่าไม่มีบั๊กทุกกรณี
