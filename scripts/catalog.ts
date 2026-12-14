import { Database } from 'bun:sqlite'
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const experiments = join(homedir(), '.dsh-breeder', 'experiments')
const legacy = join(import.meta.dir, '../.cache/benchmarks')
export function runDir(id: string) {
  if (!/^[a-zA-Z0-9_-]+[.][a-zA-Z0-9_-]+$/.test(id)) throw Error('잘못된 실험 ID')
  const dir = join(experiments, id)
  return existsSync(dir) ? dir : join(legacy, id)
}

export function catalog(root = experiments, old = legacy) {
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const db = new Database(join(root, 'index.sqlite'), { create: true })
  db.exec('PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, project TEXT, demo INTEGER); CREATE INDEX IF NOT EXISTS scope ON runs(project,demo,id)')
  db.exec('CREATE TABLE IF NOT EXISTS recent(path TEXT PRIMARY KEY)')
  const put = db.prepare('INSERT OR REPLACE INTO runs VALUES(?,?,?)')
  const list = db.prepare('SELECT id FROM runs WHERE project=? AND demo=? ORDER BY id DESC LIMIT 51 OFFSET ?')
  function rebuild() {
    db.transaction(() => {
      db.exec('DELETE FROM runs')
      for (const folder of [old, root]) {
        if (!existsSync(folder)) continue
        for (const id of readdirSync(folder)) {
          if (!/^[a-zA-Z0-9_-]+[.][a-zA-Z0-9_-]+$/.test(id)) continue
          try {
            const run = JSON.parse(readFileSync(join(folder, id, 'records.json'), 'utf8'))
            if (run.kind === 'evolution' && run.project) put.run(id, run.project, Number(run.model === 'offline-replay'))
          } catch { /* incomplete records cannot enter the index */ }
        }
      }
    })()
  }
  return { rebuild, close() { put.finalize(); list.finalize(); db.close() },
    recent() {
      return (db.query('SELECT path FROM recent ORDER BY rowid DESC LIMIT 8').all() as {path: string}[]).map(row => row.path)
    },
    remember(path: string) {
      db.query('INSERT OR REPLACE INTO recent VALUES(?)').run(path)
      db.exec('DELETE FROM recent WHERE rowid NOT IN (SELECT rowid FROM recent ORDER BY rowid DESC LIMIT 8)')
    },
    add(id: string, key: string, demo: boolean) { put.run(id, key, Number(demo)) },
    page(key: string, demo: boolean, offset = 0) {
      if (!Number.isSafeInteger(offset) || offset < 0) throw Error('잘못된 페이지')
      const rows = list.all(key, Number(demo), offset) as { id: string }[]
      return { ids: rows.slice(0, 50).map(row => row.id), more: rows.length > 50 }
    } }
}
