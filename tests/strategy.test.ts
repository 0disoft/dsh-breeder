import { expect, test } from 'bun:test'
import { editsFor, compileDocument, documentFor, strategies, strategyIds, choicesFor, strategySpecs, fields } from '../src/strategy'
import { failureGroups, selectParents } from '../src/population'

test('all 108 prompts are distinct and old approvals keep their text', () => {
  expect(new Set(Object.values(strategies)).size).toBe(108)
  const a = 'Reproduce the failure before editing.'
  const b = 'Check boundary values after editing.'
  const c = 'Check input types, rounding and the specified rejection rules.'
  expect(strategies).toMatchObject({ baseline: '', reproduce: a, boundary: b, contract: c,
    combined: a + ' ' + b, full: [a,b,c].join(' '), reproduceContract: a + ' ' + c, boundaryContract: b + ' ' + c })
})

test('mutations change one field; crossover only inherits from its parents', () => {
  for (const id of strategyIds) {
    const choices = choicesFor([id], new Set([id]))
    expect(choices.length).toBe(8)
    expect(choices.every(c => c.id !== id && c.changes.length === 1)).toBe(true)
  }
  const choices = choicesFor(['combined','contract'], new Set(['combined','contract','baseline']))
  expect(choices.find(c => c.id === 'full')?.parents).toEqual(['combined','contract'])
  for (const child of choices.filter(c => c.parents.length === 2)) {
    expect(fields.every(field => child.parents.some(id => strategySpecs[id][field] === strategySpecs[child.id][field]))).toBe(true)
  }
})

test('keep cost tradeoffs but discard dominated candidates and cap the parent set', () => {
  const parents = selectParents([
    { id: 'full', passed: 6, tokens: 100, elapsed: 100 },
    { id: 'contract', passed: 4, tokens: 30, elapsed: 60 },
    { id: 'reproduce', passed: 5, tokens: 80, elapsed: 20 },
    { id: 'boundary', passed: 4, tokens: 90, elapsed: 100 },
  ], 'full')
  expect(parents).toEqual(['full','combined','baseline','reproduce','contract'])
  expect(failureGroups({ upper: 2, lower: 3, fraction: 1 })).toEqual({ boundary: 5, rounding: 1 })
})


test('document mutations round-trip through the host registry and preserve order', () => {
  const choices = editsFor('full', ['s-11111'], new Set(['full']))
  for (const label of ['추가:', '제거:', '순서 변경:', '교차:']) {
    expect(choices.some(choice => choice.changes[0].startsWith(label))).toBe(true)
  }
  for (const choice of choices) expect(compileDocument(documentFor(choice.id))).toBe(choice.instruction)
  expect(Object.hasOwn(strategies,'doc:full:~review1')).toBe(false)
})
