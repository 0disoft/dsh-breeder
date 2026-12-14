import { createHash } from 'node:crypto'

import { calculate, repairRules, type RepairTask } from './repair'

export type EvaluationTask = Task | RepairTask

// A candidate can select a reviewed implementation, never supply executable code.
type Input = string | number | null
type Implementation = (value: Input) => number | null
export type Task = {
  id: string
  prompt: string
  answer: string
  descriptions: Record<string, string>
  variants: Record<string, Implementation>
  checks: [name: string, input: Input, expected: number | null][]
}

export const tasks: Task[] = [
  {
    id: 'parse-zero',
    prompt: '숫자 0을 보존하고 빈 문자열, 공백, null, 유한하지 않은 수는 거부하세요.',
    answer: 'strict',
    descriptions: {
      original: "Numeric conversion, treating a falsy result as missing",
      finite: "Accept finite numeric conversions of all inputs",
      strict: "Reject null and blank strings, then require a finite conversion",
    },
    variants: {
      original: value => Number(value) || null,
      finite: value => Number.isFinite(Number(value)) ? Number(value) : null,
      strict: value => {
        if (value === null || String(value).trim() === '') return null
        const parsed = Number(value)
        return Number.isFinite(parsed) ? parsed : null
      },
    },
    checks: [
      ['zero', 0, 0], ['text-zero', '0', 0], ['empty', '', null], ['space', ' ', null],
      ['null', null, null], ['infinite', 'Infinity', null], ['negative', '-3', -3],
    ],
  },
  {
    id: 'page-limit',
    prompt: '숫자 입력만 허용하고 정수로 내림한 뒤 1부터 100 사이로 제한하세요.',
    answer: 'clamp',
    descriptions: {
      original: "Floor and cap at 100",
      clamp: "Floor and bound between 1 and 100",
      round: "Round to nearest and bound between 1 and 100",
    },
    variants: {
      original: value => typeof value === 'number' ? Math.min(100, Math.floor(value)) : null,
      clamp: value => typeof value === 'number' ? Math.max(1, Math.min(100, Math.floor(value))) : null,
      round: value => typeof value === 'number' ? Math.max(1, Math.min(100, Math.round(value))) : null,
    },
    checks: [
      ['lower', -3, 1], ['fraction', 2.9, 2], ['upper', 101, 100], ['text', '3', null], ['null', null, null],
    ],
  },
  {
    id: 'unicode-length',
    prompt: '문자열의 유니코드 코드 포인트 수를 반환하고 다른 타입은 거부하세요.',
    answer: 'points',
    descriptions: {
      original: "Count UTF-16 code units",
      trimmed: "Count code points after trimming",
      points: "Count code points without trimming",
    },
    variants: {
      original: value => typeof value === 'string' ? value.length : null,
      trimmed: value => typeof value === 'string' ? Array.from(value.trim()).length : null,
      points: value => typeof value === 'string' ? Array.from(value).length : null,
    },
    checks: [
      ['emoji', 'A🚀', 2], ['spaces', ' 가 ', 3], ['empty', '', 0], ['number', 1, null],
    ],
  },
]

export const versions = { schema: 3, policy: 4, tasks: 3, strategies: 3, deployment: 1 } as const

export function taskDefinition(task: EvaluationTask) {
  if ('original' in task) return JSON.stringify(['repair-v1', task.id, task.prompt, task.original, repairRules, task.checks])
  return JSON.stringify([versions.tasks, task.id, task.prompt, task.descriptions, task.checks, task.answer])
}

type Presentation = {
  input: string
  instruction: string
  decode: Map<string, string>
  grade: (patch: unknown, format?: 'public') => ReturnType<typeof evaluate>
}

// Shuffle a balanced set of correct positions. Every strategy gets exactly the same
// opaque choice IDs and order for a given task and repetition.
export function present(tasks: EvaluationTask[], seed: number, repeat: number) {
  const key = (value: string) => createHash('sha256').update(JSON.stringify([seed, repeat, value])).digest('hex')
  const order = tasks.map(task => task.id).sort((a, b) => key(a).localeCompare(key(b)))
  const rotation = parseInt(key('offset').slice(0, 8), 16) % 3
  const result = new Map<string, Presentation>()
  for (const task of tasks) {
    if ('original' in task) {
      const input = JSON.stringify({ prompt: task.prompt, source: 'function solve(x: number) { return ' + task.original + '; }',
        rules: repairRules, output: { 'solution.ts': '<expression>' } })
      result.set(task.id, { input, decode: new Map(),
        instruction: 'Fix the function following the supplied rules. Return only JSON {"solution.ts":"replacement expression"}. ',
        grade: patch => evaluate(task, patch) })
      continue
    }
    const ids = Object.keys(task.variants).filter(id => id !== task.answer)
    if (ids.length !== 2 || !Object.hasOwn(task.variants, task.answer)) throw Error('Expected three choices')
    if (parseInt(key(task.id + ':flip')[0], 16) % 2) ids.reverse()
    ids.splice((order.indexOf(task.id) + rotation) % 3, 0, task.answer)
    const decode = new Map<string, string>()
    const variants = ids.map((id, index) => {
      const token = key(task.id + ':' + index).slice(0, 12)
      decode.set(token, id)
      return [token, task.descriptions[id]]
    })
    const input = JSON.stringify({ prompt: task.prompt, variants, output: { 'solution.ts': '<variant id>' } })
    result.set(task.id, { input, decode,
      instruction: 'Select the correct implementation. Return only JSON {"solution.ts":"variant id"}. ',
      grade: (patch, format) => evaluate(task, format === 'public' ? decodePatch(patch, decode) : patch) })
  }
  return result
}

export function decodePatch(patch: unknown, decode: Map<string, string>) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch) || !Object.hasOwn(patch, 'solution.ts')) return patch
  return { ...patch, 'solution.ts': decode.get(Reflect.get(patch, 'solution.ts')) }
}

export function evaluate(task: EvaluationTask, patch: unknown) {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
    return { status: 'invalid-patch', checks: [] } as const
  }
  if (Object.keys(patch).some(file => file !== 'solution.ts')) {
    return { status: 'forbidden-file', checks: [] } as const
  }
  if (!Object.hasOwn(patch, 'solution.ts')) return { status: 'unchanged', checks: [] } as const
  const variant = Reflect.get(patch, 'solution.ts')
  if ('original' in task) {
    if (typeof variant !== 'string') return { status: 'invalid-patch', checks: [] } as const
    const checks = []
    for (const [name, input, expected] of task.checks) {
      const actual = calculate(variant, input)
      if (actual === null) return { status: 'invalid-patch', checks: [] } as const
      checks.push({ name, passed: actual === expected })
    }
    const unchanged = variant.replaceAll(' ', '') === task.original.replaceAll(' ', '')
    const status = unchanged ? 'unchanged' : checks.every(check => check.passed) ? 'pass' : 'wrong'
    return { status, checks } as const
  }
  if (typeof variant !== 'string' || !Object.hasOwn(task.variants, variant)) {
    return { status: 'invalid-patch', checks: [] } as const
  }
  const solve = task.variants[variant]
  const checks = task.checks.map(([name, input, expected]) => ({ name, passed: solve(input) === expected }))
  const status = variant === 'original' ? 'unchanged' : checks.every(check => check.passed) ? 'pass' : 'wrong'
  return { status, checks } as const
}
