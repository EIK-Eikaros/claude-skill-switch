export type SkillInfo = {
  name: string
  description: string
  source: string
  plugin?: string
}

declare module 'claude-code' {
  interface PluginState {
    'open-skill': {
      disabled: Shaped<string[]>
      skills: Shaped<SkillInfo[]>
      query: string
      startMode: string
      initialOff: Shaped<string[]>
      lastNoted: string
      isWelcome: boolean
      askOnStart: boolean
      isDefaultOpen: boolean
      openGroups: string[]
    }
  }
}
