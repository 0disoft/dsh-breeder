import { projectCases } from '../src/observations'
import { storage, projectKey } from '../src/project-state'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { executable, hostScript } from './desktop'
import { codeTasks } from '../src/code-tasks'
import { strategies } from '../src/index'

const { values } = parseArgs({ args: process.argv.slice(2), options: {
  project: { type: 'string' }, type: { type: 'string' }, 'demo-cases': { type: 'boolean' },
  concurrency: { type: 'string', default: '1' },
  doctor: { type: 'boolean' }, model: { type: 'string' }, 'approve-paid': { type: 'boolean' },
  task: { type: 'string', default: 'pages' }, strategy: { type: 'string', default: 'full' },
} })
const { model, doctor, strategy } = values
const concurrency = Number(values.concurrency)
if (![1, 2].includes(concurrency) || (model && concurrency > 1)) throw Error('Concurrency: 1 or 2 (offline only)')
if (doctor && (model !== undefined || values['approve-paid'])) throw Error('Doctor is offline only')
if (!Object.hasOwn(strategies, strategy) || strategy === 'baseline') throw Error('Choose a non-baseline strategy')
if (model && values['demo-cases']) throw Error('Demo cases are offline only')
if ((values.type || values['demo-cases']) && !values.project) throw Error('--project required')
const tasks = values.project ? projectCases(storage(!!values['demo-cases']), projectKey(values.project, values.type)) : values.task === 'all' ? codeTasks : codeTasks.filter(t => t.id === values.task)
if (values.project && !tasks.length) throw Error('No approved cases for this project and task type')
if (!tasks.length) throw Error('Unknown task: ' + codeTasks.map(t => t.id).join(', '))
if (model !== undefined) {
  if (!/^[a-zA-Z0-9._-]{1,80}$/.test(model)) throw Error('Invalid model')
  console.log('DeepSeek API 최대 ' + 16 * tasks.length + '회, 응답당 1024토큰 이하')
  if (!values['approve-paid'] || !process.env.DEEPSEEK_API_KEY) throw Error('Requires --approve-paid and DEEPSEEK_API_KEY')
} else if (values['approve-paid']) throw Error('Missing --model')

function child(script: string, payload: object, timeout: number): Promise<any> {
  const args = script === hostScript ? ['--expose-internals', script, '--replay'] : [script]
  return new Promise((resolve, reject) => {
    const proc = execFile(executable, args, { encoding: 'utf8', timeout,
    windowsHide: true, maxBuffer: 65536, env: { ELECTRON_RUN_AS_NODE: '1', SystemRoot: process.env.SystemRoot,
      TEMP: process.env.TEMP, TMP: process.env.TMP, LOCALAPPDATA: process.env.LOCALAPPDATA, USERPROFILE: process.env.USERPROFILE } }, (error, stdout) => {
      if (error) return reject(Error('Harness or isolated evaluator unavailable; experiment stopped'))
      try { resolve(JSON.parse(stdout)) } catch { reject(Error('Invalid host response')) }
    })
    proc.stdin!.on('error', reject)
    proc.stdin!.end(JSON.stringify(payload))
  })
}
const isolate = join(import.meta.dir, 'isolate.cjs')
function grade(files: Record<string,string>, inputs: number[]) {
  return child(isolate, { files, inputs }, 10000) as Promise<(number | null)[]>
}
const probe = await grade({ 'solution.ts': 'function solve(x:number){return typeof process+typeof fetch === "undefinedundefined" ? x+1 : 0}' }, [1])
if (probe[0] !== 2) throw Error('Isolation unavailable')
console.log('QuickJS WASM 정상 · ' + (model ? '실제 모델' : '고정 응답 · 유료 호출 없음'))
const rows = []
let version: string | undefined
for (const task of tasks) {
  const names = Object.keys(task.files)
  async function trial(id: string) {
    const start = Date.now()
    const job = { lab: true, strategy: id, files: task.files, example: task.example,
      task: JSON.stringify({ prompt: task.prompt, files: names, example: task.example,
        instructions: 'Edit TypeScript function solve(x:number):number. Files share scope in list order, no imports. Up to 8 turns. Return one JSON object per turn: {"op":"read","file":"solution.ts"}, {"op":"test"}, {"op":"write","file":"solution.ts","source":"full file"} or {"op":"done"}.' }),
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
    const last = events.findLastIndex(e => e.op === 'write')
    const checks = [task.example, ...task.checks]
    const output = await grade(result.files, checks.map(c => c[0]))
    const passed = result.status === 'done' && first >= 0 && checks.every((c,i) => c[1] === output[i])
    const reproduced = first > 0 && events.slice(0, first).some(e => e.op === 'test' && !e.pass)
    const verified = last >= 0 && events.slice(last + 1).some(e => e.op === 'test' && e.pass)
    console.log(identity, task.id, id, { passed, reproduced, verified })
    if (!model && !(passed && reproduced && verified)) throw Error('Offline tool verification failed')
    return { task: task.id, strategy: id, passed, reproduced, verified, events, status: result.status,
      requests: result.requests, tokens: result.usage, elapsedMs: Date.now() - start }
  }
  const ids = doctor ? [strategy] : ['baseline', strategy]
  if (concurrency === 2) rows.push(...await Promise.all(ids.map(trial)))
  else for (const id of ids) rows.push(await trial(id))
}
if (!doctor) {
  const root = join(import.meta.dir, '../.cache/harness')
  mkdirSync(root, { recursive: true })
  const dir = mkdtempSync(join(root, 'run-'))
  const summary = ['baseline', strategy].map(id => ({ strategy: id, passed: rows.filter(r => r.strategy === id && r.passed).length, total: tasks.length }))
  writeFileSync(join(dir, 'records.json'), JSON.stringify({ version, offline: !model, summary, rows }, null, 2))
  console.table(summary)
  console.log(dir)
}
