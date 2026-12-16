import type { Run, RecordRow, Strategy } from './benchmark'

// Completed validation only. Count retry time and spend against the original task.
export function validationMetrics(run: Run, reference: Strategy, prices?: { inputPrice?: number; outputPrice?: number }) {
  const { pairs, incomplete } = groupTrials(run)
  if (incomplete || !run.config.strategies.includes(reference)) return []
  const priorPasses = [...pairs.values()].filter(group => group.get(reference)?.status === 'pass').length
  return run.config.strategies.map(strategy => {
    const rows = run.records.filter(row => row.strategy === strategy)
    const passed = rows.filter(row => row.status === 'pass')
    const outcomes = new Map<string, boolean[]>()
    for (const row of rows.filter(row => row.status !== 'error')) {
      const attempts = outcomes.get(row.id) ?? []
      attempts.push(row.status === 'pass')
      outcomes.set(row.id, attempts)
    }
    const passAll = run.config.repeats > 1 && outcomes.size ? [...outcomes.values()].filter(attempts =>
      attempts.length === run.config.repeats && attempts.every(Boolean)).length / outcomes.size : null
    const durations = new Map<string, number>()
    let tokens = 0, cost = 0
    for (const row of rows) {
      const key = row.id + ':' + row.repeat
      durations.set(key, (durations.get(key) ?? 0) + row.elapsedMs)
      if (!row.usage) continue
      tokens += row.usage.inputTokens + row.usage.outputTokens
      if (prices?.inputPrice && prices.outputPrice) {
        cost += (row.usage.inputTokens * prices.inputPrice + row.usage.outputTokens * prices.outputPrice) / 1e6
      }
    }
    const times = [...durations.values()].sort((a, b) => a - b)
    const measured = passed.length > 0 && rows.every(row => row.usage)
    return { strategy, passed: passed.length, passAll, firstPass: passed.filter(row => row.attempt === 1).length / pairs.size,
      regression: priorPasses ? compare(pairs, strategy, reference).losses / priorPasses : null,
      p95: latency(times).p95, tokensPerPass: measured ? tokens / passed.length : null,
      usdPerPass: measured && prices?.inputPrice && prices.outputPrice ? cost / passed.length : null }
  })
}

export function latency(values:number[]) {
  const times=[...values].sort((a,b)=>a-b)
  return {mean:times.reduce((a,b)=>a+b,0)/times.length,median:median(times),p95:times[Math.ceil(times.length*.95)-1]}
}

// Wilson interval uses independent tasks, not repeated calls.
export function interval(passed:number,total:number) {
  if (!total) return null
  const z=1.96, rate=passed/total
  const center=rate+z*z/(2*total)
  const margin=z*Math.sqrt((rate*(1-rate)+z*z/(4*total))/total)
  return [Math.max(0,(center-margin)/(1+z*z/total)),Math.min(1,(center+margin)/(1+z*z/total))]
}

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
  const incomplete = stopped || !consistentHashes([run]) || versions.size !== 1 || final.length !== run.planned ||
    pairs.size * config.strategies.length !== run.planned ||
    [...pairs.values()].some(group => config.strategies.some(id => !group.has(id)))
  return { pairs, versions, incomplete }
}

type Groups = ReturnType<typeof groupTrials>['pairs']

export function compare(groups: Groups, candidate: Strategy, reference: Strategy) {
  let wins = 0
  let losses = 0
  const tokenRatios: number[] = []
  const timeRatios: number[] = []
  const times: number[] = []
  const deltas: number[] = []
  let shared = 0
  for (const group of groups.values()) {
    const base = group.get(reference)!
    const trial = group.get(candidate)!
    if (base.status === 'pass' && trial.status !== 'pass') losses++
    if (base.status !== 'pass' && trial.status === 'pass') wins++
    if (base.status !== 'pass' || trial.status !== 'pass') continue
    shared++
    times.push(trial.elapsedMs - base.elapsedMs)
    if (trial.usage && base.usage) {
      deltas.push(trial.usage.inputTokens + trial.usage.outputTokens - base.usage.inputTokens - base.usage.outputTokens)
    }
    if (!trial.usage || !base.usage || base.elapsedMs <= 0) continue
    const tokens = base.usage.inputTokens + base.usage.outputTokens
    if (tokens <= 0) continue
    tokenRatios.push((trial.usage.inputTokens + trial.usage.outputTokens) / tokens)
    timeRatios.push(trial.elapsedMs / base.elapsedMs)
  }
  const tokens = median(tokenRatios)
  const time = median(timeRatios)
  const economical = wins === 0 && losses === 0 && shared === groups.size && tokenRatios.length === shared &&
    typeof tokens === 'number' && tokens <= 0.9 && typeof time === 'number' && time <= 1.1
  const tokenDelta = deltas.length === shared ? median(deltas) : '미측정'
  return { candidate, wins, losses, shared, economical, tokenDelta, timeDelta: median(times) }
}

