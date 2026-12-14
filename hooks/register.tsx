import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { SkillInfo } from '../types'

// switch-skill: /sk เปิดหน้าต่างเลือกเปิด/ปิด skill ทีละตัว หรือ /sk on/off/list
//
// skill ถอดออกจาก session จริงไม่ได้ จึงบังคับด้วย 4 ชั้น:
//  1. tool.call บน Skill tool: ปฏิเสธการเรียก skill ที่ถูกปิด
//  2. skill.prompt: แทนเนื้อหา skill ด้วยข้อความ "ถูกปิด" (ครอบคลุม /ชื่อ ที่พิมพ์เอง
//     และ skill ที่โหลดล่วงหน้าให้ subagent)
//  3. prompt.attachment (skill_listing): ตัด skill ที่ถูกปิดออกจากรายการที่ส่งให้โมเดล
//  4. prompt.submit: แนบบันทึกบอกโมเดลว่า skill ไหนถูกปิดอยู่

const PANE = 'switch-skill'
const COMMAND = 'sk'
// พิมพ์ ">sk" (ไม่มี /) เพื่อใช้งานโดยไม่ส่งอะไรให้โมเดล
const QUICK = /^>\s*sk(?:\s+([\s\S]*))?$/i
const STORE_DISABLED = 'disabled'
const STORE_PERSIST = 'isPersistent'

const disabled = atom({ plugin: 'switch-skill', key: 'disabled' } as const, [], {
  shape: 'disabled-1',
})
const skills = atom({ plugin: 'switch-skill', key: 'skills' } as const, [], {
  shape: 'skills-1',
})
const query = atom({ plugin: 'switch-skill', key: 'query' } as const, '')
const startMode = atom({ plugin: 'switch-skill', key: 'startMode' } as const, 'default-only' as string)
const initialOff = atom({ plugin: 'switch-skill', key: 'initialOff' } as const, [], { shape: 'initial-1' })
const lastNoted = atom({ plugin: 'switch-skill', key: 'lastNoted' } as const, '')
const isWelcome = atom({ plugin: 'switch-skill', key: 'isWelcome' } as const, false)
const askOnStart = atom({ plugin: 'switch-skill', key: 'askOnStart' } as const, true)
const STORE_ASK = 'askOnStart'
const WELCOME_TITLE = 'เลือก skill สำหรับ session นี้'

// session ใหม่เริ่มแบบไหน
type StartMode = 'default-only' | 'remember' | 'all'
const START_MODES: { id: StartMode; label: string }[] = [
  { id: 'default-only', label: 'เปิดเฉพาะ Default By Claude' },
  { id: 'remember', label: 'จำค่าล่าสุด' },
  { id: 'all', label: 'เปิดทุกตัว' },
]
const STORE_START_MODE = 'startMode'

async function loadStartMode($: EngineInterface): Promise<StartMode> {
  const saved = await $.store.get(STORE_START_MODE)
  if (saved === 'default-only' || saved === 'remember' || saved === 'all') return saved
  // ผู้ใช้เวอร์ชันก่อนที่ติ๊ก "จำค่าไว้ข้าม session" ไว้
  if ((await $.store.get(STORE_PERSIST)) === true) return 'remember'
  return 'default-only'
}
const isDefaultOpen = atom({ plugin: 'switch-skill', key: 'isDefaultOpen' } as const, false)
const openGroups = atom({ plugin: 'switch-skill', key: 'openGroups' } as const, [] as string[])
const filter = atom({ plugin: 'switch-skill', key: 'filter' } as const, 'all' as string)
const isSettingsOpen = atom({ plugin: 'switch-skill', key: 'isSettingsOpen' } as const, false)
// ชุดที่เลือกเองล่าสุด (ตำแหน่งกลางของสวิตช์สามทาง)
// แถบเหนือช่องพิมพ์ถูกปิดไว้ตอนใช้ skill ของตัวเองอยู่กี่ตัว (-1 = ยังไม่ปิด) — จำนวนเปลี่ยนแล้วขึ้นใหม่
const bandDismissed = atom({ plugin: 'switch-skill', key: 'bandDismissed' } as const, -1)
// ข้อความแรกของ session ใหม่ที่พักไว้ จนกว่าจะกด "เริ่มใช้งาน"
const heldPrompt = atom({ plugin: 'switch-skill', key: 'heldPrompt' } as const, '')
// skill ที่ผู้ใช้เพิ่งเปิดจากหน้าต่าง: บอก Claude ให้เรียกใช้ในข้อความถัดไป
const useNext = atom({ plugin: 'switch-skill', key: 'useNext' } as const, [] as string[])
// skill ที่เพิ่งถูกปิดระหว่าง session: บอก Claude ให้เลิกทำตามในข้อความถัดไป
const stopNext = atom({ plugin: 'switch-skill', key: 'stopNext' } as const, [] as string[])
const lastCustom = atom({ plugin: 'switch-skill', key: 'lastCustom' } as const, [] as string[])
type Filter = 'all' | 'on' | 'off'
type SwitchState = 'on' | 'off' | 'mixed'

// สวิตช์แบบ macOS: ราง + ปุ่มกลม สีเขียวอมฟ้าเมื่อเปิด เทาโปร่งเมื่อปิด ครึ่งทางเมื่อเปิดบางตัว
type Mode3 = 'claude' | 'custom' | 'all'

