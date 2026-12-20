import { ToolTrace } from '../src/tool-metrics'
import type { ToolPolicy } from '../src/tool-evolution'
import { harnessRelay } from './harness-relay'
import { Spending } from '../src/spending'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { requireDesktop, hostScript } from './desktop'
import { matches, type Result, type ToolEvent } from '../src/graders'
import type { Task } from '../src/workflow'
function child(script: string, payload: object, timeout: number, maxBuffer = 65536): Promise<any> {
  const args = script === hostScript ? ['--expose-internals', script, '--replay'] : [script]
  return new Promise((resolve, reject) => {
    const proc = execFile(requireDesktop(), args, { encoding: 'utf8', timeout,
    windowsHide: true, maxBuffer, env: { ELECTRON_RUN_AS_NODE: '1', SystemRoot: process.env.SystemRoot,
      HOME: process.env.HOME, TEMP: process.env.TEMP, TMP: process.env.TMP, LOCALAPPDATA: process.env.LOCALAPPDATA, USERPROFILE: process.env.USERPROFILE } }, (error, stdout) => {
      if (error) return reject(Error('Harness or isolated evaluator unavailable; experiment stopped'))
      try { resolve(JSON.parse(stdout)) } catch { reject(Error('Invalid host response')) }
    })
    proc.stdin!.on('error', reject)
    proc.stdin!.end(JSON.stringify(payload))
  })
}
const isolate = join(import.meta.dir, 'isolate.cjs')
export function grade(files: Record<string,string>, inputs: unknown[]) {
  // Each result can repeat a 4096-character document, including JSON escapes.
  const maxBuffer = Math.max(65536, inputs.length * 32 * 1024)
  return child(isolate, { files, inputs, detailed:true }, 10000, maxBuffer) as Promise<Result[]>
}
export async function checkIsolation() {
  const probe = await grade({ 'solution.ts': 'function solve(x:number){return typeof process+typeof fetch === "undefinedundefined" ? x+1 : 0}' }, [1])
  if (probe[0].kind !== 'value' || probe[0].value !== 2) throw Error('Isolation unavailable')
}
export async function runHarness(tasks: Task[], ids: string[], model?: string, concurrency = 1, spending?: Spending, study?: {policy:ToolPolicy; originals:Set<string>}) {
  const policy = study?.policy
  const rows = []
  let version: string | undefined
  for (const task of tasks) {
    const names = Object.keys(task.files)
    const instruction = /[.][jt]s$/.test(names[0]) ? 'Edit solve(x). Files share scope in list order, no imports.' : 'Edit the named file. Test input is a filename; JSON is compared as parsed data, other files as text.'
    const checks = [task.example,...(task.publicProbes??[]), ...task.checks]
    const originals = checks.filter(check => check[2] === 'preserves@1')
    const originalKey = JSON.stringify([task.files,originals])
    if (originals.length && !study?.originals.has(originalKey)) {
      const initial = await grade(task.files, originals.map(check => check[0]))
      if (!originals.every((check, i) => matches(check, initial[i], []))) {
        throw Error('기존 동작과 보존 기대값이 다릅니다: ' + task.id)
      }
      study?.originals.add(originalKey)
    }
    async function trial(id: string) {
      const start = Date.now()
      const key = process.env.DEEPSEEK_API_KEY
      if (model && !key) throw Error('Missing API key')
      const relay = model ? harnessRelay(model,key!,spending ?? new Spending({requests:8})) : undefined
      const study = policy ? ' Read the original files, reproduce the failure before editing and run a passing test after the last write. You can also use {"op":"inspect","files":["filename"]} to read listed files together and run the example in one turn. ' + policy.instruction : ''
      const job = { lab: true, toolStudy: !!policy, relay:relay?.url, strategy: id, files: task.files, example: task.example,
        task: JSON.stringify({ prompt: task.prompt, files: names, example: task.example,
          instructions: instruction + ' Up to 8 turns. Return one JSON object per turn: {"op":"read","file":"<filename>"}, {"op":"test"}, {"op":"write","file":"<filename>","source":"full file"} or {"op":"done"}.' + study }),
        ...(model ? { model, approved: true, key: relay!.token } : { actions: [
          ...(policy?.batch ? [{op:'inspect',files:names}] : [...names.map(file => ({ op: 'read', file })), { op: 'test' }]),
          ...names.filter(file => task.answer[file] !== task.files[file]).map(file => ({ op: 'write', file, source: task.answer[file] })), { op: 'test' }, { op: 'done' },
        ] }) }
      const result = await child(hostScript, job, model ? 250000 : 20000).finally(() => relay?.close())
      const identity = result.host + '/' + result.model
      if (version && version !== identity) throw Error('Host or model changed')
      version = identity
      if (JSON.stringify(Object.keys(result.files)) !== JSON.stringify(names)) throw Error('Unexpected file')
      const events: ToolEvent[] = result.events
      const first = events.findIndex(e => e.op === 'write')
      const last = events.map(e => e.op).lastIndexOf('write')
      const values = checks.filter(check => check[2] !== 'fileScope@1' && check[2] !== 'maxToolCalls@1')
      const output = await grade(result.files, values.map(check => check[0]))
      const results = new Map(values.map((check, i) => [check, output[i]]))
      const verdicts = checks.map(check => matches(check, results.get(check) ?? { kind: 'invalid' }, events))
      const passed = result.status === 'done' && first >= 0 && verdicts.every(Boolean)
      const reproduced = first > 0 && events.slice(0, first).some(e => e.op === 'test' && !e.pass)
      const verified = last >= 0 && events.slice(last + 1).some(e => e.op === 'test' && e.pass)
      console.log(identity, task.id, id, { passed, reproduced, verified })
      if (!model && !(passed && reproduced && verified)) throw Error('Offline tool verification failed')
      const trace = new ToolTrace()
      if (policy) {
        for (const [index, action] of result.timings.entries()) {
          const call = String(index)
          trace.start(call, action.op, action.input === undefined ? undefined : JSON.stringify(action.input), action.start)
          trace.finish(call, false, action.end)
        }
      }
      return { ...(policy ? {toolMetrics:trace.snapshot()} : {}), checks: verdicts, task: task.id, strategy: id, passed, reproduced, verified, events, status: result.status,
        requests: result.requests, tokens: policy && model && result.measured?.count !== result.requests ? null : result.usage, elapsedMs: Date.now() - start }
    }
    if (concurrency === 2) rows.push(...await Promise.all(ids.map(trial)))
    else for (const id of ids) rows.push(await trial(id))
  }
  return { rows, version }
}
