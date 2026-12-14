import { repairDiscovery, repairHoldout } from '../../src/repair'
import { repairAnswers } from './repair-answers'
import { replayDriver } from '../../scripts/replay'
import { strategies } from '../../src/index'
import type { Propose } from '../../src/evolve'
import fixed from '../../scripts/breed.json'
import { extraDiscovery, extraHoldout } from '../../src/extra-tasks'

// A separate synthetic scenario: rounding and port bounds require a contract check.
const replay: Record<string, Record<string, string>> = {}
for (const [task, answers] of Object.entries(fixed)) {
  const row: Record<string, string> = { ...answers }
  row.contract = row.baseline
  row.reproduceContract = row.reproduce
  row.boundaryContract = row.boundary
  row.full = row.combined
  if (task === 'page-limit' || task === 'port') {
    for (const [id, text] of Object.entries(strategies)) {
      if (!text.includes(strategies.contract)) row[id] = task === 'page-limit' ? 'round' : 'original'
    }
  }
  replay[task] = row
}
// Additional synthetic checks exercise the larger suite without using a paid driver.
for (const [index, task] of [...extraDiscovery, ...extraHoldout].entries()) {
  const row: Record<string, string> = {}
  for (const [id, text] of Object.entries(strategies)) {
    const field = (['contract', 'boundary', 'reproduce'] as const)[index % 3]
    row[id] = text.includes(strategies[field]) ? task.answer : 'original'
  }
  replay[task.id] = row
}
for (const [index, task] of [...repairDiscovery, ...repairHoldout].entries()) {
  const field = (['boundary', 'contract', 'reproduce'] as const)[index % 3]
  replay[task.id] = Object.fromEntries(Object.entries(strategies).map(([id, text]) =>
    [id, text.includes(strategies[field]) ? repairAnswers[task.id] : task.original]))
}
export const execute = replayDriver(replay)
export const propose: Propose = async ({ choices, failures }) => {
  const contract = choices.find(choice => choice.id === 'full')
  const selected = failures.fraction && contract ? contract : choices[0]
  return { id: selected.id, usage: null }
}
