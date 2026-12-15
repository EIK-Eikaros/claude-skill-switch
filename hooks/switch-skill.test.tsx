import { expect, test } from 'claude-code/testing'

import { LOCALES } from './locales.fixture'

const PANE = {
  plugin: 'switch-skill',
  component: 'Pane',
  requestId: 'switch-skill',
  props: {
    title: 'เปิด/ปิด Skill',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const RUN = {
  command: 'sk',
  args: '',
  origin: { kind: 'composer' },
  presentation: { isFullscreen: false, columns: 100 },
} as const

const registered: any[] = []
const opened: any[] = []
const closed: any[] = []
const fills: any[] = []
const submits: any[] = []

function engine(on: any, seed: Record<string, unknown> = {}, usage: unknown = { context: {} }, extra: any[] = []) {
  const store = new Map<string, unknown>(Object.entries({ startMode: 'all', askOnStart: false, ...seed }))
  on('store.get', (_: unknown, e: any) => ({ value: store.get(e.key) }))
  on('store.set', (_: unknown, e: any) => {
    store.set(e.key, e.value)
    return { value: undefined }
  })
  on('store.delete', (_: unknown, e: any) => {
    store.delete(e.key)
    return { value: undefined }
  })
  on('store.keys', () => ({ value: [...store.keys()] }))
  on('session.id', () => ({ value: 'S1' }))
  // ไฟล์ภาษาใน locales/ (test อ่านไฟล์จริงไม่ได้)
  on('fs.list', () => ({ value: Object.keys(LOCALES).map(code => ({ name: `${code}.json`, kind: 'file' })) }))
  on('fs.read', (_: unknown, e: any) => {
    const code = String(e.path).split('/').pop()!.replace(/\.json$/, '')
    return { value: JSON.stringify(LOCALES[code]) }
  })
  on('clock.now', () => ({ value: 1000 }))
  on('ui.toast', () => ({ value: undefined }))
  on('command.register', (_: unknown, e: any) => {
    registered.push(e)
    return { value: { command: e.name } }
  })
  on('ui.open', (_: unknown, e: any) => {
    opened.push(e)
    return { value: seed.isNarrow ? { isPlaced: false, reason: 'narrow' } : { isPlaced: true } }
  })
  on('ui.close', (_: unknown, e: any) => {
    closed.push(e)
    return { value: undefined }
  })
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('command.list', () => ({
    value: [
      { name: 'marketing:seo-audit', description: 'ตรวจ SEO', source: 'plugin', plugin: 'marketing' },
      { name: 'marketing:campaign-plan', description: 'แผนแคมเปญ', source: 'plugin', plugin: 'marketing' },
      { name: 'caveman:caveman', description: 'พูดสั้น', source: 'plugin', plugin: 'caveman' },
      { name: 'my-notes', description: 'โน้ตของฉัน', source: 'user' },
      { name: 'anthropic-skills:pdf', description: 'PDF', source: 'plugin', plugin: 'anthropic-skills' },
      { name: 'compact', description: 'built-in', source: 'builtin' },
      ...extra,
    ],
  }))
  on('session.usage', () => ({ value: usage }))
  on('tool.call', () => ({ result: { ok: true } }))
  on('prompt.submit', (_: unknown, e: any) => {
    submits.push(e)
    return { text: e.text, context: e.context }
  })
  on('prompt.fill', (_: unknown, e: any) => {
    fills.push(e)
    return seed.fillRefusal ? { isFilled: false, refusal: seed.fillRefusal } : { isFilled: true }
  })
  on('skill.prompt', (_: unknown, e: any) => ({ text: e.text }))
  return store
}

test('ปิด skill จาก UI แล้วการเรียกถูกปฏิเสธ', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ran = await $.command.run(RUN as any)
  expect(ran.text).toBeUndefined() // เปิดหน้าต่างแล้วไม่มีข้อความในแชท

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ key: 'skill:my-notes' })).toBeDefined()
  expect(await ui.find({ key: 'skill:compact' })).toBeUndefined()

  expect(await ui.find({ key: 'skill:marketing:seo-audit' })).toBeUndefined()
  await ui.press({ key: 'group:mine:marketing' })
  await ui.press({ key: 'skill:marketing:seo-audit' })
  const btn = await ui.find({ key: 'skill:marketing:seo-audit' })
  expect(btn?.text).toMatch(/ปิดอยู่/)

  const denied = await $.tool.call({ tool: 'Skill', skill: 'seo-audit' })
  expect(denied.deny).toMatch(/ถูกปิด/)
  const allowed = await $.tool.call({ tool: 'Skill', skill: 'my-notes' })
  expect(allowed.deny).toBeUndefined()

  const prompt = await $.skill.prompt({ skill: 'marketing:seo-audit', text: 'BODY' })
  expect(prompt.text).toMatch(/ถูกผู้ใช้ปิด/)

  await ui.press({ key: 'mode:all' })
  const again = await $.tool.call({ tool: 'Skill', skill: 'seo-audit' })
  expect(again.deny).toBeUndefined()

  await ui.press({ key: 'mode:claude' })
  expect((await $.tool.call({ tool: 'Skill', skill: 'my-notes' })).deny).toMatch(/ถูกปิด/)
  expect((await $.tool.call({ tool: 'Skill', skill: 'anthropic-skills:pdf' })).deny).toBeUndefined()
  await ui.unmount()
})

test('ค้นหาแล้วกรองรายการ', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.command.run(RUN as any)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.input({ key: 'search', text: 'SEO', kind: 'change' })
  expect(await ui.find({ key: 'skill:marketing:seo-audit' })).toBeDefined()
  expect(await ui.find({ key: 'skill:my-notes' })).toBeUndefined()
  await ui.unmount()
})

import { arrowAction, filterListing, isDefaultSkill, matchDisabled, segmentSvg, switchSvg } from './register'

test('ตัด skill ที่ถูกปิดออกจาก skill_listing', async () => {
  const text = [
    'The following skills are available:',
    '- marketing:seo-audit: ตรวจ SEO',
    '  บรรทัดต่อของคำอธิบาย',
    '- my-notes: โน้ตของฉัน',
  ].join('\n')
  const out = filterListing(text, ['marketing:seo-audit'])
  expect(out).not.toMatch(/seo-audit|บรรทัดต่อ/)
  expect(out).toMatch(/my-notes/)
  expect(matchDisabled('/seo-audit', ['marketing:seo-audit'])).toBe('marketing:seo-audit')
  expect(matchDisabled('other:seo-audit', ['marketing:seo-audit'])).toBeUndefined()
  expect(matchDisabled('caveman:caveman', ['caveman'])).toBe('caveman')
})

