# open-skill

mod สำหรับ Claude Code: พิมพ์ `/sk` เพื่อเปิดหน้าต่าง "เปิด/ปิด Skill" เลือกเปิดหรือปิด skill ทีละตัว
(ทั้งของระบบ ของ plugin และของคุณเอง) มีช่องค้นหา ปุ่มเปิด/ปิดทั้งหมด และเลือกได้ว่า session ใหม่จะเริ่มแบบไหน

## session ใหม่เริ่มแบบไหน (เลือกในหน้าต่าง /sk)

- ◉ เปิดเฉพาะ Default By Claude (ค่าเริ่มต้น): skill ที่ติดตั้งเองถูกปิดตั้งแต่เริ่ม และถูกตัดออกจากรายการที่ส่งให้โมเดล
  เพื่อไม่ให้เรียกโดยไม่จำเป็น อยากใช้ตัวไหนก็ `/sk on <ชื่อ>`
- ○ จำค่าล่าสุด: ใช้ค่าที่ตั้งไว้ครั้งล่าสุด
- ○ เปิดทุกตัว

เมื่อเริ่ม session ใหม่ หน้าต่าง "เลือก skill สำหรับ session นี้" จะเปิดขึ้นเอง เลือกแล้วกด "เริ่มใช้งาน"
(ปิดการถามได้ที่ ☐ ถามก่อนเริ่ม)

mod โหลดใหม่หรือ resume session เดิม จะได้ค่าของ session นั้นคืน ไม่ตั้งใหม่

## คำสั่ง

- `/sk` เปิดหน้าต่าง
- `/sk off <ชื่อ>` ปิด (ชื่อเต็ม ชื่อสั้น หรือชื่อกลุ่ม เช่น `marketing`; ใส่หลายชื่อได้)
- `/sk on <ชื่อ>` / `/sk on all` เปิด
- `/sk list` ดูตัวที่ปิดอยู่

เมื่อมี skill ถูกปิด จะมีแถบ 🔒 เหนือช่องพิมพ์ พร้อมปุ่ม "จัดการ" และ "เปิดทั้งหมด"

## วิธีบังคับ (ถอด skill ออกจาก session จริงไม่ได้)

1. ปฏิเสธการเรียก Skill tool ของตัวที่ถูกปิด (`tool.call`)
2. แทนเนื้อหา skill ด้วยข้อความ "ถูกปิด" (`skill.prompt`) ซึ่งครอบคลุมการพิมพ์ `/ชื่อskill` เอง และ skill ที่โหลดเข้า subagent
3. ตัดตัวที่ถูกปิดออกจากรายการ skill ที่ส่งให้โมเดล (`prompt.attachment` ชนิด `skill_listing`)
4. แนบหมายเหตุบอกโมเดลเมื่อมีการเปิด/ปิดกลาง session (`prompt.submit`) ครั้งเดียวต่อการเปลี่ยน ไม่ส่งซ้ำทุกข้อความ

## ติดตั้ง

ในเทอร์มินัล (Claude Code CLI):

```
/plugin install open-skill --marketplace EIK-Eikaros/claude-skill-switch
```

ตอบ `y` เพื่อเพิ่ม marketplace แล้วเลือก scope (แนะนำ user เพื่อให้ใช้ได้ทุกโปรเจกต์)

จาก shell:

```
claude plugin install open-skill --marketplace EIK-Eikaros/claude-skill-switch
```

ในแอป Claude เดสก์ท็อป: กด + ข้างช่องพิมพ์ → Plugins → Add marketplace ใส่ `EIK-Eikaros/claude-skill-switch` → Add plugin

## ถอนการติดตั้ง

```
/plugin uninstall open-skill
```

หรือในแอปเดสก์ท็อป: + → Plugins แล้วเอา open-skill ออก

## ทดสอบ

`claude plugin test <โฟลเดอร์นี้>`
