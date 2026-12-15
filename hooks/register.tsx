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
// พิมพ์ ">sk" ติดกัน (ไม่มี /) เพื่อใช้งานโดยไม่ส่งอะไรให้โมเดล: "sk" เฉยๆ หรือ "> sk" ไม่นับ
const QUICK = /^>sk(?:\s+([\s\S]*))?$/i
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

// ── ภาษา: ข้อความทั้งหมดอยู่ใน locales/<code>.json (เพิ่มภาษาใหม่ได้ด้วยการเพิ่มไฟล์) ──
type Dict = Record<string, string>
const LOCALE_DIR = 'locales'
const STORE_LANG = 'lang'
const DEFAULT_LANG = 'th'
const lang = atom({ plugin: 'switch-skill', key: 'lang' } as const, DEFAULT_LANG as string)
let DICTS: Record<string, Dict> = {}
let LANG = DEFAULT_LANG
let localesLoading: Promise<void> | undefined

/** อ่านไฟล์ภาษาทุกไฟล์ในโฟลเดอร์ locales ครั้งเดียว (อ่านไม่ได้: ลองใหม่ครั้งหน้า) */
async function ensureLocales($: EngineInterface): Promise<void> {
  if (!localesLoading) {
    localesLoading = (async () => {
      const dir = `${$.plugin.root}/${LOCALE_DIR}`
      const found: Record<string, Dict> = {}
      for (const entry of await $.fs.list(dir)) {
        if (!entry.name.endsWith('.json')) continue
        try {
          const parsed = JSON.parse(await $.fs.read(`${dir}/${entry.name}`)) as unknown
          if (parsed && typeof parsed === 'object') found[entry.name.slice(0, -5)] = parsed as Dict
        } catch {
          // ไฟล์ภาษาเสีย: ข้ามไฟล์นั้น
        }
      }
      DICTS = found
    })().catch(() => {
      localesLoading = undefined
    })
  }
  await localesLoading
}

/** ข้อความตามภาษาที่เลือก แทน {ชื่อ} ด้วยค่า; ไม่มีในภาษานั้นใช้ภาษาไทย แล้วค่อยใช้ชื่อคีย์ */
export function t(key: string, vars: Record<string, string | number> = {}): string {
  const text = DICTS[LANG]?.[key] ?? DICTS[DEFAULT_LANG]?.[key] ?? key
  return text.replace(/\{(\w+)\}/g, (all, name: string) => (name in vars ? String(vars[name]) : all))
}

/** ภาษาที่มีให้เลือก: รหัส + ชื่อจาก "_name" ในไฟล์ */
function languages(): { code: string; name: string }[] {
  return Object.keys(DICTS)
    .sort((a, b) => (a === DEFAULT_LANG ? -1 : b === DEFAULT_LANG ? 1 : a.localeCompare(b)))
    .map(code => ({ code, name: DICTS[code]?._name ?? code }))
}

async function useLang($: EngineInterface): Promise<void> {
  await ensureLocales($)
  LANG = await read($, lang)
}

async function chooseLang($: EngineInterface, code: string): Promise<void> {
  await update($, lang, () => code)
  LANG = code
  await $.store.set(STORE_LANG, code)
}

// session ใหม่เริ่มแบบไหน
type StartMode = 'default-only' | 'remember' | 'all'
const START_MODES: StartMode[] = ['default-only', 'remember', 'all']
const startLabel = (id: string) => t(`start.${id}`)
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
// หน้าเลือก skill รอเปิดอยู่: Claude Code ไม่วางหน้าต่างที่เปิดเองในเทอร์มินัลที่แคบกว่า 144 คอลัมน์
const isPaneWaiting = atom({ plugin: 'switch-skill', key: 'isPaneWaiting' } as const, false)
// นับทุกครั้งที่ตั้งค่า session เสร็จ: แถบที่วาดไปก่อนหน้านั้นจะวาดใหม่
const readyCount = atom({ plugin: 'switch-skill', key: 'readyCount' } as const, 0)
// ข้อความที่พิมพ์ค้างไว้ตอนกด Tab ไปหน้าต่าง (คืนให้เมื่อหน้าต่างปิดหรือเสียโฟกัส)
const draftText = atom({ plugin: 'switch-skill', key: 'draftText' } as const, '')
const bandHidden = atom({ plugin: 'switch-skill', key: 'bandHidden' } as const, '')
// ข้อความแรกของ session ใหม่ที่พักไว้ จนกว่าจะกด "เริ่มใช้งาน"
const heldPrompt = atom({ plugin: 'switch-skill', key: 'heldPrompt' } as const, '')
// skill ที่ผู้ใช้เพิ่งเปิดจากหน้าต่าง: บอก Claude ให้เรียกใช้ในข้อความถัดไป
const useNext = atom({ plugin: 'switch-skill', key: 'useNext' } as const, [] as string[])
// skill ที่ตั้งไว้ว่า "เปิดแล้วใช้เลย" (ค่าที่ผู้ใช้เลือกเอง; ตัวที่ไม่ได้เลือกใช้ค่าเดาจากคำอธิบาย)
const STORE_AUTO_USE = 'autoUse'
const autoUse = atom({ plugin: 'switch-skill', key: 'autoUse' } as const, {} as Record<string, boolean>)
const isAutoUseOpen = atom({ plugin: 'switch-skill', key: 'isAutoUseOpen' } as const, false)

// คำอธิบายที่บอกว่าเป็น skill แบบ "โหมด" (เปลี่ยนวิธีตอบทั้งแชท): ต้องถูกเรียกก่อนจึงจะมีผล
const MODE_LIKE =
  /\b(switch(es)?|chang(e|es)) (all |every |the )?(replies|responses|answers|style|tone)\b|\b(talk|speak|reply|respond) (like|in the style)\b|\bwhenever the user (says|asks for) .{0,60}\bmode\b|\bpersona\b|ทุกคำตอบ|ตอบแบบ|พูดแบบ|โหมด/i

/** เดาจากคำอธิบายว่าเป็น skill แบบโหมดไหม (ใช้เป็นค่าเริ่มต้นเท่านั้น ผู้ใช้แก้เองได้) */
export function looksLikeMode(description: string): boolean {
  return MODE_LIKE.test(description)
}

/** เปิด skill นี้แล้วควรสั่งให้ Claude เรียกใช้เลยไหม: ค่าที่ผู้ใช้เลือกก่อน ไม่มีก็เดาจากคำอธิบาย */
export function wantsUse(
  skill: { name: string; description: string },
  explicit: Readonly<Record<string, boolean>>,
): boolean {
  const chosen = explicit[skill.name]
  return typeof chosen === 'boolean' ? chosen : looksLikeMode(skill.description)
}

async function loadAutoUse($: EngineInterface): Promise<void> {
  const raw = await $.store.get(STORE_AUTO_USE)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return
  const map: Record<string, boolean> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (typeof v === 'boolean') map[k] = v
  await update($, autoUse, () => map)
}

async function setAutoUse($: EngineInterface, name: string, value: boolean): Promise<void> {
  const next = { ...(await read($, autoUse)), [name]: value }
  await update($, autoUse, () => next)
  await $.store.set(STORE_AUTO_USE, next)
}

// skill ที่เพิ่งถูกปิดระหว่าง session: บอก Claude ให้เลิกทำตามในข้อความถัดไป
const stopNext = atom({ plugin: 'switch-skill', key: 'stopNext' } as const, [] as string[])
// ── ชุด skill ที่ตั้งชื่อเอง + ชุดเริ่มต้นของแต่ละโปรเจกต์ (จำข้าม session ใน $.store) ──
// ชุดจำ skill ที่ "เปิด" (on): skill ที่ติดตั้งทีหลังจึงปิดอยู่ในชุดเดิม
// ชุดจากเวอร์ชันก่อนจำตัวที่ "ปิด" (off) — แปลงเป็น on ให้ตอนโหลด
type Preset = { name: string; on?: string[]; off?: string[] }