test('เลือกโหมด จำค่าล่าสุด', async ($, on) => {
  const store = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(RUN as any)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'manage' })
  await ui.select({ key: 'start-mode', value: 'remember' })
  await ui.press({ key: 'back' })
  await ui.press({ key: 'skill:my-notes' })
  expect(store.get('startMode')).toBe('remember')
  expect(store.get('disabled')).toEqual(['my-notes'])
  await ui.press({ key: 'manage' })
  await ui.select({ key: 'start-mode', value: 'all' })
  expect(store.get('disabled')).toBeUndefined()
  await ui.unmount()
})

test('session ใหม่โหมดจำค่า: โหลดค่าที่จำไว้', async ($, on) => {
  engine(on, { startMode: 'remember', disabled: ['my-notes'] })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect((await $.tool.call({ tool: 'Skill', skill: 'my-notes' })).deny).toMatch(/ถูกปิด/)
})

test('ผู้ใช้เวอร์ชันเก่าที่ติ๊กจำค่าไว้ = โหมดจำค่า', async ($, on) => {
  const store = engine(on, { isPersistent: true, disabled: ['my-notes'] })
  store.delete('startMode')
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect((await $.tool.call({ tool: 'Skill', skill: 'my-notes' })).deny).toMatch(/ถูกปิด/)
})

test('session ใหม่ค่าเริ่มต้น: เปิดเฉพาะ Default By Claude', async ($, on) => {
  const store = engine(on)
  store.delete('startMode')
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  for (const name of ['caveman:caveman', 'marketing:seo-audit', 'my-notes']) {
    expect((await $.tool.call({ tool: 'Skill', skill: name })).deny).toMatch(/ถูกปิด/)
  }
  expect((await $.tool.call({ tool: 'Skill', skill: 'anthropic-skills:pdf' })).deny).toBeUndefined()
  // ไม่แนบหมายเหตุ เพราะตัวที่ปิดถูกตัดจากรายการตั้งแต่แรก
  const first = await $.prompt.submit({ text: 'สวัสดี' } as any)
  expect(first.context ?? []).toEqual([])
  // เปิดเพิ่ม 1 ตัว: แนบหมายเหตุครั้งเดียว
  await $.command.run(run('on caveman'))
  const second = await $.prompt.submit({ text: 'ต่อ' } as any)
  expect((second.context ?? []).join()).toMatch(/เปิด skill เหล่านี้เพิ่ม.*caveman:caveman/)
  const third = await $.prompt.submit({ text: 'อีก' } as any)
  expect(third.context ?? []).toEqual([])
})

test('แยกหน้าหลักกับโฟลเดอร์ Default By Claude', async ($, on) => {
  engine(on, {}, {
    context: { breakdown: { skills: { totalSkills: 2, includedSkills: 2, tokens: 2, skillFrontmatter: [
      { name: 'code-review', source: 'bundled', tokens: 1 },
      { name: 'video-director', source: 'userSettings', tokens: 1 },
    ] } } },
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(RUN as any)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // หน้าหลัก: ที่ติดตั้งเอง marketing เป็นกลุ่ม caveman ตัวเดียวเรียงเดี่ยว
  expect(await ui.find({ key: 'group:mine:marketing' })).toBeDefined()
  expect(await ui.find({ key: 'skill:caveman:caveman' })).toBeDefined()
  expect(await ui.find({ key: 'skill:video-director' })).toBeDefined()
  // โฟลเดอร์พับอยู่
  expect(await ui.find({ key: 'skill:anthropic-skills:pdf' })).toBeUndefined()
  expect(await ui.find({ key: 'skill:code-review' })).toBeUndefined()
  await ui.press({ key: 'manage' })
  // ในหน้า Manage: skill ของ Claude เป็น folder พับไว้ แตะเพื่อกาง
  expect(await ui.find({ key: 'default-folder' })).toBeDefined()
  expect(await ui.find({ key: 'skill:anthropic-skills:pdf' })).toBeUndefined()
  await ui.press({ key: 'default-folder' })
  expect(await ui.find({ key: 'skill:anthropic-skills:pdf' })).toBeDefined()
  expect(await ui.find({ key: 'skill:code-review' })).toBeDefined()
  // สวิตช์ทั้ง folder
  await ui.press({ key: 'default' })
  expect((await $.tool.call({ tool: 'Skill', skill: 'anthropic-skills:pdf' })).deny).toMatch(/ถูกปิด/)
  await ui.press({ key: 'default-folder' })
  expect(await ui.find({ key: 'skill:anthropic-skills:pdf' })).toBeUndefined()
  await ui.unmount()
})

test('จัดกลุ่มตามที่มา', async () => {
  expect(isDefaultSkill({ name: 'code-review', description: '', source: 'plugin' })).toBe(true)
  expect(isDefaultSkill({ name: 'anthropic-skills:pdf', description: '', source: 'plugin' })).toBe(true)
  expect(isDefaultSkill({ name: 'video-director', description: '', source: 'userSettings' })).toBe(false)
  expect(isDefaultSkill({ name: 'caveman:caveman', description: '', source: 'plugin' })).toBe(false)
})

test('ปุ่มปิดทั้งกลุ่ม', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(RUN as any)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'group-toggle:mine:marketing' })
  expect((await $.tool.call({ tool: 'Skill', skill: 'marketing:campaign-plan' })).deny).toMatch(/ถูกปิด/)
  expect((await $.tool.call({ tool: 'Skill', skill: 'caveman:caveman' })).deny).toBeUndefined()
  expect((await ui.find({ key: 'group:mine:marketing' }))?.text).toMatch(/0\/2/)
  expect((await ui.find({ key: 'group-toggle:mine:marketing' }))?.text).toMatch(/ปิดอยู่ทั้งหมด/)
  await ui.press({ key: 'group-toggle:mine:marketing' })
  expect((await $.tool.call({ tool: 'Skill', skill: 'marketing:seo-audit' })).deny).toBeUndefined()
  await ui.unmount()
})

const run = (args: string) => ({ ...RUN, args }) as any

test('คำสั่ง on/off/list', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect((await $.command.run(run('off caveman'))).text).toMatch(/⬜ ปิด caveman:caveman/)
  expect((await $.tool.call({ tool: 'Skill', skill: 'caveman:caveman' })).deny).toMatch(/ถูกปิด/)
  expect((await $.command.run(run('off marketing'))).text).toMatch(/กลุ่ม marketing \(2 ตัว\)/)
  expect((await $.command.run(run('list'))).text).toMatch(/ปิดอยู่ 3 ตัว/)
  expect((await $.command.run(run('off nope'))).text).toMatch(/ไม่พบ/)
  expect((await $.command.run(run('on all'))).text).toMatch(/เปิดทุกตัว/)
  expect((await $.command.run(run('blah'))).text).toMatch(/วิธีใช้/)
})

