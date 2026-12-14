export type SkillInfo = {
  name: string
  description: string
  source: string
  plugin?: string
}

declare module 'claude-code' {
  interface PluginState {
    'switch-skill': {
      disabled: Shaped<string[]>
      skills: Shaped<SkillInfo[]>
      query: string
      startMode: string
      initialOff: Shaped<string[]>
      lastNoted: string
      isWelcome: boolean
      askOnStart: boolean
      filter: string
      isSettingsOpen: boolean
      isDefaultOpen: boolean
      openGroups: string[]
      lastCustom: string[]
      lang: string
      stopNext: string[]
      useNext: string[]
      heldPrompt: string
      bandDismissed: number
    }
  }
}
