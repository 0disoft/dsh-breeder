import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { runInNewContext } from 'node:vm'
import { projectSettings, registerSettings, type SettingsScope } from '../src/harness-settings'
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
    let fetchRoute!: (request: Request) => Promise<Response>
    let owner = true
    const services = {
      connection: {
        browserPeer: { id: 'browser' },
        admit: () => ({ peer: { id: 'browser', principal: { kind: owner ? 'owner' : 'guest' } } }),
        fetch: { register(route: { path: string; fetch(request: Request): Promise<Response> }) {
          expect(route.path).toBe('/api/dsh-breeder-settings')
          fetchRoute = route.fetch
          return () => {}
        } },
      },
      sessions: { get: (id: string) => id === 'active' ? { header: { cwd } } : undefined },
      workingDirectory: undefined,
      'connection.authentication': undefined,
      deviceHub: { hasPresence: () => true },
    }
    const scope: SettingsScope = {
      get: name => services[name], effect: setup => { setup() }, inject: () => { throw Error('Unexpected injection') },
    }
    registerSettings(scope, cwd, new Map([['active', { cwd, model: 'fixture', source: 'project', strategy: 'full' }]]))
    const read = (sessionId: string) => fetchRoute(new Request('http://localhost/api/dsh-breeder-settings', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', method: 'dsh-breeder-settings', rpcId: '1',
        payload: { action: 'read', sessionId, cwd: 'ignored' } }),
    }))
    const result = await (await read('active')).json()
    expect(result).toMatchObject({ rpcId: '1', result: { ok: true, value: {
      last: { source: 'project', strategy: 'full', model: 'fixture' },
    } } })
    expect(JSON.stringify(result)).not.toContain('cwd')
    expect(await (await read('missing')).json()).toMatchObject({ result: { ok: false } })
    owner = false
    expect((await read('active')).status).toBe(403)
  } finally { rmSync(cwd, { recursive: true }) }
})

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