const BAND = { plugin: 'switch-skill', component: 'AbovePrompt', props: { hasSurvey: false } } as const

test('แถบเหนือช่องพิมพ์: นับเฉพาะ skill ที่ติดตั้งเอง และปุ่ม ✕ ปิดแถบ', async ($, on) => {
  engine(on)
  on('ui.render', ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  let ui = await $.ui.mount({ ...BAND, surface: 'desktop' } as any)
  expect(await ui.find({ key: 'band-close' })).toBeUndefined() // เปิดครบทุกตัว
  await ui.unmount()
  // ของตัวเอง 4 ตัว (marketing×2, caveman, my-notes) ปิด 2 → ใช้ 2 จาก 4
  await $.command.run(run('off caveman my-notes'))
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    ui = await $.ui.mount({ ...BAND, surface } as any)
    expect(await ui.find({ type: 'Text', text: /เปิด skill ที่ติดตั้งเองอยู่ 2 จาก 4 ตัว/ })).toBeDefined()
    await ui.unmount()
  }
  ui = await $.ui.mount({ ...BAND, surface: 'desktop' } as any)
  await ui.press({ key: 'band-close' })
  expect(await ui.find({ type: 'Text', text: /ใช้ skill/ })).toBeUndefined()
  await ui.unmount()
  await $.command.run(run('on caveman'))
  ui = await $.ui.mount({ ...BAND, surface: 'desktop' } as any)
  expect(await ui.find({ type: 'Text', text: /3 จาก 4 ตัว/ })).toBeDefined()
  await ui.unmount()
  // ปิดของตัวเองหมด → ไม่มีแถบ
  await $.command.run(run('off caveman my-notes marketing'))
  ui = await $.ui.mount({ ...BAND, surface: 'desktop' } as any)
  expect(await ui.find({ key: 'band-close' })).toBeUndefined()
  await ui.unmount()
})

test('ค่าของ session นี้กลับมาหลัง mod โหลดใหม่', async ($, on) => {
  const store = engine(on, { 'session:S1': { at: 1, disabled: ['caveman:caveman'] } })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect((await $.tool.call({ tool: 'Skill', skill: 'caveman:caveman' })).deny).toMatch(/ถูกปิด/)
  await $.command.run(run('on all'))
  expect((store.get('session:S1') as any).disabled).toEqual([])
})

test('ไม่มีคำสั่ง /open_skill แล้ว', async ($, on) => {
  registered.length = 0
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(registered.map(x => x.name)).toEqual(['sk'])
  expect(registered[0].aliases).toBeUndefined()
})

test('session ใหม่: เปิดหน้าต่างถามก่อน แล้วกดเริ่มใช้งาน', async ($, on) => {
  opened.length = 0
  closed.length = 0
  const store = engine(on, { askOnStart: true })
  store.delete('startMode')
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await Promise.resolve()
  expect(opened.some(o => o.id === 'switch-skill' && o.focus === true)).toBe(true)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ key: 'welcome-start' })).toBeDefined()
  await ui.press({ key: 'skill:caveman:caveman' })
  await ui.press({ key: 'welcome-start' })
  expect(closed.some(c => c.id === 'switch-skill')).toBe(true)
  expect(await ui.find({ key: 'welcome-start' })).toBeUndefined()
  expect((await $.tool.call({ tool: 'Skill', skill: 'caveman:caveman' })).deny).toBeUndefined()
  await ui.unmount()
})

test('ปิดการถาม: session ใหม่ไม่เปิดหน้าต่าง', async ($, on) => {
  opened.length = 0
  const store = engine(on, { askOnStart: false })
  store.delete('startMode')
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await Promise.resolve()
  expect(opened.length).toBe(0)
  expect((await $.tool.call({ tool: 'Skill', skill: 'my-notes' })).deny).toMatch(/ถูกปิด/)
})

test('mod โหลดใหม่ไม่ถามซ้ำ', async ($, on) => {
  opened.length = 0
  engine(on, { 'session:S1': { at: 1, disabled: [], initial: [] } })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await Promise.resolve()
  expect(opened.length).toBe(0)
})

test('ค้นหากรองทันทีที่พิมพ์', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(RUN as any)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.input({ key: 'search', text: 'โน้ต', kind: 'change' })
  expect(await ui.find({ key: 'skill:my-notes' })).toBeDefined()
  expect(await ui.find({ key: 'skill:caveman:caveman' })).toBeUndefined()
  await ui.input({ key: 'search', text: 'zzz', kind: 'change' })
  expect(await ui.find({ type: 'Text', text: /ไม่มี skill/ })).toBeDefined()
  await ui.unmount()
})

test('หน้าต่างวาดได้ทุกหน้าจอ', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(RUN as any)
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ key: 'skill:my-notes' })).toBeDefined()
    await ui.press({ key: 'manage' })
    expect(await ui.find({ key: 'start-mode' })).toBeDefined()
    await ui.press({ key: 'back' })
    await ui.unmount()
  }
})

test('สวิตช์ SVG สามสถานะ', async () => {
  expect(switchSvg('on')).toMatch(/cx="24"/)
  expect(switchSvg('off')).toMatch(/cx="10"/)
  expect(switchSvg('mixed')).toMatch(/cx="17"/)
})

test('มือถือ/VS Code ใช้ช่องค้นหาของแอป', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(RUN as any)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.input({ key: 'search', text: 'โน้ต', kind: 'change' })
  expect(await ui.find({ key: 'skill:caveman:caveman' })).toBeUndefined()
  await ui.unmount()
})

test('ปุ่ม ล้าง ข้างช่องค้นหาล้างคำค้น', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(RUN as any)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.input({ key: 'search', text: 'โน้ต', kind: 'change' })
  expect(await ui.find({ key: 'skill:caveman:caveman' })).toBeUndefined()
  await ui.input({ key: 'search', text: 'โน้ต', kind: 'submit' })
  expect(await ui.find({ key: 'skill:caveman:caveman' })).toBeDefined()
  await ui.unmount()
})

