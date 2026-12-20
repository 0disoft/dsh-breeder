import {summarizeTools} from '../src/tool-metrics'
import {flashRoute} from '../src/flash-model'
import {reproduce} from './reproduce'
import {grade} from './harness-runner'
import {accountRequest,linked} from '../src/account-client'
import { workflow } from './workflow-service'
import { joinTask } from '../src/experiment'
import { experimentBundle } from '../src/experiment-bundle'
import { replayEnvironment } from './replay-cache'
import { caseDigest, available, updateLibrary } from '../src/library'
import { alternative, categories, configure, summarize, monitor, stop } from '../src/live'
import { validationPlan } from '../src/project-validation'
import { deepSeek } from '../src/deepseek'
import { harnessTasks } from '../src/code-tasks'
import { graders } from '../src/graders'
import { importCases, caseList, valid } from '../src/observations'
import { externalToolEnv } from './external-env'
import { browserCommand, executable } from './desktop'
import { randomUUID } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { join, isAbsolute } from 'node:path'
import { version } from '../package.json'
import { digest, active, deployment, projectKey, readState, storage } from '../src/project-state'
import { approve, review, rollback, rollbackPlan } from '../src/project'
import { defaultPreferences, recheckReasons, preferences, updatePreferences, matchedDecline, outcomeGroups, trend, addOutcome, recordConfirmation, appendOutcome, enabled } from '../src/management'
import { strategies } from '../src/index'
import { outcomeIndex } from './outcome-index'
import { catalog, runDir } from './catalog'
import { defaults } from '../src/default-policy'
import { experimentPlan, numberFlags, modelFlags } from '../src/experiment-plan'
import { evolutionReport } from '../src/evolve'

const base = join(import.meta.dir, '..')
const outcomes = outcomeIndex()
const index = catalog()
index.rebuild()
const secret = randomUUID()
const files = new Map([['/', 'index.html'], ['/browser.js', 'browser.js'], ['/app.js', 'app.js'], ['/workflow.js','workflow.js'], ['/comparison.js','comparison.js'], ['/overview.js','overview.js'], ['/style.css', 'style.css']])
import {RaceJob} from './race-job'
let race:RaceJob|undefined
let job = { running: false, status: '대기 중', scope: '' }
const schedules = new Map<string, { timer: ReturnType<typeof setInterval>; hours: number }>()

function start(args: string[], scope: string, completed?: () => void) {
  if (job.running) throw Error('실험이 실행 중입니다.')
  const proc = Bun.spawn([process.execPath, join(base, 'scripts/evolve.ts'), ...args], {
    cwd: base, stdout: 'ignore', stderr: 'ignore', stdin: 'ignore', windowsHide: true,
  })
  job = { running: true, scope, status: '실험 중' }
  proc.exited.then(code => {
    if (code === 0 && completed) {
      try { completed() } catch { job = { running: false, scope, status: '실험 완료 · 예약 기록 저장 실패' }; return }
    }
    job = { running: false, scope, status: code === 0 ? '완료' : code === 2 ? '판정 보류' : '실험 실패 · 하네스 설치와 모델 설정을 확인하세요.' }
  })
}

function source(id: string, key: string, demo: boolean) {
  if (!/^[a-zA-Z0-9_-]+[.][a-zA-Z0-9_-]+$/.test(id)) throw Error('잘못된 실험 ID')
  const text = readFileSync(join(runDir(id), 'records.json'), 'utf8')
  const run = JSON.parse(text)
  if (run.kind !== 'evolution' || run.project !== key || (run.model === 'offline-replay') !== demo) throw Error('실험 범위 불일치')
  return { text, run }
}

