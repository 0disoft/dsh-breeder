import { repairDiscovery, repairHoldout } from '../../src/repair'
import { repairAnswers } from './repair-answers'
import { replayDriver } from '../../scripts/replay'
import { strategySpecs } from '../../src/strategy'
import type { Propose } from '../../src/evolve'
import fixed from '../../scripts/breed.json'
import { extraDiscovery, extraHoldout } from '../../src/extra-tasks'

// A separate synthetic scenario: rounding and port bounds require a contract check.
const replay: Record<string, Record<string, string>> = {}
for (const [task, answers] of Object.entries(fixed)) {
  const row: Record<string, string> = { ...answers }
  for (const [id, spec] of Object.entries(strategySpecs)) {
    const base = spec.reproduce ? (spec.boundary ? 'combined' : 'reproduce') : (spec.boundary ? 'boundary' : 'baseline')
    row[id] = answers[base]
    if (!spec.contract && (task === 'page-limit' || task === 'port')) {
      row[id] = task === 'page-limit' ? 'round' : 'original'
    }
  }
  replay[task] = row
}
// Additional synthetic checks exercise the larger suite without using a paid driver.
for (const [index, task] of [...extraDiscovery, ...extraHoldout].entries()) {
  const row: Record<string, string> = {}
  for (const [id, spec] of Object.entries(strategySpecs)) {
    const field = (['contract', 'boundary', 'reproduce'] as const)[index % 3]
    row[id] = spec[field] ? task.answer : 'original'
  }
  replay[task.id] = row
}
for (const [index, task] of [...repairDiscovery, ...repairHoldout].entries()) {
  const field = (['boundary', 'contract', 'reproduce'] as const)[index % 3]
  replay[task.id] = Object.fromEntries(Object.entries(strategySpecs).map(([id, spec]) =>
    [id, spec[field] ? repairAnswers[task.id] : task.original]))
}
export const execute = replayDriver(replay)
export const propose: Propose = async ({ choices, failures, rules }) => {
  const contract = choices.find(choice => choice.id === 'full')
  const selected = failures.fraction && contract ? contract : choices[0]
  if (rules && !selected.id.startsWith('doc:')) return { id: selected.id, when: failures.fraction ? 'rounding' : 'regression', action: failures.fraction ? 'adjacent' : 'preserve', usage: null }
  return { id: selected.id, usage: null }
}
