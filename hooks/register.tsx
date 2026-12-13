import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { SkillInfo } from '../types'

// open-skill: /sk เปิดหน้าต่างเลือกเปิด/ปิด skill ทีละตัว หรือ /sk on/off/list
//
// skill ถอดออกจาก session จริงไม่ได้ จึงบังคับด้วย 4 ชั้น:
//  1. tool.call บน Skill tool: ปฏิเสธการเรียก skill ที่ถูกปิด
//  2. skill.prompt: แทนเนื้อหา skill ด้วยข้อความ "ถูกปิด" (ครอบคลุม /ชื่อ ที่พิมพ์เอง
//     และ skill ที่โหลดล่วงหน้าให้ subagent)
//  3. prompt.attachment (skill_listing): ตัด skill ที่ถูกปิดออกจากรายการที่ส่งให้โมเดล
//  4. prompt.submit: แนบบันทึกบอกโมเดลว่า skill ไหนถูกปิดอยู่

const PANE = 'open-skill'
const COMMAND = 'sk'
const STORE_DISABLED = 'disabled'
const STORE_PERSIST = 'isPersistent'

const disabled = atom({ plugin: 'open-skill', key: 'disabled' } as const, [], {
  shape: 'disabled-1',
})
const skills = atom({ plugin: 'open-skill', key: 'skills' } as const, [], {
  shape: 'skills-1',
})
const query = atom({ plugin: 'open-skill', key: 'query' } as const, '')
const startMode = atom({ plugin: 'open-skill', key: 'startMode' } as const, 'default-only' as string)
const initialOff = atom({ plugin: 'open-skill', key: 'initialOff' } as const, [], { shape: 'initial-1' })
const lastNoted = atom({ plugin: 'open-skill', key: 'lastNoted' } as const, '')
const isWelcome = atom({ plugin: 'open-skill', key: 'isWelcome' } as const, false)
const askOnStart = atom({ plugin: 'open-skill', key: 'askOnStart' } as const, true)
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
const isDefaultOpen = atom({ plugin: 'open-skill', key: 'isDefaultOpen' } as const, false)
const openGroups = atom({ plugin: 'open-skill', key: 'openGroups' } as const, [] as string[])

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
  await getDisabled($) // ดึงค่าสำรองคืนก่อน ไม่ให้การกดครั้งแรกหลังโหลดใหม่ทับค่าเดิม
  await update($, disabled, list => [...new Set(fn(list))].sort())
  await saveIfPersistent($)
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
  return parts.length ? `[open-skill] ${parts.join(' / ')}` : ''
}

