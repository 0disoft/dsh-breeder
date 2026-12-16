import { isDeepStrictEqual } from 'node:util'

export const graders = ['sortedPermutation@1','equals@1','contains@1','notContains@1','jsonSchema@1','range@1','approximate@1',
  'throws@1','preserves@1','fileScope@1','maxToolCalls@1'] as const
export type Grader = typeof graders[number]
export type Check = [unknown, unknown, Grader?]
export type Result = { kind: 'value'; value: unknown } | { kind: 'throw' | 'invalid' }
export type ToolEvent = { op: string; file?: string; pass?: boolean }

// jsonSchema@1 is deliberately limited to required top-level scalar properties.
export function validateGrader(grader: Grader, expected: unknown, files: Record<string,string>) {
  switch (grader) {
    case 'sortedPermutation@1': return expected===true
    case 'equals@1': case 'preserves@1': return expected !== undefined
    case 'contains@1': case 'notContains@1': return typeof expected === 'string' && !!expected.length
    case 'range@1': case 'approximate@1':
      return Array.isArray(expected) && expected.length === 2 && expected.every(Number.isFinite) &&
        (grader === 'range@1' ? expected[0] <= expected[1] : expected[1] >= 0)
    case 'throws@1': return expected === true
    case 'fileScope@1': return Array.isArray(expected) && !!expected.length &&
      expected.every(name => typeof name === 'string' && Object.hasOwn(files,name))
    case 'maxToolCalls@1': return typeof expected === 'number' && Number.isInteger(expected) && expected >= 1 && expected <= 8
    case 'jsonSchema@1': return !!expected && typeof expected === 'object' && !Array.isArray(expected) &&
      Object.keys(expected).length > 0 && Object.values(expected).every(t => ['number','string','boolean'].includes(t))
    default: return false
  }
}

export function sortableInput(input:unknown):input is number[] {
  return Array.isArray(input) && input.every(Number.isFinite)
}

export function matches([input,expected,grader = 'equals@1']: Check, result: Result, events: ToolEvent[]) {
  if (grader === 'fileScope@1') return events.every(e => e.op !== 'write' || (expected as string[]).includes(e.file!))
  if (grader === 'maxToolCalls@1') return events.length <= Number(expected)
  if (grader === 'throws@1') return result.kind === 'throw'
  if (result.kind !== 'value') return false
  const actual = result.value
  switch (grader) {
    case 'sortedPermutation@1': return sortableInput(input) &&
      isDeepStrictEqual(actual,[...input].sort((a,b)=>a-b))
    case 'equals@1': case 'preserves@1': return isDeepStrictEqual(actual,expected)
    case 'contains@1': return typeof actual === 'string' && actual.includes(String(expected))
    case 'notContains@1': return typeof actual === 'string' && !actual.includes(String(expected))
    case 'range@1': case 'approximate@1': {
      if (typeof actual !== 'number' || !Number.isFinite(actual)) return false
      const [a,b] = expected as number[]
      return grader === 'range@1' ? actual >= a && actual <= b : Math.abs(actual-a) <= b
    }
    case 'jsonSchema@1': return !!actual && typeof actual === 'object' && !Array.isArray(actual) &&
      Object.entries(expected as object).every(([k,t]) => Object.hasOwn(actual,k) && typeof (actual as Record<string,unknown>)[k] === t)
  }
}
