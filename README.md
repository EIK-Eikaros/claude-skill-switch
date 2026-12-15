# switch-skill

A Claude Code mod that lets you turn skills on and off one at a time, and choose which skills each new session starts with.

[ภาษาไทยอยู่ด้านล่าง](#ภาษาไทย)

## What it does

- **`/sk` opens the Skill pane.** Every skill you installed has a switch. Plugins with several skills are grouped into a folder with one switch for the whole group. Claude's own skills are under "Manage ›".
- **A three-way switch at the top:** ✳ Claude's skills only, ⊟ your custom set (the last one you chose), ☑ everything on.
- **Search** filters as you type. "Clear" empties the box.
- **Turn a skill on mid-session** and Claude calls it with your next message. **Turn it off** and Claude stops following it and answers normally.
- **New sessions:** pick how they start under "Manage ›": Claude's default skills only (the default), your last choice, or everything on. The pane can open at the start of each session, and your first message waits until you press "Start", then comes back to the prompt box for you to send with Enter.
- **Skill sets:** set the switches, press "+ Save as set" and name it. Each set becomes a button under the three-way switch; one press switches everything to that set. A set remembers the skills that are on, so skills installed later stay off in it. Edit, rename or delete sets under "Manage ›". Edit takes you back to the switches with Save and Cancel. When the switches match a set, the band above the prompt box shows its name.
- **Tokens saved:** hover the ⓘ next to the count to see about how many tokens the skills you turned off save in every message.
- **New skills:** when a newly installed skill is not in any of your sets, the pane tells you once, so you can add it with Edit.
- **Keyboard in the terminal:** the pane takes the keyboard when it opens, starting on the first skill. Up/Down move between rows, Space switches a skill or a whole folder, Enter opens a folder or presses a button, Left/Right choose a value in a dropdown (Enter confirms), Esc closes. If the cursor is back in the prompt while the pane is open, Tab returns to the pane; text you were typing is held and comes back when you leave it. While you are completing a command or file name, Tab still completes. In a window narrower than about 144 columns Claude Code does not let the start-of-session picker open by itself; a line above the prompt tells you to press Tab instead.
- **Use as soon as it's on:** under Manage › "Skills to use as soon as they're on", tick the skills Claude should call with your next message right after you turn them on (good for mode skills like caveman). Skills that look like modes are ticked for you from their description; change any of them. Unticked skills are just made available. It applies to the switches, sets, `>sk on` and the start-of-session picker, but not while editing a set.
- **History and stats:** "History ›" next to Manage lists recently used skills and, for every skill, its tokens, how often it was used and when. Sort by most tokens, recently used or most used. Counting starts with this version and stays on your computer; nothing is sent to Claude.
- **`/sk set <name>`:** switch to a set without opening the pane.
- **Per-project start:** under "Manage ›", "Start with" also lists your sets. Picking a set applies to the current folder only; the other choices apply to every project.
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

- ตั้งสวิตช์ตามต้องการ กด "+ บันทึกเป็นชุด" แล้วตั้งชื่อ (ชื่อซ้ำ = บันทึกทับ) ชุดจำ skill ที่เปิด: skill ที่ติดตั้งทีหลังจะปิดอยู่ในชุดเดิม
- แต่ละชุดเป็นปุ่มใต้สวิตช์สามทาง กดครั้งเดียวสลับทั้งชุด แก้ไข เปลี่ยนชื่อ หรือลบได้ในหน้า "จัดการ" กดแก้ไขแล้วจะกลับไปที่สวิตช์ พร้อมปุ่มบันทึกและยกเลิก
- ชี้เมาส์ที่ ⓘ ข้างตัวนับ เพื่อดูว่าปิด skill แล้วประหยัด token ราวเท่าไรต่อข้อความ
- ติดตั้ง skill ใหม่ที่ยังไม่อยู่ในชุดไหน หน้าต่างจะแจ้งครั้งเดียว เพิ่มเข้าชุดได้ด้วย "แก้ไข"
- ใน terminal ใช้คีย์บอร์ดได้ทั้งหมด เปิดแล้วโฟกัสอยู่ที่ skill ตัวแรก ลูกศรขึ้น/ลงเลื่อนแถว Space เปิด/ปิด skill หรือทั้งโฟลเดอร์ Enter กางโฟลเดอร์หรือกดปุ่ม ซ้าย/ขวาเลือกค่าในดรอปดาวน์ (Enter ยืนยัน) Esc ปิดหน้าต่าง ถ้าเคอร์เซอร์กลับมาอยู่ที่ช่องพิมพ์ขณะหน้าต่างยังเปิดอยู่ กด Tab เพื่อกลับไปหน้าต่าง ข้อความที่พิมพ์ค้างไว้จะกลับมาเมื่อออกจากหน้าต่าง (ตอนเติมคำสั่งหรือชื่อไฟล์ Tab ยังเติมคำตามปกติ) ถ้าจอแคบกว่าราว 144 คอลัมน์ Claude Code ไม่ให้หน้าเลือก skill ตอนเริ่ม session เปิดเอง จะมีแถบเหนือช่องพิมพ์บอกให้กด Tab แทน
- "จัดการ ›" มีหัวข้อ "skill ที่ใช้เลยเมื่อเปิด" ติ๊กตัวที่อยากให้ Claude เรียกใช้ในข้อความถัดไปทันทีที่คุณเปิด (เหมาะกับ skill แบบโหมด เช่น caveman) ตัวที่ดูเหมือนโหมดจะถูกติ๊กให้จากคำอธิบาย แก้เองได้ ตัวที่ไม่ติ๊กแค่เปิดไว้ให้เรียกได้ ใช้กับสวิตช์ ชุด `>sk on` และหน้าเลือกตอนเริ่ม session แต่ไม่ใช้ตอนแก้ชุด
- "ประวัติ ›" ข้าง "จัดการ" แสดง skill ที่ใช้ล่าสุด และของทุก skill ว่ากิน token เท่าไร ใช้กี่ครั้ง ล่าสุดเมื่อไร เรียงตาม token มากสุด ใช้ล่าสุด หรือใช้บ่อยสุด เริ่มนับตั้งแต่เวอร์ชันนี้ เก็บในเครื่องเท่านั้น ไม่ส่งให้ Claude
- พิมพ์ `/sk set <ชื่อชุด>` เพื่อสลับชุดโดยไม่ต้องเปิดหน้าต่าง
- ในหน้า "จัดการ" ช่อง "เริ่มด้วย" เลือกชุดได้: session ใหม่ในโฟลเดอร์นั้นจะเริ่มด้วยชุดนั้น ตัวเลือกอื่นใช้กับทุกโปรเจกต์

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

เมื่อเปิด skill ที่ติดตั้งเองไว้บางตัว จะมีแถบ "เปิด skill ที่ติดตั้งเองอยู่ N จาก M ตัว" เหนือช่องพิมพ์
ถ้าสวิตช์ตรงกับชุดไหน แถบจะขึ้นชื่อชุดด้วย เช่น "ชุด งานวิดีโอ" กด ✕ เพื่อซ่อน (ขึ้นใหม่เมื่อชุดหรือตัวเลขเปลี่ยน)

skill ปิดได้ แต่ hook ของ plugin (โค้ดที่ทำงานเองตอน Claude ใช้เครื่องมือ) mod ปิดให้ไม่ได้ ต้องถอด plugin นั้นออกเอง

## วิธีบังคับ (ถอด skill ออกจาก session จริงไม่ได้)

1. ปฏิเสธการเรียก Skill tool ของตัวที่ถูกปิด (`tool.call`)
2. แทนเนื้อหา skill ด้วยข้อความ "ถูกปิด" (`skill.prompt`) ซึ่งครอบคลุมการพิมพ์ `/ชื่อskill` เอง และ skill ที่โหลดเข้า subagent
3. ตัดตัวที่ถูกปิดออกจากรายการ skill ที่ส่งให้โมเดล (`prompt.attachment` ชนิด `skill_listing`)
4. แนบหมายเหตุบอกโมเดลเมื่อมีการเปิด/ปิดกลาง session (`prompt.submit`) ครั้งเดียวต่อการเปลี่ยน ไม่ส่งซ้ำทุกข้อความ

## ติดตั้ง

ใน Terminal:

```
claude plugin marketplace add EIK-Eikaros/claude-skill-switch
claude plugin install switch-skill@claude-skill-switch --scope user
```

แล้วเปิด Claude Code ใหม่ (แอปเดสก์ท็อป: ปิดด้วย Cmd+Q แล้วเปิดใหม่) พิมพ์ `/sk`

อัปเดตเป็นเวอร์ชันใหม่:

```
claude plugin marketplace update claude-skill-switch
claude plugin update switch-skill@claude-skill-switch
```

## ถอนการติดตั้ง

```
claude plugin uninstall switch-skill@claude-skill-switch
```

## ทดสอบ

`claude plugin test <โฟลเดอร์นี้>`
