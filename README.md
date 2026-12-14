# switch-skill

A Claude Code mod that lets you turn skills on and off one at a time, and choose which skills each new session starts with.

[ภาษาไทยอยู่ด้านล่าง](#ภาษาไทย)

## What it does

- **`/sk` opens the Skill pane.** Every skill you installed has a switch. Plugins with several skills are grouped into a folder with one switch for the whole group. Claude's own skills are under "Manage ›".
- **A three-way switch at the top:** ✳ Claude's skills only, ⊟ your custom set (the last one you chose), ☑ everything on.
- **Search** filters as you type. "Clear" empties the box.
- **Turn a skill on mid-session** and Claude calls it with your next message. **Turn it off** and Claude stops following it and answers normally.
- **New sessions:** pick how they start under "Manage ›": Claude's default skills only (the default), your last choice, or everything on. The pane can open at the start of each session, and your first message waits until you press "Start", then comes back to the prompt box for you to send with Enter.
- **Skill sets:** set the switches, press "+ Save as set" and name it. Each set becomes a button under the three-way switch; one press switches everything to that set. Delete sets under "Manage ›".
- **Per-project start:** under "Manage ›", pick the set that new sessions in the current folder start with. Other folders use the default.
- **Language:** Thai or English, from the dropdown at the top right of the pane, or `/sk lang en`. Strings live in `locales/<code>.json`; adding a file adds a language.

## Commands

- `/sk`: open the pane
- `/sk off <name>`: turn a skill off (full name, short name, or a group such as `marketing`; several names are fine)
- `/sk on <name>`, `/sk on all`: turn skills on
- `/sk list`: see which skills are off
- `/sk lang <th|en>`: change the language

Type `>sk` instead of `/sk` (for example `>sk off caveman`) and nothing is sent to Claude, so it costs no tokens. The app shows a "A hook blocked your prompt" box with the result; that is expected. In the desktop app you can also right-click the chat and choose "Switch skills".

## How it is enforced

A skill cannot be removed from a running session, so the mod:

1. refuses Skill tool calls for skills that are off (`tool.call`);
2. replaces the skill's content with an "off" notice (`skill.prompt`), which also covers typing `/skill-name` and skills preloaded into subagents;
3. removes skills that are off from the skill list sent to the model (`prompt.attachment`, `skill_listing`);
4. adds a one-time note when you turn skills on or off mid-session (`prompt.submit`).

The mod turns off skills only. A plugin's hooks keep running; remove that plugin to stop them.

## Install

From a shell:

```
claude plugin marketplace add EIK-Eikaros/claude-skill-switch
claude plugin install switch-skill@claude-skill-switch --scope user
```

Restart Claude Code (in the desktop app, quit and reopen it) and type `/sk`.

## Uninstall

```
claude plugin uninstall switch-skill@claude-skill-switch
```

## Tests

`claude plugin test <this folder>`. Tests cannot read files, so they use `hooks/locales.fixture.ts`; after editing a locale file run `python3 scripts/sync-test-locales.py`.

---

<a id="ภาษาไทย"></a>

# switch-skill (ภาษาไทย)

mod สำหรับ Claude Code: พิมพ์ `/sk` เพื่อเปิดหน้าต่าง "เปิด/ปิด Skill" เลือกเปิดหรือปิด skill ทีละตัว
และเลือกได้ว่า session ใหม่จะเริ่มแบบไหน

## หน้าต่าง /sk

- สวิตช์สามทางด้านบน: ✳ ใช้เฉพาะของ Claude · ⊟ เลือกเอง (กลับไปชุดที่เลือกไว้ล่าสุด) · ☑ เปิดทุกตัว
- ช่องค้นหา กรองทันทีที่พิมพ์ ปุ่ม "ล้าง" ล้างคำค้น
- รายการ skill ที่คุณติดตั้งเอง แต่ละตัวมีสวิตช์ เปิด/ปิด plugin ที่มีหลาย skill รวมเป็น folder (มีสวิตช์ทั้งกลุ่ม)
- "จัดการ ›" ท้ายรายการ: skill ของ Claude และการตั้งค่า session ใหม่

## ชุด skill

- ตั้งสวิตช์ตามต้องการ กด "+ บันทึกเป็นชุด" แล้วตั้งชื่อ (ชื่อซ้ำ = บันทึกทับ)
- แต่ละชุดเป็นปุ่มใต้สวิตช์สามทาง กดครั้งเดียวสลับทั้งชุด ลบได้ในหน้า "จัดการ"
- ในหน้า "จัดการ" เลือกชุดของโปรเจกต์นี้ได้: session ใหม่ในโฟลเดอร์นั้นจะเริ่มด้วยชุดนั้น โฟลเดอร์อื่นใช้ค่าเริ่มต้น

## session ใหม่เริ่มแบบไหน (เลือกในหน้า "จัดการ")

- ◉ เปิดเฉพาะ Default By Claude (ค่าเริ่มต้น): skill ที่ติดตั้งเองถูกปิดตั้งแต่เริ่ม และถูกตัดออกจากรายการที่ส่งให้โมเดล
  เพื่อไม่ให้เรียกโดยไม่จำเป็น อยากใช้ตัวไหนก็ `/sk on <ชื่อ>`
- ○ จำค่าล่าสุด: ใช้ค่าที่ตั้งไว้ครั้งล่าสุด
- ○ เปิดทุกตัว

เมื่อเริ่ม session ใหม่ หน้าต่าง "เลือก skill สำหรับ session นี้" จะเปิดขึ้นเอง เลือกแล้วกด "เริ่มใช้งาน"
(ปิดการถามได้ในหน้า "จัดการ")

ข้อความแรกของ session ใหม่จะถูกพักไว้ก่อน (ยังไม่ส่งให้ Claude) จนกด "เริ่มใช้งาน" แล้วข้อความจะกลับมาอยู่ในช่องพิมพ์
ให้กด Enter ส่งเอง Claude จึงเริ่มทำงานด้วยชุด skill ที่เลือกแล้ว (ข้อความที่มีรูปหรือไฟล์แนบจะส่งทันที ไม่พัก)

mod โหลดใหม่หรือ resume session เดิม จะได้ค่าของ session นั้นคืน ไม่ตั้งใหม่

## คำสั่ง

- `/sk` เปิดหน้าต่าง
- `/sk off <ชื่อ>` ปิด (ชื่อเต็ม ชื่อสั้น หรือชื่อกลุ่ม เช่น `marketing`; ใส่หลายชื่อได้)
- `/sk on <ชื่อ>` / `/sk on all` เปิด
- `/sk list` ดูตัวที่ปิดอยู่
- `/sk lang <th|en>` เปลี่ยนภาษา (หรือเลือกจาก dropdown มุมขวาบนของหน้าต่าง) ข้อความทั้งหมดอยู่ใน `locales/<code>.json` เพิ่มไฟล์ = เพิ่มภาษา

ไม่ให้เสีย token เลย (บรรทัด `/sk` ที่พิมพ์ แอปส่งให้ Claude ทุกครั้ง ราว 30–50 token):

- พิมพ์ `>sk` (ไม่มี `/`) แทน `/sk` ได้ทุกแบบ เช่น `>sk off caveman` ข้อความนี้ไม่ถูกส่งให้ Claude
  แอปจะขึ้นกล่อง "A hook blocked your prompt" พร้อมผลของคำสั่ง ซึ่งเป็นเรื่องปกติ
- คลิกขวาในหน้าแชท (แอปเดสก์ท็อป) → "เปิด/ปิด Skill"

ผลของ `/sk on/off/list` ขึ้นให้คุณเห็นอย่างเดียว ไม่ส่งให้ Claude อ่าน

เมื่อเปิด skill ที่ติดตั้งเองไว้บางตัว จะมีแถบ "ใช้ skill ที่ติดตั้งเอง N จาก M ตัว" เหนือช่องพิมพ์
กด ✕ เพื่อซ่อน (ขึ้นใหม่เมื่อตัวเลขเปลี่ยน)

skill ปิดได้ แต่ hook ของ plugin (โค้ดที่ทำงานเองตอน Claude ใช้เครื่องมือ) mod ปิดให้ไม่ได้ ต้องถอด plugin นั้นออกเอง

## วิธีบังคับ (ถอด skill ออกจาก session จริงไม่ได้)

1. ปฏิเสธการเรียก Skill tool ของตัวที่ถูกปิด (`tool.call`)
2. แทนเนื้อหา skill ด้วยข้อความ "ถูกปิด" (`skill.prompt`) ซึ่งครอบคลุมการพิมพ์ `/ชื่อskill` เอง และ skill ที่โหลดเข้า subagent
3. ตัดตัวที่ถูกปิดออกจากรายการ skill ที่ส่งให้โมเดล (`prompt.attachment` ชนิด `skill_listing`)
4. แนบหมายเหตุบอกโมเดลเมื่อมีการเปิด/ปิดกลาง session (`prompt.submit`) ครั้งเดียวต่อการเปลี่ยน ไม่ส่งซ้ำทุกข้อความ

## ติดตั้ง

ในเทอร์มินัล (Claude Code CLI):

```
/plugin install switch-skill --marketplace EIK-Eikaros/claude-skill-switch
```

ตอบ `y` เพื่อเพิ่ม marketplace แล้วเลือก scope (แนะนำ user เพื่อให้ใช้ได้ทุกโปรเจกต์)

จาก shell:

```
claude plugin install switch-skill --marketplace EIK-Eikaros/claude-skill-switch
```

ในแอป Claude เดสก์ท็อป: กด + ข้างช่องพิมพ์ → Plugins → Add marketplace ใส่ `EIK-Eikaros/claude-skill-switch` → Add plugin

## ถอนการติดตั้ง

```
/plugin uninstall switch-skill
```

หรือในแอปเดสก์ท็อป: + → Plugins แล้วเอา switch-skill ออก

## ทดสอบ

`claude plugin test <โฟลเดอร์นี้>`
