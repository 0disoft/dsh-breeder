const instructions = {
  reproduce: ['', 'Reproduce the failure before editing.', 'Identify a minimal failing example and trace its cause before editing.'],
  boundary: ['', 'Check boundary values after editing.', 'Check both boundary values and previously working cases after editing.'],
  contract: ['', 'Check input types, rounding and the specified rejection rules.'],
  planning: ['', 'Plan the smallest change before answering.', 'Break the task into constraints, a change plan and verification steps.'],
  review: ['', 'Review your proposed answer for mistakes before returning it.'],
} as const

export const fields = Object.keys(instructions) as (keyof typeof instructions)[]
export type StrategySpec = Readonly<Record<keyof typeof instructions, number>>
export const parentIds = ['reproduce', 'boundary'] as const
const legacy = {
  baseline: '00000', reproduce: '10000', boundary: '01000', contract: '00100',
  reproduceContract: '10100', boundaryContract: '01100', full: '11100', combined: '11000',
}
type Base = keyof typeof legacy | `s-${number}`
type Id = Base | `rule:${string}`
const codes = new Map<string, Id>(Object.entries(legacy).map(([id, code]) => [code, id as Id]))
let combinations = ['']
for (const field of fields) {
  combinations = combinations.flatMap(prefix => instructions[field].map((_, i) => prefix + i))
}
for (const code of combinations) if (!codes.has(code)) codes.set(code, ('s-' + code) as Id)

const specs = {} as Record<Id, StrategySpec>
const rendered = {} as Record<Id, string>
for (const [code, id] of codes) {
  const spec = Object.fromEntries(fields.map((field, i) => [field, Number(code[i])])) as StrategySpec
  specs[id] = Object.freeze(spec)
  rendered[id] = fields.map(field => instructions[field][spec[field]]).filter(Boolean).join(' ')
}
// Compound IDs are self-contained: replay and the host rebuild only reviewed clauses.
export const conditions = { rounding: 'When rounding is involved', boundary: 'For range limits', input: 'When validating input', regression: 'When changing existing behavior' }
export const actions = { adjacent: 'check examples immediately on both sides of the threshold.', invalid: 'verify rejection of invalid inputs.', preserve: 'compare previously passing examples against the original behavior.' }
export const strategyIds = Object.keys(rendered) as Base[]
export function baseOf(id: Id) { return (id.startsWith('rule:') ? id.split(':')[1] : id) as Base }
for (const base of strategyIds) {
  for (const [when, condition] of Object.entries(conditions)) {
    for (const [action, instruction] of Object.entries(actions)) {
      const id = 'rule:' + base + ':' + when + ':' + action
      Object.defineProperty(specs, id, { value: specs[base] })
      Object.defineProperty(rendered, id, { value: [rendered[base], condition + ', ' + instruction].filter(Boolean).join(' ') })
    }
  }
}
export const strategySpecs = Object.freeze(specs)
export const strategies = Object.freeze(rendered)
export function ruleChoice(base: Choice, when: unknown, action: unknown): Choice | undefined {
  if (typeof when !== 'string' || typeof action !== 'string' || !Object.hasOwn(conditions, when) || !Object.hasOwn(actions, action)) return
  const id: Id = `rule:${base.id}:${when}:${action}`
  if (!Object.hasOwn(strategies, id)) return
  return { ...base, id, instruction: strategies[id], changes: [...base.changes, when + ' → ' + action] }
}

export function strategyDefinition(id: Id) {
  return JSON.stringify([strategySpecs[id], strategies[id]])
}

export type Choice = { id: Id; parents: Id[]; instruction: string; changes: string[] }

export function choicesFor(parents: Id[], tried: Set<Id>) {
  const choices: Choice[] = []
  const used = new Set([...tried].map(id => strategies[id]))
  for (const id of strategyIds) {
    if (used.has(strategies[id])) continue
    const child = strategySpecs[id]
    let sources: Id[] = []
    for (const left of parents) {
      const right = parents.find(other => other !== left && fields.every(field =>
        child[field] === strategySpecs[left][field] || child[field] === strategySpecs[other][field]))
      if (right) {
        sources = [left, right]
        break
      }
    }
    if (!sources.length) {
      const source = parents.find(parent => fields.filter(field => child[field] !== strategySpecs[parent][field]).length === 1)
      if (!source) continue
      sources = [source]
    }
    const base = strategySpecs[sources[0]]
    const changes = fields.filter(field => child[field] !== base[field]).map(field => field + ':' + base[field] + '→' + child[field])
    choices.push({ id, parents: sources, changes, instruction: strategies[id] })
    used.add(strategies[id])
  }
  return choices
}