test('สวิตช์สามทาง: Claude / เลือกเอง / ทุกตัว และจำชุดที่เลือกเอง', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(run('off my-notes'))
  await $.command.run(RUN as any)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: 'เลือกเอง' })).toBeDefined()
  await ui.press({ key: 'mode:all' })
  expect((await $.tool.call({ tool: 'Skill', skill: 'my-notes' })).deny).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'เปิดทุกตัว' })).toBeDefined()
  await ui.press({ key: 'mode:claude' })
  expect((await $.tool.call({ tool: 'Skill', skill: 'caveman' })).deny).toMatch(/ถูกปิด/)
  expect(await ui.find({ type: 'Text', text: 'ใช้เฉพาะของ Claude' })).toBeDefined()
  await ui.press({ key: 'mode:custom' })
  expect((await $.tool.call({ tool: 'Skill', skill: 'my-notes' })).deny).toMatch(/ถูกปิด/)
  expect((await $.tool.call({ tool: 'Skill', skill: 'caveman' })).deny).toBeUndefined()
  await ui.unmount()
})

test('ไอคอนสวิตช์สามทาง', () => {
  expect(segmentSvg('claude', true)).toMatch(/#D97757/)
  expect(segmentSvg('custom', false)).not.toMatch(/circle cx="20" cy="14" r="12"/)
  expect(segmentSvg('all', true)).toMatch(/r="12"/)
  expect(segmentSvg('all', true)).toMatch(/<path d="M16/)
  expect(segmentSvg('custom', true)).toMatch(/<line x1="16"/)
})

test('ผลคำสั่ง /sk ให้ผู้ใช้เห็นอย่างเดียว ไม่ส่งให้โมเดล', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  for (const args of ['off caveman', 'list', 'on all']) {
    expect((await $.command.run(run(args))).isTextDisplayOnly).toBe(true)
  }
})

test('เมนูคลิกขวาเปิดหน้าต่าง', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const before = opened.length
  const ui = await $.ui.mount({ plugin: 'switch-skill', surface: 'desktop', component: 'ContextMenu', props: {} } as any)
  await ui.press({ key: 'open-pane' })
  expect(opened.length).toBe(before + 1)
  await ui.unmount()
})

test('พิมพ์ >sk ทำงานแทน /sk และไม่ส่งข้อความให้โมเดล', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const before = opened.length
  const open = await $.prompt.submit({ text: '>sk' } as any)
  expect((open as any).drop).toMatch(/เปิดหน้าต่าง Skill แล้ว/)
  expect(opened.length).toBe(before + 1)
  const off = await $.prompt.submit({ text: '>sk off caveman' } as any)
  expect((off as any).drop).toMatch(/ปิด caveman:caveman/)
  expect((await $.tool.call({ tool: 'Skill', skill: 'caveman' })).deny).toMatch(/ถูกปิด/)
  const normal = await $.prompt.submit({ text: 'skip this' } as any)
  expect((normal as any).drop).toBeUndefined()
})

test('session ใหม่: พักข้อความแรกไว้จนกด เริ่มใช้งาน แล้วส่งต่อ', async ($, on) => {
  const store = engine(on, { askOnStart: true })
  store.delete('startMode')
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const held = await $.prompt.submit({ text: 'ช่วยสรุปไฟล์นี้', origin: { kind: 'composer' } } as any)
  expect((held as any).drop).toMatch(/พักข้อความไว้ก่อน/)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  fills.length = 0
  submits.length = 0
  await ui.press({ key: 'welcome-start' })
  await ui.unmount()
  // ข้อความกลับไปอยู่ในช่องพิมพ์ ไม่ได้ส่งในนามของ plugin
  expect(fills.map(f => f.text)).toEqual(['ช่วยสรุปไฟล์นี้'])
  expect(submits).toEqual([])
  // หลังเริ่มใช้งานแล้ว ข้อความไม่ถูกพักอีก
  const after = await $.prompt.submit({ text: 'ต่อ' } as any)
  expect((after as any).drop).toBeUndefined()
})

test('เปิดเองระหว่าง session ไม่มีปุ่ม เริ่มใช้งาน (เว้นแต่มีข้อความพักไว้)', async ($, on) => {
  const store = engine(on, { askOnStart: true })
  store.delete('startMode')
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  let ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ key: 'welcome-start' })).toBeDefined()
  await ui.unmount()
  // มีข้อความพักอยู่: เปิดเองแล้วยังต้องมีปุ่ม
  await $.prompt.submit({ text: 'งานแรก', origin: { kind: 'composer' } } as any)
  await $.command.run(RUN as any)
  ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ key: 'welcome-start' })).toBeDefined()
  await ui.press({ key: 'welcome-start' })
  await ui.unmount()
  // หลังเริ่มแล้ว เปิดเองไม่มีปุ่ม
  await $.command.run(RUN as any)
  ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ key: 'welcome-start' })).toBeUndefined()
  await ui.unmount()
})

test('เปิดเองก่อนส่งข้อความแรก: ปิดโหมดเริ่ม session', async ($, on) => {
  const store = engine(on, { askOnStart: true })
  store.delete('startMode')
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(RUN as any)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ key: 'welcome-start' })).toBeUndefined()
  await ui.unmount()
  expect(((await $.prompt.submit({ text: 'สวัสดี', origin: { kind: 'composer' } } as any)) as any).drop).toBeUndefined()
})

test('เปิด skill จากหน้าต่างระหว่าง session: Claude ใช้ในข้อความถัดไปครั้งเดียว', async ($, on) => {
  engine(on, { autoUse: { 'caveman:caveman': true } })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(run('off caveman my-notes'))
  await $.command.run(RUN as any)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'skill:caveman:caveman' })
  expect((await $.tool.call({ tool: 'Skill', skill: 'caveman' })).deny).toBeUndefined()
  const first = await $.prompt.submit({ text: 'ทำงาน', origin: { kind: 'composer' } } as any)
  expect((first.context ?? []).join()).toMatch(/เพื่อใช้ทันที: caveman:caveman/)
  const second = await $.prompt.submit({ text: 'ต่อ', origin: { kind: 'composer' } } as any)
  expect((second.context ?? []).join()).not.toMatch(/ใช้ทันที/)
  // เปิดแล้วปิดก่อนส่ง: ไม่สั่งใช้
  await ui.press({ key: 'skill:my-notes' })
  await ui.press({ key: 'skill:my-notes' })
  const third = await $.prompt.submit({ text: 'อีก', origin: { kind: 'composer' } } as any)
  expect((third.context ?? []).join()).not.toMatch(/ใช้ทันที/)
  await ui.unmount()
})

