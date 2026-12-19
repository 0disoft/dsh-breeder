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

type Server = {
  child: ChildProcess
  ready: Promise<URL>
  pending: number
  timer?: ReturnType<typeof setTimeout>
}

async function post(url: URL, data: Record<string, unknown>, signal: AbortSignal) {
  const response = await fetch(new URL('/api', url), {
    method: 'POST', signal, redirect: 'error',
    headers: { 'content-type': 'application/json', origin: url.origin, 'x-breeder': url.hash.slice(1) },
    body: JSON.stringify(data),
  })
  return { ok: response.ok, result: await response.json() }
}

export function managerHost(getLlm?: () => HarnessLlm | undefined, idleMs = 300_000) {
  const servers = new Map<string, Server>()
  function schedule(scope: string, server: Server) {
    if (server.pending || servers.get(scope) !== server) return
    const timer = setTimeout(async () => {
      let idle = false
      try {
        const { ok, result } = await post(await server.ready, { api: 1, action: 'idle' }, AbortSignal.timeout(5000))
        idle = ok && result?.idle === true
      } catch {
        // A failed probe cannot establish that the worker is safe to stop.
      }
      if (servers.get(scope) !== server || server.timer !== timer || server.pending) return
      if (!idle || !server.child.kill()) return schedule(scope, server)
      servers.delete(scope)
    }, idleMs)
    server.timer = timer
    timer.unref()
  }
  const launches = new Map<string, { request: string; mode: string; type?: string }>()
  const clients = new Map<'desktop' | 'web', 'loaded' | 'registered' | 'failed'>()
  const languages = new Map<string, string>()
  const key = (id: string, cwd: string) => JSON.stringify([id, cwd])
  function start(id: string, cwd: string) {
    const scope = key(id, cwd)
    const existing = servers.get(scope)
    if (existing) return existing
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
    const server: Server = { child, ready, pending: 0 }
    servers.set(scope, server)
    child.once('close', () => {
      clearTimeout(server.timer)
      if (servers.get(scope) === server) servers.delete(scope)
    })
    return server
  }
  return {
    languages, clients,
    queue(id: string, cwd: string, mode: string, request: string) {
      launches.set(key(id, cwd), { mode, request, type: classify(request) })
    },
    async call(id: string, cwd: string, data: Record<string, unknown>, signal: AbortSignal) {
      const scope = key(id, cwd)
      const server = start(id, cwd)
      clearTimeout(server.timer)
      server.timer = undefined
      server.pending++
      try {
        const { ok, result } = await post(await server.ready, data, signal)
        if (data.action === 'launch' && ok) {
          const launch = launches.get(scope)
          launches.delete(scope)
          return { ...result, ...launch }
        }
        return result
      } finally {
        server.pending--
        schedule(scope, server)
      }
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
