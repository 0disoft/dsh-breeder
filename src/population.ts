import type { Run, Strategy } from './benchmark'

export function measure(run: Run, id: Strategy) {
  const rows = run.records.filter(row => row.strategy === id)
  const tokens = rows.every(row => row.usage) ? rows.reduce((sum, row) =>
    sum + row.usage!.inputTokens + row.usage!.outputTokens, 0) : null
  return { id, tokens, elapsed: rows.reduce((sum, row) => sum + row.elapsedMs, 0),
    passed: rows.filter(row => row.status === 'pass').length }
}
type Score = ReturnType<typeof measure>

// Preserve both controls and the no-regression leader. Fill remaining slots with
// non-dominated alternatives. Missing token data never counts as zero cost.
export function selectParents(scores: Score[], best: Strategy): Strategy[] {
  const kept = new Set<Strategy>([best, 'combined', 'baseline'])
  const alternatives = scores.filter(score => !kept.has(score.id) && !scores.some(other => {
    if (other.passed < score.passed || other.elapsed > score.elapsed) return false
    if (other.tokens === null || score.tokens === null) return false
    return other.tokens <= score.tokens && (other.passed > score.passed || other.elapsed < score.elapsed || other.tokens < score.tokens)
  }))
  alternatives.sort((a, b) => b.passed - a.passed || (a.tokens ?? Infinity) - (b.tokens ?? Infinity) || a.elapsed - b.elapsed)
  for (const score of alternatives) {
    if (kept.size === 5) break
    kept.add(score.id)
  }
  return [...kept]
}

const labels: Record<string, string> = {
  lower: 'boundary', upper: 'boundary', edge: 'boundary', overflow: 'boundary', first: 'boundary', last: 'boundary',
  fraction: 'rounding', rounding: 'rounding', negative: 'sign', zero: 'zero',
  null: 'input', empty: 'input', space: 'input', text: 'input', number: 'input',
  'invalid-patch': 'format', 'forbidden-file': 'format',
}
export function failureGroups(counts: Record<string, number>) {
  const result: Record<string, number> = {}
  for (const [name, count] of Object.entries(counts)) {
    const category = Object.hasOwn(labels, name) ? labels[name] : 'other'
    result[category] = (result[category] ?? 0) + count
  }
  return result
}
