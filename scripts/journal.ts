import { appendFileSync, mkdirSync, mkdtempSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { RecordRow } from '../src/benchmark'

// Partial logs are diagnostics only. A truncated experiment must never be approvable.
export function journal(metadata: object) {
  const root = join(import.meta.dir, '../.cache/benchmarks')
  mkdirSync(root, { recursive: true })
  const dir = mkdtempSync(join(root, new Date().toISOString().replaceAll(':', '-') + '-'))
  const file = join(dir, 'partial.jsonl')
  const newline = String.fromCharCode(10)
  writeFileSync(file, JSON.stringify({ incomplete: true, ...metadata }) + newline, { mode: 0o600 })
  console.log('실행 기록:', dir)
  return {
    dir,
    progress(row: RecordRow) { appendFileSync(file, JSON.stringify(row) + newline) },
    finish() { unlinkSync(file) },
  }
}