/** skill ที่ต้องปิดเมื่อใช้ชุดนี้ */
export function presetOff(p: Preset, allNames: readonly string[]): string[] {
  if (p.on) return allNames.filter(n => !p.on!.includes(n))
  return [...(p.off ?? [])]
}
const STORE_PRESETS = 'presets'
const STORE_PROJECTS = 'projectPresets'
const PRESET_NONE = '-'
const presets = atom({ plugin: 'switch-skill', key: 'presets' } as const, [] as Preset[])
const projectPresets = atom({ plugin: 'switch-skill', key: 'projectPresets' } as const, {} as Record<string, string>)
const cwd = atom({ plugin: 'switch-skill', key: 'cwd' } as const, '')
const isNaming = atom({ plugin: 'switch-skill', key: 'isNaming' } as const, false)
const presetDraft = atom({ plugin: 'switch-skill', key: 'presetDraft' } as const, '')
// ชุดที่กำลังเปลี่ยนชื่อ ('' = ไม่มี) และชื่อที่พิมพ์อยู่
const renaming = atom({ plugin: 'switch-skill', key: 'renaming' } as const, '')
const renameDraft = atom({ plugin: 'switch-skill', key: 'renameDraft' } as const, '')
// ชุดที่กำลังแก้ ('' = ไม่ได้แก้) และสวิตช์ก่อนเริ่มแก้ (ไว้คืนตอนยกเลิก)
const editingSet = atom({ plugin: 'switch-skill', key: 'editingSet' } as const, '')
const editBackup = atom({ plugin: 'switch-skill', key: 'editBackup' } as const, [] as string[])
// skill ที่เพิ่งติดตั้งและยังไม่อยู่ในชุดไหน (แจ้งในหน้าหลักจนกว่าจะกด ✕)
const newSkills = atom({ plugin: 'switch-skill', key: 'newSkills' } as const, [] as string[])
// กล่องคำอธิบาย token ใต้หัวหน้าต่าง (แตะ ⓘ เพื่อเปิด/ปิด)
const isTokenInfoOpen = atom({ plugin: 'switch-skill', key: 'isTokenInfoOpen' } as const, false)
// หน้าประวัติและสถิติ
type UsageStat = { count: number; last: number }
type UsageEvent = { name: string; at: number }
// ปุ่มที่มีกรอบโฟกัสอยู่ในหน้าต่าง (เทอร์มินัล) และสิ่งที่ Space ทำกับสวิตช์แต่ละตัว
const paneFocus = atom({ plugin: 'switch-skill', key: 'paneFocus' } as const, '')
const SPACE_ACTIONS = new Map<string, () => unknown>()
// ชื่อ folder: Space สลับสวิตช์ของ folder แต่ Enter ยังเปิด/พับ (ไม่ใช่ "เริ่มใช้งาน")
const FOLDER_KEYS = new Set<string>()
const isStatsOpen = atom({ plugin: 'switch-skill', key: 'isStatsOpen' } as const, false)
const statsSort = atom({ plugin: 'switch-skill', key: 'statsSort' } as const, 'tokens')
const usageStats = atom({ plugin: 'switch-skill', key: 'usageStats' } as const, {} as Record<string, UsageStat>)
const usageHistory = atom({ plugin: 'switch-skill', key: 'usageHistory' } as const, [] as UsageEvent[])
const statsSince = atom({ plugin: 'switch-skill', key: 'statsSince' } as const, 0)

function readPresets(value: unknown): Preset[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((p): Preset[] => {
    const name = typeof p?.name === 'string' ? p.name : ''
    const on = strings(p?.on)
    const off = strings(p?.off)
    if (!name) return []
    if (on) return [{ name, on }]
    return off ? [{ name, off }] : []
  })
}

function readProjects(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value).filter(([, v]) => typeof v === 'string')) as Record<string, string>
}

async function loadPresets($: EngineInterface): Promise<void> {
  let list = readPresets(await $.store.get(STORE_PRESETS))
  const projects = readProjects(await $.store.get(STORE_PROJECTS))
  // ชุดแบบเก่า (จำตัวที่ปิด): แปลงเป็นจำตัวที่เปิด ด้วยรายการ skill ตอนนี้ แล้วบันทึกกลับ
  if (list.some(p => !p.on)) {
    const all = await loadSkills($)
    if (all.length > 0) {
      const names = all.map(x => x.name)
      list = list.map(p => (p.on ? p : { name: p.name, on: names.filter(n => !(p.off ?? []).includes(n)) }))
      await $.store.set(STORE_PRESETS, list)
    }
  }
  await update($, presets, () => list)
  await update($, projectPresets, () => projects)
}

/** บันทึกสวิตช์ตอนนี้เป็นชุดชื่อ name (ชื่อซ้ำ = บันทึกทับ) */
async function savePreset($: EngineInterface, rawName: string): Promise<boolean> {
  const name = rawName.trim().slice(0, 40)
  if (!name) return false
  const offNow = new Set(await read($, disabled))
  let all = (await read($, skills)) as readonly SkillInfo[]
  if (all.length === 0) all = await loadSkills($)
  const on = all.map(x => x.name).filter(n => !offNow.has(n)).sort()
  const list = (await read($, presets)).filter(p => p.name !== name)
  const next: Preset[] = [...list, { name, on }]
  await update($, presets, () => next)
  await $.store.set(STORE_PRESETS, next)
  return true
}

/** บันทึกสวิตช์ตอนนี้ลงชุดที่มีอยู่ (คงลำดับและชื่อ) */
async function overwritePreset($: EngineInterface, name: string): Promise<void> {
  const offNow = new Set(await read($, disabled))
  let all = (await read($, skills)) as readonly SkillInfo[]
  if (all.length === 0) all = await loadSkills($)
  const on = all.map(x => x.name).filter(n => !offNow.has(n)).sort()
  const next = (await read($, presets)).map(p => (p.name === name ? { name, on } : p))
  await update($, presets, () => next)
  await $.store.set(STORE_PRESETS, next)
}

async function deletePreset($: EngineInterface, name: string): Promise<void> {
  const next = (await read($, presets)).filter(p => p.name !== name)
  await update($, presets, () => next)
  await $.store.set(STORE_PRESETS, next)
  if ((await read($, editingSet)) === name) await update($, editingSet, () => '')
  // โปรเจกต์ที่ผูกกับชุดนี้ กลับไปใช้ค่าเริ่มต้น
  const projects = Object.fromEntries(Object.entries(await read($, projectPresets)).filter(([, v]) => v !== name))
  await update($, projectPresets, () => projects)
  await $.store.set(STORE_PROJECTS, projects)
}

/** เปลี่ยนชื่อชุด (โปรเจกต์ที่ผูกไว้ตามไปด้วย); ชื่อซ้ำกับชุดอื่น = ไม่เปลี่ยน */
async function renamePreset($: EngineInterface, from: string, rawTo: string): Promise<'ok' | 'empty' | 'taken' | 'same'> {
  const to = rawTo.trim().slice(0, 40)
  if (!to) return 'empty'
  if (to === from) return 'same'
  const list = await read($, presets)
  if (list.some(p => p.name === to)) return 'taken'
  const next = list.map(p => (p.name === from ? { ...p, name: to } : p))
  await update($, presets, () => next)
  await $.store.set(STORE_PRESETS, next)
  const projects = Object.fromEntries(Object.entries(await read($, projectPresets)).map(([k, v]) => [k, v === from ? to : v]))
  await update($, projectPresets, () => projects)
  await $.store.set(STORE_PROJECTS, projects)
  if ((await read($, editingSet)) === from) await update($, editingSet, () => to)
  return 'ok'
}

async function setProjectPreset($: EngineInterface, name: string): Promise<void> {
  const dir = await read($, cwd)
  if (!dir) return
  const projects = { ...(await read($, projectPresets)) }
  if (name === PRESET_NONE) delete projects[dir]
  else projects[dir] = name
  await update($, projectPresets, () => projects)
  await $.store.set(STORE_PROJECTS, projects)
}

function folderName(dir: string): string {
  return dir.replace(/\/+$/, '').split('/').pop() || dir
}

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
// skill ของ Anthropic ที่ terminal ดาวน์โหลดจากบัญชี claude.ai (~/.claude/skills/synced) มาในชื่อไม่มี prefix
// แอปเดสก์ท็อปให้มาเป็น anthropic-skills:<ชื่อ> ชื่อที่เคยเห็นแบบนั้นจึงนับเป็นของ Anthropic ด้วย
const ANTHROPIC_SYNCED = new Set([
  'android-widget-builder', 'built-in-browser', 'chrome-browser', 'computer-use', 'consolidate-memory',
  'deep-research', 'docs', 'docx', 'explain-usage', 'google-workspace', 'import-memory',
  'iphone-widget-builder', 'morning', 'pdf', 'pptx', 'setup-claude', 'setup-cowork', 'skill-creator', 'xlsx',
])

/** จำชื่อ anthropic-skills:<ชื่อ> ที่เคยเห็น เพื่อจำ skill เดียวกันที่มาแบบ sync */
export function learnAnthropicNames(names: readonly string[]): void {
  for (const n of names) if (n.startsWith('anthropic-skills:')) ANTHROPIC_SYNCED.add(n.slice('anthropic-skills:'.length))
}

export function isDefaultSkill(skill: SkillInfo): boolean {
  if (DEFAULT_SOURCES.has(skill.source)) return true
  if (skill.name.startsWith('anthropic-skills:') || skill.plugin?.startsWith('anthropic-skills')) return true
  // sync มาจากบัญชี (หรือได้จากรายการคำสั่งแบบ user) และชื่อตรงกับ skill ของ Anthropic
  if ((skill.source === 'syncedSkills' || skill.source === 'user') && ANTHROPIC_SYNCED.has(skill.name)) return true
  if (MINE_SOURCES.has(skill.source)) return false
  // ไม่มีชื่อ plugin นำหน้าและไม่ได้มาจากโฟลเดอร์ของผู้ใช้ = skill ในตัวของ Claude Code
  return !skill.name.includes(':')
}

const SOURCE_LABEL: Record<string, string> = {
  builtin: 'source.system',
  'built-in': 'source.system',
  bundled: 'source.system',
  user: 'source.mine',
  userSettings: 'source.mine',
  projectSettings: 'source.project',
  policySettings: 'source.org',
  syncedSkills: 'source.synced',
}

function sourceLabel(skill: SkillInfo): string {
  const key = SOURCE_LABEL[skill.source]
  const label = key ? t(key) : skill.source === 'mcp' ? 'MCP' : skill.source
  return skill.plugin && skill.source === 'plugin' ? `plugin: ${skill.plugin}` : label
}

function shortName(name: string): string {
  const parts = name.split(':')
  return parts[parts.length - 1] ?? name
}

