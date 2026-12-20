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
type Id = `doc:${string}` | Base | `rule:${string}`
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
export const actions = { adjacent: 'check examples immediately on both sides of the threshold.', invalid: 'verify rejection of invalid inputs.', preserve: 'compare previously passing examples against the original behavior.',
  requirements: 'list each requirement separately.', scope: 'check the intended change scope.',
  api: 'verify the public interface.', minimal: 'remove unrelated edits.',
  compatibility: 'verify unchanged behavior on existing examples.', trace: 'trace the failure to its cause.',
  results: 'inspect verification results.', evidence: 'support completion claims with test evidence.',
}
export const strategyIds = Object.keys(rendered) as Base[]
export function baseOf(id: Id) { return (id.startsWith('doc:') || id.startsWith('rule:') ? id.split(':')[1] : id) as Base }
for (const base of strategyIds) {
  for (const [when, condition] of Object.entries(conditions)) {
    for (const [action, instruction] of Object.entries(actions)) {
      const id = 'rule:' + base + ':' + when + ':' + action
      Object.defineProperty(specs, id, { value: specs[base] })
      Object.defineProperty(rendered, id, { value: [rendered[base], condition + ', ' + instruction].filter(Boolean).join(' ') })
    }
  }
}
type Step = { phase: string; action: string; when?: string }
export type StrategyDocument = { schema: 3; steps: Step[] }
const clauses = new Map<string, { phase: string; text: string; field: string }>()
for (const field of fields) {
  instructions[field].forEach((text, i) => {
    if (i) clauses.set(field + i, { field, text, phase: ['planning','reproduce'].includes(field) ? 'before-edit' : 'after-edit' })
  })
}
// Standalone release documents do not change the seeded search population.
const compareFixes = 'Before editing, compare a minimal fix and an alternative derived from the requirements. Choose the safer design, implement only that design, and verify it.'
const preserveFix = 'Reproduce the failure and trace its cause. Compare a minimal fix with an alternative against the failing case and an unchanged case. Implement only the safer fix. Verify both cases before finishing.'
const fastTools = ' When supported, batch independent reads with the initial check. Reuse unchanged results. After editing, run the necessary checks together and stop once verified.'
export const releaseDocuments = {
  'doc:baseline:~planning8': preserveFix,
  'doc:baseline:~planning9': compareFixes + fastTools,
  'doc:baseline:~planning10': preserveFix + fastTools,
  'doc:baseline:~planning5': 'Read independent inputs together when supported. Reuse unchanged evidence, reproduce failures before editing, and verify the final change.',
  'doc:baseline:~planning6': compareFixes,
  'doc:baseline:~planning7': 'Make simple changes directly. For complex changes compare two designs and test the uncertain assumption if they are close. Implement one and check for regressions.',
  'doc:baseline:~planning3': 'Preserve existing behavior; make the smallest change and emit minimal output.',
  'doc:baseline:~planning4': 'Preserve existing behavior, keep changes small, and verify edge cases before answering.',
} as const
for (const [id,text] of Object.entries(releaseDocuments)) {
  clauses.set(id.split('~')[1], {field:'planning',phase:'before-edit',text})
}
export function documentFor(id: Id): StrategyDocument {
  if (Object.hasOwn(releaseDocuments,id)) {
    return {schema:3,steps:[{phase:'before-edit',action:id.split('~')[1]}]}
  }
  const base = baseOf(id)
  if (!strategyIds.includes(base)) throw Error('Invalid base strategy')
  const steps: Step[] = []
  for (const field of fields) {
    const action = field + specs[base][field]
    const clause = clauses.get(action)
    if (clause) steps.push({ phase: clause.phase, action })
  }
  if (id.startsWith('rule:')) {
    const [, , when, action] = id.split(':')
    steps.push({ phase: 'after-edit', action, when })
  } else if (id.startsWith('doc:')) {
    const pairs = id.split(':').slice(2)
    if (pairs[0]?.startsWith('~')) {
      const tokens = pairs[0].slice(1).split('-')
      if (pairs.length !== 1 || tokens.length > 9) throw Error('Invalid order')
      const ordered = tokens.map(token => {
        const clause = clauses.get(token)
        if (clause) return { phase: clause.phase, action: token }
        const [when, action] = token.split('.')
        if (token !== when + '.' + action) throw Error('Invalid rule')
        return { phase: 'after-edit', when, action }
      })
      const expected = steps.map(step => step.action).sort().join(',')
      if (tokens.filter(token => clauses.has(token)).sort().join(',') !== expected) throw Error('Base mismatch')
      return { schema: 3, steps: ordered }
    }
    if (!pairs.length || pairs.length > 4) throw Error('Invalid steps')
    for (const pair of pairs) {
      const [when, action] = pair.split('.')
      if (pair !== when + '.' + action) throw Error('Invalid step')
      steps.push({ phase: 'after-edit', when, action })
    }
  }
  return { schema: 3, steps }
}
export function compileDocument(doc: StrategyDocument) {
  if (doc?.schema !== 3 || Object.keys(doc).sort().join() !== 'schema,steps' || !Array.isArray(doc.steps) || doc.steps.length > 10) throw Error('Invalid strategy document')
  const used = new Set<string>()
  const text = doc.steps.map(step => {
    const { action, phase, when } = step
    const clause = clauses.get(action)
    const key = clause?.field ?? (when && 'when:' + when)
    if (!key || used.has(key) || typeof action !== 'string') throw Error('Conflicting strategy step')
    used.add(key)
    const keys = Object.keys(step).sort().join()
    if (clause && keys === 'action,phase' && phase === clause.phase) return clause.text
    if (!clause && keys === 'action,phase,when' && phase === 'after-edit' && typeof when === 'string' &&
        Object.hasOwn(conditions, when) && Object.hasOwn(actions, action)) {
      return conditions[when as keyof typeof conditions] + ', ' + actions[action as keyof typeof actions]
    }
    throw Error('Unsupported strategy step')
  }).join(' ')
  if (text.length > 768) throw Error('Strategy too long')
  return text
}
// Self-contained references work in isolated Harness processes without a shared registry.
function registry<T>(items: Record<Id,T>, resolve: (id: Id) => T) {
  function load(id: string | symbol) {
    if (typeof id !== 'string' || !id.startsWith('doc:') || Object.hasOwn(items,id) || id.length > 160) return
    try {
      compileDocument(documentFor(id as Id))
      Object.defineProperty(items, id, { value: resolve(id as Id) })
    } catch { /* invalid references stay absent */ }
  }
  return new Proxy(items, {
    get(target, key) { load(key); return Reflect.get(target,key) },
    getOwnPropertyDescriptor(target,key) { load(key); return Reflect.getOwnPropertyDescriptor(target,key) },
    set: () => false, deleteProperty: () => false, defineProperty: () => false,
  })
}
export const strategySpecs = registry(specs, id => specs[baseOf(id)])
export const strategies = registry(rendered, id => compileDocument(documentFor(id)))
export function compose(base: Choice, steps: unknown): Choice | undefined {
  if (!Array.isArray(steps) || !steps.length || steps.length > 4) return
  try {
    const doc = documentFor(base.id)
    doc.steps.push(...steps)
    const instruction = compileDocument(doc)
    const changes = steps.map(step => step.when + '.' + step.action)
    const tokens = doc.steps.map(s => s.when ? s.when + '.' + s.action : s.action)
    const id = (base.id.startsWith('doc:') ? 'doc:' + baseOf(base.id) + ':~' + tokens.join('-') :
      'doc:' + base.id + ':' + changes.join(':')) as Id
    if (strategies[id] === instruction) return { ...base, operation: 'compose', id, instruction, changes: [...base.changes, ...changes] }
  } catch { return }
}
export function ruleChoice(base: Choice, when: unknown, action: unknown): Choice | undefined {
  if (typeof when !== 'string' || typeof action !== 'string' || !Object.hasOwn(conditions, when) || !Object.hasOwn(actions, action)) return
  if (base.id.startsWith('doc:')) return compose(base, [{ phase: 'after-edit', when, action }])
  const id: Id = `rule:${base.id}:${when}:${action}`
  if (!Object.hasOwn(strategies, id)) return
  return { ...base, operation: 'compose', id, instruction: strategies[id], changes: [...base.changes, when + ' → ' + action] }
}

