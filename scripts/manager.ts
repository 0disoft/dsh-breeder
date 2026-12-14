import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { join, isAbsolute } from 'node:path'
import { version } from '../package.json'
import { active, projectKey, readState, storage } from '../src/project-state'
import { approve, review, rollback, rollbackPlan } from '../src/project'
import { preferences, savePreferences, trend, addOutcome } from '../src/management'
import { strategies } from '../src/index'
import { suiteFor } from '../src/suite'
import { requestPlan, evolutionReport } from '../src/evolve'

const base = join(import.meta.dir, '..')
const runs = join(base, '.cache/benchmarks')
const secret = randomUUID()
const files = new Map([['/', 'index.html'], ['/app.js', 'app.js'], ['/style.css', 'style.css']])
let job = { running: false, status: '대기 중', scope: '' }
const schedules = new Map<string, { timer: ReturnType<typeof setInterval>; hours: number }>()

function start(args: string[], scope: string) {
  if (job.running) throw Error('실험이 실행 중입니다.')
  const proc = Bun.spawn([process.execPath, join(base, 'scripts/evolve.ts'), ...args], {
    cwd: base, stdout: 'ignore', stderr: 'ignore', stdin: 'ignore', windowsHide: true,
  })
  job = { running: true, scope, status: '실험 중' }
  proc.exited.then(code => {
    job = { running: false, scope, status: code === 0 ? '완료' : code === 2 ? '판정 보류' : '실험 실패 · 하네스 설치와 모델 설정을 확인하세요.' }
  })
}

function source(id: string, key: string, demo: boolean) {
  if (!/^[a-zA-Z0-9_-]+[.][a-zA-Z0-9_-]+$/.test(id)) throw Error('잘못된 실험 ID')
  const text = readFileSync(join(runs, id, 'records.json'), 'utf8')
  const run = JSON.parse(text)
  if (run.kind !== 'evolution' || run.project !== key || (run.model === 'offline-replay') !== demo) throw Error('실험 범위 불일치')
  return { text, run }
}

function api(data: Record<string, any>) {
  const { action, demo, model, type, suite, id, approval } = data
  if (!isAbsolute(data.path) || typeof demo !== 'boolean') throw Error('프로젝트의 절대 경로를 입력하세요.')
  const path = realpathSync.native(data.path)
  const key = projectKey(path, type || undefined)
  const root = storage(demo)
  const scope = key + ':' + demo
  const state = readState(root, key)
  const pref = preferences(root, key)
  const args = ['--project', path]
  if (type) args.push('--type', type)
  if (action === 'progress') return { running: job.running, status: job.scope === scope ? job.status : job.running ? '다른 프로젝트 실험 중' : '대기 중' }
  if (action === 'status') {
    const ids = existsSync(runs) ? readdirSync(runs).sort().reverse().filter(name => {
      try { source(name, key, demo); return true } catch { return false }
    }) : []
    return { version, ids, revision: state.revision, strategy: active(state), prompt: strategies[active(state)],
      history: state.stack, mode: pref.mode, retention: pref.retention, trend: trend(pref, state, model),
      hours: schedules.get(scope)?.hours, running: job.running, status: job.scope === scope ? job.status : job.running ? '다른 프로젝트 실험 중' : '대기 중' }
  }
  if (action === 'run' || action === 'plan') {
    if (!['smoke','repair','standard'].includes(suite)) throw Error('평가 세트를 확인하세요.')
    const budget = (suiteFor(suite).discovery.length + 1) * 3
    const limit = requestPlan({ suite, budget, current: active(state), seed: 42, timeoutMs: 30000 }).limit
    if (action === 'plan') return { limit: demo ? 0 : limit, paid: !demo }
    if (!demo) {
      if (!process.env.DEEPSEEK_API_KEY || model === 'offline-replay' || typeof model !== 'string' || !/^[a-zA-Z0-9._-]{1,80}$/.test(model)) throw Error('환경 변수 DEEPSEEK_API_KEY와 모델 ID가 필요합니다.')
      if (data.paid !== true || data.limit !== limit) throw Error('유료 호출 확인이 필요합니다.')
      args.push('--model', model, '--approve-paid', '--max-requests', String(limit))
    }
    start([...args, '--suite', suite], scope)
  } else if (action === 'settings') {
    if (data.mode === 'scheduled' && (!demo || ![1,6,24].includes(data.hours))) throw Error('예약은 연습 모드에서만 가능합니다.')
    pref.mode = data.mode
    pref.retention = data.retention
    savePreferences(root, key, pref)
    const old = schedules.get(scope)
    if (old) clearInterval(old.timer)
    schedules.delete(scope)
    if (pref.mode === 'scheduled') {
      const timer = setInterval(() => {
        try {
          if (!job.running && projectKey(path, type || undefined) === key) start([...args, '--suite', 'smoke'], scope)
        } catch { job = { running: false, scope, status: '예약 실행 실패' } }
      }, data.hours * 3600000)
      schedules.set(scope, { timer, hours: data.hours })
    }
  } else if (action === 'outcome') {
    if (data.revision !== state.revision) throw Error('전략이 변경됐습니다. 새로고침하세요.')
    addOutcome(pref, state, model, data.passed)
    savePreferences(root, key, pref)
  } else if (action === 'export') {
    return { version, state, pref }
  } else if (action === 'clear') {
    if (data.confirm !== true) throw Error('삭제 확인 필요')
    const cutoff = Date.now() - pref.retention * 86400000
    pref.outcomes = data.all ? [] : pref.outcomes.filter(row => row.at >= cutoff)
    savePreferences(root, key, pref)
  } else if (action === 'restore') {
    if (!approval) return rollbackPlan(state, demo)
    rollback(root, key, demo, approval)
  } else if (action === 'report') {
    const { run, text } = source(id, key, demo)
    const report = evolutionReport(run, demo)
    try {
      const plan = review(root, key, demo, text)
      return { report: report.markdown, plan, prompt: strategies[plan.recommended] }
    } catch (error) {
      return { report: report.markdown, reason: (error as Error).message }
    }
  } else if (action === 'apply') {
    approve(root, key, demo, source(id, key, demo).text, approval)
  } else throw Error('지원하지 않는 요청입니다.')
  return { ok: true }
}

const server = Bun.serve({ hostname: '127.0.0.1', port: 0, maxRequestBodySize: 16384,
  async fetch(req, server) {
    const url = new URL(req.url)
    if (req.headers.get('host') !== '127.0.0.1:' + server.port) return new Response(null, { status: 403 })
    const file = files.get(url.pathname)
    if (req.method === 'GET' && file) return new Response(Bun.file(join(base, 'manager', file)), {
      headers: { 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" },
    })
    if (req.method !== 'POST' || url.pathname !== '/api' || req.headers.get('origin') !== url.origin ||
        req.headers.get('x-breeder') !== secret) return new Response(null, { status: 403 })
    try { return Response.json(api(await req.json())) }
    catch (error) { return Response.json({ error: (error as Error).message }, { status: 400 }) }
  },
})
const address = server.url.href + '#' + secret
if (process.argv.includes('--no-open')) console.log(address)
else {
  console.log('Breeder 실행 중 · 종료: Ctrl+C')
  Bun.spawn(['rundll32.exe', 'url.dll,FileProtocolHandler', address], { windowsHide: true })
}
