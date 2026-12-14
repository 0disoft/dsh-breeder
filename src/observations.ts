import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { codeTasks } from './code-tasks'
import { digest } from './project-state'

type Case = { task: string; input: number; expected: number }
export function caseList(root: string, key: string): Case[] {
  const file = join(root, 'cases', key + '.jsonl')
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
}
function compile(rows: Case[]) {
  const tasks = new Map<string, typeof codeTasks[number]>()
  for (const row of rows) {
    if (!row || Object.keys(row).sort().join() !== 'expected,input,task') throw Error('task, input, expected만 허용합니다.')
    const { task, input, expected } = row
    const base = codeTasks.find(t => t.id === task)
    if (!base || ![input, expected].every(Number.isSafeInteger)) throw Error('Invalid project case')
    const item = tasks.get(task) ?? structuredClone(base)
    const prior = [item.example, ...item.checks].find(([x]) => x === input)
    if (prior && prior[1] !== expected) throw Error('Conflicting expectation for ' + task)
    if (!prior) item.checks.push([input, expected])
    tasks.set(task, item)
  }
  return [...tasks.values()]
}
export function projectCases(root: string, key: string) {
  return compile(caseList(root, key))
}
export function importCases(root: string, key: string, rows: Case[], approve?: string) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 256) throw Error('1~256개 사례를 입력하세요.')
  const dir = join(root, 'cases')
  const file = join(dir, key + '.jsonl')
  const before = caseList(root, key)
  const merged = [...before]
  compile([...before, ...rows])
  for (const row of rows) if (!merged.some(r => r.task === row.task && r.input === row.input)) merged.push(row)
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
