import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { runInNewContext } from 'node:vm'
import { projectSettings, registerSettings, type SettingsScope, type SettingsHandler } from '../src/harness-settings'
import { comparisonHistory, reviewKey } from '../src/review-history'
import { settings, updatePreferences } from '../src/management'

test('desktop and manager share project opt-out without overwriting consent or stale selections', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'breeder-settings-'))
  try {
    const initial = projectSettings(cwd, cwd, { action: 'read' })
    expect(initial.enabled).toBe(true)
    updatePreferences(cwd, initial.key, pref => { pref.mode = 'observe'; pref.auto = true })
    const save = { action: 'save', key: initial.key, previous: true, enabled: false }
    expect(() => projectSettings(cwd, cwd, { ...save, key: 'other' })).toThrow()
    expect(() => projectSettings(cwd, cwd, { ...save, enabled: 'false' })).toThrow()
    expect(projectSettings(cwd, cwd, save).enabled).toBe(false)
    expect(settings(cwd, initial.key)).toMatchObject({ defaultsEnabled: false, mode: 'observe', auto: true })
    expect(() => projectSettings(cwd, cwd, save)).toThrow('Stale')
    updatePreferences(cwd, initial.key, pref => { pref.defaultsEnabled = true })
    expect(projectSettings(cwd, cwd, { action: 'read' }).enabled).toBe(true)
  } finally { rmSync(cwd, { recursive: true }) }
})

test('Harness settings endpoint resolves the session workspace and reports only its prompt', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'breeder-session-'))
  try {
    let handler!: SettingsHandler
    let owner = true
    const services = {
      connection: {
        rpc: { handle(channel: string, callback: SettingsHandler) {
          expect(channel).toBe('/dsh-breeder')
          handler = callback
          return () => {}
        } },
      },
      sessions: { get: (id: string) => ['active', 'other'].includes(id) ? { header: { cwd } } : undefined },
      workingDirectory: undefined,
      'connection.authentication': undefined,
      deviceHub: { hasPresence: () => true },
    }
    const scope: SettingsScope = {
      get: name => services[name], effect: setup => { setup() },
    }
    const history = comparisonHistory()
    const key = reviewKey('active', cwd)
    const full = { calls: 3, tokens: 90, ms: 100 }
    const code = history.add(key, { full, auto: { calls: 1, tokens: 20, ms: 30 }, identical: false })
    registerSettings(scope, cwd, new Map([['active', { cwd, model: 'fixture', source: 'project', strategy: 'full' }]]), history, undefined, [])
    const read = async (sessionId: string, change: object = {}) => ({
      result: await handler('dsh-breeder-settings', { action: 'read', sessionId, cwd: 'ignored', ...change },
        new AbortController().signal, { id: 'desktop', principal: { kind: owner ? 'owner' : 'guest' } }),
    })
    expect(await read('', { action: 'catalog' })).toEqual({ result: { ok: true, value: { policies: [] } } })
    expect(await read('', { action: 'save' })).toMatchObject({ result: { ok: false, error: { code: 'BREEDER_SESSION' } } })
    const choose = { action: 'choose', key: projectSettings(cwd, cwd, { action: 'read' }).key,
      task: 'docs', goal: 'economy', fingerprint: '' }
    expect(await read('active', choose)).toMatchObject({ result: { value: { preview: { task: 'docs' } } } })
    expect(await read('other')).toMatchObject({ result: { value: { preference: {} } } })
    expect(await read('active', { ...choose, fingerprint: 'unknown' })).toMatchObject({ result: { ok: false } })
    expect(await read('active', { ...choose, task: 'other' })).toMatchObject({ result: { ok: false } })
    const result = await read('active')
    expect(result.result).toMatchObject({ value: { preference: { task: 'docs', goal: 'economy' } } })
    expect(result).toMatchObject({ result: { ok: true, value: {
      last: { source: 'project', strategy: 'full', model: 'fixture' },
    } } })
    expect(JSON.stringify(result)).not.toContain('cwd')
    expect(await read('missing')).toMatchObject({ result: { ok: false } })
    const change = { action: 'rate', key: projectSettings(cwd, cwd, { action: 'read' }).key, code, previous: null, rating: 'auto' }
    expect(result).toMatchObject({ result: { value: { comparisons: { rows: [
      { code, fullTokens: 90, autoTokens: 20, rating: null },
    ] } } } })
    expect(await read('other', change)).toMatchObject({ result: { ok: false } })
    expect(await read('active', { ...change, key: 'wrong' })).toMatchObject({ result: { ok: false } })
    expect(await read('active', change)).toMatchObject({ result: { ok: true, value: {
      comparisons: { rows: [{ code, rating: 'auto' }] },
    } } })
    expect(history.command(key, '--stats')?.text).toContain('조건부 검토 · 사용자 평가 성공률 1/1')
    history.command(key, '--rate ' + code + ' full')
    expect(await read('active', { ...change, previous: 'auto' })).toMatchObject({ result: { ok: false } })
    expect(history.snapshot(key).rows[0].rating).toBe('full')
    owner = false
    for (const action of ['catalog', 'client']) {
      expect(await read('', { action })).toMatchObject({ result: { ok: false, error: { code: 'BREEDER_FORBIDDEN' } } })
    }
    expect(await read('active')).toMatchObject({ result: { ok: false, error: { code: 'BREEDER_FORBIDDEN' } } })
  } finally { rmSync(cwd, { recursive: true }) }
})

