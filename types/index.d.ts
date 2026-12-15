export type SkillInfo = {
  name: string
  description: string
  source: string
  plugin?: string
  tokens?: number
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
      presets: { name: string; on?: string[]; off?: string[] }[]
      projectPresets: Record<string, string>
      cwd: string
      isNaming: boolean
      presetDraft: string
      renaming: string
      renameDraft: string
      editingSet: string
      editBackup: string[]
      newSkills: string[]
      isTokenInfoOpen: boolean
      isStatsOpen: boolean
      paneFocus: string
      statsSort: string
      usageStats: Record<string, { count: number; last: number }>
      usageHistory: { name: string; at: number }[]
      statsSince: number
      stopNext: string[]
      useNext: string[]
      autoUse: Record<string, boolean>
      isAutoUseOpen: boolean
      heldPrompt: string
      bandHidden: string
      isPaneWaiting: boolean
      readyCount: number
      draftText: string
    }
  }
}
