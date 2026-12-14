// A candidate can select a reviewed implementation, never supply executable code.
type Input = string | number | null
type Implementation = (value: Input) => number | null
export type Task = {
  id: string
  prompt: string
  variants: Record<string, Implementation>
  checks: [name: string, input: Input, expected: number | null][]
}

export const tasks: Task[] = [
  {
    id: 'parse-zero',
    prompt: '숫자 0을 보존하고 빈 문자열, 공백, null, 유한하지 않은 수는 거부하세요.',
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

export function describeTask(task: Task) {
  const variants = Object.entries(task.variants).map(([id, fn]) => [id, fn.toString()])
  return JSON.stringify({ prompt: task.prompt, variants, output: { 'solution.ts': '<variant id>' } })
}

export function evaluate(task: Task, patch: unknown) {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
    return { status: 'invalid-patch', checks: [] } as const
  }
  if (Object.keys(patch).some(file => file !== 'solution.ts')) {
    return { status: 'forbidden-file', checks: [] } as const
  }
  if (!Object.hasOwn(patch, 'solution.ts')) return { status: 'unchanged', checks: [] } as const
  const variant = Reflect.get(patch, 'solution.ts')
  if (typeof variant !== 'string' || !Object.hasOwn(task.variants, variant)) {
    return { status: 'invalid-patch', checks: [] } as const
  }
  const solve = task.variants[variant]
  const checks = task.checks.map(([name, input, expected]) => ({ name, passed: solve(input) === expected }))
  const status = variant === 'original' ? 'unchanged' : checks.every(check => check.passed) ? 'pass' : 'wrong'
  return { status, checks } as const
}