/** ชื่อที่ถูกเรียก (อาจมี / นำหน้า หรือไม่มี prefix ของ plugin) ตรงกับตัวที่ถูกปิดไหม */
export function matchDisabled(
  called: string,
  list: readonly string[],
  known: readonly string[] = [],
): string | undefined {
  const name = called.trim().replace(/^\//, '')
  const exact = list.find(d => d === name)
  if (exact) return exact
  // มี skill ชื่อนี้ตรง ๆ และไม่ได้ถูกปิด: ห้ามเทียบชื่อสั้น
  if (known.includes(name)) return undefined
  // ชื่อฝั่งใดฝั่งหนึ่งไม่มี prefix ของ plugin: เทียบชื่อสั้น
  return list.find(
    d => (!name.includes(':') || !d.includes(':')) && shortName(d) === shortName(name),
  )
}

/** ตัดรายการ skill ที่ถูกปิดออกจากข้อความ skill_listing ("- name: description" ต่อบรรทัด) */
export function filterListing(
  text: string,
  list: readonly string[],
  known: readonly string[] = [],
): string {
  if (list.length === 0) return text
  const lines = text.split('\n')
  const kept: string[] = []
  let isSkipping = false
  for (const line of lines) {
    const item = /^- ([^\s:][^\s]*?):(\s|$)/.exec(line)
    if (item) {
      isSkipping = matchDisabled(item[1] ?? '', list, known) !== undefined
    } else if (!/^\s/.test(line)) {
      isSkipping = false
    }
    if (!isSkipping) kept.push(line)
  }
  return kept.join('\n')
}

/** token ที่ skill ใช้ในรายการที่ส่งให้ Claude: ค่าจริงถ้ารู้ ไม่รู้ก็ประมาณจากชื่อและคำอธิบาย */
export function tokensOf(skill: SkillInfo): number {
  if (typeof skill.tokens === 'number') return skill.tokens
  return Math.ceil((skill.name.length + skill.description.length) / 4) + 4
}

/** 12345 -> "12,345" */
export function groupDigits(n: number): string {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

const escapeXml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** ไอคอน ⓘ ที่ชี้เมาส์แล้วขึ้นข้อความ (ใช้ <title> ของ SVG) */
function infoIconSvg(tip: string): string {
  const c = '#8a8a8a'
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16">` +
    `<title>${escapeXml(tip)}</title>` +
    `<rect width="16" height="16" fill="transparent"/>` +
    `<circle cx="8" cy="8" r="6.8" fill="none" stroke="${c}" stroke-width="1.3"/>` +
    `<circle cx="8" cy="4.9" r="0.95" fill="${c}"/>` +
    `<rect x="7.3" y="6.7" width="1.4" height="5" rx="0.7" fill="${c}"/>` +
    `</svg>`
  )
}

/** ชื่อเต็มของ skill ทั้งหมดที่มี (ไม่เรียก session.usage เพราะใช้ตอนสร้างรายการ skill อยู่) */
async function knownNames($: EngineInterface): Promise<string[]> {
  const names = new Set(((await read($, skills)) as readonly SkillInfo[]).map(s => s.name))
  try {
    for (const c of await $.command.list()) {
      if (c.source === 'builtin' || (c.source === 'plugin' && !c.name.includes(':'))) continue
      names.add(c.name)
    }
  } catch {
    // อ่านรายการคำสั่งไม่ได้: ใช้เท่าที่โหลดไว้
  }
  return [...names]
}

async function loadSkills($: EngineInterface): Promise<SkillInfo[]> {
  try {
    const known = await $.store.get('knownSkills')
    if (Array.isArray(known)) learnAnthropicNames(known.filter((x): x is string => typeof x === 'string'))
  } catch {
    // ไม่มีรายการเดิม: ใช้รายชื่อตั้งต้น
  }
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
        tokens: typeof s.tokens === 'number' ? s.tokens : undefined,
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
  await loadAutoUse($)
  await update($, askOnStart, () => true)
  if ((await $.store.get(STORE_ASK)) === false) await update($, askOnStart, () => false)
  if (saved) {
    await loadPresets($)
    const list = strings(saved.disabled)
    if (list && (await read($, disabled)).length === 0) await update($, disabled, () => list)
    const initial = strings(saved.initial)
    if (initial) await update($, initialOff, () => initial)
  } else {
    let list: string[] = []
    await loadPresets($)
    const dir = await read($, cwd)
    const projectName = dir ? (await read($, projectPresets))[dir] : undefined
    const projectSet = projectName ? (await read($, presets)).find(p => p.name === projectName) : undefined
    if (projectSet) {
      let all = (await read($, skills)) as readonly SkillInfo[]
      if (all.length === 0) {
        all = await loadSkills($)
        await update($, skills, () => [...all])
      }
      list = presetOff(projectSet, all.map(x => x.name))
    } else if (mode === 'remember') {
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
    if (isRestored) await update($, readyCount, n => n + 1)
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
  // ตัวที่เพิ่งเปิดและตั้งไว้ว่า "เปิดแล้วใช้เลย": ให้ Claude เรียกใช้ในข้อความถัดไป (ไม่นับตอนแก้ชุด)
  const newlyOn = before.filter(n => !after.includes(n))
  let queued: string[] = []
  if (newlyOn.length > 0 && !(await read($, editingSet))) {
    const explicit = await read($, autoUse)
    const info = (await read($, skills)) as readonly SkillInfo[]
    queued = newlyOn.filter(n =>
      wantsUse({ name: n, description: info.find(x => x.name === n)?.description ?? '' }, explicit),
    )
  }
  await update($, useNext, l => [...new Set([...l.filter(n => !after.includes(n)), ...queued])])
  if (queued.length > 0) $.ui.toast(t('toast.useNext', { name: queued.map(shortName).join(', ') }))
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
  await useLang($)
  const title = (await read($, isWelcome)) ? t('pane.welcomeTitle') : t('pane.title')
  // เทอร์มินัล: เปิดแบบกล่องโต้ตอบ ลูกศรขึ้นลงเดินไปตามปุ่มได้ (Esc ปิด, toast รอจนปิดหน้าต่าง)
  const surfaces = await $.session.surfaces().catch(() => [] as string[])
  const isTerminal = surfaces.length > 0 && surfaces.every(x => x === 'terminal')
  const args = isTerminal
    ? { id: PANE, title, focus: true as const, closeOnEscape: true as const, holdToasts: true as const }
    : focus
      ? { id: PANE, title, focus: true as const }
      : { id: PANE, title }
  const opened = await $.ui.open(args)
  await update($, isPaneWaiting, () => !opened.isPlaced)
  // โฟกัสเป็นแค่คำขอ: แอปให้เฉพาะตอนช่องพิมพ์ว่าง แต่ข้อความที่ถูก drop (">sk") ถูกคืนกลับช่องพิมพ์
  // จึงล้าง ">sk" ออกก่อน แล้วขอซ้ำ (เฉพาะถ้าหน้าต่างยังเปิดอยู่และยังไม่ได้โฟกัส)
  if (args.focus) {
    try {
      $.clock.after(250, async () => {
        try {
          // ผู้ใช้ปิดไปแล้ว (ไม่อยู่ในรายการ) หรือได้โฟกัสแล้ว: ไม่ต้องทำอะไร
          const mine = (await $.ui.panes()).find(x => x.id === PANE)
          if (!mine || mine.isFocused) return
          // ล้างเฉพาะคำสั่งของเราเอง ข้อความอื่นที่ผู้ใช้พิมพ์อยู่ไม่แตะ
          if (isTerminal && QUICK.test((await $.prompt.read()).text.trim())) {
            await $.prompt.fill({ text: '', mode: 'replace' })
          }
          await $.ui.open(args)
        } catch {
          // เปิดไม่ได้: ข้าม
        }
      })
    } catch {
      // ตั้งเวลาไม่ได้: ใช้ผลการเปิดครั้งแรก
    }
  }
  return opened.isPlaced
}

/** หา skill จากคำที่พิมพ์: all, ชื่อเต็ม, ชื่อสั้น หรือชื่อกลุ่ม (plugin) */
export function resolveTargets(
  word: string,
  all: readonly SkillInfo[],
): { names: string[]; label: string } | { error: string } {
  const w = word.trim().replace(/^\//, '').toLowerCase()
  if (!w) return { error: t('resolve.needName') }
  if (w === 'all' || w === 'ทั้งหมด') return { names: all.map(s => s.name), label: t('resolve.all') }
  const exact = all.filter(s => s.name.toLowerCase() === w)
  if (exact.length) return { names: exact.map(s => s.name), label: exact[0]!.name }
  const group = all.filter(s => s.name.toLowerCase().startsWith(`${w}:`))
  if (group.length > 1) return { names: group.map(s => s.name), label: t('resolve.group', { name: w, count: group.length }) }
  const short = all.filter(s => shortName(s.name).toLowerCase() === w)
  if (short.length === 1) return { names: [short[0]!.name], label: short[0]!.name }
  if (group.length === 1) return { names: [group[0]!.name], label: group[0]!.name }
  if (short.length > 1) {
    return { error: t('resolve.ambiguous', { word, list: short.map(s => s.name).join(', ') }) }
  }
  const near = all.filter(s => s.name.toLowerCase().includes(w)).slice(0, 5)
  return {
    error: near.length
      ? t('resolve.didYouMean', { word, list: near.map(s => s.name).join(', ') })
      : t('resolve.notFound', { word }),
  }
}

const help = () => t('help')

async function runArgs($: EngineInterface, args: string): Promise<string | undefined> {
  const [verb = '', ...rest] = args.trim().split(/\s+/)
  const action = verb.toLowerCase()
  if (!action) return undefined
  if (action === 'help' || action === 'ช่วย') return help()
  if (action === 'lang' || action === 'ภาษา') {
    const code = (rest[0] ?? '').toLowerCase()
    const list = languages()
    const hit = list.find(l => l.code === code)
    if (!hit) return t('cmd.langUnknown', { code, list: list.map(l => `${l.code} (${l.name})`).join(', ') })
    await chooseLang($, hit.code)
    return t('cmd.langSet', { name: hit.name })
  }
  if (action === 'set' || action === 'ชุด') {
    await loadPresets($)
    const list = await read($, presets)
    const want = rest.join(' ').trim()
    if (!list.length) return t('cmd.setNone')
    if (!want) return t('cmd.setList', { list: list.map(p => `  • ${p.name}`).join('\n') })
    const lower = want.toLowerCase()
    const hit =
      list.find(p => p.name === want) ??
      list.find(p => p.name.toLowerCase() === lower) ??
      (() => {
        const starts = list.filter(p => p.name.toLowerCase().startsWith(lower))
        return starts.length === 1 ? starts[0] : undefined
      })()
    if (!hit) return t('cmd.setUnknown', { name: want, list: list.map(p => p.name).join(', ') })
    // อ่านรายการล่าสุดทุกครั้ง: skill ที่ติดตั้งระหว่าง session ต้องถูกปิดตามชุดด้วย
    const all = await loadSkills($)
    await update($, skills, () => [...all])
    await setDisabled($, () => presetOff(hit, all.map(x => x.name)))
    const now = await getDisabled($)
    return t('cmd.setApplied', { name: hit.name, on: all.length - now.filter(n => all.some(x => x.name === n)).length, total: all.length })
  }
  const off = await getDisabled($)
  if (action === 'list' || action === 'ls') {
    return off.length ? `${t('list.off', { count: off.length })}\n${off.map(n => `  ⬜ ${n}`).join('\n')}` : t('status.allOn')
  }
  const isOn = ['on', 'enable', 'เปิด'].includes(action)
  const isOff = ['off', 'disable', 'ปิด'].includes(action)
  if (!isOn && !isOff) return `${t('cmd.unknown', { verb })}\n\n${help()}`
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
    results.push(t(isOn ? 'cmd.turnedOn' : 'cmd.turnedOff', { label: found.label }))
  }
  const now = await getDisabled($)
  results.push(now.length ? t('status.offCount', { count: now.length }) : t('status.allOn'))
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
  if (nowOff.length) parts.push(t('note.off', { list: nowOff.join(', ') }))
  if (nowOn.length) parts.push(t('note.on', { list: nowOn.join(', ') }))
  return parts.length ? `[switch-skill] ${parts.join(' / ')}` : ''
}

const STORE_KNOWN = 'knownSkills'
const STORE_USAGE = 'usage'
const STORE_HISTORY = 'history'
const STORE_SINCE = 'statsSince'
const HISTORY_KEEP = 30

function readUsage(value: unknown): Record<string, UsageStat> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: Record<string, UsageStat> = {}
  for (const [k, v] of Object.entries(value as Record<string, any>)) {
    if (typeof v?.count === 'number' && typeof v?.last === 'number') out[k] = { count: v.count, last: v.last }
  }
  return out
}

function readHistory(value: unknown): UsageEvent[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((x: any) => (typeof x?.name === 'string' && typeof x?.at === 'number' ? [{ name: x.name, at: x.at }] : []))
}

/** โหลดสถิติจาก store เข้า state (หน้าต่างอ่านจาก state) */
async function loadStats($: EngineInterface): Promise<void> {
  const usage = readUsage(await $.store.get(STORE_USAGE))
  const history = readHistory(await $.store.get(STORE_HISTORY))
  const since = await $.store.get(STORE_SINCE)
  await update($, usageStats, () => usage)
  await update($, usageHistory, () => history)
  await update($, statsSince, () => (typeof since === 'number' ? since : 0))
}

/** นับว่า skill ถูกใช้ (โหลดเนื้อหา): เก็บในเครื่อง ไม่ส่งให้ Claude */
async function recordUse($: EngineInterface, called: string): Promise<void> {
  const raw = called.trim().replace(/^\//, '')
  if (!raw) return
  const all = (await read($, skills)) as readonly SkillInfo[]
  // ชื่อที่เรียกอาจไม่มี prefix ของ plugin: เทียบกับชื่อเต็มในรายการ
  const name = all.find(x => x.name === raw)?.name ?? matchDisabled(raw, all.map(x => x.name)) ?? raw
  const now = await $.clock.now()
  const usage = readUsage(await $.store.get(STORE_USAGE))
  const prev = usage[name]
  usage[name] = { count: (prev?.count ?? 0) + 1, last: now }
  const history = [{ name, at: now }, ...readHistory(await $.store.get(STORE_HISTORY))].slice(0, HISTORY_KEEP)
  await $.store.set(STORE_USAGE, usage)
  await $.store.set(STORE_HISTORY, history)
  if (typeof (await $.store.get(STORE_SINCE)) !== 'number') await $.store.set(STORE_SINCE, now)
  await loadStats($)
}

/** เวลาที่ผ่านมา เช่น "5 นาทีก่อน" */
export function agoText(ms: number): string {
  const min = Math.floor(Math.max(0, ms) / 60000)
  if (min < 1) return t('time.justNow')
  if (min < 60) return t('time.minutes', { n: min })
  const hr = Math.floor(min / 60)
  if (hr < 24) return t('time.hours', { n: hr })
  return t('time.days', { n: Math.floor(hr / 24) })
}

/** skill ที่เพิ่งติดตั้ง (ไม่เคยเห็นมาก่อน): ถ้ามีชุดอยู่ แจ้งว่ายังไม่อยู่ในชุดไหน */
async function checkNewSkills($: EngineInterface): Promise<void> {
  let all = (await read($, skills)) as readonly SkillInfo[]
  if (all.length === 0) {
    all = await loadSkills($)
    if (all.length === 0) return
    await update($, skills, () => [...all])
  }
  const names = all.map(x => x.name)
  const raw = await $.store.get(STORE_KNOWN)
  const known = Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : undefined
  await $.store.set(STORE_KNOWN, [...new Set([...(known ?? []), ...names])].sort())
  if (!known) return // ครั้งแรก: จำไว้เฉย ๆ
  const fresh = names.filter(n => !known.includes(n))
  if (fresh.length === 0) return
  await loadPresets($)
  const list = await read($, presets)
  const outside = fresh.filter(n => !list.some(p => p.on?.includes(n)))
  if (list.length === 0 || outside.length === 0) return
  await update($, newSkills, l => [...new Set([...l, ...outside])])
  $.ui.toast(t('newSkills.toast', { list: outside.map(shortName).join(', ') }))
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
  $.ui.toast(t('toast.nextSession', { mode: startLabel(id) }))
}

// ดรอปดาวน์ในหน้าต่าง: ในเทอร์มินัลใช้ซ้าย/ขวาเลือกค่า แล้ว Enter ยืนยัน
const SELECT_KEYS = ['language', 'start-mode', 'stats-sort']

/**
 * ลูกศรในเทอร์มินัล: ขึ้น/ลงเดินทีละปุ่มเหมือน Tab / Shift+Tab เสมอ
 * (เดิมดรอปดาวน์กินลูกศรไว้เลือกค่าของตัวเอง โฟกัสจึงติดอยู่ที่นั่น)
 */
export function arrowAction(key: string, focused: string): string | undefined {
  if (key === 'down') return 'abovePrompt:next'
  if (key === 'up') return 'abovePrompt:previous'
  if (!SELECT_KEYS.includes(focused)) return undefined
  if (key === 'right') return 'abovePrompt:highlightNext'
  if (key === 'left') return 'abovePrompt:highlightPrevious'
  return undefined
}

/** ปุ่มคีย์บอร์ดในหน้าต่าง: true = จัดการแล้ว (ไม่ส่งต่อ) */
export async function paneKey($: EngineInterface, key: string, shift = false): Promise<boolean> {
  const focused = await read($, paneFocus)
  const action = SPACE_ACTIONS.get(focused)
  if ((key === 'space' || key === ' ') && action) {
    await action()
    return true
  }
  // หน้าเริ่ม session: Enter บนสวิตช์ (หรือไม่มีอะไรโฟกัส) = เริ่มใช้งาน ปุ่มอื่นกด Enter ได้ตามปกติ
  if (key === 'return' && !shift && (await read($, isWelcome)) && ((action && !FOLDER_KEYS.has(focused)) || !focused)) {
    await finishWelcome($)
    return true
  }
  return false
}

/** คืนข้อความที่พักไว้ ต่อด้วยสิ่งที่ผู้ใช้พิมพ์ไปแล้วหลังออกจากหน้าต่าง: true = ไม่มีอะไรค้างแล้ว */
async function restoreDraft($: EngineInterface): Promise<boolean> {
  const text = await read($, draftText)
  if (!text) return true
  const pane = (await $.ui.panes()).find(x => x.id === PANE)
  if (pane?.isFocused) return false
  const now = (await $.prompt.read()).text
  const filled = await $.prompt.fill({ text: text + now, mode: 'replace' })
  if (!filled.isFilled) return false
  await update($, draftText, () => '')
  return true
}

/** เฝ้าจนออกจากหน้าต่าง (Esc, คลิกที่อื่น หรือกดเริ่มใช้งาน) แล้วคืนข้อความ */
function watchDraft($: EngineInterface): void {
  const timer = $.clock.every(150, async () => {
    try {
      if (await restoreDraft($)) timer.cancel()
    } catch {
      // รอบนี้คืนไม่ได้: ลองใหม่รอบหน้า
    }
  })
}

async function finishWelcome($: EngineInterface): Promise<void> {
  await update($, isWelcome, () => false)
  const off = await read($, disabled)
  const total = (await read($, skills)).length
  $.ui.toast(t('toast.started', { on: Math.max(0, total - off.length), off: off.length }))
  await $.ui.close({ id: PANE })
  // ข้อความแรกที่พักไว้: ใส่กลับในช่องพิมพ์ให้ผู้ใช้กด Enter เอง (จะเป็นข้อความของผู้ใช้จริง)
  const held = await read($, heldPrompt)
  if (held) {
    await update($, heldPrompt, () => '')
    const filled = await $.prompt.fill({ text: held, mode: 'replace' }).catch(() => ({ isFilled: false, refusal: 'no_composer' as const }))
    if (filled.isFilled) {
      $.ui.toast(t('held.filled'))
    } else if (filled.refusal === 'unanswered') {
      // แอปไม่ตอบ อาจใส่ไปแล้ว: ไม่ส่งซ้ำ
      $.ui.toast(t('held.check'))
    } else {
      // ใส่ช่องพิมพ์ไม่ได้ (ไม่มีช่อง มีกล่องอื่นค้าง หรือ plugin อื่นกันไว้): ส่งต่อแทน ข้อความไม่หาย
      void $.prompt.submit({ text: held })
    }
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
    if (e.cwd) await update($, cwd, () => e.cwd)
    await ensureLocales($)
    const savedLang = await $.store.get(STORE_LANG)
    if (typeof savedLang === 'string' && DICTS[savedLang]) {
      await update($, lang, () => savedLang)
      LANG = savedLang
    }
    await $.command.register({
      name: COMMAND,
      description: t('cmd.description'),
      argumentHint: t('cmd.argHint'),
    })
    await getDisabled($)
    // mod โหลดใหม่ระหว่างที่พักข้อความไว้: เฝ้าต่อ
    if (await read($, draftText)) watchDraft($)
    try {
      await loadStats($)
    } catch {
      // ไม่มีสถิติ
    }
    try {
      await checkNewSkills($)
    } catch {
      // อ่านรายการ skill ไม่ได้: ข้ามการแจ้ง
    }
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
    await useLang($)
    const answer = await runArgs($, e.args)
    // ผลคำสั่งให้ผู้ใช้เห็นอย่างเดียว ไม่ส่งให้โมเดล (หมายเหตุการเปลี่ยนส่งแยกทาง prompt.submit)
    if (answer !== undefined) return { text: answer, isTextDisplayOnly: true }
    const isPlaced = await openManual($)
    const off = await getDisabled($)
    const summary = off.length
      ? t('status.offList', { count: off.length, list: off.join(', ') })
      : t('status.allOn')
    // เปิดหน้าต่างได้: ไม่ต้องมีข้อความในแชท
    if (isPlaced) return {}
    return { text: t('pane.noPane', { summary }), isTextDisplayOnly: true }
  }).catch(() => ({ text: t('pane.openFailed'), isTextDisplayOnly: true as const }))

  // ชั้น 1: ปฏิเสธการเรียก Skill tool ของตัวที่ถูกปิด
  on('tool.call', { tool: 'Skill' }, async ($, e, next) => {
    await useLang($)
    const hit = matchDisabled(e.skill, await getDisabled($), await knownNames($))
    if (hit) {
      return {
        deny: t('deny.tool', { name: hit }),
      }
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // เทอร์มินัล: จำปุ่มที่มีกรอบโฟกัส
  on('ui.focus', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    await update($, paneFocus, () => e.element ?? '')
    return next(e)
  }).catch(($, e, next) => next(e))

  // เทอร์มินัล: Tab ที่ช่องพิมพ์ ขณะหน้าต่างเปิดอยู่ = ย้ายโฟกัสไปหน้าต่าง
  // (กำลังเติมคำสั่งหรือชื่อไฟล์อยู่ หรือหน้าต่างไม่ได้เปิด: Tab ทำงานตามปกติของ Claude Code)
  on('ui.key', { component: 'Prompt', key: 'tab' }, async ($, e, next) => {
    if (e.shift || e.ctrl || e.meta || e.action?.startsWith('autocomplete:')) return next(e)
    const pane = (await $.ui.panes()).find(x => x.id === PANE)
    if (!pane || pane.isFocused) return next(e)
    const { text } = await $.prompt.read()
    // รูปหรือข้อความยาวที่วางไว้เป็นแค่ป้ายในช่องพิมพ์: พักแล้วคืนไม่ครบ จึงไม่แตะ
    if (/\[(Image|Pasted text) #\d+/.test(text)) return next(e)
    if (text) {
      // แอปให้โฟกัสเฉพาะตอนช่องพิมพ์ว่าง: พักข้อความไว้ก่อน คืนให้เมื่อออกจากหน้าต่าง
      await update($, draftText, () => text)
      const cleared = await $.prompt.fill({ text: '', mode: 'replace' })
      if (!cleared.isFilled) {
        await update($, draftText, () => '')
        return next(e)
      }
      watchDraft($)
    }
    const opened = await $.ui.open({ id: PANE, title: pane.title, focus: true, closeOnEscape: true, holdToasts: true })
    await update($, isPaneWaiting, () => !opened.isPlaced)
    return {}
  }).catch(($, e, next) => next(e))

  // Space = สลับสวิตช์ที่โฟกัสอยู่; Enter บนสวิตช์ในหน้าเริ่ม session = เริ่มใช้งาน
  on('ui.key', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    if (e.ctrl || e.meta) return next(e)
    if (await paneKey($, e.key, !!e.shift)) return {}
    const action = e.shift ? undefined : arrowAction(e.key, await read($, paneFocus))
    return next(action ? { ...e, action } : e)
  }).catch(($, e, next) => next(e))

  // ชั้น 2: แทนเนื้อหา skill (ครอบคลุม /ชื่อ ที่พิมพ์เอง และการโหลดเข้า subagent)
  on('skill.prompt', async ($, e, next) => {
    await useLang($)
    const hit = matchDisabled(e.skill, await getDisabled($), await knownNames($))
    if (hit) {
      return {
        text: t('deny.prompt', { name: hit }),
      }
    }
    try {
      await recordUse($, e.skill)
    } catch {
      // นับไม่ได้: ไม่กระทบการใช้ skill
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // ชั้น 3: ตัดออกจากรายการ skill ที่ส่งให้โมเดล
  on('prompt.attachment', { type: 'skill_listing' }, async ($, e, next) => {
    const off = await getDisabled($)
    return next(off.length ? { ...e, text: filterListing(e.text, off, await knownNames($)) } : e)
  }).catch(($, e, next) => next(e))

  // ชั้น 4: บอกโมเดลทุก prompt ว่าตัวไหนถูกปิด (รายการเก่าที่ส่งไปแล้วยังอยู่ใน context)
  on('prompt.submit', async ($, e, next) => {
    await useLang($)
    // ">sk ..." พิมพ์เป็นข้อความธรรมดา: ทำงานแทน /sk แล้วไม่ให้ข้อความเข้า session (ไม่ส่งให้โมเดล)
    const typed = e.command ? undefined : QUICK.exec(e.text.trim())
    if (typed) {
      const args = typed[1] ?? ''
      const answer = await runArgs($, args)
      if (answer !== undefined) return { drop: answer }
      const isPlaced = await openManual($, true)
      return { drop: isPlaced ? t('quick.opened') : t('quick.noPane') }
    }
    if (e.command) return next(e)
    // session ใหม่ที่ยังไม่ได้เลือก skill: พักข้อความของผู้ใช้ไว้ก่อน (ไม่พักข้อความจาก plugin และที่มีไฟล์แนบ)
    await getDisabled($)
    if ((await read($, isWelcome)) && e.origin?.kind !== 'plugin' && !e.attachments?.length && !e.isMeta) {
      const text = e.text
      await update($, heldPrompt, held => (held ? `${held}\n\n${text}` : text))
      await openPane($, true).catch(() => false)
      return { drop: t('held.drop') }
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
      extra.push(t('note.useNow', { list: wanted.join(', ') }))
    }
    // ปิด skill ระหว่าง session: ให้เลิกทำตามคำแนะนำที่โหลดไว้แล้ว กลับไปทำงานตามปกติ
    const stopped = (await read($, stopNext)).filter(n => off.includes(n))
    if ((await read($, stopNext)).length) await update($, stopNext, () => [])
    if (stopped.length) {
      extra.push(t('note.stop', { list: stopped.join(', ') }))
    }
    if (extra.length === 0) return next(e)
    return next({ ...e, context: [...(e.context ?? []), ...extra] })
  }).catch(($, e, next) => next(e))

  // แถบเหนือช่องพิมพ์: บอกว่าเปิด skill ที่ติดตั้งเองอยู่กี่ตัว ปิดแถบได้ด้วย ✕ (ขึ้นใหม่เมื่อจำนวนเปลี่ยน)
  // เมนูคลิกขวา (เดสก์ท็อป): เปิดหน้าต่างโดยไม่ต้องพิมพ์ /sk จึงไม่ส่งอะไรให้โมเดล
  on('ui.render', { component: 'ContextMenu' }, async ($, e, next) => {
    const { Box, Button } = $.ui.resolve(e)
    await ensureLocales($)
    LANG = await read($, lang)
    const rest = await next(e)
    return (
      <Box flexDirection="column">
        {rest}
        <Button key="open-pane" label={t('menu.open')} onPress={() => void openManual($, true)} />
      </Box>
    )
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    await ensureLocales($)
    LANG = await read($, lang)
    // session.start ยังตั้งค่าไม่เสร็จ: ห้ามตั้งค่าจากตรงนี้ (ตอนวาดเขียน state ไม่ได้ ค่าจะหายทั้ง session)
    // อ่าน readyCount ไว้ เพื่อให้แถบวาดใหม่เองเมื่อค่าพร้อม
    await read($, readyCount)
    if (!isRestored) return next(e)
    if (await read($, draftText)) {
      const { Text } = $.ui.resolve(e)
      return <Text dimColor>{t('band.draftHeld')}</Text>
    }
    if (e.surface === 'terminal' && (await read($, isPaneWaiting)) && (await read($, isWelcome))) {
      const { Text } = $.ui.resolve(e)
      return <Text color="warning">{t('band.pickSkills')}</Text>
    }
    const off = await getDisabled($)
    let all = (await read($, skills)) as readonly SkillInfo[]
    // วาดอย่างเดียว เขียน state ไม่ได้: ยังไม่มีรายการก็อ่านสด ๆ
    if (all.length === 0) all = await loadSkills($)
    if (all.length === 0) return next(e)
    const offSet = new Set(off)
    const mine = all.filter(skill => !isDefaultSkill(skill))
    const count = mine.filter(skill => !offSet.has(skill.name)).length
    // ชุดที่ตรงกับสวิตช์ตอนนี้ (ถ้ามี)
    const allNames = all.map(x => x.name)
    const offKey = [...offSet].sort().join('\n')
    const active = (await read($, presets)).find(p => presetOff(p, allNames).sort().join('\n') === offKey)
    // ขึ้นเมื่อใช้ชุดอยู่ หรือเปิด skill ของตัวเองอยู่บางตัว (ไม่ครบ หรือไม่มีเลย ไม่ต้องเตือน)
    if (!active && (count === 0 || off.length === 0)) return next(e)
    // ✕ ซ่อนแถบไว้จนกว่าชุดหรือจำนวนจะเปลี่ยน
    const hideKey = `${active?.name ?? ''}|${count}`
    if ((await read($, bandHidden)) === hideKey) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    const text = active
      ? t('band.preset', { name: active.name, count, total: mine.length })
      : t('band.text', { count, total: mine.length })
    return (
      <Box flexDirection="row" alignItems="center" justifyContent="space-between" gap={1}>
        <Text dimColor>{text}</Text>
        <Button key="band-close" plain dimColor label="✕" onPress={() => update($, bandHidden, () => hideKey)} />
      </Box>
    )
  })

  // แถบเหนือช่องพิมพ์: ขึ้นเฉพาะตอนมี skill ถูกปิด

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const table = $.ui.resolve(e)
    const { Box, Text, Button, Input, Select } = table
    const Svg = 'Svg' in table ? table.Svg : undefined
    const fresh = await read($, newSkills)
    const tokenInfoOpen = await read($, isTokenInfoOpen)
    // สวิตช์: Space สลับได้ (ui.key) เก็บไว้ตามชื่อปุ่ม วาดใหม่ทุกครั้ง
    SPACE_ACTIONS.clear()
    FOLDER_KEYS.clear()
    const spaceable = (key: string, fn: () => unknown) => {
      SPACE_ACTIONS.set(key, fn)
      return fn
    }
    await ensureLocales($)
    const langCode = await read($, lang)
    LANG = langCode
    const all = await read($, skills)
    const off = await read($, disabled)
    const q = await read($, query)
    const mode = await read($, startMode)
    const welcome = await read($, isWelcome)
    const ask = await read($, askOnStart)
    const folderOpen = await read($, isDefaultOpen)
    const defaultFolderOpen = folderOpen || q.length > 0
    const groupsOpen = new Set(await read($, openGroups))
    const view = (await read($, filter)) as Filter
    const settingsOpen = await read($, isSettingsOpen)
    const autoUseOpen = await read($, isAutoUseOpen)
    const autoUseMap = await read($, autoUse)
    const editing = await read($, editingSet)
    const offSet = new Set(off)

    void view
    const shown = all.filter(s => matchesQuery(s, q))
    const isFiltering = q.length > 0
    const mine = shown.filter(s => !isDefaultSkill(s))
    const defaults = shown.filter(isDefaultSkill)
    const offTotal = all.filter(s => offSet.has(s.name)).length
    const onTotal = all.length - offTotal
    // token ที่ประหยัดจากการปิด skill: ชี้เมาส์ที่ ⓘ เพื่อดู (เทอร์มินัลไม่มี SVG: แสดงเป็นข้อความ)
    const offSkills = all.filter(x => offSet.has(x.name))
    const savedTokens = offSkills.reduce((sum, x) => sum + tokensOf(x), 0)
    const savedTip =
      offSkills.length === 0
        ? t('tokens.none')
        : t('tokens.saved', { count: offSkills.length, tokens: groupDigits(savedTokens) })
    const savedInfo =
      all.length === 0 ? null : e.surface !== 'terminal' && Svg ? (
        // กล่องลอยใต้ ⓘ: ขึ้นเมื่อชี้เมาส์ (hover ของ Box) หรือแตะไอคอนค้างไว้
        <Box key="token-info-scope" flexDirection="column">
          <Button key="token-info" plain label={savedTip} onPress={() => update($, isTokenInfoOpen, open => !open)}>
            <Svg alt={savedTip} source={infoIconSvg(savedTip)} width={16} height={16} />
          </Button>
          <Box
            position="absolute"
            top={1.5}
            right={0}
            width={38}
            {...(tokenInfoOpen ? {} : { display: 'none' as const, hover: { display: 'flex' as const } })}
            borderStyle="round"
            borderColor="#4a4a4a"
            backgroundColor="#262626"
            paddingX="sm"
            paddingY="xs"
          >
            <Text color="#e6e6e6">{savedTip}</Text>
          </Box>
        </Box>
      ) : offSkills.length > 0 ? (
        <Text dimColor>{t('tokens.short', { tokens: groupDigits(savedTokens) })}</Text>
      ) : null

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
        // เทอร์มินัล: สวิตช์แคบ ๆ ไม่ให้ถูกบีบจนขึ้นบรรทัดใหม่
        <Box flexShrink={0}>
          <Text color={state === 'off' ? 'inactive' : 'success'} wrap="clip">
            {state === 'on' ? '[x]' : state === 'off' ? '[ ]' : '[-]'}
          </Text>
        </Box>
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
    // แตะแถวเพื่อเปิด/ปิด (ตัวที่ตั้งไว้ว่า "เปิดแล้วใช้เลย" ถูกสั่งใช้ใน setDisabled)
    const toggleRow = (name: string, isOff: boolean) => toggleMany([name], !isOff)

    // เทอร์มินัล: โฟกัสเริ่มที่แถวแรกของรายการ กด Space ได้ทันทีที่หน้าต่างเปิด
    const first = e.surface === 'terminal' ? groupByPlugin(mine)[0] : undefined
    const firstKey = first && (first.kind === 'skill' ? `skill:${first.skill.name}` : `group:mine:${first.name}`)
    const startHere = (key: string) => (key === firstKey ? { autoFocus: true as const } : {})

    const row = (skill: SkillInfo) => {
      const isOff = offSet.has(skill.name)
      const desc = skill.description.replace(/\s+/g, ' ').trim()
      return (
        <Button
          key={`skill:${skill.name}`}
          {...startHere(`skill:${skill.name}`)}
          label={`${t(isOff ? 'state.off' : 'state.on')} ${skill.name}`}
          plain
          onPress={spaceable(`skill:${skill.name}`, () => toggleRow(skill.name, isOff))}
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
            {switchView(isOff ? 'off' : 'on', t(isOff ? 'state.off' : 'state.on'))}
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
      // Space บนชื่อ folder = สลับสวิตช์ทั้ง folder
      SPACE_ACTIONS.set(key, () => toggleMany(names, state !== 'off'))
      FOLDER_KEYS.add(key)
      return (
        <Box flexDirection="row" alignItems="center" gap={2} paddingY="xs" paddingX="xs">
          <Box flexGrow={1} flexShrink={1}>
            <Button
              key={key}
              {...startHere(key)}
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
          {canSvg ? (
            <Button
              key={toggleKey}
              plain
              label={t(state === 'off' ? (isSection ? 'group.turnOnAll' : 'group.turnOnGroup') : isSection ? 'group.turnOffAll' : 'group.turnOffGroup')}
              onPress={spaceable(toggleKey, () => toggleMany(names, state !== 'off'))}
            >
              {switchView(state, t(state === 'on' ? 'state.allOn' : state === 'off' ? 'state.allOff' : 'state.some'))}
            </Button>
          ) : (
            // เทอร์มินัล: สวิตช์ของ folder เป็นแค่ภาพ ไม่รับโฟกัส (Space บนชื่อ folder สลับแทน) Tab จึงหยุดแถวละครั้ง
            switchView(state, t(state === 'on' ? 'state.allOn' : state === 'off' ? 'state.allOff' : 'state.some'))
          )}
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
      claude: t('mode.claude'),
      custom: t('mode.custom'),
      all: t('mode.all'),
    }
    const segment = (pos: Mode3, onPress: () => unknown) => {
      const isActive = mode3 === pos
      return (
        <Button key={`mode:${pos}`} plain label={MODE_TEXT[pos]} onPress={spaceable(`mode:${pos}`, onPress)}>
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

    // dropdown เลือกภาษา มุมขวาบนของหน้าหลัก
    const langs = languages()
    const langSelect =
      langs.length > 1 ? (
        <Select
          key="language"
          value={langCode}
          options={langs.map(l => ({ value: l.code, label: l.name }))}
          onSelect={value => void chooseLang($, value)}
        />
      ) : null

    // ชุด skill ที่ตั้งชื่อไว้: ปุ่มละชุด ชุดที่ตรงกับสวิตช์ตอนนี้เป็นปุ่มเด่น
    const presetList = await read($, presets)
    const renamingName = await read($, renaming)
    const renameText = await read($, renameDraft)
    const naming = await read($, isNaming)
    const draft = await read($, presetDraft)
    const dir = await read($, cwd)
    const projectName = dir ? (await read($, projectPresets))[dir] : undefined
    const offKey = [...offSet].sort().join('\n')
    const allNames = all.map(x => x.name)
    const isActive = (p: Preset) => presetOff(p, allNames).sort().join('\n') === offKey
    const finishNaming = async (value: string) => {
      if (await savePreset($, value)) $.ui.toast(t('preset.saved', { name: value.trim().slice(0, 40) }))
      await update($, presetDraft, () => '')
      await update($, isNaming, () => false)
    }
    const presetRow = (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="row" alignItems="center" gap={1} flexWrap="wrap">
          {presetList.map(p => (
            <Button
              key={`preset:${p.name}`}
              variant={isActive(p) ? 'primary' : 'secondary'}
              label={p.name}
              onPress={async () => {
                await keepCustom()
                await setDisabled($, () => presetOff(p, allNames))
                $.ui.toast(t('preset.applied', { name: p.name }))
              }}
            />
          ))}
          {!naming && (
            <Button
              key="preset-new"
              plain
              dimColor
              label={t('preset.saveCurrent')}
              onPress={() => update($, isNaming, () => true)}
            />
          )}
        </Box>
        {naming && (
          <Box flexDirection="row" alignItems="center" gap={1}>
            <Box flexGrow={1}>
              <Input
                key="preset-name"
                placeholder={t('preset.namePlaceholder')}
                value={draft}
                submitLabel={t('preset.saveButton')}
                onInput={value => void update($, presetDraft, () => value)}
                onSubmit={value => void finishNaming(value)}
              />
            </Box>
            <Button
              key="preset-cancel"
              plain
              dimColor
              label={t('preset.cancel')}
              onPress={async () => {
                await update($, presetDraft, () => '')
                await update($, isNaming, () => false)
              }}
            />
          </Box>
        )}
      </Box>
    )

    const search = (
      <Input
        key="search"
        placeholder={t('search.placeholder')}
        value={q}
        submitLabel={t('search.clear')}
        onInput={value => void update($, query, () => value)}
        onSubmit={() => void update($, query, () => '')}
      />
    )
    const emptySearch =
      q && shown.length === 0 ? (
        <Box paddingX="xs">
          <Text dimColor>{t('search.empty', { q })}</Text>
        </Box>
      ) : null

    // ── หน้าจัดการ: skill ของ Claude + ตั้งค่า session ใหม่ ──
    if (await read($, isStatsOpen)) {
      const usage = await read($, usageStats)
      const history = await read($, usageHistory)
      const since = await read($, statsSince)
      const sort = await read($, statsSort)
      const now = await $.clock.now()
      const shown = (all as readonly SkillInfo[]).filter(x => matchesQuery(x, q))
      const sorted = [...shown].sort((a, b) => {
        if (sort === 'recent') return (usage[b.name]?.last ?? 0) - (usage[a.name]?.last ?? 0) || a.name.localeCompare(b.name)
        if (sort === 'count') return (usage[b.name]?.count ?? 0) - (usage[a.name]?.count ?? 0) || a.name.localeCompare(b.name)
        return tokensOf(b) - tokensOf(a) || a.name.localeCompare(b.name)
      })
      const unusedTokens = shown
        .filter(x => !usage[x.name] && !offSet.has(x.name))
        .reduce((sum, x) => sum + tokensOf(x), 0)
      return (
        <Box flexDirection="column" gap={1}>
          <Box flexDirection="row" alignItems="center" gap={2}>
            <Button key="stats-back" plain label={t('manage.back')} onPress={() => update($, isStatsOpen, () => false)} />
            <Text size="heading" weight="semibold">
              {t('stats.title')}
            </Text>
          </Box>

          <Box flexDirection="column" gap={1} paddingX="xs">
            <Text bold>{t('stats.recentTitle')}</Text>
            {history.length === 0 ? (
              <Text dimColor>{t('stats.noHistory')}</Text>
            ) : (
              history.slice(0, 10).map((ev, i) => (
                <Box key={`history:${i}`} flexDirection="row" gap={2}>
                  <Box flexGrow={1} flexShrink={1}>
                    <Text wrap="truncate-end">{ev.name}</Text>
                  </Box>
                  <Text dimColor>{agoText(now - ev.at)}</Text>
                </Box>
              ))
            )}
          </Box>

          <Box flexDirection="column" gap={1} paddingX="xs">
            <Text bold>{t('stats.allTitle')}</Text>
            <Select
              key="stats-sort"
              label={t('stats.sortBy')}
              value={sort}
              options={[
                { value: 'tokens', label: t('stats.sortTokens') },
                { value: 'recent', label: t('stats.sortRecent') },
                { value: 'count', label: t('stats.sortCount') },
              ]}
              onSelect={value => void update($, statsSort, () => value)}
            />
            {unusedTokens > 0 && <Text dimColor>{t('stats.unusedHint', { tokens: groupDigits(unusedTokens) })}</Text>}
          </Box>
          {search}
          {divider('div:stats:top')}
          {sorted.map(x => {
            const u = usage[x.name]
            const isOff = offSet.has(x.name)
            return (
              <Box key={`stat:${x.name}`} flexDirection="column" paddingX="xs">
                <Box flexDirection="row" gap={2}>
                  <Box flexGrow={1} flexShrink={1}>
                    <Text wrap="truncate-end" dimColor={isOff}>
                      {x.name}
                      {isOff ? <Text dimColor>{`  ${t('stats.offTag')}`}</Text> : null}
                    </Text>
                  </Box>
                  <Text dimColor>{t('stats.tokens', { tokens: groupDigits(tokensOf(x)) })}</Text>
                </Box>
                <Text dimColor size="footnote">
                  {u ? t('stats.used', { count: u.count, ago: agoText(now - u.last) }) : t('stats.neverUsed')}
                </Text>
              </Box>
            )
          })}
          {divider('div:stats:end')}
          <Text dimColor size="footnote">
            {since ? t('stats.since', { ago: agoText(now - since) }) : t('stats.sinceNone')}
          </Text>
        </Box>
      )
    }

    if (settingsOpen) {
      return (
        <Box flexDirection="column" gap={1}>
          <Box flexDirection="row" alignItems="center" gap={2}>
            <Button key="back" plain label={t('manage.back')} onPress={() => update($, isSettingsOpen, () => false)} />
            <Text size="heading" weight="semibold">
              {t('manage.title')}
            </Text>
          </Box>

          <Box flexDirection="column" gap={1} paddingX="xs">
            <Text bold>{t('preset.title')}</Text>
            {presetList.length === 0 ? (
              <Text dimColor>{t('preset.empty')}</Text>
            ) : (
              presetList.map(p => (
                renamingName === p.name ? (
                  <Box key={`preset-row:${p.name}`} flexDirection="row" alignItems="center" gap={1}>
                    <Box flexGrow={1}>
                      <Input
                        key={`preset-rename:${p.name}`}
                        placeholder={p.name}
                        value={renameText}
                        submitLabel={t('preset.saveButton')}
                        onInput={value => void update($, renameDraft, () => value)}
                        onSubmit={async value => {
                          const result = await renamePreset($, p.name, value)
                          if (result === 'taken') {
                            $.ui.toast(t('preset.nameTaken', { name: value.trim() }))
                            return
                          }
                          if (result === 'ok') $.ui.toast(t('preset.renamed', { from: p.name, to: value.trim().slice(0, 40) }))
                          await update($, renameDraft, () => '')
                          await update($, renaming, () => '')
                        }}
                      />
                    </Box>
                    <Button
                      key={`preset-rename-cancel:${p.name}`}
                      plain
                      dimColor
                      label={t('preset.cancel')}
                      onPress={async () => {
                        await update($, renameDraft, () => '')
                        await update($, renaming, () => '')
                      }}
                    />
                  </Box>
                ) : (
                <Box key={`preset-row:${p.name}`} flexDirection="row" alignItems="center" gap={2}>
                  <Box flexGrow={1} flexShrink={1}>
                    <Text wrap="truncate-end">
                      {p.name}
                      <Text dimColor>   {t('preset.count', { on: all.length - presetOff(p, all.map(x => x.name)).filter(n => all.some(x => x.name === n)).length, total: all.length })}</Text>
                    </Text>
                  </Box>
                  <Button
                    key={`preset-edit:${p.name}`}
                    plain
                    dimColor
                    label={t('preset.edit')}
                    onPress={async () => {
                      await update($, editBackup, () => [...offSet])
                      await setDisabled($, () => presetOff(p, all.map(x => x.name)))
                      await update($, editingSet, () => p.name)
                      await update($, isSettingsOpen, () => false)
                    }}
                  />
                  <Button
                    key={`preset-rename-start:${p.name}`}
                    plain
                    dimColor
                    label={t('preset.rename')}
                    onPress={async () => {
                      await update($, renameDraft, () => p.name)
                      await update($, renaming, () => p.name)
                    }}
                  />
                  <Button
                    key={`preset-delete:${p.name}`}
                    plain
                    dimColor
                    label={t('preset.delete')}
                    onPress={async () => {
                      await deletePreset($, p.name)
                      $.ui.toast(t('preset.deleted', { name: p.name }))
                    }}
                  />
                </Box>
                )
              ))
            )}
          </Box>

          <Box flexDirection="column" gap={1} paddingX="xs">
            <Text bold>{dir ? t('manage.newSessionProject', { folder: folderName(dir) }) : t('manage.newSession')}</Text>
            <Select
              key="start-mode"
              label={t('manage.startWith')}
              value={dir && projectName && presetList.some(p => p.name === projectName) ? `set:${projectName}` : mode}
              options={[
                ...START_MODES.map(id => ({ value: id, label: startLabel(id) })),
                ...(dir ? presetList.map(p => ({ value: `set:${p.name}`, label: t('start.set', { name: p.name }) })) : []),
              ]}
              onSelect={async value => {
                if (value.startsWith('set:')) {
                  // ชุด: ผูกกับโปรเจกต์นี้เท่านั้น
                  const name = value.slice(4)
                  await setProjectPreset($, name)
                  $.ui.toast(t('project.set', { name, folder: folderName(dir) }))
                  return
                }
                // แบบอื่น: ใช้กับทุกโปรเจกต์ และโปรเจกต์นี้เลิกผูกชุด
                if (projectName) await setProjectPreset($, PRESET_NONE)
                await chooseStartMode($, value as StartMode)
              }}
            />
            {dir && presetList.length > 0 && <Text dimColor size="footnote">{t('manage.startHint')}</Text>}
            <Button
              key="ask-toggle"
              plain
              label={t(ask ? 'manage.askOn' : 'manage.askOff')}
              onPress={async () => {
                await update($, askOnStart, () => !ask)
                await $.store.set(STORE_ASK, !ask)
              }}
            >
              <Box flexDirection="row" alignItems="center" gap={2}>
                <Box flexGrow={1}>
                  <Text>{t('manage.askText')}</Text>
                </Box>
                {switchView(ask ? 'on' : 'off', t(ask ? 'state.on' : 'state.off'))}
              </Box>
            </Button>
            <Button
              key="refresh"
              plain
              dimColor
              label={t('manage.refresh')}
              onPress={async () => {
                const list = await loadSkills($)
                await update($, skills, () => list)
              }}
            />
          </Box>

          <Box flexDirection="column">
            {/* skill ของ Claude เป็น folder: พับไว้ก่อน แตะชื่อเพื่อกาง สวิตช์ขวาเปิด/ปิดทั้งหมด */}
            {groupHead('default-folder', 'default', t('manage.claudeSkills'), defaultNames, defaultFolderOpen, () =>
              update($, isDefaultOpen, open => !open),
              true,
            )}
            {defaultFolderOpen && (
              <Box flexDirection="column" marginLeft={2}>
                {search}
                {emptySearch}
                {divider('div:default:top')}
                {entries(defaults, 'default')}
                {divider('div:default:end')}
              </Box>
            )}
          </Box>

          <Box flexDirection="column">
            <Button
              key="autouse-folder"
              plain
              label={t('autoUse.title')}
              onPress={() => update($, isAutoUseOpen, open => !open)}
            >
              <Text bold>{`${autoUseOpen ? '▾' : '▸'} ${t('autoUse.title')}`}</Text>
            </Button>
            {autoUseOpen && (
              <Box flexDirection="column" marginLeft={2}>
                <Text dimColor size="footnote">
                  {t('autoUse.hint')}
                </Text>
                {divider('div:autouse:top')}
                {[...all]
                  .sort((a, b) => a.name.localeCompare(b.name))
                  .map(s => {
                    const chosen = autoUseMap[s.name]
                    const isOn = wantsUse(s, autoUseMap)
                    return (
                      <Button
                        key={`autouse:${s.name}`}
                        plain
                        label={`${isOn ? '[x]' : '[ ]'} ${s.name}`}
                        onPress={spaceable(`autouse:${s.name}`, () => setAutoUse($, s.name, !isOn))}
                      >
                        <Box flexDirection="row" alignItems="center" gap={2} paddingY="xs" paddingX="xs">
                          <Box flexGrow={1} flexShrink={1}>
                            <Text wrap="truncate-end">
                              {s.name}
                              {typeof chosen !== 'boolean' && isOn ? <Text dimColor>{`  ${t('autoUse.guess')}`}</Text> : null}
                            </Text>
                          </Box>
                          {switchView(isOn ? 'on' : 'off', t(isOn ? 'autoUse.on' : 'autoUse.off'))}
                        </Box>
                      </Button>
                    )
                  })}
                {divider('div:autouse:end')}
              </Box>
            )}
          </Box>

        </Box>
      )
    }

    // ── หน้าหลัก: ทางลัด + skill ที่ติดตั้งเอง ──
    return (
      <Box flexDirection="column" gap={1}>
        {welcome ? (
          <Box flexDirection="row" alignItems="flex-start" justifyContent="space-between" gap={2}>
            <Box flexDirection="column" gap={1} flexShrink={1}>
              <Text size="title" weight="semibold">
                {t('welcome.heading')}
              </Text>
              <Text dimColor>{t('welcome.hint')}</Text>
            </Box>
            {langSelect}
          </Box>
        ) : (
          <Box flexDirection="row" alignItems="flex-end" justifyContent="space-between" gap={2}>
            <Box flexShrink={0}>
              <Text size="title" weight="semibold" wrap="clip">
                Skill
              </Text>
            </Box>
            <Box flexDirection="row" alignItems="center" gap={2} flexShrink={1}>
              <Text dimColor wrap="truncate-end">
                {all.length === 0 ? t('main.loading') : t('main.count', { on: onTotal, total: all.length })}
              </Text>
              {savedInfo}
              {langSelect}
            </Box>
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
              else $.ui.toast(t('toast.noCustom'))
            })}
            {segment('all', async () => {
              await keepCustom()
              await setDisabled($, () => [])
            })}
          </Box>
          <Text dimColor>{MODE_TEXT[mode3]}</Text>
          <Button key="manage" plain label={t('main.manageLabel')} onPress={() => update($, isSettingsOpen, () => true)}>
            <Text bold>{t('main.manage')}</Text>
          </Button>
          <Button key="stats" plain label={t('stats.open')} onPress={() => update($, isStatsOpen, () => true)}>
            <Text bold>{t('stats.open')}</Text>
          </Button>
          {welcome && (
            <Button key="welcome-start" variant="primary" label={t('welcome.start')} onPress={() => finishWelcome($)} />
          )}
        </Box>

        {fresh.length > 0 && !editing && (
          <Box flexDirection="row" alignItems="center" gap={1} paddingX="xs">
            <Box flexGrow={1} flexShrink={1}>
              <Text dimColor>{t('newSkills.banner', { list: fresh.map(shortName).join(', ') })}</Text>
            </Box>
            <Button key="new-skills-close" plain dimColor label="✕" onPress={() => update($, newSkills, () => [])} />
          </Box>
        )}
        {editing ? (
          <Box flexDirection="row" alignItems="center" gap={1} flexWrap="wrap" paddingX="xs">
            <Box flexGrow={1} flexShrink={1}>
              <Text bold>{t('edit.banner', { name: editing })}</Text>
            </Box>
            <Button
              key="edit-save"
              variant="primary"
              label={t('edit.save')}
              onPress={async () => {
                await overwritePreset($, editing)
                await update($, editingSet, () => '')
                $.ui.toast(t('edit.saved', { name: editing }))
              }}
            />
            <Button
              key="edit-cancel"
              plain
              label={t('edit.cancel')}
              onPress={async () => {
                const backup = await read($, editBackup)
                await setDisabled($, () => [...backup])
                await update($, editingSet, () => '')
                $.ui.toast(t('edit.cancelled', { name: editing }))
              }}
            />
          </Box>
        ) : (
          presetRow
        )}

        <Box flexDirection="column">
          {mineNames.length > 0 && search}
          {emptySearch}
          {mine.length > 0 && divider('div:mine:top')}
          {entries(mine, 'mine')}
          {mine.length > 0 && divider('div:mine:end')}
          {all.length > 0 && mineNames.length === 0 && (
            <Box paddingX="xs">
              <Text dimColor>{t('main.noMine')}</Text>
            </Box>
          )}
        </Box>

      </Box>
    )
  })
}
