import { spawn, type ChildProcess } from 'node:child_process'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { attachAccount, type HarnessLlm } from './account-host'
import { classify } from './turns'

const base = join(dirname(fileURLToPath(import.meta.url)), '..')
const local = join(homedir(), '.bun', 'bin', process.platform === 'win32' ? 'bun.exe' : 'bun')
export const bunPath = existsSync(local) ? local : 'bun'

export function managerHost(getLlm?: () => HarnessLlm | undefined) {
  const servers = new Map<string, { child: ChildProcess; ready: Promise<URL> }>()
  const launches = new Map<string, { request: string; mode: string; type?: string }>()
  const clients = new Map<'desktop' | 'web', 'loaded' | 'registered' | 'failed'>()
  const languages = new Map<string, string>()
  const key = (id: string, cwd: string) => JSON.stringify([id, cwd])
  function start(id: string, cwd: string) {
    const scope = key(id, cwd)
    const existing = servers.get(scope)
    if (existing) return existing.ready
    const llm = getLlm?.()
    const child = spawn(bunPath, [join(base, 'scripts/manager.ts'), '--no-open'], {
      cwd: base, windowsHide: true, stdio: ['pipe','pipe','ignore'],
      env: { ...process.env, BREEDER_ACCOUNT_PIPE: llm ? '1' : '0', BREEDER_OPEN_PROJECT: cwd,
        BREEDER_REQUEST: undefined, BREEDER_MODE: undefined, BREEDER_SCOPE: undefined },
    })
    if (llm) attachAccount(child, llm, id)
    const ready = new Promise<URL>((resolve, reject) => {
      const timer = setTimeout(() => { child.kill(); reject(Error('timeout')) }, 15000)
      const failed = () => { clearTimeout(timer); reject(Error('Manager unavailable')) }
      child.once('error', failed)
      child.once('close', failed)
      let buffer = ''
      function receive(chunk: Buffer) {
        buffer += chunk.toString()
        if (!buffer.includes('\n')) return
        child.stdout.off('data', receive)
        clearTimeout(timer)
        const address = buffer.split('\n')[0].trim()
        if (!/^http:\/\/127\.0\.0\.1:\d+\/#[-a-f0-9]{36}$/.test(address)) {
          child.kill()
          return failed()
        }
        resolve(new URL(address))
      }
      child.stdout.on('data', receive)
    })
    servers.set(scope, { child, ready })
    child.once('close', () => { if (servers.get(scope)?.child === child) servers.delete(scope) })
    return ready
  }
  return {
    languages, clients,
    queue(id: string, cwd: string, mode: string, request: string) {
      launches.set(key(id, cwd), { mode, request, type: classify(request) })
    },
    async call(id: string, cwd: string, data: Record<string, unknown>, signal: AbortSignal) {
      const url = await start(id, cwd)
      const response = await fetch(new URL('/api', url), {
        method: 'POST', signal, redirect: 'error',
        headers: { 'content-type': 'application/json', origin: url.origin, 'x-breeder': url.hash.slice(1) },
        body: JSON.stringify(data),
      })
      const result = await response.json()
      if (data.action === 'launch' && response.ok) {
        const scope = key(id, cwd)
        const launch = launches.get(scope)
        launches.delete(scope)
        return { ...result, ...launch }
      }
      return result
    },
    stop(id: string, cwd: string) {
      const scope = key(id, cwd)
      launches.delete(scope)
      const server = servers.get(scope)
      servers.delete(scope)
      return !!server?.child.kill()
    },
    dispose() {
      for (const server of servers.values()) server.child.kill()
      servers.clear()
      launches.clear()
      languages.clear()
      clients.clear()
    },
  }
}
export type ManagerHost = ReturnType<typeof managerHost>