async function api(data: Record<string, any>) {
  if (!data || typeof data.action !== 'string' || ['id','type','model','approval','category'].some(field =>
    data[field] !== undefined && typeof data[field] !== 'string')) throw Error('잘못된 관리 요청입니다.')
  if (data.api !== 1) throw Error('관리 화면을 새로고침하세요.')
  const { action, demo, model, type, suite, id, approval } = data
  if (action === 'idle') return { idle: pending === 1 && !job.running && !race?.running && schedules.size === 0 }
  if(action==='accountModels') return accountRequest('models',AbortSignal.timeout(15000))
  if (action === 'launch') return {linked,path:process.env.BREEDER_OPEN_PROJECT,request:process.env.BREEDER_REQUEST,mode:process.env.BREEDER_MODE,type:process.env.BREEDER_SCOPE}
  if (action === 'recent') return { paths: index.recent() }
  if (!isAbsolute(data.path) || typeof demo !== 'boolean') throw Error('프로젝트의 절대 경로를 입력하세요.')
  const path = realpathSync.native(data.path)
  const key = projectKey(path, type || undefined)
  const root = storage(demo)
  const scope = key + ':' + demo
  const state = readState(root, key)
  const args = ['--project', path]
  if (type) args.push('--type', type)
  if (action==='workflow') {
    const {operation,input={},sources}=data
    if(operation==='race' && input.config && !!input.config.account!==!!data.account) throw Error('실행 환경을 다시 확인하세요.')
    if(data.account && (!linked || demo)) throw Error('하네스에서 /breeder로 연결하세요.')
    if(operation==='poll'||operation==='cancel') {
      if(!race) throw Error('실행 기록 없음')
      return race.status(scope,input.id,operation==='cancel')
    }
    if (operation==='status'||operation==='replay'||operation==='report'||operation==='diff') return workflow(key,operation,input)
    if (job.running) throw Error('이미 실행 중입니다.')
    if (demo && (['deploy','run','compare','rollback'].includes(operation)||input.config)) throw Error('실제 환경에서 진행하세요.')
    if (!demo && operation==='race' && !input.config) throw Error('모델 설정이 필요합니다.')
    job={running:true,status:'공정 실행 중',scope}
    if(operation==='race' && (demo||approval)) {
      const active=race=new RaceJob(scope)
      void active.run(progress=>workflow(key,operation,input,approval,sources===true,progress)).finally(()=>{
        job.running=false
        job.status=active.status(scope,active.id).failure?'실험 종료':'완료'
      })
      return {job:active.id}
    }
    try {
      const target=input.auto===true && ['run','compare'].includes(operation)?projectKey(path):key
      const result=await workflow(target,operation,input,approval,sources===true)
      job.status='완료'
      return result
    } catch(error) { job.status='공정 실행 실패'; throw error }
    finally { job.running=false }
  }
  if (action === 'progress') return { running: job.running, status: job.scope === scope ? job.status : job.running ? '다른 프로젝트 실험 중' : '대기 중' }
  if (action === 'status') {
    if (data.remember === true) index.remember(path)
    const { pref, models, selected } = outcomes.load(root,key,model)
    const pending = pref.outcomes.filter(row => row.source === 'session' && row.status === 'unknown' && row.model === selected).reverse()
    let strategy: ReturnType<typeof active> | undefined
    try { strategy = active(state) } catch { /* keep rollback accessible */ }
    const live = pref.comparisons?.slice().reverse().find(test => test.model === selected && test.deployment === deployment(state))
    const failures = pref.outcomes.filter(row => row.model === selected && row.status === 'failure' && row.category)
    const reasons = categories.map(category => ({ category, count: failures.filter(row => row.category === category).length }))
    let candidate
    const eligible = available(root,state)
    const library = (state.library ?? []).map(item => ({ ...item, valid:eligible.includes(item),
      assigned:state.policies?.some(p => p.evidence === item.evidence) }))
    const latest = pref.outcomes.slice().reverse().find(row => row.selectionReason && row.model === selected)
    try { candidate = alternative(state,root,selected) } catch { /* incompatible previous approval */ }
    const summary = trend(pref,state,selected)
    const toolMetrics = summarizeTools(pref.outcomes.filter(row => row.model === selected))
    const grouped = outcomeGroups(pref.outcomes, selected)
    if (summary.restore && !matchedDecline(grouped.groups,state)) summary.restore = null
    const changes = pref.mode === 'suggest' ? recheckReasons(pref,state,selected,summary,caseDigest(root,key)) : []
    const records=pref.outcomes.filter(r=>r.model===selected && r.source==='confirmed' && r.status==='failure' && r.id)
      .slice(-100).reverse().map(({id,category,at})=>({id,category,at}))
    return { defaultsKey: key, defaultsEnabled: defaultPreferences(root, pref).enabled, defaultsOverride: pref.defaultsEnabled ?? null, defaultCount: defaults.length, records, changes, candidate, library, latest, categories, reasons, live: live && { id: live.id, control: live.control, candidate: live.candidate,
        mode: live.mode, percent: live.percent, stopReason: live.stopReason, ...summarize(pref,live),
        health: live.mode === 'route' ? monitor(pref,live) : undefined }, version, routing: pref.routing === true, desktop: !!executable, ...index.page(key, demo, data.offset), revision: state.revision, strategy,
      prompt: strategy ? strategies[strategy] : '승인 지시문이 바뀌었습니다. 이전 전략을 복구하세요.',
      canRollback: !!state.stack.length, history: state.history ?? [], mode: pref.mode, retention: pref.retention, auto: enabled(pref), recordTools: enabled(pref) && pref.recordTools === true, models, selected,
      pending: pending.slice(0, 50).map(({group,...row}) => row), trend: summary, toolMetrics, outcomes: grouped, investment: demo ? null : index.investment(key),
      raceId: race?.running && race.scope === scope ? race.id : undefined,
      hours: schedules.get(scope)?.hours, running: job.running, status: job.scope === scope ? job.status : job.running ? '다른 프로젝트 실험 중' : '대기 중' }
  }
  if (action === 'library') {
    if (data.consent !== true || state.revision !== data.revision || !id) throw Error('승인 상태를 다시 확인하세요.')
    updateLibrary(root,state,id,data.operation)
    return { ok:true }
  }
  if (action === 'live') {
    if (demo || data.consent !== true || state.revision !== data.revision) throw Error('실제 범위와 승인 상태를 확인하세요.')
    updatePreferences(root,key,value => configure(value,state,model,data.operation,id,data.percent,root,data.evidence))
    return { ok: true }
  }
  if (action === 'cases') return { cases: caseList(root, key) }
  if(data.account && ['draft','plan','run'].includes(action)) throw Error('계정 모드에서는 진화 공정 탭에서 경쟁을 실행하세요.')
  if (action === 'draft') {
    const { task, kind, grader, note } = data
    const base = harnessTasks.find(item => item.id === task)
    if (demo || !base || !graders.includes(grader) || grader === 'fileScope@1' || grader === 'maxToolCalls@1' ||
        typeof note !== 'string' || !note.trim() || note.length > 300 || !flashRoute(model)) {
      throw Error('실제 환경에서 모델 ID와 300자 이내의 설명을 입력하세요.')
    }
    const request = { model, prompt: base.prompt, grader, note }
    const signature = digest(JSON.stringify([scope, kind, request]))
    if (approval === undefined) return { approval: signature, request }
    if (approval !== signature) throw Error('전송 내용을 다시 확인하세요.')
    const result = await deepSeek(model, process.env.DEEPSEEK_API_KEY, 30000).draft(base.prompt, grader, note)
    if (!valid({ schema: 3, split: 'holdout', task, kind, grader, ...result })) throw Error('AI 초안의 입력 또는 기대값 형식이 맞지 않습니다.')
    return result
  }
  if(action==='reproduce'){
    if(!id || !preferences(root,key).outcomes.some(r=>r.id===id && r.model===model && r.source==='confirmed' && r.status==='failure'))
      throw Error('실패 기록을 다시 선택하세요.')
    return reproduce(root,key,id,data.case,grade,approval)
  }
  if (action === 'import') {
    const cases=data.failedBundle?.schema===5
      ? [{...joinTask(data.failedBundle),split:'discovery'}]
      : data.cases
    return importCases(root,key,cases,approval)
  }
  if (action === 'run' || action === 'plan') {
    if (typeof suite !== 'string') throw Error('평가 세트를 확인하세요.')
    const input: Record<string, string> = { suite }
    for (const flag of [...numberFlags, ...modelFlags, 'goal', 'rules', 'adaptive', 'portfolio']) {
      if (data[flag] === undefined || data[flag] === '') continue
      if (typeof data[flag] !== 'string') throw Error('입력 형식을 확인하세요.')
      input[flag] = data[flag]
      args.push('--' + flag, input[flag])
    }
    if (demo !== (input.model === undefined)) throw Error('실행 환경과 모델 ID를 확인하세요.')
    const spec = validationPlan(root, key)?.spec
    if (spec && !executable) throw Error('프로젝트 검증에는 데스크톱 하네스가 필요합니다.')
    const { roles, limit, signature, spending } = experimentPlan(input, active(state), spec, state)
    if (action === 'plan') return { limit, signature, partitions:spec?.partitions, focus: spec?.focus, paid: !demo, roles, limits: spending.limits }
    if (!demo) {
      for (const role of Object.values(roles!)) {
        if (role && !process.env[role.credential]) throw Error(role.credential + ' 환경 변수가 필요합니다.')
      }
      if (data.paid !== true || data.limit !== limit || data.signature !== signature) throw Error('유료 호출 확인이 필요합니다.')
      if (spec?.partitions) {
        if (data.sources !== true) throw Error('가상 프로젝트 전송을 확인하세요.')
        args.push('--approve-sources')
      }
      args.push('--approve-paid', '--plan-id', signature)
    }
    start([...args, '--suite', suite], scope)
  } else if (action === 'settings') {
    if (data.mode === 'scheduled' && (!demo || ![1,6,24].includes(data.hours))) throw Error('예약은 연습 모드에서만 가능합니다.')
    const pref = updatePreferences(root, key, value => {
      if (!demo && !type && typeof data.defaultsEnabled === 'boolean') {
        if ('previousOverride' in data && (data.previousOverride !== (value.defaultsEnabled ?? null) ||
            data.previousEnabled !== defaultPreferences(root, value).enabled || data.previousKey !== key))
          throw Error('Stale settings')
        value.defaultsEnabled = data.defaultsEnabled
      }
      if (!demo && !type && typeof data.routing === 'boolean') value.routing = data.routing
      value.mode = data.mode
      value.retention = data.retention
      value.recordTools = data.recordTools === true
      value.auto = !demo && data.auto === true && ['observe', 'suggest'].includes(data.mode)
    })
    const old = schedules.get(scope)
    if (old) clearInterval(old.timer)
    schedules.delete(scope)
    if (pref.mode === 'scheduled') {
      const timer = setInterval(() => {
        try {
          if (job.running || projectKey(path, type || undefined) !== key) return
          const latest = preferences(root, key)
          if (latest.mode !== 'scheduled') return
          const current = readState(root, key)
          const fingerprint = digest(JSON.stringify([version, current.revision, active(current), validationPlan(root, key)?.spec, replayEnvironment()]))
          if (latest.scheduledHash === fingerprint) {
            job = { running: false, scope, status: '예약 생략 · 입력 변경 없음' }
            return
          }
          start([...args, '--suite', 'smoke'], scope, () => {
            updatePreferences(root, key, value => { value.scheduledHash = fingerprint })
          })
        } catch { job = { running: false, scope, status: '예약 실행 실패' } }
      }, data.hours * 3600000)
      schedules.set(scope, { timer, hours: data.hours })
    }
  } else if (action === 'outcome') {
    if (data.revision !== state.revision) throw Error('전략이 변경됐습니다. 새로고침하세요.')
    appendOutcome(root, key, value => addOutcome(value, state, model, data.passed))
  } else if (action === 'confirm') {
    recordConfirmation(root, key, id, data.status, data.category, outcomes.lookup)
  } else if (action === 'export') {
    const pref = preferences(root,key)
    for (const test of pref.comparisons ?? []) delete test.secret
    for (const row of pref.outcomes) delete row.group
    return { version, state, pref }
  } else if (action === 'clear') {
    if (data.confirm !== true) throw Error('삭제 확인 필요')
    updatePreferences(root, key, value => {
      for (const test of value.comparisons ?? []) stop(test, '성과 정리')
      const cutoff = Date.now() - value.retention * 86400000
      value.outcomes = data.all === true ? [] : value.outcomes.filter(row => row.at >= cutoff)
    })
  } else if (action === 'restore') {
    if (!approval) return rollbackPlan(state, demo)
    rollback(root, key, demo, approval)
  } else if (action === 'bundle') {
    const bundle = experimentBundle(source(id,key,demo).run)
    if (!bundle) throw Error('완료된 독립 검증 기록이 필요합니다.')
    return bundle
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

let pending = 0
const server = Bun.serve({ hostname: '127.0.0.1', port: 0, maxRequestBodySize: 1100000,
  async fetch(req, server) {
    const url = new URL(req.url)
    if (req.headers.get('host') !== '127.0.0.1:' + server.port) return new Response(null, { status: 403 })
    const file = files.get(url.pathname)
    if (req.method === 'GET' && file) return new Response(Bun.file(join(base, 'manager', file)), {
      headers: { 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" },
    })
    if (req.method !== 'POST' || url.pathname !== '/api' || req.headers.get('origin') !== url.origin ||
        req.headers.get('x-breeder') !== secret) return new Response(null, { status: 403 })
    pending++
    try { return Response.json(await api(await req.json())) }
    catch (error) { return Response.json({ error: (error as Error).message }, { status: 400 }) }
    finally { pending-- }
  },
})
const address = server.url.href + '#' + secret
if (process.argv.includes('--no-open')) console.log(address)
else {
  console.log('Breeder 실행 중 · 종료: Ctrl+C')
  try {
    const opener = Bun.spawn(browserCommand(process.platform, address), { env: externalToolEnv(), windowsHide: true, stderr: 'ignore' })
    if (await opener.exited !== 0) console.log(address)
  } catch { console.log(address) }
}
