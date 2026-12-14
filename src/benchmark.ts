import { strategies, type Usage } from './index'
import { describeTask, evaluate, type Task } from './tasks'

export type Strategy = keyof typeof strategies
export type Config = {
  strategies: Strategy[]
  seed: number
  repeats: number
  maxRuns: number
  timeoutMs: number
}
export type Request = { id: string; task: string; strategy: Strategy; timeoutMs: number }
export type Response = {
  patch: unknown
  usage: Usage | null
  host: string
  toolCalls: number
}
// The driver owns process cancellation. Never leave work running after returning a timeout.
export type Driver = (request: Request) => Response | 'timeout'
type Status = ReturnType<typeof evaluate>['status'] | 'timeout' | 'error'
export type RecordRow = {
  id: string
  taskHash: string
  strategy: Strategy
  strategyHash: string
  repeat: number
  attempt: number
  elapsedMs: number
  host: string | null
  status: Status
  checks: readonly { name: string; passed: boolean }[]
  toolCalls: number | null
  usage: Usage | null
}

export async function hash(value: string) {
  const data = new TextEncoder().encode(value)
  const digest = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function benchmark(tasks: Task[], config: Config, run: Driver) {
  if (!config.strategies.includes('baseline') || config.strategies.length < 2) throw new Error('Invalid strategy set')
  return runTrials(tasks, config, run)
}

export type TrialDriver = (request: Request) => ReturnType<Driver> | Promise<ReturnType<Driver>>

export async function runTrials(tasks: Task[], config: Config, run: TrialDriver) {
  const { seed, repeats, maxRuns, timeoutMs } = config
  if (![repeats, maxRuns, timeoutMs].every(n => Number.isSafeInteger(n) && n > 0) ||
      !Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error('Invalid run limits or seed')
  if (!tasks.length || new Set(tasks.map(t => t.id)).size !== tasks.length) throw new Error('Invalid task set')
  if (!config.strategies.length ||
      new Set(config.strategies).size !== config.strategies.length ||
      config.strategies.some(id => !Object.hasOwn(strategies, id))) throw new Error('Invalid strategy set')

  const planned = tasks.length * repeats * config.strategies.length
  const records: RecordRow[] = []
  const strategyHashes = new Map<Strategy, string>()
  for (const id of config.strategies) strategyHashes.set(id, await hash(strategies[id]))
  let state = seed
  for (const task of tasks) {
    const input = describeTask(task)
    const taskHash = await hash(JSON.stringify([input, task.checks]))
    for (let repeat = 1; repeat <= repeats; repeat++) {
      const order = [...config.strategies]
      for (let i = order.length - 1; i > 0; i--) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0
        const j = Math.floor(state / 4294967296 * (i + 1))
        const previous = order[i]
        order[i] = order[j]
        order[j] = previous
      }
      for (const strategy of order) {
        for (let attempt = 1; attempt <= 2; attempt++) {
          if (records.length >= maxRuns) return { config, planned, records, stopped: true }
          const row: RecordRow = {
            id: task.id, taskHash, strategy, strategyHash: strategyHashes.get(strategy)!, repeat, attempt,
            status: 'error', checks: [], host: null, usage: null, toolCalls: null, elapsedMs: 0,
          }
          const start = performance.now()
          try {
            const result = await run({ id: task.id, task: input, strategy, timeoutMs })
            if (result === 'timeout') {
              row.status = 'timeout'
            } else {
              row.host = result.host
              row.usage = result.usage
              row.toolCalls = result.toolCalls
              const verdict = evaluate(task, result.patch)
              row.status = verdict.status
              row.checks = verdict.checks
            }
          } catch {
            // Never persist driver errors: they may contain prompts or credentials.
            row.status = 'error'
          }
          row.elapsedMs = Math.round(performance.now() - start)
          records.push(row)
          if (row.status !== 'error') break
        }
      }
    }
  }
  return { config, planned, records, stopped: false }
}

export type Run = Awaited<ReturnType<typeof benchmark>>

export function median(values: number[]) {
  if (!values.length) return '—'
  values.sort((a, b) => a - b)
  const mid = Math.floor(values.length / 2)
  return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2
}

export function groupTrials(run: Run) {
  const { records, config, stopped } = run
  const versions = new Set(records.map(row => row.host).filter(Boolean))
  const final = records.filter(row => row.status !== 'error')
  const pairs = new Map<string, Map<Strategy, RecordRow>>()
  for (const row of final) {
    const key = row.id + ':' + row.repeat
    const group = pairs.get(key) ?? new Map<Strategy, RecordRow>()
    group.set(row.strategy, row)
    pairs.set(key, group)
  }
  const incomplete = stopped || versions.size !== 1 || final.length !== run.planned ||
    pairs.size * config.strategies.length !== run.planned ||
    [...pairs.values()].some(group => config.strategies.some(id => !group.has(id)))
  return { pairs, versions, incomplete }
}

export function report(run: Run) {
  const { records, config, stopped } = run
  const { pairs, versions, incomplete } = groupTrials(run)
  const lines = [
    '# Breeder 오프라인 비교', '',
    '고정 응답 재생 결과입니다. 실제 모델 성능이나 비용을 나타내지 않습니다.', '',
    '호스트: ' + ([...versions].join(', ') || '미확인') + ' · 시드: ' + config.seed + ' · 실행: ' + records.length + '/' + config.maxRuns,
    stopped ? '실행 예산 소진 · 판정 보류' : incomplete ? '비교 쌍 누락 또는 호스트 변경 · 판정 보류' : '비교 완료', '',
  ]
  if (!incomplete) {
    lines.push('| 기준 대비 | 기준 통과 | 후보 통과 | 후보만 성공 | 기준만 성공 | 모두 성공 | 토큰 차이 | 시간 차이(ms) |',
      '|---|---:|---:|---:|---:|---:|---:|---:|')
    const total = pairs.size
    for (const strategy of config.strategies.filter(id => id !== 'baseline')) {
      let wins = 0
      let losses = 0
      const times: number[] = []
      const tokens: number[] = []
      for (const group of pairs.values()) {
        const base = group.get('baseline')!
        const candidate = group.get(strategy)!
        if (candidate.status === 'pass' && base.status !== 'pass') wins++
        if (candidate.status !== 'pass' && base.status === 'pass') losses++
        if (candidate.status !== 'pass' || base.status !== 'pass') continue
        times.push(candidate.elapsedMs - base.elapsedMs)
        if (candidate.usage && base.usage) {
          tokens.push(candidate.usage.inputTokens + candidate.usage.outputTokens - base.usage.inputTokens - base.usage.outputTokens)
        }
      }
      const delta = tokens.length === times.length ? median(tokens) : '미측정'
      lines.push('| ' + [strategy, (losses + times.length) + '/' + total, (wins + times.length) + '/' + total,
        wins, losses, times.length, delta, median(times)].join(' | ') + ' |')

    }
    for (const group of pairs.values()) {
      if (group.get('baseline')!.status !== 'pass') continue
      for (const row of group.values()) {
        if (row.status !== 'pass') lines.push('', '**채택 제외: ' + row.strategy + '** — ' + row.id + ' (반복 ' + row.repeat + ')')
      }
    }
    lines.push('', '차이는 모두 성공한 쌍의 후보 − 기준 중앙값입니다. 시간에는 프로세스 시작 비용이 포함됩니다.',
      '기준만 성공한 과제가 있으면 후보를 채택하지 않습니다.', '')
  }
  lines.push('| 과제 | 반복 | 전략 | 시도 | 결과 | 실패 검사 | 입력/출력 | ms |', '|---|---:|---|---:|---|---|---:|---:|')
  for (const row of records) {
    const failed = row.checks.filter(c => !c.passed).map(c => c.name).join(', ') || '—'
    const usage = row.usage ? row.usage.inputTokens + '/' + row.usage.outputTokens : '미측정'
    lines.push('| ' + [row.id, row.repeat, row.strategy, row.attempt, row.status, failed, usage, row.elapsedMs].join(' | ') + ' |')
  }
  return { markdown: lines.join(String.fromCharCode(10)), incomplete }
}