for (const [protocol, platform] of [['dsh-app:', 'desktop'], ['https:', 'web']]) {
  test(platform + ' reports settings registration and failures', () => {
    const source = readFileSync(join(import.meta.dir, '../client/index.js'), 'utf8')
    const plugin = runInNewContext(source, { window: {
      location: { protocol }, __ModuleLoader__: { load: (entry: unknown) => entry },
    } })
    const reports: unknown[] = []
    const apply = (fail: boolean) => plugin.factory(() => ({})).apply({
      connection: { rpc: { call: (_channel: string, _method: string, payload: unknown) => reports.push(payload) } },
      effect: (setup: () => void) => setup(),
      slots: {
        inject: (_name: string, setup: () => void) => setup(),
        register: () => { if (fail) throw Error('slot failed') },
      },
    })
    apply(false)
    expect(() => apply(true)).toThrow('slot failed')
    expect(reports).toEqual(['registered', 'failed'].map(status => ({ action: 'client', platform, status })))
  })
}

test('packaged client registers Breeder in the native settings slot', () => {
  const source = readFileSync(join(import.meta.dir, '../client/index.js'), 'utf8')
  const plugin = runInNewContext(source, { window: { __ModuleLoader__: { load: (entry: unknown) => entry } } })
  expect(plugin.id).toBe('dsh-breeder')
  let section
  plugin.factory(() => ({})).apply({
    effect: (setup: () => void) => setup(),
    slots: {
      inject: (name: string, setup: () => void) => { expect(name).toBe('settings.section'); setup() },
      register: (slot: unknown) => { section = slot },
    },
  })
  expect(section).toMatchObject({ name: 'settings.section', id: 'dsh-breeder' })
})

test('settings and README cover six locales with matching keys and English fallback', () => {
  const source = readFileSync(join(import.meta.dir, '../client/index.js'), 'utf8')
  const plugin = runInNewContext(source, { window: { __ModuleLoader__: { load: (entry: unknown) => entry } } })
  const added: string[] = []
  let dictionaries: Record<string, Record<string, string>> = {}
  const locale = {
    register(name: string, translations: typeof dictionaries) {
      expect(name).toBe('dsh-breeder')
      dictionaries = translations
      return () => {}
    },
    getLocale: () => ({ locales: [{ id: 'en' }, { id: 'zh-Hans' }, { id: 'ko' }] }),
    addLanguage: ({ id }: { id: string }) => added.push(id),
  }
  let page!: (props: { ctx: object }) => string
  plugin.factory(() => ({
    useSyncExternalStore: () => undefined,
    createElement: (_tag: string, _props: unknown, text: string) => text,
  })).apply({
    locale, effect: (setup: () => void) => setup(),
    slots: {
      inject: (_name: string, setup: () => void) => setup(),
      register: (_slot: object, render: typeof page) => { page = render },
    },
  })
  const render = (lang: string) => page({ ctx: {
    uiSession: { adapter: { current: {} } },
    locale: { bind: () => (key: string) => dictionaries[lang]?.[key] ?? key },
  } })
  expect(render('unsupported')).toBe(dictionaries.en.open)
  expect(added.sort()).toEqual(['es', 'fr', 'hi'])
  expect(dictionaries.zh).toEqual(dictionaries['zh-Hans'])
  const languages = ['en', 'ko', 'zh-Hans', 'hi', 'es', 'fr']
  const files = languages.map(lang => lang === 'en' ? 'README.md' : 'README.' + lang + '.md')
  for (const [index, lang] of languages.entries()) {
    const dict = dictionaries[lang]
    expect(render(lang)).toBe(dict.open)
    expect(Object.keys(dict).sort()).toEqual(Object.keys(dictionaries.en).sort())
    expect(Object.values(dict).every(text => text.trim())).toBe(true)
    const readme = readFileSync(join(import.meta.dir, '..', files[index]), 'utf8')
    for (const file of files) expect(readme).toContain('](' + file + ')')
    for (const command of ['bun run pack:plugin', '/breeder demo', '/breeder review --compare', '/breeder review --stats']) {
      expect(readme).toContain(command)
    }
  }
})