test('ปิด skill ระหว่าง session: บอก Claude ให้เลิกทำตามครั้งเดียว', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'เริ่ม', origin: { kind: 'composer' } } as any)
  await $.command.run(run('off caveman'))
  const first = await $.prompt.submit({ text: 'ต่อ', origin: { kind: 'composer' } } as any)
  expect((first.context ?? []).join()).toMatch(/เพิ่งปิด skill เหล่านี้: caveman:caveman.*กลับไปตอบแบบปกติ/)
  const second = await $.prompt.submit({ text: 'อีก', origin: { kind: 'composer' } } as any)
  expect((second.context ?? []).join()).not.toMatch(/เพิ่งปิด/)
  // ปิดแล้วเปิดกลับก่อนส่ง: ไม่บอก
  await $.command.run(run('off my-notes'))
  await $.command.run(run('on my-notes'))
  const third = await $.prompt.submit({ text: 'อีกครั้ง', origin: { kind: 'composer' } } as any)
  expect((third.context ?? []).join()).not.toMatch(/เพิ่งปิด/)
})

test('เปลี่ยนภาษาเป็นอังกฤษ: หน้าต่าง คำสั่ง และค่าที่จำไว้', async ($, on) => {
  const store = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(RUN as any)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.select({ key: 'language', value: 'en' })
  expect(store.get('lang')).toBe('en')
  expect((await ui.find({ key: 'manage' }))?.text).toMatch(/Manage/)
  await ui.press({ key: 'manage' })
  expect((await ui.find({ key: 'back' }))?.text).toMatch(/Back/)
  await ui.press({ key: 'back' })
  const ran = await $.command.run(run('off caveman'))
  expect(ran.text).toMatch(/⬜ Off: caveman:caveman/)
  const denied = await $.tool.call({ tool: 'Skill', skill: 'caveman' })
  expect(String((denied as any).text ?? (denied as any).deny)).toMatch(/turned off/)
  // คำสั่ง lang เปลี่ยนกลับเป็นไทย
  expect((await $.command.run(run('lang th'))).text).toMatch(/ไทย/)
  expect((await $.command.run(run('lang xx'))).text).toMatch(/en \(English\)/)
  await ui.unmount()
})

test('ชุด skill: บันทึก ใช้ และลบ', async ($, on) => {
  const store = engine(on)
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.command.run(run('off marketing'))
  await $.command.run(RUN as any)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'preset-new' })
  await ui.input({ key: 'preset-name', text: 'งานวิดีโอ' })
  const saved = store.get('presets') as any[]
  expect(saved.map(p => p.name)).toEqual(['งานวิดีโอ'])
  expect(saved[0].off).toBeUndefined()
  expect(saved[0].on).toContain('caveman:caveman')
  expect(saved[0].on).not.toContain('marketing:seo-audit')
  // เปลี่ยนสวิตช์ แล้วกดชุดเพื่อกลับไป
  await $.command.run(run('on all'))
  expect((await $.tool.call({ tool: 'Skill', skill: 'marketing:seo-audit' })).deny).toBeUndefined()
  await ui.press({ key: 'preset:งานวิดีโอ' })
  expect((await $.tool.call({ tool: 'Skill', skill: 'marketing:seo-audit' })).deny).toMatch(/ถูกปิด/)
  expect((await $.tool.call({ tool: 'Skill', skill: 'caveman' })).deny).toBeUndefined()
  // ลบในหน้าจัดการ
  await ui.press({ key: 'manage' })
  await ui.press({ key: 'preset-delete:งานวิดีโอ' })
  expect(store.get('presets')).toEqual([])
  await ui.unmount()
})

test('ชุดของโปรเจกต์: session ใหม่ในโฟลเดอร์นั้นเริ่มด้วยชุดที่ผูกไว้', async ($, on) => {
  const store = engine(on, { presets: [{ name: 'เว็บ', off: ['caveman:caveman'] }] })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.command.run(RUN as any)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'manage' })
  // ตัวเลือกเดียว: เลือกชุด = ผูกกับโปรเจกต์นี้
  expect(await ui.find({ key: 'project-preset' })).toBeUndefined()
  await ui.select({ key: 'start-mode', value: 'set:เว็บ' })
  expect(store.get('projectPresets')).toEqual({ '/proj': 'เว็บ' })
  // เลือกแบบอื่น = เลิกผูก และตั้งค่าเริ่มต้นของทุกโปรเจกต์
  await ui.select({ key: 'start-mode', value: 'all' })
  expect(store.get('projectPresets')).toEqual({})
  expect(store.get('startMode')).toBe('all')
  await ui.unmount()
})

test('ชุดของโปรเจกต์มาก่อนโหมดเริ่มต้น', async ($, on) => {
  engine(on, {
    presets: [{ name: 'เว็บ', off: ['caveman:caveman'] }],
    projectPresets: { '/proj': 'เว็บ' },
  })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  expect((await $.tool.call({ tool: 'Skill', skill: 'caveman' })).deny).toMatch(/ถูกปิด/)
  expect((await $.tool.call({ tool: 'Skill', skill: 'marketing:seo-audit' })).deny).toBeUndefined()
})

test('โฟลเดอร์อื่นใช้โหมดเริ่มต้นตามเดิม', async ($, on) => {
  engine(on, {
    presets: [{ name: 'เว็บ', off: ['caveman:caveman'] }],
    projectPresets: { '/proj': 'เว็บ' },
  })
  await $.session.start({ cwd: '/other', surface: 'desktop', isInteractive: true })
  expect((await $.tool.call({ tool: 'Skill', skill: 'caveman' })).deny).toBeUndefined()
})

test('พักข้อความแรก: ไม่มีช่องพิมพ์ให้ใส่ ส่งต่อแทน', async ($, on) => {
  const store = engine(on, { askOnStart: true, fillRefusal: 'no_composer' })
  store.delete('startMode')
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'สรุปให้หน่อย', origin: { kind: 'composer' } } as any)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  submits.length = 0
  await ui.press({ key: 'welcome-start' })
  await ui.unmount()
  expect(submits.map(s => s.text)).toEqual(['สรุปให้หน่อย'])
})

test('ชุดจำตัวที่เปิด: skill ที่ไม่อยู่ในชุด (เช่น ติดตั้งทีหลัง) ปิดเมื่อกดชุด', async ($, on) => {
  // ชุดบันทึกไว้ตอนมีแค่ caveman; ตอนนี้มี skill อื่นเพิ่มเข้ามา
  engine(on, { presets: [{ name: 'วิดีโอ', on: ['caveman:caveman'] }] })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.command.run(RUN as any)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'preset:วิดีโอ' })
  expect((await $.tool.call({ tool: 'Skill', skill: 'caveman' })).deny).toBeUndefined()
  expect((await $.tool.call({ tool: 'Skill', skill: 'my-notes' })).deny).toMatch(/ถูกปิด/)
  expect((await $.tool.call({ tool: 'Skill', skill: 'anthropic-skills:pdf' })).deny).toMatch(/ถูกปิด/)
  await ui.unmount()
})

