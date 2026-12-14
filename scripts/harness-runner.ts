import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { requireDesktop, hostScript } from './desktop'
import { codeTasks } from '../src/code-tasks'
function child(script: string, payload: object, timeout: number): Promise<any> {
  const args = script === hostScript ? ['--expose-internals', script, '--replay'] : [script]
  return new Promise((resolve, reject) => {
    const proc = execFile(requireDesktop(), args, { encoding: 'utf8', timeout,
    windowsHide: true, maxBuffer: 65536, env: { ELECTRON_RUN_AS_NODE: '1', SystemRoot: process.env.SystemRoot,
      HOME: process.env.HOME, TEMP: process.env.TEMP, TMP: process.env.TMP, LOCALAPPDATA: process.env.LOCALAPPDATA, USERPROFILE: process.env.USERPROFILE } }, (error, stdout) => {
      if (error) return reject(Error('Harness or isolated evaluator unavailable; experiment stopped'))
      try { resolve(JSON.parse(stdout)) } catch { reject(Error('Invalid host response')) }
    })
    proc.stdin!.on('error', reject)
    proc.stdin!.end(JSON.stringify(payload))
  })
}
const isolate = join(import.meta.dir, 'isolate.cjs')
function grade(files: Record<string,string>, inputs: unknown[]) {
  return child(isolate, { files, inputs }, 10000) as Promise<unknown[]>
}
export async function checkIsolation() {
  const probe = await grade({ 'solution.ts': 'function solve(x:number){return typeof process+typeof fetch === "undefinedundefined" ? x+1 : 0}' }, [1])
  if (probe[0] !== 2) throw Error('Isolation unavailable')
}
export async function runHarness(tasks: typeof codeTasks, ids: string[], model?: string, concurrency = 1) {
  const rows = []
  let version: string | undefined
  for (const task of tasks) {
    const names = Object.keys(task.files)
    async function trial(id: string) {
      const start = Date.now()
      const job = { lab: true, strategy: id, files: task.files, example: task.example,
        task: JSON.stringify({ prompt: task.prompt, files: names, example: task.example,
          instructions: 'Edit TypeScript function solve(x) according to the specified input and output. Files share scope in list order, no imports. Up to 8 turns. Return one JSON object per turn: {"op":"read","file":"solution.ts"}, {"op":"test"}, {"op":"write","file":"solution.ts","source":"full file"} or {"op":"done"}.' }),
        ...(model ? { model, approved: true, key: process.env.DEEPSEEK_API_KEY } : { actions: [
          ...names.map(file => ({ op: 'read', file })), { op: 'test' },
          ...names.map(file => ({ op: 'write', file, source: task.answer[file] })), { op: 'test' }, { op: 'done' },
        ] }) }
      const result = await child(hostScript, job, model ? 250000 : 20000)
      const identity = result.host + '/' + result.model
      if (version && version !== identity) throw Error('Host or model changed')
      version = identity
      if (JSON.stringify(Object.keys(result.files)) !== JSON.stringify(names)) throw Error('Unexpected file')
      const events: { op: string; pass?: boolean }[] = result.events
      const first = events.findIndex(e => e.op === 'write')
      const last = events.map(e => e.op).lastIndexOf('write')
      const checks = [task.example, ...task.checks]
      const output = await grade(result.files, checks.map(c => c[0]))
      const passed = result.status === 'done' && first >= 0 && checks.every((c,i) => c[1] === output[i])
      const reproduced = first > 0 && events.slice(0, first).some(e => e.op === 'test' && !e.pass)
      const verified = last >= 0 && events.slice(last + 1).some(e => e.op === 'test' && e.pass)
      console.log(identity, task.id, id, { passed, reproduced, verified })
      if (!model && !(passed && reproduced && verified)) throw Error('Offline tool verification failed')
      return { checks: checks.map((c,i) => c[1] === output[i]), task: task.id, strategy: id, passed, reproduced, verified, events, status: result.status,
        requests: result.requests, tokens: result.usage, elapsedMs: Date.now() - start }
    }
    if (concurrency === 2) rows.push(...await Promise.all(ids.map(trial)))
    else for (const id of ids) rows.push(await trial(id))
  }
  return { rows, version }
}
