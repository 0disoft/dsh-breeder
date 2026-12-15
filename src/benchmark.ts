import { strategyDefinition } from './strategy'
import { compare, groupTrials } from './evaluation'
export { groupTrials, median } from './evaluation'
import { strategies, type Usage } from './index'
import { evaluate, present, taskDefinition, versions, type EvaluationTask } from './tasks'

export type Strategy = keyof typeof strategies
export type Progress = (row: RecordRow) => void
export type FailureKind = 'auth' | 'balance' | 'rate-limit' | 'transient' | 'request' | 'model' | 'grader' | 'host' | 'unknown'
export class TrialFailure extends Error {
  constructor(readonly kind: FailureKind, readonly waitMs = 0) { super(kind) }
  get retryable() {
    return this.waitMs <= 30000 && (this.kind === 'transient' || this.kind === 'rate-limit')
  }
  async wait() {
    if (this.waitMs > 0) await new Promise(resolve => setTimeout(resolve, this.waitMs))
  }
}

export type Config = {
  concurrency?: number
  phase?: string
  strategies: Strategy[]
  seed: number
  repeats: number
  maxRuns: number
  timeoutMs: number
}
export type Request = { phase?: string; taskHash?: string; strategyHash?: string; attemptId?: string; instruction?: string; id: string; task: string; strategy: Strategy; timeoutMs: number }
export type Response = {
  cached?: boolean
  patch: unknown
  usage: Usage | null
  host: string
  toolCalls: number
  format?: 'public'
}
// The driver owns process cancellation. Never leave work running after returning a timeout.
export type Driver = (request: Request) => Response | 'timeout'
type Status = ReturnType<typeof evaluate>['status'] | 'timeout' | 'error'
export type RecordRow = {
  cached?: boolean
  attemptId?: string
  id: string
  taskHash: string
  strategy: Strategy
  strategyHash: string
  repeat: number
  attempt: number
  elapsedMs: number
  host: string | null
  status: Status
  failure?: FailureKind
  presentationHash?: string
  checks: readonly { name: string; passed: boolean }[]
  toolCalls: number | null
  usage: Usage | null
}