test('ชุดแบบเก่า (จำตัวที่ปิด) ถูกแปลงเป็นจำตัวที่เปิด', async ($, on) => {
  const store = engine(on, { presets: [{ name: 'เก่า', off: ['caveman:caveman'] }] })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const saved = store.get('presets') as any[]
  expect(saved[0].off).toBeUndefined()
  expect(saved[0].on).toContain('my-notes')
  expect(saved[0].on).not.toContain('caveman:caveman')
})

test('แถบเหนือช่องพิมพ์บอกชื่อชุดที่ใช้อยู่', async ($, on) => {
  engine(on, { presets: [{ name: 'วิดีโอ', on: ['caveman:caveman', 'anthropic-skills:pdf', 'compact'] }] })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.command.run(RUN as any)
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pane.press({ key: 'preset:วิดีโอ' })
  await pane.unmount()
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' } as any)
  expect(JSON.stringify(await band.find({}))).toMatch(/ชุด วิดีโอ/)
  await band.unmount()
  // เปลี่ยนสวิตช์จนไม่ตรงชุด: กลับเป็นข้อความเดิม
  await $.command.run(run('on my-notes'))
  const band2 = await $.ui.mount({ ...BAND, surface: 'desktop' } as any)
  const text = JSON.stringify(await band2.find({}))
  expect(text).not.toMatch(/ชุด วิดีโอ/)
  expect(text).toMatch(/เปิด skill ที่ติดตั้งเองอยู่ 2 จาก/)
  await band2.unmount()
})

test('เปลี่ยนชื่อชุด: โปรเจกต์ที่ผูกไว้ตามไปด้วย และกันชื่อซ้ำ', async ($, on) => {
  const store = engine(on, {
    presets: [{ name: 'เก่า', on: ['caveman:caveman'] }, { name: 'อื่น', on: [] }],
    projectPresets: { '/proj': 'เก่า' },
  })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.command.run(RUN as any)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'manage' })
  await ui.press({ key: 'preset-rename-start:เก่า' })
  // ชื่อซ้ำ: ไม่เปลี่ยน
  await ui.input({ key: 'preset-rename:เก่า', text: 'อื่น' })
  expect((store.get('presets') as any[]).map(p => p.name)).toEqual(['เก่า', 'อื่น'])
  await ui.input({ key: 'preset-rename:เก่า', text: 'ใหม่' })
  expect((store.get('presets') as any[]).map(p => p.name)).toEqual(['ใหม่', 'อื่น'])
  expect(store.get('projectPresets')).toEqual({ '/proj': 'ใหม่' })
  expect(await ui.find({ key: 'preset-rename-start:ใหม่' })).toBeDefined()
  await ui.unmount()
})

test('แก้ skill ในชุด: บันทึกทับ หรือยกเลิกแล้วสวิตช์กลับเหมือนเดิม', async ($, on) => {
  const store = engine(on, { presets: [{ name: 'วิดีโอ', on: ['caveman:caveman'] }] })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.command.run(RUN as any)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // ก่อนแก้: ทุกตัวเปิด
  await ui.press({ key: 'manage' })
  await ui.press({ key: 'preset-edit:วิดีโอ' })
  // กลับหน้าหลัก สวิตช์ตามชุด มีปุ่มบันทึก/ยกเลิก แทนแถวชุด
  expect(await ui.find({ key: 'edit-save' })).toBeDefined()
  expect(await ui.find({ key: 'preset:วิดีโอ' })).toBeUndefined()
  expect((await $.tool.call({ tool: 'Skill', skill: 'my-notes' })).deny).toMatch(/ถูกปิด/)
  // ยกเลิก: ชุดไม่เปลี่ยน สวิตช์กลับเป็นทุกตัวเปิด
  await ui.press({ key: 'skill:my-notes' })
  await ui.press({ key: 'edit-cancel' })
  expect((store.get('presets') as any[])[0].on).toEqual(['caveman:caveman'])
  expect((await $.tool.call({ tool: 'Skill', skill: 'my-notes' })).deny).toBeUndefined()
  expect(await ui.find({ key: 'preset:วิดีโอ' })).toBeDefined()
  // แก้แล้วบันทึก: เพิ่ม my-notes เข้าชุด
  await ui.press({ key: 'manage' })
  await ui.press({ key: 'preset-edit:วิดีโอ' })
  await ui.press({ key: 'skill:my-notes' })
  await ui.press({ key: 'edit-save' })
  const on2 = (store.get('presets') as any[])[0].on
  expect(on2).toContain('my-notes')
  expect(on2).toContain('caveman:caveman')
  expect(on2).not.toContain('anthropic-skills:pdf')
  expect(await ui.find({ key: 'edit-save' })).toBeUndefined()
  await ui.unmount()
})

