import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { join } from 'node:path'
import { sortableInput, validateGrader, type Grader } from './graders'
import { projects, codeTasks, harnessTasks } from './code-tasks'
import { digest } from './project-state'

import { validateNewChecks, virtualTask, checkPartitions, type Virtual } from './virtual'
type Scenario = Case | Virtual
type Legacy = { task: string; input: number; expected: number }
export type Case = { schema: 3; kind: string; split: 'holdout'; grader: Grader; task: string; input: unknown; expected: unknown }
function normalize(row: Legacy | Scenario): Scenario {
  if ('schema' in row && row.schema === 4) { virtualTask(row); return row }
  const keys = Object.keys(row).sort().join()
  if (keys === 'expected,input,task') return { ...row, schema: 3, kind: 'numeric', split: 'holdout', grader: 'equals@1' }
  if (keys !== 'expected,grader,input,kind,schema,split,task' || !('schema' in row) || row.schema !== 3 ||
      row.split !== 'holdout' || JSON.stringify(row).length > 2048) throw Error('Invalid scenario')
  return row
}
export function valid(row:Case) {
  return (row.grader!=='sortedPermutation@1' || sortableInput(row.input)) && validStoredCase(row)
}
function validStoredCase({ kind, task, input, expected, grader }: Case) {
  const base = harnessTasks.find(t => t.id === task)
  if (!base || !validateGrader(grader,expected,base.files)) return false
  if (grader === 'fileScope@1' || grader === 'maxToolCalls@1') return input === null && kind === 'policy'
  if (kind === 'project') {
    if (!projects.includes(base)) return false
    return task === 'data-profile' ? typeof input === 'string' : Number.isFinite(input)
  }
  if (grader !== 'equals@1') return (kind === 'text' && task === 'trim' && typeof input === 'string') ||
    (kind === 'repair' && Number.isFinite(input) && codeTasks.some(t => t.id === task)) ||
    (kind === 'json' && task === 'unwrap' && !!input && typeof input === 'object' && Object.hasOwn(input,'value')) ||
    (kind === 'contract' && task === 'nonblank')
  switch (kind) {
    case 'numeric': return codeTasks.some(t => t.id === task) && [input, expected].every(Number.isSafeInteger)
    case 'repair': return codeTasks.some(t => t.id === task) && Number.isFinite(input) && Number.isFinite(expected)
    case 'text': return task === 'trim' && typeof input === 'string' && typeof expected === 'string'
    case 'json': return ['string','number','boolean'].includes(typeof expected) && task === 'unwrap' && input !== null && typeof input === 'object' && Object.hasOwn(input, 'value')
    case 'contract': return task === 'nonblank' && typeof expected === 'boolean'
    default: return false
  }
}
export function caseList(root: string, key: string): Scenario[] {
  const file = join(root, 'cases', key + '.jsonl')
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(line => normalize(JSON.parse(line)))
}
function compile(rows: Scenario[], split: Virtual['split'] = 'holdout') {
  checkPartitions(rows.filter((r): r is Virtual => r.schema === 4))
  const tasks = new Map<string, import('./workflow').Task>()
  for (const row of rows) {
    if (row.split !== split) continue
    if (row.schema === 4) {
      tasks.set(row.task,virtualTask(row))
      continue
    }
    if (!validStoredCase(row)) throw Error('Invalid project case')
    const { task, input, expected, grader } = row
    const base = harnessTasks.find(t => t.id === task)!
    const item = tasks.get(task) ?? structuredClone(base)
    const prior = [item.example, ...item.checks].find(([x,,g]) => (g ?? 'equals@1') === grader && isDeepStrictEqual(x, input))
    if (prior && !isDeepStrictEqual(prior[1], expected)) throw Error('Conflicting expectation for ' + task)
    if (!prior) item.checks.push(grader === 'equals@1' ? [input,expected] : [input,expected,grader])
    tasks.set(task, item)
  }
  return [...tasks.values()]
}
export function projectCases(root: string, key: string, split: Virtual['split'] = 'holdout', rows = caseList(root,key)) {
  return compile(rows,split)
}
export function importCases(root: string, key: string, source: (Legacy | Scenario)[], approve?: string) {
  if (!Array.isArray(source) || !source.length || source.length > 256) throw Error('1~256개 사례를 입력하세요.')
  const rows = source.map(normalize)
  for (const row of rows) {
    if (row.schema===4) validateNewChecks(row)
    else if (!valid(row)) throw Error('Invalid project case')
  }
  const dir = join(root, 'cases')
  const file = join(dir, key + '.jsonl')
  const before = caseList(root, key)
  const merged = [...before]
  const tasks = compile([...before, ...rows])
  for (const row of rows) {
    if (row.schema === 3 && (row.grader === 'equals@1' || row.grader === 'preserves@1')) {
      const task = tasks.find(item => item.id === row.task)!
      const other = row.grader === 'equals@1' ? 'preserves@1' : 'equals@1'
      const conflict = [task.example, ...task.checks].some(([input, expected, grader = 'equals@1']) =>
        grader === other && isDeepStrictEqual(input, row.input) && !isDeepStrictEqual(expected, row.expected))
      if (conflict) throw Error('Conflicting expectation for ' + row.task)
    }
    if (row.schema === 4) {
      const prior = merged.find(r => r.task === row.task)
      if (prior && JSON.stringify(prior) !== JSON.stringify(row)) throw Error('Conflicting virtual project')
      if (!prior) merged.push(row)
    } else if (!merged.some(r => r.schema === 3 && r.task === row.task && r.grader === row.grader && isDeepStrictEqual(r.input,row.input))) merged.push(row)
  }
  const approval = digest(JSON.stringify([root, key, before, rows]))
  if (approve !== undefined) {
    if (approve !== approval) throw Error('Case approval mismatch')
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    writeFileSync(file + '.lock', '', { flag: 'wx' })
    try {
      if (JSON.stringify(caseList(root, key)) !== JSON.stringify(before)) throw Error('사례가 변경됐습니다.')
      writeFileSync(file + '.tmp', merged.map(row => JSON.stringify(row)).join('\n') + '\n', { mode: 0o600 })
      renameSync(file + '.tmp', file)
    } finally { unlinkSync(file + '.lock') }
  }
  return { approval, added: merged.length - before.length }
}
export function recordFailure(root: string, key: string, task: string, input: number, expected: number, approve?: string) {
  const record = { task, input, expected }
  return { record, ...importCases(root, key, [record], approve) }
}