export function consistentHashes(runs: Run[]) {
  const tasks = new Map<string, string>()
  const strategies = new Map<Strategy, string>()
  const presentations = new Map<string, string>()
  const signature = JSON.stringify(runs[0]?.versions)
  for (const run of runs) {
    if (JSON.stringify(run.versions) !== signature) return false
    for (const row of run.records) {
      if (run.versions) {
        const key = row.id + ':' + row.repeat
        if (!row.presentationHash || (presentations.has(key) && presentations.get(key) !== row.presentationHash)) return false
        presentations.set(key, row.presentationHash)
      }
      if (!row.taskHash || !row.strategyHash) return false
      if (tasks.has(row.id) && tasks.get(row.id) !== row.taskHash) return false
      if (strategies.has(row.strategy) && strategies.get(row.strategy) !== row.strategyHash) return false
      tasks.set(row.id, row.taskHash)
      strategies.set(row.strategy, row.strategyHash)
    }
  }
  return true
}

export function matchesSuite(run: Run, ids: string[], expected: Strategy[]) {
  const { repeats, strategies } = run.config
  return strategies.join(',') === expected.join(',') && run.planned === ids.length * repeats * expected.length &&
    run.records.length <= run.config.maxRuns && run.records.every(row =>
      ids.includes(row.id) && Number.isInteger(row.repeat) && row.repeat >= 1 && row.repeat <= repeats)
}
// Resample complete tasks, never individual repetitions of the same task.
export function pairedRates(groups: Groups, candidate: Strategy, reference: Strategy) {
  const tasks = new Map<string, { attempts: number; candidate: number; reference: number }>()
  for (const pair of groups.values()) {
    const row = pair.get(candidate)!
    const counts = tasks.get(row.id) ?? { attempts: 0, candidate: 0, reference: 0 }
    counts.attempts++
    counts.candidate += Number(row.status === 'pass')
    counts.reference += Number(pair.get(reference)!.status === 'pass')
    tasks.set(row.id, counts)
  }
  const deltas = [...tasks.values()].map(t => (t.candidate - t.reference) / t.attempts)
  let state = 42
  const samples = Array.from({ length: 2000 }, () => {
    let sum = 0
    for (let i = 0; i < deltas.length; i++) {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0
      sum += deltas[Math.floor(state / 4294967296 * deltas.length)]
    }
    return sum / deltas.length
  }).sort((a, b) => a - b)
  return { tasks, lower: samples[49], upper: samples[1949],
    delta: deltas.reduce((sum, n) => sum + n, 0) / deltas.length,
    wins: deltas.filter(n => n > 0).length, losses: deltas.filter(n => n < 0).length }
}

// Missing measurements cannot win a cost comparison. Keep equivalent alternatives.
export function frontier(run: Run, reference: Strategy, replay = false) {
  const metrics = validationMetrics(run, reference).filter(m => m.passed && !m.regression)
  return metrics.filter(a => !metrics.some(b => {
    if (b.passed < a.passed || (b.passAll ?? 0) < (a.passAll ?? 0)) return false
    const better = b.passed > a.passed || (b.passAll ?? 0) > (a.passAll ?? 0)
    if (replay) return better
    if (a.tokensPerPass === null || b.tokensPerPass === null) return false
    return b.p95 <= a.p95 && b.tokensPerPass <= a.tokensPerPass &&
      (better || b.p95 < a.p95 || b.tokensPerPass < a.tokensPerPass)
  }))
}

export function successes(run: Run, id: Strategy) {
  return new Set(run.records.filter(r => r.strategy === id && r.status === 'pass').map(r => r.id))
}

export function covers(candidate: Set<string>, previous: Set<string>) {
  return [...previous].every(id => candidate.has(id))
}