// สวิตช์สามทาง: ราง 1 เส้นแบ่งเป็น 3 ช่อง แต่ละช่องเป็นปุ่มของตัวเอง
// ช่องที่เลือกมีปุ่มกลมสีขาว ไอคอนในช่องบอกความหมาย
export function segmentSvg(pos: Mode3, isActive: boolean): string {
  const W = 40
  const H = 28
  const track =
    pos === 'claude'
      ? `<path d="M14 0H${W}V${H}H14A14 14 0 0 1 14 0Z" fill="#8E8E93" fill-opacity="0.25"/>`
      : pos === 'all'
        ? `<path d="M0 0H${W - 14}A14 14 0 0 1 ${W - 14} ${H}H0Z" fill="#8E8E93" fill-opacity="0.25"/>`
        : `<rect width="${W}" height="${H}" fill="#8E8E93" fill-opacity="0.25"/>`
  const cx = W / 2
  const cy = H / 2
  const knob = isActive ? `<circle cx="${cx}" cy="${cy}" r="12" fill="#FFFFFF"/>` : ''
  const dim = '#9A9AA0'
  let icon = ''
  if (pos === 'claude') {
    const c = isActive ? '#D97757' : dim
    const rays = [0, 45, 90, 135, 180, 225, 270, 315]
      .map(a => {
        const rad = (a * Math.PI) / 180
        const x1 = (cx + Math.cos(rad) * 2.5).toFixed(2)
        const y1 = (cy + Math.sin(rad) * 2.5).toFixed(2)
        const x2 = (cx + Math.cos(rad) * 7.5).toFixed(2)
        const y2 = (cy + Math.sin(rad) * 7.5).toFixed(2)
        return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`
      })
      .join('')
    icon = `<g stroke="${c}" stroke-width="2.2" stroke-linecap="round">${rays}</g>`
  } else {
    // กล่องเช็กแบบสามสถานะ: กลาง = ขีด (เปิดบางตัว), ขวา = ติ๊กถูก (เปิดทุกตัว)
    const c = isActive ? '#2F9E8F' : dim
    const box = `<rect x="${cx - 7.5}" y="${cy - 7.5}" width="15" height="15" rx="3.5" fill="${c}"/>`
    const mark =
      pos === 'all'
        ? `<path d="M${cx - 4} ${cy + 0.2}L${cx - 1.2} ${cy + 3}L${cx + 4.2} ${cy - 3.2}" fill="none" stroke="#FFFFFF" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`
        : `<line x1="${cx - 4}" y1="${cy}" x2="${cx + 4}" y2="${cy}" stroke="#FFFFFF" stroke-width="2.2" stroke-linecap="round"/>`
    icon = box + mark
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${track}${knob}${icon}</svg>`
}

export function switchSvg(state: SwitchState): string {
  const track = state === 'off' ? '#8E8E93' : '#2F9E8F'
  const opacity = state === 'off' ? '0.38' : state === 'mixed' ? '0.6' : '1'
  const x = state === 'on' ? 24 : state === 'off' ? 10 : 17
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="34" height="20" viewBox="0 0 34 20">' +
    `<rect x="0" y="0" width="34" height="20" rx="10" fill="${track}" fill-opacity="${opacity}"/>` +
    `<circle cx="${x}" cy="10" r="8" fill="#FFFFFF"/>` +
    '</svg>'
  )
}

type Entry = { kind: 'skill'; skill: SkillInfo } | { kind: 'group'; name: string; skills: SkillInfo[] }

/** จัดกลุ่มตามชื่อ plugin นำหน้า (marketing:xxx) เมื่อ plugin นั้นมีมากกว่า 1 ตัว ที่เหลือเรียงเดี่ยว */
export function groupByPlugin(list: readonly SkillInfo[]): Entry[] {
  const byPrefix = new Map<string, SkillInfo[]>()
  for (const skill of list) {
    const i = skill.name.indexOf(':')
    if (i > 0) {
      const key = skill.name.slice(0, i)
      byPrefix.set(key, [...(byPrefix.get(key) ?? []), skill])
    }
  }
  const entries: Entry[] = []
  const done = new Set<string>()
  for (const skill of list) {
    const i = skill.name.indexOf(':')
    const key = i > 0 ? skill.name.slice(0, i) : ''
    const members = key ? byPrefix.get(key) ?? [] : []
    if (members.length > 1) {
      if (!done.has(key)) {
        done.add(key)
        entries.push({ kind: 'group', name: key, skills: members })
      }
    } else {
      entries.push({ kind: 'skill', skill })
    }
  }
  return entries
}

const DEFAULT_FOLDER = 'Default By Claude'
const DEFAULT_SOURCES = new Set(['builtin', 'built-in', 'bundled'])
const MINE_SOURCES = new Set(['user', 'userSettings', 'projectSettings', 'policySettings', 'mcp', 'syncedSkills'])

/** มาจาก Anthropic (ติดมากับ Claude Code หรือ plugin anthropic-skills) ไม่ใช่ที่ผู้ใช้ติดตั้งเอง */
export function isDefaultSkill(skill: SkillInfo): boolean {
  if (DEFAULT_SOURCES.has(skill.source)) return true
  if (skill.name.startsWith('anthropic-skills:') || skill.plugin?.startsWith('anthropic-skills')) return true
  if (MINE_SOURCES.has(skill.source)) return false
  // ไม่มีชื่อ plugin นำหน้าและไม่ได้มาจากโฟลเดอร์ของผู้ใช้ = skill ในตัวของ Claude Code
  return !skill.name.includes(':')
}

const SOURCE_LABEL: Record<string, string> = {
  builtin: 'ระบบ',
  'built-in': 'ระบบ',
  bundled: 'ระบบ',
  plugin: 'plugin',
  user: 'ของฉัน',
  userSettings: 'ของฉัน',
  projectSettings: 'โปรเจกต์',
  policySettings: 'องค์กร',
  mcp: 'MCP',
  syncedSkills: 'ซิงก์จาก claude.ai',
}

function sourceLabel(skill: SkillInfo): string {
  const label = SOURCE_LABEL[skill.source] ?? skill.source
  return skill.plugin && skill.source === 'plugin' ? `plugin: ${skill.plugin}` : label
}

function shortName(name: string): string {
  const parts = name.split(':')
  return parts[parts.length - 1] ?? name
}

/** ชื่อที่ถูกเรียก (อาจมี / นำหน้า หรือไม่มี prefix ของ plugin) ตรงกับตัวที่ถูกปิดไหม */
export function matchDisabled(called: string, list: readonly string[]): string | undefined {
  const name = called.trim().replace(/^\//, '')
  const exact = list.find(d => d === name)
  if (exact) return exact
  // ชื่อฝั่งใดฝั่งหนึ่งไม่มี prefix ของ plugin: เทียบชื่อสั้น
  return list.find(
    d => (!name.includes(':') || !d.includes(':')) && shortName(d) === shortName(name),
  )
}

/** ตัดรายการ skill ที่ถูกปิดออกจากข้อความ skill_listing ("- name: description" ต่อบรรทัด) */
export function filterListing(text: string, list: readonly string[]): string {
  if (list.length === 0) return text
  const lines = text.split('\n')
  const kept: string[] = []
  let isSkipping = false
  for (const line of lines) {
    const item = /^- ([^\s:][^\s]*?):(\s|$)/.exec(line)
    if (item) {
      isSkipping = matchDisabled(item[1] ?? '', list) !== undefined
    } else if (!/^\s/.test(line)) {
      isSkipping = false
    }
    if (!isSkipping) kept.push(line)
  }
  return kept.join('\n')
}

async function loadSkills($: EngineInterface): Promise<SkillInfo[]> {
  const commands = await $.command.list()
  const byName = new Map(commands.map(c => [c.name, c]))
  const found = new Map<string, SkillInfo>()

  try {
    const usage = await $.session.usage({ breakdown: 'summary' })
    for (const s of usage.context.breakdown?.skills?.skillFrontmatter ?? []) {
      const cmd = byName.get(s.name)
      found.set(s.name, {
        name: s.name,
        description: cmd?.description ?? '',
        source: s.source,
        plugin: s.pluginName ?? cmd?.plugin,
      })
    }
  } catch {
    // ไม่มี breakdown: ใช้เฉพาะรายการคำสั่งด้านล่าง
  }

  // skill ที่เกินงบรายการ (หรือเมื่อไม่มี breakdown): คำสั่งของ plugin / ของฉัน / MCP
  for (const c of commands) {
    if (found.has(c.name) || c.source === 'builtin' || c.name === COMMAND) continue
    if (c.source === 'plugin' && !c.name.includes(':')) continue // คำสั่งที่ mod ลงทะเบียน
    found.set(c.name, {
      name: c.name,
      description: c.description,
      source: c.source,
      plugin: c.plugin,
    })
  }

  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name))
}

// สำรองค่าของ session นี้ไว้ใน store เผื่อค่าใน $.state หายตอน mod โหลดโค้ดใหม่
const SESSION_PREFIX = 'session:'
const SESSION_KEEP = 20

async function backupSession($: EngineInterface): Promise<void> {
  const id = await $.session.id()
  await $.store.set(`${SESSION_PREFIX}${id}`, {
    at: await $.clock.now(),
    disabled: await read($, disabled),
    initial: await read($, initialOff),
  })
}

const strings = (v: unknown): string[] | undefined =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined

/**
 * มีค่าสำรองของ session นี้ = mod โหลดใหม่หรือ resume: ดึงค่าคืน
 * ไม่มี = session ใหม่: ตั้งค่าตามโหมดเริ่มต้น
 * คืน false เมื่อยังตั้งไม่ได้ (รายการ skill ยังไม่พร้อม) ให้ลองใหม่ครั้งถัดไป
 */
async function restoreSession($: EngineInterface): Promise<boolean> {
  const id = await $.session.id()
  const saved = (await $.store.get(`${SESSION_PREFIX}${id}`)) as
    | { disabled?: unknown; initial?: unknown }
    | undefined
  const mode = await loadStartMode($)
  await update($, startMode, () => mode)
  await update($, askOnStart, () => true)
  if ((await $.store.get(STORE_ASK)) === false) await update($, askOnStart, () => false)
  if (saved) {
    const list = strings(saved.disabled)
    if (list && (await read($, disabled)).length === 0) await update($, disabled, () => list)
    const initial = strings(saved.initial)
    if (initial) await update($, initialOff, () => initial)
  } else {
    let list: string[] = []
    if (mode === 'remember') {
      list = strings(await $.store.get(STORE_DISABLED)) ?? []
    } else if (mode === 'default-only') {
      const all = await loadSkills($)
      if (all.length === 0) return false
      await update($, skills, () => all)
      list = all.filter(x => !isDefaultSkill(x)).map(x => x.name)
    }
    await update($, disabled, () => [...list].sort())
    // ตัวที่ปิดตั้งแต่เริ่ม ถูกตัดออกจากรายการ skill ตั้งแต่แรก ไม่ต้องแนบหมายเหตุซ้ำ
    await update($, initialOff, () => [...list].sort())
    await backupSession($)
    const ask = (await $.store.get(STORE_ASK)) !== false
    await update($, askOnStart, () => ask)
    await update($, isWelcome, () => ask)
  }
  // ลบสำรองของ session เก่า เก็บไว้แค่ล่าสุด
  const keys = (await $.store.keys()).filter(k => k.startsWith(SESSION_PREFIX))
  if (keys.length > SESSION_KEEP) {
    const dated = await Promise.all(
      keys.map(async k => ({ k, at: Number(((await $.store.get(k)) as { at?: number } | undefined)?.at ?? 0) })),
    )
    dated.sort((a, b) => a.at - b.at)
    for (const { k } of dated.slice(0, dated.length - SESSION_KEEP)) await $.store.delete(k)
  }
  return true
}

// ตัวแปรของ module เริ่มใหม่ทุกครั้งที่ mod โหลดโค้ดใหม่ จึงใช้เป็นสัญญาณให้ดึงค่าสำรองคืน
// ครั้งแรกที่ hook ไหนก็ได้อ่านค่า (ไม่พึ่ง session.start ว่าจะถูกเรียกซ้ำตอนโหลดใหม่หรือไม่)
let isRestored = false

async function getDisabled($: EngineInterface): Promise<string[]> {
  if (!isRestored) {
    try {
      isRestored = await restoreSession($)
    } catch {
      isRestored = true // อ่านค่าสำรองไม่ได้: ใช้ค่าที่มีอยู่
    }
  }
  return [...(await read($, disabled))]
}

async function saveIfPersistent($: EngineInterface): Promise<void> {
  await backupSession($)
  if ((await read($, startMode)) === 'remember') {
    await $.store.set(STORE_DISABLED, await read($, disabled))
  }
}

async function setDisabled(
  $: EngineInterface,
  fn: (list: readonly string[]) => string[],
): Promise<void> {
  const before = await getDisabled($) // ดึงค่าสำรองคืนก่อน ไม่ให้การกดครั้งแรกหลังโหลดใหม่ทับค่าเดิม
  await update($, disabled, list => [...new Set(fn(list))].sort())
  const after = await read($, disabled)
  // ตัวที่เพิ่งปิด: ให้ Claude เลิกทำตาม / ตัวที่เปิดกลับก่อนส่ง: ไม่ต้องบอก
  const newlyOff = after.filter(n => !before.includes(n))
  await update($, stopNext, l => [...new Set([...l.filter(n => after.includes(n)), ...newlyOff])])
  await saveIfPersistent($)
}

// เปิดเอง (/sk, >sk, คลิกขวา) ระหว่าง session: ไม่ใช่หน้าเริ่ม session จึงไม่มีปุ่ม "เริ่มใช้งาน"
// เว้นแต่มีข้อความแรกพักรออยู่ ซึ่งต้องกดปุ่มนั้นเพื่อส่งต่อ
async function openManual($: EngineInterface, focus = false): Promise<boolean> {
  await getDisabled($)
  if ((await read($, isWelcome)) && !(await read($, heldPrompt))) await update($, isWelcome, () => false)
  return openPane($, focus)
}

async function openPane($: EngineInterface, focus = false): Promise<boolean> {
  await update($, skills, () => [])
  const list = await loadSkills($)
  await update($, skills, () => list)
  const title = (await read($, isWelcome)) ? WELCOME_TITLE : 'เปิด/ปิด Skill'
  const opened = await $.ui.open(focus ? { id: PANE, title, focus: true } : { id: PANE, title })
  return opened.isPlaced
}

/** หา skill จากคำที่พิมพ์: all, ชื่อเต็ม, ชื่อสั้น หรือชื่อกลุ่ม (plugin) */
export function resolveTargets(
  word: string,
  all: readonly SkillInfo[],
): { names: string[]; label: string } | { error: string } {
  const w = word.trim().replace(/^\//, '').toLowerCase()
  if (!w) return { error: 'ต้องระบุชื่อ skill, ชื่อกลุ่ม หรือ all' }
  if (w === 'all' || w === 'ทั้งหมด') return { names: all.map(s => s.name), label: 'ทั้งหมด' }
  const exact = all.filter(s => s.name.toLowerCase() === w)
  if (exact.length) return { names: exact.map(s => s.name), label: exact[0]!.name }
  const group = all.filter(s => s.name.toLowerCase().startsWith(`${w}:`))
  if (group.length > 1) return { names: group.map(s => s.name), label: `กลุ่ม ${w} (${group.length} ตัว)` }
  const short = all.filter(s => shortName(s.name).toLowerCase() === w)
  if (short.length === 1) return { names: [short[0]!.name], label: short[0]!.name }
  if (group.length === 1) return { names: [group[0]!.name], label: group[0]!.name }
  if (short.length > 1) {
    return { error: `ชื่อ "${word}" ตรงกับหลายตัว: ${short.map(s => s.name).join(', ')} — ระบุชื่อเต็ม` }
  }
  const near = all.filter(s => s.name.toLowerCase().includes(w)).slice(0, 5)
  return {
    error: near.length
      ? `ไม่พบ "${word}" — หมายถึง ${near.map(s => s.name).join(', ')} หรือเปล่า?`
      : `ไม่พบ skill หรือกลุ่มชื่อ "${word}"`,
  }
}

const HELP = [
  'วิธีใช้ /sk',
  '  /sk                เปิดหน้าต่าง',
  '  /sk off <ชื่อ>       ปิด skill (ชื่อเต็ม ชื่อสั้น หรือชื่อกลุ่ม เช่น marketing)',
  '  /sk on <ชื่อ>        เปิด skill',
  '  /sk on all         เปิดทั้งหมด',
  '  /sk list           ดูว่าตัวไหนปิดอยู่',
].join('\n')

async function runArgs($: EngineInterface, args: string): Promise<string | undefined> {
  const [verb = '', ...rest] = args.trim().split(/\s+/)
  const action = verb.toLowerCase()
  if (!action) return undefined
  if (action === 'help' || action === 'ช่วย') return HELP
  const off = await getDisabled($)
  if (action === 'list' || action === 'ls') {
    return off.length ? `ปิดอยู่ ${off.length} ตัว:\n${off.map(n => `  ⬜ ${n}`).join('\n')}` : 'ตอนนี้เปิดทุกตัว'
  }
  const isOn = ['on', 'enable', 'เปิด'].includes(action)
  const isOff = ['off', 'disable', 'ปิด'].includes(action)
  if (!isOn && !isOff) return `ไม่รู้จักคำสั่ง "${verb}"\n\n${HELP}`
  const all = await loadSkills($)
  await update($, skills, () => all)
  const results: string[] = []
  for (const word of rest.length ? rest : ['']) {
    const found = resolveTargets(word, all)
    if ('error' in found) {
      results.push(`⚠️ ${found.error}`)
      continue
    }
    await setDisabled($, list =>
      isOn ? list.filter(n => !found.names.includes(n)) : [...list, ...found.names],
    )
    results.push(`${isOn ? '✅ เปิด' : '⬜ ปิด'} ${found.label}`)
  }
  const now = await getDisabled($)
  results.push(now.length ? `ตอนนี้ปิดอยู่ ${now.length} ตัว` : 'ตอนนี้เปิดทุกตัว')
  return results.join('\n')
}

/**
 * หมายเหตุให้โมเดล เฉพาะสิ่งที่ต่างจากรายการ skill ที่โมเดลเห็นตอนเริ่ม session
 * และส่งเฉพาะตอนค่าเปลี่ยน (ไม่ส่งซ้ำทุกข้อความ เพื่อไม่เปลือง token)
 */
export function noteFor(off: readonly string[], initial: readonly string[]): string {
  const offSet = new Set(off)
  const nowOff = off.filter(n => !initial.includes(n))
  const nowOn = initial.filter(n => !offSet.has(n))
  const parts: string[] = []
  if (nowOff.length) parts.push(`ผู้ใช้ปิด skill เหล่านี้ อย่าเรียกใช้: ${nowOff.join(', ')}`)
  if (nowOn.length) parts.push(`ผู้ใช้เปิด skill เหล่านี้เพิ่ม เรียกใช้ด้วย Skill tool ได้แล้ว: ${nowOn.join(', ')}`)
  return parts.length ? `[switch-skill] ${parts.join(' / ')}` : ''
}

async function chooseStartMode($: EngineInterface, id: StartMode): Promise<void> {
  await update($, startMode, () => id)
  await $.store.set(STORE_START_MODE, id)
  await $.store.delete(STORE_PERSIST)
  if (id === 'remember') {
    await $.store.set(STORE_DISABLED, await read($, disabled))
  } else {
    await $.store.delete(STORE_DISABLED)
  }
  $.ui.toast(`session ถัดไป: ${START_MODES.find(m => m.id === id)?.label ?? id}`)
}

async function finishWelcome($: EngineInterface): Promise<void> {
  await update($, isWelcome, () => false)
  const off = await read($, disabled)
  const total = (await read($, skills)).length
  $.ui.toast(`เริ่ม session: เปิด ${Math.max(0, total - off.length)} ตัว ปิด ${off.length} ตัว`)
  await $.ui.close({ id: PANE })
  // ส่งข้อความแรกที่พักไว้ต่อให้ Claude
  const held = await read($, heldPrompt)
  if (held) {
    await update($, heldPrompt, () => '')
    void $.prompt.submit({ text: held })
  }
}

function matchesQuery(skill: SkillInfo, q: string): boolean {
  if (!q) return true
  const needle = q.toLowerCase()
  return (
    skill.name.toLowerCase().includes(needle) ||
    skill.description.toLowerCase().includes(needle) ||
    sourceLabel(skill).toLowerCase().includes(needle)
  )
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: COMMAND,
      description: 'เปิด/ปิด skill: ไม่ใส่อะไร = เปิดหน้าต่าง, หรือ on/off/list ตามด้วยชื่อ skill หรือกลุ่ม',
      argumentHint: '[on|off|list] [ชื่อ skill / กลุ่ม / all]',
    })
    await getDisabled($)
    if (await read($, isWelcome)) {
      try {
        await openPane($, true)
      } catch {
        // หน้าจอนี้เปิดหน้าต่างไม่ได้: ใช้ค่าตามโหมดไปก่อน
      }
    }
    return next(e)
  })

  on('command.run', { command: COMMAND }, async ($, e) => {
    const answer = await runArgs($, e.args)
    // ผลคำสั่งให้ผู้ใช้เห็นอย่างเดียว ไม่ส่งให้โมเดล (หมายเหตุการเปลี่ยนส่งแยกทาง prompt.submit)
    if (answer !== undefined) return { text: answer, isTextDisplayOnly: true }
    const isPlaced = await openManual($)
    const off = await getDisabled($)
    const summary = off.length
      ? `ตอนนี้ปิดอยู่ ${off.length} ตัว: ${off.join(', ')}`
      : 'ตอนนี้เปิดทุกตัว'
    // เปิดหน้าต่างได้: ไม่ต้องมีข้อความในแชท
    if (isPlaced) return {}
    return { text: `หน้าจอนี้แสดงหน้าต่างไม่ได้ — ${summary}`, isTextDisplayOnly: true }
  }).catch(() => ({ text: "switch-skill: เปิดหน้าต่างไม่สำเร็จ ลองใหม่อีกครั้ง", isTextDisplayOnly: true as const }))

  // ชั้น 1: ปฏิเสธการเรียก Skill tool ของตัวที่ถูกปิด
  on('tool.call', { tool: 'Skill' }, async ($, e, next) => {
    const hit = matchDisabled(e.skill, await getDisabled($))
    if (hit) {
      return {
        deny: `skill "${hit}" ถูกปิดไว้ใน session นี้ด้วย /sk — ห้ามเรียกใช้ และอย่าพยายามทำตามขั้นตอนของ skill นี้ด้วยวิธีอื่น ให้บอกผู้ใช้ว่าถูกปิดอยู่`,
      }
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // ชั้น 2: แทนเนื้อหา skill (ครอบคลุม /ชื่อ ที่พิมพ์เอง และการโหลดเข้า subagent)
  on('skill.prompt', async ($, e, next) => {
    const hit = matchDisabled(e.skill, await getDisabled($))
    if (hit) {
      return {
        text: `[switch-skill] skill "${hit}" ถูกผู้ใช้ปิดไว้ด้วย /sk จึงไม่โหลดเนื้อหา ให้แจ้งผู้ใช้ว่า skill นี้ถูกปิดอยู่ และเปิดได้อีกครั้งด้วย /sk`,
      }
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // ชั้น 3: ตัดออกจากรายการ skill ที่ส่งให้โมเดล
  on('prompt.attachment', { type: 'skill_listing' }, async ($, e, next) => {
    const off = await getDisabled($)
    return next(off.length ? { ...e, text: filterListing(e.text, off) } : e)
  }).catch(($, e, next) => next(e))

  // ชั้น 4: บอกโมเดลทุก prompt ว่าตัวไหนถูกปิด (รายการเก่าที่ส่งไปแล้วยังอยู่ใน context)
  on('prompt.submit', async ($, e, next) => {
    // ">sk ..." พิมพ์เป็นข้อความธรรมดา: ทำงานแทน /sk แล้วไม่ให้ข้อความเข้า session (ไม่ส่งให้โมเดล)
    const typed = e.command ? undefined : QUICK.exec(e.text.trim())
    if (typed) {
      const args = typed[1] ?? ''
      const answer = await runArgs($, args)
      if (answer !== undefined) return { drop: answer }
      const isPlaced = await openManual($, true)
      return { drop: isPlaced ? 'เปิดหน้าต่าง Skill แล้ว (ไม่ได้ส่งข้อความให้ Claude เพื่อลดการใช้ token)' : 'หน้าจอนี้แสดงหน้าต่างไม่ได้ ใช้ >sk list หรือ >sk on/off แทน' }
    }
    if (e.command) return next(e)
    // session ใหม่ที่ยังไม่ได้เลือก skill: พักข้อความของผู้ใช้ไว้ก่อน (ไม่พักข้อความจาก plugin และที่มีไฟล์แนบ)
    await getDisabled($)
    if ((await read($, isWelcome)) && e.origin?.kind !== 'plugin' && !e.attachments?.length && !e.isMeta) {
      const text = e.text
      await update($, heldPrompt, held => (held ? `${held}\n\n${text}` : text))
      await openPane($, true).catch(() => false)
      return { drop: 'พักข้อความไว้ก่อน: เลือก skill ในหน้าต่าง แล้วกด "เริ่มใช้งาน" ข้อความนี้จะถูกส่งให้ Claude ต่อ' }
    }
    const off = await getDisabled($)
    const extra: string[] = []
    const note = noteFor(off, await read($, initialOff))
    if (note && note !== (await read($, lastNoted))) {
      await update($, lastNoted, () => note)
      extra.push(note)
    }
    // เปิด skill จากหน้าต่างระหว่าง session: ขอให้ Claude เรียก skill ก่อนตอบข้อความนี้
    const wanted = (await read($, useNext)).filter(n => !off.includes(n))
    if ((await read($, useNext)).length) await update($, useNext, () => [])
    if (wanted.length) {
      extra.push(
        `[switch-skill] ผู้ใช้เพิ่งเปิด skill เหล่านี้เพื่อใช้ทันที: ${wanted.join(', ')} ` +
          'เรียกแต่ละตัวด้วย Skill tool ก่อนตอบข้อความนี้ แล้วทำตามคำแนะนำของ skill นั้น',
      )
    }
    // ปิด skill ระหว่าง session: ให้เลิกทำตามคำแนะนำที่โหลดไว้แล้ว กลับไปทำงานตามปกติ
    const stopped = (await read($, stopNext)).filter(n => off.includes(n))
    if ((await read($, stopNext)).length) await update($, stopNext, () => [])
    if (stopped.length) {
      extra.push(
        `[switch-skill] ผู้ใช้เพิ่งปิด skill เหล่านี้: ${stopped.join(', ')} ` +
          'ถ้าเคยโหลดหรือทำตาม skill เหล่านี้ไว้ในแชทนี้ ให้เลิกทำตามตั้งแต่ข้อความนี้ แล้วกลับไปตอบแบบปกติ',
      )
    }
    if (extra.length === 0) return next(e)
    return next({ ...e, context: [...(e.context ?? []), ...extra] })
  }).catch(($, e, next) => next(e))

  // แถบเหนือช่องพิมพ์: บอกว่าใช้ skill ที่ติดตั้งเองอยู่กี่ตัว ปิดแถบได้ด้วย ✕ (ขึ้นใหม่เมื่อจำนวนเปลี่ยน)
  // เมนูคลิกขวา (เดสก์ท็อป): เปิดหน้าต่างโดยไม่ต้องพิมพ์ /sk จึงไม่ส่งอะไรให้โมเดล
  on('ui.render', { component: 'ContextMenu' }, async ($, e, next) => {
    const { Box, Button } = $.ui.resolve(e)
    const rest = await next(e)
    return (
      <Box flexDirection="column">
        {rest}
        <Button key="open-pane" label="เปิด/ปิด Skill" onPress={() => void openManual($, true)} />
      </Box>
    )
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const off = await getDisabled($)
    let all = (await read($, skills)) as readonly SkillInfo[]
    // วาดอย่างเดียว เขียน state ไม่ได้: ยังไม่มีรายการก็อ่านสด ๆ
    if (all.length === 0) all = await loadSkills($)
    if (all.length === 0) return next(e)
    const offSet = new Set(off)
    const mine = all.filter(skill => !isDefaultSkill(skill))
    const count = mine.filter(skill => !offSet.has(skill.name)).length
    // ขึ้นเฉพาะตอนเปิด skill ของตัวเองอยู่บางตัว (ไม่ครบ หรือไม่มีเลย ไม่ต้องเตือน)
    if (count === 0 || off.length === 0) return next(e)
    if ((await read($, bandDismissed)) === count) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    return (
      <Box flexDirection="row" alignItems="center" justifyContent="space-between" gap={1}>
        <Text dimColor>
          ใช้ skill ที่ติดตั้งเอง {count} จาก {mine.length} ตัว
        </Text>
        <Button key="band-close" plain dimColor label="✕" onPress={() => update($, bandDismissed, () => count)} />
      </Box>
    )
  })

  // แถบเหนือช่องพิมพ์: ขึ้นเฉพาะตอนมี skill ถูกปิด

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Input, Select } = $.ui.resolve(e)
    const table = $.ui.resolve(e)
    const Svg = 'Svg' in table ? table.Svg : undefined
    const all = await read($, skills)
    const off = await read($, disabled)
    const q = await read($, query)
    const mode = await read($, startMode)
    const welcome = await read($, isWelcome)
    const ask = await read($, askOnStart)
    const folderOpen = await read($, isDefaultOpen)
    const groupsOpen = new Set(await read($, openGroups))
    const view = (await read($, filter)) as Filter
    const settingsOpen = await read($, isSettingsOpen)
    const offSet = new Set(off)

    void view
    const shown = all.filter(s => matchesQuery(s, q))
    const isFiltering = q.length > 0
    const mine = shown.filter(s => !isDefaultSkill(s))
    const defaults = shown.filter(isDefaultSkill)
    const offTotal = all.filter(s => offSet.has(s.name)).length
    const onTotal = all.length - offTotal

    const toggleMany = (names: readonly string[], turnOff: boolean) =>
      setDisabled($, list => (turnOff ? [...list, ...names] : list.filter(n => !names.includes(n))))

    // สวิตช์: วาดเป็น SVG บนหน้าจอที่รองรับ เทอร์มินัลใช้ตัวอักษร
    const canSvg = e.surface !== 'terminal'
    const stateOf = (names: readonly string[]): SwitchState => {
      const offCount = names.filter(n => offSet.has(n)).length
      return offCount === 0 ? 'on' : offCount === names.length ? 'off' : 'mixed'
    }
    const switchView = (state: SwitchState, alt: string) =>
      canSvg && Svg ? (
        <Svg source={switchSvg(state)} alt={alt} width={34} height={20} />
      ) : (
        <Text color={state === 'off' ? 'inactive' : 'success'}>
          {state === 'on' ? '[● on ]' : state === 'off' ? '[ off○]' : '[ ◐  ]'}
        </Text>
      )

    // เส้นคั่นบาง ๆ เต็มความกว้าง (ตัดส่วนเกินทิ้ง)
    const divider = (key: string) =>
      canSvg && Svg ? (
        <Box key={key} overflow="hidden" height={1}>
          <Svg
            source={'<svg xmlns="http://www.w3.org/2000/svg" width="2400" height="1"><rect width="2400" height="1" fill="#8E8E93" fill-opacity="0.25"/></svg>'}
            alt=""
            width={2400}
            height={1}
          />
        </Box>
      ) : (
        <Box key={key} overflow="hidden">
          <Text color="subtle" wrap="clip">
            {'─'.repeat(240)}
          </Text>
        </Box>
      )

    // ชื่อซ้ำกัน (คนละ plugin) แสดงชื่อเต็ม
    const shortCount = new Map<string, number>()
    for (const s of all) shortCount.set(shortName(s.name), (shortCount.get(shortName(s.name)) ?? 0) + 1)
    const displayName = (s: SkillInfo) =>
      (shortCount.get(shortName(s.name)) ?? 0) > 1 ? s.name : shortName(s.name)

    // แถว: ชื่อ + คำอธิบาย ทางซ้าย, สวิตช์ชิดขวา — แตะตรงไหนก็สลับ
    // แตะแถวเพื่อเปิด/ปิด ระหว่าง session: เปิดแล้วให้ Claude ใช้ในข้อความถัดไปเลย
    const toggleRow = async (name: string, isOff: boolean) => {
      await toggleMany([name], !isOff)
      if (isOff && !welcome) {
        await update($, useNext, l => (l.includes(name) ? l : [...l, name]))
        $.ui.toast(`เปิด ${shortName(name)} แล้ว Claude จะใช้ในข้อความถัดไปของคุณ`)
      } else if (!isOff) {
        await update($, useNext, l => l.filter(n => n !== name))
      }
    }

    const row = (skill: SkillInfo) => {
      const isOff = offSet.has(skill.name)
      const desc = skill.description.replace(/\s+/g, ' ').trim()
      return (
        <Button
          key={`skill:${skill.name}`}
          label={`${isOff ? 'ปิดอยู่' : 'เปิดอยู่'} ${skill.name}`}
          plain
          onPress={() => toggleRow(skill.name, isOff)}
        >
          <Box flexDirection="row" alignItems="center" gap={2} paddingY="xs" paddingX="xs">
            <Box flexDirection="column" flexGrow={1} flexShrink={1}>
              <Text weight="medium" dimColor={isOff} wrap="truncate-end">
                {displayName(skill)}
              </Text>
              {desc ? (
                <Text size="footnote" dimColor wrap="truncate-end" maxLines={1}>
                  {desc}
                </Text>
              ) : null}
            </Box>
            {switchView(isOff ? 'off' : 'on', isOff ? 'ปิดอยู่' : 'เปิดอยู่')}
          </Box>
        </Button>
      )
    }

    // หัวกลุ่ม: ▸ ชื่อ  n/m        [สวิตช์ทั้งกลุ่ม]
    const groupHead = (
      key: string,
      toggleKey: string,
      name: string,
      names: readonly string[],
      isOpen: boolean,
      onToggle: () => unknown,
      isSection = false,
    ) => {
      const state = stateOf(names)
      const onCount = names.filter(n => !offSet.has(n)).length
      return (
        <Box flexDirection="row" alignItems="center" gap={2} paddingY="xs" paddingX="xs">
          <Box flexGrow={1} flexShrink={1}>
            <Button
              key={key}
              plain
              label={`${isOpen ? '▾' : '▸'}  ${name}   ${onCount}/${names.length}`}
              onPress={onToggle}
            >
              <Text bold>
                {isOpen ? '▾' : '▸'}  {name}
              </Text>
              <Text dimColor>   {onCount}/{names.length}</Text>
            </Button>
          </Box>
          <Button
            key={toggleKey}
            plain
            label={state === 'off' ? `เปิด${isSection ? 'ทั้งหมด' : 'ทั้งกลุ่ม'}` : `ปิด${isSection ? 'ทั้งหมด' : 'ทั้งกลุ่ม'}`}
            onPress={() => toggleMany(names, state !== 'off')}
          >
            {switchView(state, state === 'on' ? 'เปิดอยู่ทั้งหมด' : state === 'off' ? 'ปิดอยู่ทั้งหมด' : 'เปิดอยู่บางตัว')}
          </Button>
        </Box>
      )
    }

    const group = (name: string, list: readonly SkillInfo[], scopeKey: string) => {
      const id = `${scopeKey}:${name}`
      const isOpen = groupsOpen.has(id) || isFiltering
      return (
        <Box key={`group:${id}`} flexDirection="column">
          {groupHead(`group:${id}`, `group-toggle:${id}`, name, list.map(x => x.name), isOpen, () =>
            update($, openGroups, l => (l.includes(id) ? l.filter(x => x !== id) : [...l, id])),
          )}
          {isOpen && (
            <Box flexDirection="column" marginLeft={2}>
              {divider(`div:${id}:top`)}
              {rows(list, id)}
            </Box>
          )}
        </Box>
      )
    }

    const entries = (list: readonly SkillInfo[], scopeKey: string) =>
      groupByPlugin(list).flatMap((entry, i) => [
        ...(i > 0 ? [divider(`div:${scopeKey}:${i}`)] : []),
        entry.kind === 'skill' ? row(entry.skill) : group(entry.name, entry.skills, scopeKey),
      ])
    const rows = (list: readonly SkillInfo[], scopeKey: string) =>
      list.flatMap((skill, i) => [...(i > 0 ? [divider(`div:${scopeKey}:${i}`)] : []), row(skill)])

    const modeLabel = START_MODES.find(m => m.id === mode)?.label ?? mode
    const mineNames = all.filter(x => !isDefaultSkill(x)).map(x => x.name)
    const defaultNames = all.filter(isDefaultSkill).map(x => x.name)
    const mineOn = mineNames.filter(n => !offSet.has(n)).length
    const defaultsOn = defaultNames.filter(n => !offSet.has(n)).length
    const isAllOn = offSet.size === 0
    const isOnlyClaude = !isAllOn && mineOn === 0 && defaultsOn === defaultNames.length
    const mode3: Mode3 = isAllOn ? 'all' : isOnlyClaude ? 'claude' : 'custom'
    const saved = await read($, lastCustom)
    const keepCustom = async () => {
      if (mode3 === 'custom') await update($, lastCustom, () => [...offSet])
    }
    const MODE_TEXT: Record<Mode3, string> = {
      claude: 'ใช้เฉพาะของ Claude',
      custom: 'เลือกเอง',
      all: 'เปิดทุกตัว',
    }
    const segment = (pos: Mode3, onPress: () => unknown) => {
      const isActive = mode3 === pos
      return (
        <Button key={`mode:${pos}`} plain label={MODE_TEXT[pos]} onPress={onPress}>
          {canSvg && Svg ? (
            <Svg source={segmentSvg(pos, isActive)} alt={MODE_TEXT[pos]} width={40} height={28} />
          ) : (
            <Text color={isActive ? 'success' : 'inactive'} bold={isActive}>
              {pos === 'claude' ? ' ✳ ' : pos === 'custom' ? ' ⊟ ' : ' ☑ '}
            </Text>
          )}
        </Button>
      )
    }

    const search = (
      <Input
        key="search"
        placeholder="ค้นหา"
        value={q}
        submitLabel="ล้าง"
        onInput={value => void update($, query, () => value)}
        onSubmit={() => void update($, query, () => '')}
      />
    )
    const emptySearch =
      q && shown.length === 0 ? (
        <Box paddingX="xs">
          <Text dimColor>ไม่มี skill ชื่อหรือคำอธิบายตรงกับ "{q}"</Text>
        </Box>
      ) : null

    // ── หน้าจัดการ: skill ของ Claude + ตั้งค่า session ใหม่ ──
    if (settingsOpen) {
      return (
        <Box flexDirection="column" gap={1}>
          <Box flexDirection="row" alignItems="center" gap={2}>
            <Button key="back" plain label="‹ กลับ" onPress={() => update($, isSettingsOpen, () => false)} />
            <Text size="heading" weight="semibold">
              จัดการ
            </Text>
          </Box>

          <Box flexDirection="column">
            <Box flexDirection="row" alignItems="center" justifyContent="space-between" gap={2} paddingX="xs" paddingBottom="xs">
              <Text bold>skill ของ Claude</Text>
              <Button
                key="default"
                plain
                label={stateOf(defaultNames) === 'off' ? 'เปิดทั้งหมด' : 'ปิดทั้งหมด'}
                onPress={() => toggleMany(defaultNames, stateOf(defaultNames) !== 'off')}
              >
                {switchView(stateOf(defaultNames), 'skill ของ Claude ทั้งหมด')}
              </Button>
            </Box>
            {search}
            {emptySearch}
            {divider('div:default:top')}
            {entries(defaults, 'default')}
            {divider('div:default:end')}
          </Box>

          <Box flexDirection="column" gap={1} paddingX="xs">
            <Text bold>session ใหม่</Text>
            <Select
              key="start-mode"
              label="เริ่มด้วย"
              value={mode}
              options={START_MODES.map(m => ({ value: m.id, label: m.label }))}
              onSelect={value => void chooseStartMode($, value as StartMode)}
            />
            <Button
              key="ask-toggle"
              plain
              label={ask ? 'ถามก่อนเริ่ม session ใหม่: เปิด' : 'ถามก่อนเริ่ม session ใหม่: ปิด'}
              onPress={async () => {
                await update($, askOnStart, () => !ask)
                await $.store.set(STORE_ASK, !ask)
              }}
            >
              <Box flexDirection="row" alignItems="center" gap={2}>
                <Box flexGrow={1}>
                  <Text>ให้เลือก skill ทุกครั้งที่เริ่ม session ใหม่</Text>
                </Box>
                {switchView(ask ? 'on' : 'off', ask ? 'เปิด' : 'ปิด')}
              </Box>
            </Button>
            <Button
              key="refresh"
              plain
              dimColor
              label="โหลดรายการ skill ใหม่"
              onPress={async () => {
                const list = await loadSkills($)
                await update($, skills, () => list)
              }}
            />
          </Box>
        </Box>
      )
    }

    // ── หน้าหลัก: ทางลัด + skill ที่ติดตั้งเอง ──
    return (
      <Box flexDirection="column" gap={1}>
        {welcome ? (
          <Box flexDirection="column" gap={1}>
            <Text size="title" weight="semibold">
              session นี้จะใช้ skill ไหนบ้าง
            </Text>
            <Text dimColor>แตะสวิตช์เพื่อเปลี่ยน แล้วกดเริ่มใช้งาน</Text>
          </Box>
        ) : (
          <Box flexDirection="row" alignItems="flex-end" justifyContent="space-between" gap={2}>
            <Text size="title" weight="semibold">
              Skill
            </Text>
            <Text dimColor>
              {all.length === 0 ? 'กำลังโหลด…' : `เปิด ${onTotal} จาก ${all.length}`}
            </Text>
          </Box>
        )}

        <Box flexDirection="row" alignItems="center" gap={2} flexWrap="wrap">
          <Box flexDirection="row" gap={0}>
            {segment('claude', async () => {
              await keepCustom()
              await setDisabled($, () => mineNames)
            })}
            {segment('custom', async () => {
              if (mode3 === 'custom') return
              if (saved.length > 0) await setDisabled($, () => saved)
              else $.ui.toast('ยังไม่เคยเลือกเอง แตะสวิตช์ของแต่ละ skill ด้านล่าง')
            })}
            {segment('all', async () => {
              await keepCustom()
              await setDisabled($, () => [])
            })}
          </Box>
          <Text dimColor>{MODE_TEXT[mode3]}</Text>
          {welcome && (
            <Button key="welcome-start" variant="primary" label="เริ่มใช้งาน" onPress={() => finishWelcome($)} />
          )}
        </Box>

        <Box flexDirection="column">
          {mineNames.length > 0 && search}
          {emptySearch}
          {mine.length > 0 && divider('div:mine:top')}
          {entries(mine, 'mine')}
          {mine.length > 0 && divider('div:mine:end')}
          {all.length > 0 && mineNames.length === 0 && (
            <Box paddingX="xs">
              <Text dimColor>ยังไม่มี skill ที่คุณติดตั้งเอง</Text>
            </Box>
          )}
        </Box>

        {defaultNames.length > 0 && (
          <Button key="manage" plain label="จัดการ skill ของ Claude และการตั้งค่า" onPress={() => update($, isSettingsOpen, () => true)}>
            <Box flexDirection="row" alignItems="center" gap={2} paddingX="xs">
              <Box flexGrow={1} flexShrink={1}>
                <Text dimColor>
                  skill ของ Claude {defaultNames.length} ตัว
                  {defaultsOn === defaultNames.length ? ' เปิดอยู่ทั้งหมด' : ` เปิดอยู่ ${defaultsOn}`}
                </Text>
              </Box>
              <Text bold>จัดการ ›</Text>
            </Box>
          </Button>
        )}
      </Box>
    )
  })
}
