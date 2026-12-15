import type { Evolution } from './evolve'
import { validationMetrics } from './evaluation'
import { digest } from './project-state'
import { strategies, documentFor, compileDocument } from './strategy'

type RecordSet = Evolution & { version?: string; model: string; roles?: {worker?: {endpoint?: string}} }

// Only public strategy definitions and independent validation aggregates leave the manager.
export function experimentBundle(run: RecordSet) {
  const validation = run.validation
  if (!validation || validation.pruned || validation.records.some(row => row.cached)) return
  const reference = run.options.current ?? 'baseline'
  const metrics = validationMetrics(validation, reference)
  if (!metrics.length) return
  const offline = run.model === 'offline-replay'
  const version = run.version && /^\d+\.\d+\.\d+$/.test(run.version) ? run.version : 'unknown'
  const suite = run.options.suite ?? 'smoke'
  if (!['smoke','standard','repair'].includes(suite)) return
  const {seed,repeats} = validation.config
  const total = validation.planned / metrics.length
  const definitions = metrics.map(({strategy}) => {
    if (!Object.hasOwn(strategies,strategy)) throw Error('알 수 없는 전략입니다.')
    const document = documentFor(strategy)
    if (compileDocument(document) !== strategies[strategy]) throw Error('전략 정의가 다릅니다.')
    return {strategy,document}
  })
  const summary = metrics.map(m => ({strategy:m.strategy,passed:m.passed,total,
    regression:m.regression, tokens:offline ? null : m.tokensPerPass, p95:offline ? null : m.p95}))
  const {schema,policy,tasks,strategies:strategyVersion} = validation.versions
  const environment = {offline, schema, policy, tasks, strategyVersion,
    modelHash:digest(JSON.stringify([run.model,run.roles?.worker?.endpoint,validation.records.find(r => r.host)?.host]))}
  const inputs = [...new Set(validation.records.map(r => JSON.stringify([r.taskHash,r.presentationHash,r.repeat])))].sort()
  const strategyHashes = [...new Set(validation.records.map(row => row.strategyHash))].sort()
  const project = run.options.projectSpec ? {hash:run.options.projectSpec.hash, checked:!!run.projectCheck,
    passed:run.projectCheck?.rows.every(row => row.passed && row.verified)} : null
  const {goal,budget,portfolio,adaptive,rules,timeoutMs,prices} = run.options
  const conditions = digest(JSON.stringify([environment,inputs,reference,seed,repeats,suite,strategyHashes,
    project,goal,budget,portfolio,adaptive,rules,timeoutMs,prices,run.options.concurrency,run.options.retryReserve]))
  const manifest = {format:'breeder-review-v2',timeoutMs,project,version,suite,seed,repeats,reference,conditions}
  const rows = validation.records.map(r => JSON.stringify({strategy:r.strategy, task:digest(r.taskHash),
    repeat:r.repeat, attempt:r.attempt, passed:r.status === 'pass', retry:r.status === 'error',
    elapsedMs:offline ? null : r.elapsedMs, tokens:offline || !r.usage ? null : r.usage.inputTokens + r.usage.outputTokens}))
  const report = ['# Breeder ' + version + ' · ' + suite, '', 'Review only. Not approval evidence.', '',
    ...summary.map(m => '- ' + m.strategy + ': ' + m.passed + '/' + m.total)]
  return { 'manifest.json':manifest, 'environment.json':environment, 'strategies.json':definitions,
    'evaluation-summary.json':summary, 'results.jsonl':rows.join('\n'), 'report.md':report.join('\n') }
}