export function strategyDefinition(id: Id) {
  return JSON.stringify([documentFor(id), strategies[id]])
}

export type Operation = 'add' | 'remove' | 'swap' | 'crossover' | 'compose' | 'mutate'
export type Choice = { operation?: Operation; id: Id; parents: Id[]; instruction: string; changes: string[] }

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
    choices.push({ operation: sources.length > 1 ? 'crossover' : 'mutate', id, parents: sources, changes, instruction: strategies[id] })
    used.add(strategies[id])
  }
  return choices
}

// All edits are compiled locally; the proposer selects references, never raw text.
export function editsFor(parent: Id, partners: Id[], tried: Set<Id>) {
  const steps = documentFor(parent).steps
  const seen = new Set([...tried, parent].map(id => strategies[id]))
  const choices: Choice[] = []
  function offer(operation: Operation, next: Step[], change: string, other?: Id) {
    const instruction = compileDocument({ schema: 3, steps: next })
    if (seen.has(instruction)) return
    const code = fields.map(field => next.find(s => clauses.get(s.action)?.field === field)?.action.slice(-1) ?? '0').join('')
    const base = codes.get(code)!
    const tokens = next.map(s => s.when ? s.when + '.' + s.action : s.action)
    const id: Id = strategies[base] === instruction ? base : ('doc:' + base + ':~' + tokens.join('-')) as Id
    if (strategies[id] !== instruction) return
    choices.push({ operation, id, instruction, changes: [change], parents: other ? [parent,other] : [parent] })
    seen.add(instruction)
  }
  for (const [i, step] of steps.entries()) {
    offer('remove', steps.filter((_, j) => i !== j), '제거: ' + step.action)
    if (i && steps[i-1].phase === step.phase) {
      const swapped = steps.slice()
      swapped.splice(i-1, 2, step, steps[i-1])
      offer('swap', swapped, '순서 변경: ' + step.action)
    }
  }
  const key = (s: Step) => s.when ? 'when:' + s.when : clauses.get(s.action)!.field
  const used = new Set(steps.map(key))
  for (const other of partners) {
    const extra = documentFor(other).steps.filter(step => !used.has(key(step)))
    if (extra.length) offer('crossover', [...steps, ...extra], '교차: ' + other, other)
  }
  for (const [action, clause] of clauses) {
    if (!used.has(clause.field)) offer('add', [...steps,{phase: clause.phase,action}], '추가: ' + action)
  }
  return choices
}