async function finishWelcome($: EngineInterface): Promise<void> {
  await update($, isWelcome, () => false)
  const off = await read($, disabled)
  const total = (await read($, skills)).length
  $.ui.toast(`เริ่ม session: เปิด ${Math.max(0, total - off.length)} ตัว ปิด ${off.length} ตัว`)
  await $.ui.close({ id: PANE })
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
    if (answer !== undefined) return { text: answer }
    const isPlaced = await openPane($)
    const off = await getDisabled($)
    const summary = off.length
      ? `ตอนนี้ปิดอยู่ ${off.length} ตัว: ${off.join(', ')}`
      : 'ตอนนี้เปิดทุกตัว'
    return {
      text: isPlaced
        ? `เปิดหน้าต่าง "เปิด/ปิด Skill" แล้ว — ${summary}`
        : `หน้าจอนี้แสดงหน้าต่างไม่ได้ — ${summary}`,
    }
  }).catch(() => ({ text: 'open-skill: เปิดหน้าต่างไม่สำเร็จ ลองใหม่อีกครั้ง' }))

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
        text: `[open-skill] skill "${hit}" ถูกผู้ใช้ปิดไว้ด้วย /sk จึงไม่โหลดเนื้อหา ให้แจ้งผู้ใช้ว่า skill นี้ถูกปิดอยู่ และเปิดได้อีกครั้งด้วย /sk`,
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
    if (e.command) return next(e)
    const note = noteFor(await getDisabled($), await read($, initialOff))
    if (!note || note === (await read($, lastNoted))) return next(e)
    await update($, lastNoted, () => note)
    return next({ ...e, context: [...(e.context ?? []), note] })
  }).catch(($, e, next) => next(e))

  // แถบเหนือช่องพิมพ์: ขึ้นเฉพาะตอนมี skill ถูกปิด
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const off = await getDisabled($)
    if (off.length === 0 || e.props.hasSurvey) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    const names = off.length <= 3 ? off.join(', ') : `${off.slice(0, 3).join(', ')} และอีก ${off.length - 3}`
    return (
      <Box flexDirection="row" gap={1} flexWrap="wrap">
        <Text color="yellow">🔒 ปิดอยู่ {off.length} skill:</Text>
        <Text dimColor>{names}</Text>
        <Button key="band-manage" label="จัดการ" onPress={() => void openPane($)} />
        <Button key="band-enable-all" label="เปิดทั้งหมด" onPress={() => setDisabled($, () => [])} />
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Input } = $.ui.resolve(e)
    const all = await read($, skills)
    const off = await getDisabled($)
    const q = await read($, query)
    const mode = await read($, startMode)
    const welcome = await read($, isWelcome)
    const ask = await read($, askOnStart)
    const folderOpen = await read($, isDefaultOpen)
    const groupsOpen = new Set(await read($, openGroups))
    const shown = all.filter(s => matchesQuery(s, q))
    const offSet = new Set(off)
    const shownNames = shown.map(s => s.name)
    const scope = q ? `ที่แสดง (${shown.length})` : 'ทั้งหมด'
    const mine = shown.filter(s => !isDefaultSkill(s))
    const defaults = shown.filter(isDefaultSkill)
    const isFolderShown = folderOpen || q.length > 0
    const defaultsOff = defaults.filter(s => offSet.has(s.name)).length

    const row = (skill: SkillInfo) => {
      const isOff = offSet.has(skill.name)
      return (
        <Box key={`row:${skill.name}`} flexDirection="column" marginBottom={1}>
          <Button
            key={`skill:${skill.name}`}
            label={`${isOff ? '⬜ ปิด' : '✅ เปิด'}  ${skill.name}`}
            onPress={() =>
              setDisabled($, list =>
                isOff ? list.filter(n => n !== skill.name) : [...list, skill.name],
              )
            }
          />
          <Text dimColor>
            [{sourceLabel(skill)}] {skill.description.slice(0, 160) || '(ไม่มีคำอธิบาย)'}
          </Text>
        </Box>
      )
    }

    const entries = (list: readonly SkillInfo[], scopeKey: string) =>
      groupByPlugin(list).map(entry => {
        if (entry.kind === 'skill') return row(entry.skill)
        const id = `${scopeKey}:${entry.name}`
        const isOpen = groupsOpen.has(id) || q.length > 0
        const names = entry.skills.map(x => x.name)
        const offCount = names.filter(n => offSet.has(n)).length
        const isAllOff = offCount === names.length
        return (
          <Box key={`group:${id}`} flexDirection="column" marginBottom={1}>
            <Box flexDirection="row" gap={1} flexWrap="wrap">
              <Button
                key={`group:${id}`}
                label={`${isOpen ? '📂' : '📁'} ${entry.name} (${names.length} ตัว${offCount ? `, ปิด ${offCount}` : ''})`}
                onPress={() =>
                  update($, openGroups, list =>
                    list.includes(id) ? list.filter(x => x !== id) : [...list, id],
                  )
                }
              />
              <Button
                key={`group-toggle:${id}`}
                label={isAllOff ? 'เปิดทั้งกลุ่ม' : 'ปิดทั้งกลุ่ม'}
                onPress={() =>
                  setDisabled($, list =>
                    isAllOff ? list.filter(n => !names.includes(n)) : [...list, ...names],
                  )
                }
              />
            </Box>
            {isOpen && <Box flexDirection="column" marginLeft={2}>{entry.skills.map(row)}</Box>}
          </Box>
        )
      })

    return (
      <Box flexDirection="column" gap={1}>
        {welcome ? (
          <Box flexDirection="column" gap={1} borderStyle="round" paddingX={1}>
            <Text bold>Session ใหม่ — เลือก skill ที่จะใช้</Text>
            <Text dimColor>
              ตอนนี้เปิดเฉพาะตามโหมด "{START_MODES.find(m => m.id === mode)?.label ?? mode}" กดเปิดตัวที่ต้องการด้านล่าง แล้วกด "เริ่มใช้งาน"
            </Text>
            <Box flexDirection="row" gap={1} flexWrap="wrap">
              <Button key="welcome-start" label="เริ่มใช้งาน" onPress={() => finishWelcome($)} />
              <Button
                key="welcome-ask"
                label={ask ? '☑ ถามทุกครั้งที่เปิด session ใหม่' : '☐ ถามทุกครั้งที่เปิด session ใหม่'}
                onPress={async () => {
                  await update($, askOnStart, () => !ask)
                  await $.store.set(STORE_ASK, !ask)
                }}
              />
            </Box>
          </Box>
        ) : (
          <Text bold>เปิด/ปิด Skill</Text>
        )}
        <Text dimColor>
          {all.length === 0
            ? 'กำลังโหลดรายการ skill…'
            : `ปิดอยู่ ${all.filter(s => offSet.has(s.name)).length} จาก ${all.length} ตัว`}
        </Text>
        <Input
          key="search"
          label="ค้นหา"
          placeholder="พิมพ์ชื่อ คำอธิบาย หรือแหล่งที่มา"
          value={q}
          submitLabel="ค้นหา"
          onInput={value => void update($, query, () => value)}
          onSubmit={value => void update($, query, () => value)}
        />
        <Box flexDirection="row" gap={1} flexWrap="wrap">
          <Button
            key="enable-all"
            label={`เปิด${scope}`}
            onPress={() => setDisabled($, list => list.filter(n => !shownNames.includes(n)))}
          />
          <Button
            key="disable-all"
            label={`ปิด${scope}`}
            onPress={() => setDisabled($, list => [...list, ...shownNames])}
          />
          <Button
            key="refresh"
            label="รีเฟรชรายการ"
            onPress={async () => {
              const list = await loadSkills($)
              await update($, skills, () => list)
            }}
          />
          {q ? (
            <Button key="clear-search" label="ล้างคำค้น" onPress={() => update($, query, () => '')} />
          ) : null}
        </Box>
        <Box flexDirection="row" gap={1} flexWrap="wrap">
          <Text>session ใหม่:</Text>
          {START_MODES.map(m => (
            <Button
              key={`start:${m.id}`}
              label={`${mode === m.id ? '◉' : '○'} ${m.label}`}
              onPress={async () => {
                await update($, startMode, () => m.id)
                await $.store.set(STORE_START_MODE, m.id)
                await $.store.delete(STORE_PERSIST)
                if (m.id === 'remember') {
                  await $.store.set(STORE_DISABLED, await read($, disabled))
                } else {
                  await $.store.delete(STORE_DISABLED)
                }
                $.ui.toast(`session ถัดไป: ${m.label}`)
              }}
            />
          ))}
          <Button
            key="ask-toggle"
            label={ask ? '☑ ถามก่อนเริ่ม' : '☐ ถามก่อนเริ่ม'}
            onPress={async () => {
              await update($, askOnStart, () => !ask)
              await $.store.set(STORE_ASK, !ask)
            }}
          />
        </Box>
        {all.length > 0 && shown.length === 0 && <Text dimColor>ไม่พบ skill ที่ตรงกับคำค้น</Text>}
        <Box flexDirection="column">
          <Text bold>ที่ฉันติดตั้งเอง ({mine.length})</Text>
          {all.length > 0 && mine.length === 0 && <Text dimColor>(ไม่มี)</Text>}
          {entries(mine, 'mine')}
        </Box>
        {defaults.length > 0 && (
          <Box flexDirection="column">
            <Button
              key="default-folder"
              label={`${isFolderShown ? '📂' : '📁'} ${DEFAULT_FOLDER} (${defaults.length} ตัว${defaultsOff ? `, ปิด ${defaultsOff}` : ''})${q ? '' : isFolderShown ? '  — กดเพื่อพับ' : '  — กดเพื่อเปิด'}`}
              onPress={() => update($, isDefaultOpen, open => !open)}
            />
            {isFolderShown && <Box flexDirection="column" marginLeft={2}>{entries(defaults, 'default')}</Box>}
          </Box>
        )}
        <Text dimColor>
          วิธีบังคับ: ปฏิเสธการเรียก Skill tool, แทนเนื้อหา skill ด้วยข้อความ "ถูกปิด", ตัดออกจากรายการที่ส่งให้โมเดล
          และแนบบันทึกทุก prompt (ถอด skill ออกจาก session จริงไม่ได้)
        </Text>
      </Box>
    )
  })
}
