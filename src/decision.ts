import { finalists, removals, screenIds } from './portfolio'
import type { Evolution } from './evolve'
import type { Strategy } from './benchmark'
import { compare, consistentHashes, groupTrials, matchesSuite, successes, covers } from './evaluation'
import { verified } from './project-validation'
import { suiteFor } from './suite'
import { benefit, evidence, goals } from './objective'
import { validationMetrics } from './evaluation'
import { strategies } from './strategy'
const fixed = 'combined'

export function assessEvolution(result: Evolution) {
  const { options, guided, random, validation, initial } = result
  const { discovery, holdout } = suiteFor(options.suite)
  const pending = { confidence:'inconclusive', outcome: 'pending', recommended: null, search: 'inconclusive' } as const
  if (!validation || validation.pruned || initial.pruned || !guided || !random || !goals.includes(options.goal ?? 'accuracy')) return pending
  const runs = [initial, ...guided.generations.map(g => g.run), ...random.generations.map(g => g.run), validation]
  const { screen, ablation } = result
  if (screen) runs.push(screen)
  if (ablation) runs.push(ablation)
  if (runs.some(run => run.records.some(row => row.cached) &&
      (!options.replay || run === validation || run === screen || run === ablation))) return pending
  const hosts = new Set(runs.flatMap(run => run.records.map(row => row.host)).filter(Boolean))
  const required = new Set<Strategy>(['baseline', fixed, guided.best, random.best])
  if (options.current) required.add(options.current)
  const ids = discovery.map(t => t.id)
  const contenders = new Set([guided.best, random.best])
  if (!options.portfolio && (screen || ablation)) return pending
  if (options.portfolio) {
    const steps = [...guided.generations, ...random.generations]
    if (steps.some(step => step.run.pruned) || !Object.hasOwn(strategies, guided.best)) return pending
    const shortlist = screenIds(steps, !!options.replay, options)
    const variants = removals(guided.best)
    if (!!shortlist.length !== !!screen || !!variants.length !== !!ablation) return pending
    if (screen) {
      if (screen.pruned || screen.config.phase !== 'screen' || !matchesSuite(screen, ids, shortlist)) return pending
      for (const id of finalists(screen, !!options.replay, options).ids) {
        required.add(id)
        contenders.add(id)
      }
    }
    if (ablation && (ablation.pruned || ablation.config.phase !== 'ablation' ||
        !matchesSuite(ablation, ids, [guided.best, ...variants.map(v => v.id)]))) return pending
  }
  const repeats = options.validationRepeats ?? 1
  if (!Number.isInteger(repeats) || repeats < 1 || repeats > 10) return pending
  if (hosts.size !== 1 || !consistentHashes(runs) || runs.some(run => groupTrials(run).incomplete || run.config.seed !== options.seed || run.config.timeoutMs !== options.timeoutMs ||
        run.config.repeats !== (run === validation ? repeats : run === screen || run === ablation ? 2 : 1)) ||
      !matchesSuite(initial, ids, ['baseline', fixed]) ||
      !matchesSuite(validation, holdout.map(t => t.id), [...required])) return pending
  for (const arm of [guided, random]) {
    if (arm.stop === 'invalid' || arm.stop === 'incomplete' || arm.spent > options.budget) return pending
    const counted = arm.generations.reduce((sum, g) => sum + g.run.records.length + Number(arm === guided), 0)
    if (arm.spent !== counted + (arm.proposalRetries ?? 0)) return pending
    const base = successes(initial, 'baseline')
    const combined = successes(initial, fixed)
    let protectedIds = covers(combined, base) ? combined : base
    for (const step of arm.generations) {
      if (step.run.pruned) {
        if (!options.adaptive || step.improved || step.candidate.id === arm.best || step.run.planned >= ids.length ||
            !step.run.records.some(row => protectedIds.has(row.id) && row.status !== 'pass' && row.status !== 'error') ||
            !matchesSuite(step.run, ids.slice(0,step.run.planned), [step.candidate.id])) return pending
      } else if (!matchesSuite(step.run, ids, [step.candidate.id])) return pending
      if (step.improved) protectedIds = successes(step.run, step.candidate.id)
      if ((step.candidate.id.startsWith('doc:') || step.candidate.id.startsWith('rule:')) && ((!options.rules && !(options.adaptive && step.candidate.id.includes(':~') && !step.candidate.id.includes('.'))) || arm !== guided ||
          !Object.hasOwn(strategies, step.candidate.id) || strategies[step.candidate.id] !== step.candidate.instruction)) return pending
    }
  }
  const { pairs } = groupTrials(validation)
  const current = options.current ?? 'baseline'
  const control = compare(pairs, guided.best, random.best)
  const search = guided.best === random.best ? 'tie' : control.wins > control.losses ? 'guided' :
    control.wins < control.losses ? 'random' : guided.spent === random.spent ? 'tie' :
    guided.spent < random.spent ? 'guided' : 'random'
  // Neither arm owns the recommendation. Require no lost pass against any reference.
  const references = new Set<Strategy>([current, 'baseline', fixed])
  const metrics = validationMetrics(validation,current,options.prices)
  const metric = (id:Strategy) => metrics.find(m => m.strategy === id)!
  let regression = false
  const candidates = [...contenders].filter(candidate => {
    if (candidate === current) return false
    const comparisons = [...references].map(id => compare(pairs, candidate, id))
    if (comparisons.some(delta => delta.losses > 0)) { regression = true; return false }
    if (!benefit(metric(candidate),metric(current),options)) return false
    return options.goal && !['accuracy','balanced'].includes(options.goal) ||
      comparisons.every(delta => delta.wins > 0) || (options.goal === 'balanced' && !compare(pairs,candidate,current).wins)
  })
  const winners = candidates.filter(a => candidates.every(b => a === b || benefit(metric(a),metric(b),options)))
  const recommended = winners.length === 1 ? winners[0] : null
  const confidence = recommended ? evidence(validation,recommended,current,options,contenders.size) :
    !candidates.length && regression ? 'regression' : 'inconclusive'
  if (recommended && options.replay === false && confidence !== 'verified') {
    return { outcome:'current' as const, confidence, recommended:null, provisional:recommended, search }
  }
  if (recommended && options.projectSpec && !verified(options.projectSpec, result.projectCheck, current, recommended)) return pending
  if (recommended) return { confidence, outcome: 'recommend' as const, recommended, search }
  if (options.current) return { confidence, outcome: 'current' as const, recommended: null, search }
  const fallback = compare(pairs, fixed, 'baseline')
  return { confidence, outcome: fallback.losses ? 'baseline' as const : 'fixed' as const, recommended: null, search }
}