test('ⓘ บอก token ที่ประหยัดจากการปิด skill', async ($, on) => {
  engine(on, {}, {
    context: { breakdown: { skills: { totalSkills: 2, includedSkills: 2, tokens: 1300, skillFrontmatter: [
      { name: 'code-review', source: 'bundled', tokens: 1200 },
      { name: 'video-director', source: 'userSettings', tokens: 100 },
    ] } } },
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(run('off code-review'))
  await $.command.run(RUN as any)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const tree = JSON.stringify(await ui.find({}))
  // ไอคอน SVG ที่มี <title> (ชี้เมาส์แล้วขึ้น) และ alt บอกจำนวน
  expect(tree).toMatch(/"type":"Svg"[^}]*<title>ปิดอยู่ 1 ตัว ประหยัดราว 1,200 token/)
  // กล่องลอย: ซ่อนไว้ ขึ้นเมื่อ hover หรือแตะไอคอน
  const hint = async () => JSON.stringify(await ui.find({ key: 'token-info-scope' }))
  expect(await hint()).toMatch(/"display":"none"/)
  expect(await hint()).toMatch(/"hover":\{"display":"flex"\}/)
  expect(await hint()).toMatch(/ประหยัดราว 1,200 token/)
  await ui.press({ key: 'token-info' })
  expect(await hint()).not.toMatch(/"display":"none"/)
  expect(await hint()).toMatch(/ประหยัดราว 1,200 token/)
  await ui.press({ key: 'token-info' })
  expect(await hint()).toMatch(/"display":"none"/)
  await ui.unmount()
})

test('>sk set ใช้ชุดตามชื่อ', async ($, on) => {
  engine(on, { presets: [{ name: 'งานวิดีโอ', on: ['caveman:caveman'] }] })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  expect((await $.command.run(run('set'))).text).toMatch(/งานวิดีโอ/)
  expect((await $.command.run(run('set ไม่มี'))).text).toMatch(/ไม่มีชุด/)
  expect((await $.command.run(run('set งาน'))).text).toMatch(/ใช้ชุด งานวิดีโอ แล้ว/)
  expect((await $.tool.call({ tool: 'Skill', skill: 'caveman' })).deny).toBeUndefined()
  expect((await $.tool.call({ tool: 'Skill', skill: 'my-notes' })).deny).toMatch(/ถูกปิด/)
})

test('แจ้ง skill ใหม่ที่ยังไม่อยู่ในชุดไหน', async ($, on) => {
  const store = engine(on, {
    presets: [{ name: 'วิดีโอ', on: ['caveman:caveman'] }],
    knownSkills: ['caveman:caveman', 'anthropic-skills:pdf'],
  })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  expect(store.get('knownSkills') as string[]).toContain('my-notes')
  await $.command.run(RUN as any)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const close = await ui.find({ key: 'new-skills-close' })
  expect(close).toBeDefined()
  await ui.press({ key: 'new-skills-close' })
  expect(await ui.find({ key: 'new-skills-close' })).toBeUndefined()
  await ui.unmount()
})

test('ครั้งแรกที่ไม่เคยจำรายการ skill: ไม่แจ้ง', async ($, on) => {
  const store = engine(on, { presets: [{ name: 'วิดีโอ', on: ['caveman:caveman'] }] })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  expect(Array.isArray(store.get('knownSkills'))).toBe(true)
  await $.command.run(RUN as any)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ key: 'new-skills-close' })).toBeUndefined()
  await ui.unmount()
})

test('หน้าประวัติและสถิติ: นับการใช้ skill และเรียงตาม token', async ($, on) => {
  const store = engine(on, {}, {
    context: { breakdown: { skills: { totalSkills: 2, includedSkills: 2, tokens: 1300, skillFrontmatter: [
      { name: 'code-review', source: 'bundled', tokens: 1200 },
      { name: 'video-director', source: 'userSettings', tokens: 100 },
    ] } } },
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(RUN as any)
  // Claude โหลด skill สองครั้ง: นับไว้ในเครื่อง
  await $.skill.prompt({ skill: 'video-director', text: 'x' } as any)
  await $.skill.prompt({ skill: 'video-director', text: 'x' } as any)
  expect((store.get('usage') as any)['video-director'].count).toBe(2)
  expect((store.get('history') as any[]).length).toBe(2)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'stats' })
  const tree = JSON.stringify(await ui.find({}))
  expect(tree).toMatch(/ประวัติและสถิติ/)
  expect(tree).toMatch(/ใช้ 2 ครั้ง/)
  // เรียงตาม token: code-review (1,200) มาก่อน video-director
  expect(tree.indexOf('stat:code-review')).toBeLessThan(tree.indexOf('stat:video-director'))
  await ui.select({ key: 'stats-sort', value: 'count' })
  const tree2 = JSON.stringify(await ui.find({}))
  expect(tree2.indexOf('stat:video-director')).toBeLessThan(tree2.indexOf('stat:code-review'))
  await ui.press({ key: 'stats-back' })
  expect(await ui.find({ key: 'stats' })).toBeDefined()
  await ui.unmount()
})

test('skill ของ Anthropic ที่ sync มาใน terminal นับเป็นของ Claude', async ($, on) => {
  engine(on, {}, {
    context: { breakdown: { skills: { totalSkills: 3, includedSkills: 3, tokens: 3, skillFrontmatter: [
      { name: 'android-widget-builder', source: 'syncedSkills', tokens: 1 },
      { name: 'my-synced', source: 'syncedSkills', tokens: 1 },
      { name: 'video-director', source: 'userSettings', tokens: 1 },
    ] } } },
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.command.run(RUN as any)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  // หน้าหลัก: ของผู้ใช้เท่านั้น
  expect(await ui.find({ key: 'skill:video-director' })).toBeDefined()
  expect(await ui.find({ key: 'skill:my-synced' })).toBeDefined()
  expect(await ui.find({ key: 'skill:android-widget-builder' })).toBeUndefined()
  await ui.unmount()
})

// ชื่อท้ายซ้ำกัน: skill ของฉัน กับ skill จาก plugin
const TWINS = [
  { name: 'frontend-design', description: 'ของฉัน', source: 'user' },
  { name: 'frontend-design:frontend-design', description: 'ของ plugin', source: 'plugin', plugin: 'frontend-design' },
]
const LISTING = ['- frontend-design: ของฉัน', '- frontend-design:frontend-design: ของ plugin'].join('\n')

for (const [off, on_] of [
  ['frontend-design:frontend-design', 'frontend-design'],
  ['frontend-design', 'frontend-design:frontend-design'],
] as const) {
  test(`ปิด ${off} แล้ว ${on_} ยังใช้ได้`, async ($, on) => {
    engine(on, { startMode: 'remember', disabled: [off] }, { context: {} }, TWINS)
    on('prompt.attachment', (_: unknown, e: any) => ({ text: e.text }))
    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
    expect((await $.tool.call({ tool: 'Skill', skill: on_ })).deny).toBeUndefined()
    expect((await $.tool.call({ tool: 'Skill', skill: off })).deny).toMatch(/ถูกปิด/)
    expect((await $.skill.prompt({ skill: on_, text: 'BODY' })).text).toBe('BODY')
    const listing = await $.prompt.attachment({ type: 'skill_listing', text: LISTING } as any)
    expect(listing.text).toContain(`- ${on_}: `)
    expect(listing.text).not.toContain(`- ${off}: `)
  })
}

test('ปิดตัวของ plugin ที่ไม่มีชื่อซ้ำ: เรียกชื่อสั้นยังถูกบล็อก', async ($, on) => {
  engine(on, { startMode: 'remember', disabled: ['marketing:seo-audit'] })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect((await $.tool.call({ tool: 'Skill', skill: 'seo-audit' })).deny).toMatch(/ถูกปิด/)
})

// ── เปิดแล้วใช้เลย: ตั้งต่อ skill ──
const MODE_DEMO = { name: 'mode-demo', description: 'Switches all replies to a short style', source: 'user' }
const sent = async ($: any, text: string) =>
  ((await $.prompt.submit({ text, origin: { kind: 'composer' } } as any)).context ?? []).join()

test('เปิดแล้วใช้เลย: เดาจากคำอธิบาย ตัวอื่นแค่เปิดไว้', async ($, on) => {
  engine(on, {}, { context: {} }, [MODE_DEMO])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(run('off mode-demo marketing:seo-audit'))
  await $.command.run(run('on mode-demo marketing:seo-audit'))
  const first = await sent($, 'ทำงาน')
  expect(first).toMatch(/เพื่อใช้ทันที: mode-demo/)
  expect(first).not.toMatch(/ใช้ทันที:.*seo-audit/)
  expect(await sent($, 'ต่อ')).not.toMatch(/ใช้ทันที/)
})

test('เปิดแล้วใช้เลย: ติ๊กใน Manage แล้วจำไว้ และแก้ค่าที่เดาได้', async ($, on) => {
  const store = engine(on, {}, { context: {} }, [MODE_DEMO])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(RUN as any)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'manage' })
  await ui.press({ key: 'autouse-folder' })
  await ui.press({ key: 'autouse:marketing:seo-audit' })
  await ui.press({ key: 'autouse:mode-demo' })
  expect(store.get('autoUse')).toEqual({ 'marketing:seo-audit': true, 'mode-demo': false })
  await ui.unmount()
  await $.command.run(run('off mode-demo marketing:seo-audit'))
  await $.command.run(run('on mode-demo marketing:seo-audit'))
  const msg = await sent($, 'ทำงาน')
  expect(msg).toMatch(/เพื่อใช้ทันที: marketing:seo-audit/)
  expect(msg).not.toMatch(/ใช้ทันที:.*mode-demo/)
})

