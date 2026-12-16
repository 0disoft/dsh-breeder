import { validationMetrics, groupTrials } from './evaluation'
import type { Run, Strategy } from './benchmark'

export const goals = ['accuracy','balanced','economy','speed','stability','cost'] as const
export type Goal = typeof goals[number]
export type Objective = { goal?: Goal; replay?: boolean; prices?: {inputPrice:number;outputPrice:number} }
type Metric = ReturnType<typeof validationMetrics>[number]
export function benefit(a: Metric, b: Metric, options: Objective) {
  if (!a.passed) return false
  const cheaper = (x:number|null,y:number|null) => x !== null && y !== null && y > 0 && x <= y * 0.9
  switch (options.goal) {
    case 'speed': return !options.replay && cheaper(a.p95,b.p95)
    case 'cost': return !options.replay && cheaper(a.usdPerPass,b.usdPerPass)
    case 'stability': return a.passAll !== null && b.passAll !== null && a.passAll > b.passAll
    case 'economy': return !options.replay && cheaper(a.tokensPerPass,b.tokensPerPass)
    case 'balanced': return a.passed > b.passed || (!options.replay && cheaper(a.tokensPerPass,b.tokensPerPass) && a.p95 <= b.p95 * 1.1)
    default: return a.passed > b.passed
  }
}

// Count tasks, not repetitions. One-sided exact sign test with family-wise correction.
export function evidence(run: Run, candidate: Strategy, reference: Strategy, options: Objective, comparisons: number) {
  const groups = groupTrials(run).pairs
  const ids = new Set([...groups.values()].map(pair => pair.get(reference)!.id))
  if (ids.size < 8 || run.config.repeats < 2) return 'insufficient'
  let wins = 0, losses = 0
  for (const id of ids) {
    const subset = {...run, records:run.records.filter(row => row.id === id), planned:run.config.strategies.length * run.config.repeats}
    const metrics = validationMetrics(subset,reference,options.prices)
    const a = metrics.find(m => m.strategy === candidate)!
    const b = metrics.find(m => m.strategy === reference)!
    const objective = options.goal === 'balanced' && run.records.filter(r => r.strategy === candidate && r.status === 'pass').length >
      run.records.filter(r => r.strategy === reference && r.status === 'pass').length ? {...options,goal:'accuracy' as const} : options
    if (benefit(a,b,objective)) wins++
    else if (benefit(b,a,objective)) losses++
  }
  return signEvidence(wins,losses,comparisons)
}

export function signEvidence(wins:number, losses:number, comparisons:number) {
  const n = wins + losses
  let probability = 0, combinations = 1
  for (let k = 0; k <= losses; k++) {
    probability += combinations / 2 ** n
    combinations *= (n-k)/(k+1)
  }
  return probability * Math.max(1,comparisons) <= 0.05 ? 'verified' : 'promising'
}
