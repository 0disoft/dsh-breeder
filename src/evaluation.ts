import type { Run, RecordRow, Strategy } from './benchmark'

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