export async function hash(value: string) {
  const data = new TextEncoder().encode(value)
  const digest = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function benchmark(tasks: EvaluationTask[], config: Config, run: Driver, progress?: Progress) {
  if (!config.strategies.includes('baseline') || config.strategies.length < 2) throw new Error('Invalid strategy set')
  return runTrials(tasks, config, run, progress)
}

type TrialResult = ReturnType<Driver> | { restored: RecordRow }
export type TrialDriver = (request: Request) => TrialResult | Promise<TrialResult>

export async function runTrials(tasks: EvaluationTask[], config: Config, run: TrialDriver, progress?: Progress, protect?: Set<string>) {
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
  for (const id of config.strategies) strategyHashes.set(id, await hash(strategyDefinition(id)))
  const width = config.concurrency ?? 1
  if (!Number.isInteger(width) || width < 1 || width > 4) throw Error('Concurrency must be 1..4')
  const jobs: (() => Promise<boolean>)[] = []
  let issued = 0
  const batch = { versions, config, planned, records, stopped: false, pruned: false }
  const presentations = new Map<number, ReturnType<typeof present>>()
  let state = seed
  for (const task of tasks) {
    const taskHash = await hash(taskDefinition(task))
    for (let repeat = 1; repeat <= repeats; repeat++) {
      if (!presentations.has(repeat)) presentations.set(repeat, present(tasks, seed, repeat))
      const { input, instruction, grade } = presentations.get(repeat)!.get(task.id)!
      const presentationHash = await hash(input)
      const order = [...config.strategies]
      for (let i = order.length - 1; i > 0; i--) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0
        const j = Math.floor(state / 4294967296 * (i + 1))
        const previous = order[i]
        order[i] = order[j]
        order[j] = previous
      }
      for (const strategy of order) {
        jobs.push(async () => {
          for (let attempt = 1; attempt <= 2; attempt++) {
            if (issued >= maxRuns) return false
            issued++
            const attemptId = await hash(JSON.stringify([config.phase, taskHash, presentationHash, strategy, repeat, attempt]))
            const row: RecordRow = {
              attemptId,
              id: task.id, taskHash, presentationHash, strategy, strategyHash: strategyHashes.get(strategy)!, repeat, attempt,
              status: 'error', checks: [], host: null, usage: null, toolCalls: null, elapsedMs: 0,
            }
            const start = performance.now()
            let failure: TrialFailure | undefined
            let result: TrialResult | undefined
            try {
              result = await run({ phase:config.phase, taskHash, strategyHash:row.strategyHash, attemptId, instruction, id: task.id, task: input, strategy, timeoutMs })
            } catch (error) {
              failure = error instanceof TrialFailure ? error : new TrialFailure('unknown')
              row.failure = failure.kind
            }
            if (result && typeof result === 'object' && 'restored' in result) {
              const old = result.restored
              if (old.attemptId !== attemptId || old.id !== row.id || old.strategy !== strategy || old.repeat !== repeat || old.attempt !== attempt ||
                  old.strategyHash !== row.strategyHash || old.taskHash !== taskHash || old.presentationHash !== presentationHash ||
                  (old.status === 'error' && old.failure !== 'rate-limit' && old.failure !== 'transient')) throw Error('Incompatible saved evaluation')
              records.push(old)
              if (old.status === 'error') continue
              break
            }
            if (result === 'timeout') {
              row.status = 'timeout'
            } else if (result) {
              if (result.cached) row.cached = true
              row.host = result.host
              row.usage = result.usage
              row.toolCalls = result.toolCalls
              try {
                const verdict = grade(result.patch, result.format)
                row.status = verdict.status
                row.checks = verdict.checks
              } catch {
                row.failure = 'grader'
              }
            }
            row.elapsedMs = Math.round(performance.now() - start)
            records.push(row)
            progress?.(row)
            if (row.status !== 'error') break
            if (!failure?.retryable) return false
            if (attempt === 1 && issued < maxRuns) await failure.wait()
          }
          return true
        })
      }
    }
  }
  for (let i = 0; i < jobs.length; i += width) {
    const wave = jobs.slice(i, i + width)
    const completed = await Promise.allSettled(wave.map(job => job()))
    for (const item of completed) if (item.status === 'rejected') throw item.reason
    if (completed.some(item => item.status === 'fulfilled' && !item.value)) return { ...batch, stopped: true }
    if (protect && i + width < jobs.length && records.some(row => protect.has(row.id) && row.status !== 'pass' && row.status !== 'error')) {
      return { ...batch, planned: i + width, pruned: true }
    }
  }
  return batch
}

export type Run = Awaited<ReturnType<typeof benchmark>>

export function report(run: Run) {
  const { records, config, stopped } = run
  const { pairs, versions, incomplete } = groupTrials(run)
  const lines = [
    '# Breeder 오프라인 비교', '',
    '고정 응답 재생 결과입니다. 실제 모델 성능이나 비용을 나타내지 않습니다.', '',
    '호스트: ' + ([...versions].join(', ') || '미확인') + ' · 시드: ' + config.seed + ' · 실행: ' + records.length + '/' + config.maxRuns,
    stopped ? (records.length < config.maxRuns ? '실행 오류 · 판정 보류' : '실행 예산 소진 · 판정 보류') : incomplete ? '비교 쌍 누락 또는 호스트 변경 · 판정 보류' : '비교 완료', '',
  ]
  if (!incomplete) {
    lines.push('| 기준 대비 | 기준 통과 | 후보 통과 | 후보만 성공 | 기준만 성공 | 모두 성공 | 토큰 차이 | 시간 차이(ms) |',
      '|---|---:|---:|---:|---:|---:|---:|---:|')
    const total = pairs.size
    for (const strategy of config.strategies.filter(id => id !== 'baseline')) {
      const { wins, losses, shared, tokenDelta, timeDelta } = compare(pairs, strategy, 'baseline')
      lines.push('| ' + [strategy, (losses + shared) + '/' + total, (wins + shared) + '/' + total,
        wins, losses, shared, tokenDelta, timeDelta].join(' | ') + ' |')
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
    lines.push('| ' + [row.id, row.repeat, row.strategy, row.attempt, row.failure ?? row.status, failed, usage, row.elapsedMs].join(' | ') + ' |')
  }
  return { markdown: lines.join(String.fromCharCode(10)), incomplete }
}