test('เปิดแล้วใช้เลย: ใช้กับชุดและ >sk set', async ($, on) => {
  engine(on, {
    autoUse: { 'my-notes': true },
    presets: [{ name: 'งาน', on: ['my-notes', 'caveman:caveman'] }],
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(run('off my-notes'))
  await $.command.run(run('set งาน'))
  expect(await sent($, 'ใช้ชุด')).toMatch(/เพื่อใช้ทันที: my-notes/)
})

test('เปิดแล้วใช้เลย: หน้าเลือกตอนเริ่ม session เปิดตัวที่ติ๊กไว้แล้วใช้เลย', async ($, on) => {
  const store = engine(on, { askOnStart: true, autoUse: { 'my-notes': true } })
  store.delete('startMode')
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'งานแรก', origin: { kind: 'composer' } } as any)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'skill:my-notes' })
  await ui.press({ key: 'welcome-start' })
  await ui.unmount()
  expect(await sent($, 'งานแรก')).toMatch(/เพื่อใช้ทันที: my-notes/)
})

test('เปิดแล้วใช้เลย: ตอนแก้ชุดไม่สั่งใช้', async ($, on) => {
  engine(on, { autoUse: { 'my-notes': true }, presets: [{ name: 'งาน', on: ['caveman:caveman'] }] })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(RUN as any)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'manage' })
  await ui.press({ key: 'preset-edit:งาน' })
  await ui.press({ key: 'skill:my-notes' })
  await ui.press({ key: 'edit-cancel' })
  await ui.unmount()
  expect(await sent($, 'ต่อ')).not.toMatch(/ใช้ทันที/)
})

test('มีเฉพาะ >sk ติดกันที่ทำงาน: sk เฉยๆ, "> sk", ">skip" ส่งต่อให้โมเดลตามปกติ', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'เริ่ม', origin: { kind: 'composer' } } as any)
  for (const text of ['sk', 'sk off caveman', '> sk', '> sk off caveman', '>skip', 'ใช้ sk หน่อย']) {
    const out = await $.prompt.submit({ text, origin: { kind: 'composer' } } as any)
    expect((out as any).drop).toBeUndefined()
  }
  expect((await $.prompt.submit({ text: '>sk', origin: { kind: 'composer' } } as any) as any).drop).toBeDefined()
})

test('เทอร์มินัล: ลูกศรขึ้นลงเดินทีละปุ่มแม้อยู่บนดรอปดาวน์ ซ้ายขวาเลือกค่าในดรอปดาวน์', async () => {
  expect(arrowAction('down', 'language')).toBe('abovePrompt:next')
  expect(arrowAction('up', 'skill:my-notes')).toBe('abovePrompt:previous')
  expect(arrowAction('right', 'language')).toBe('abovePrompt:highlightNext')
  expect(arrowAction('left', 'start-mode')).toBe('abovePrompt:highlightPrevious')
  // ช่องค้นหาต้องเลื่อนเคอร์เซอร์ซ้ายขวาได้ตามปกติ
  expect(arrowAction('left', 'search')).toBeUndefined()
})

test('แถบถูกวาดก่อน session.start: ยังตั้งค่า session ใหม่ได้ครบ', async ($, on) => {
  const store = engine(on, { askOnStart: true })
  store.delete('startMode')
  on('ui.render', ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  const band = await $.ui.mount({ ...BAND, surface: 'terminal' } as any)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await band.unmount()
  expect((await $.tool.call({ tool: 'Skill', skill: 'my-notes' })).deny).toMatch(/ถูกปิด/)
  const held = await $.prompt.submit({ text: 'งานแรก', origin: { kind: 'composer' } } as any)
  expect((held as any).drop).toMatch(/พักข้อความไว้ก่อน/)
})

test('เทอร์มินัลแคบ: หน้าเลือก skill เปิดเองไม่ได้ แถบบอกให้กด Tab', async ($, on) => {
  const store = engine(on, { askOnStart: true, isNarrow: true })
  store.delete('startMode')
  on('ui.render', ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const band = await $.ui.mount({ ...BAND, surface: 'terminal' } as any)
  expect(await band.find({ type: 'Text', text: /กด Tab เพื่อเลือก skill/ })).toBeDefined()
  await band.unmount()
})

for (const surface of ['desktop', 'terminal'] as const) {
  test(`แถบที่วาดก่อน session.start วาดใหม่เองเมื่อค่าพร้อม (${surface})`, async ($, on) => {
    engine(on, { startMode: 'remember', disabled: ['caveman:caveman'] })
    on('ui.render', ($: any, e: any) => {
      const { Text } = $.ui.resolve(e)
      return <Text>engine</Text>
    })
    const band = await $.ui.mount({ ...BAND, surface } as any)
    await $.session.start({ cwd: '/', surface, isInteractive: true })
    expect(await band.find({ key: 'band-close' })).toBeDefined()
    await band.unmount()
  })
}
