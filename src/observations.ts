import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { codeTasks } from './code-tasks'
import { digest } from './project-state'

// Explicitly map a failed task to a reviewed, built-in regression example.
// Raw task text, project files and terminal output never enter the log.
export function recordFailure(root: string, key: string, task: string, input: number, expected: number, approve?: string) {
  if (!codeTasks.some(t => t.id === task) || ![input, expected].every(Number.isSafeInteger)) throw Error('Invalid regression case')
  const record = { task, input, expected }
  const approval = digest(JSON.stringify([key, record]))
  if (approve !== undefined) {
    if (approval !== approve) throw Error('Case approval mismatch')
    mkdirSync(join(root, 'cases'), { recursive: true, mode: 0o700 })
    appendFileSync(join(root, 'cases', key + '.jsonl'), JSON.stringify(record) + String.fromCharCode(10), { mode: 0o600 })
  }
  return { record, approval }
}

export function projectCases(root: string, key: string) {
  const file = join(root, 'cases', key + '.jsonl')
  if (!existsSync(file)) return []
  const tasks = new Map<string, typeof codeTasks[number]>()
  for (const line of readFileSync(file, 'utf8').trim().split(String.fromCharCode(10))) {
    const { task, input, expected } = JSON.parse(line)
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
