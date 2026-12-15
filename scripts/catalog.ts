import { Database } from 'bun:sqlite'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs'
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
  db.exec('CREATE TABLE IF NOT EXISTS investment(id TEXT PRIMARY KEY, usd REAL)')
  function recordCost(id:string, spending?: import('../src/spending').Spending) {
    const ledger = Object.values(spending?.ledger ?? {})
    const known = ledger.length && ledger.every(row => row && row.unknown === 0 && Number.isFinite(row.usd)) &&
      ledger.reduce((sum,row) => sum + row.requests,0) === spending?.requests
    db.query('INSERT OR REPLACE INTO investment VALUES(?,?)').run(id,known ? spending!.cost : null)
  }
  const put = db.prepare('INSERT OR REPLACE INTO runs VALUES(?,?,?)')
  const list = db.prepare('SELECT id FROM runs WHERE project=? AND demo=? ORDER BY id DESC LIMIT 51 OFFSET ?')
  db.exec('CREATE TABLE IF NOT EXISTS stamps(id TEXT PRIMARY KEY, stamp TEXT)')
  function rebuild(force = false) {
    let parsed = 0
    db.transaction(() => {
      const previous = new Map((db.query('SELECT runs.id,stamp FROM runs LEFT JOIN stamps USING(id)').all() as
        {id:string;stamp:string}[]).map(row => [row.id,row.stamp]))
      const paths = new Map<string,string>()
      for (const folder of [old,root]) {
        if (!existsSync(folder)) continue
        for (const id of readdirSync(folder)) {
          if (/^[a-zA-Z0-9_-]+[.][a-zA-Z0-9_-]+$/.test(id)) paths.set(id,join(folder,id,'records.json'))
        }
      }
      for (const [id,path] of paths) {
        const stat = statSync(path,{throwIfNoEntry:false})
        if (!stat?.isFile()) continue
        const stamp = JSON.stringify([1,path,stat.size,stat.mtimeMs,stat.ctimeMs])
        if (force || previous.get(id) !== stamp) {
          let run
          try { run = JSON.parse(readFileSync(path,'utf8')) } catch { continue }
          parsed++
          if (run?.kind !== 'evolution' || typeof run.project !== 'string') continue
          recordCost(id,run.spending)
          put.run(id,run.project,Number(run.model === 'offline-replay'))
          db.query('INSERT OR REPLACE INTO stamps VALUES(?,?)').run(id,stamp)
        }
        previous.delete(id)
      }
      for (const id of previous.keys()) {
        db.query('DELETE FROM investment WHERE id=?').run(id)
        db.query('DELETE FROM runs WHERE id=?').run(id)
        db.query('DELETE FROM stamps WHERE id=?').run(id)
      }
    })()
    return parsed
  }
  return { rebuild, close() { put.finalize(); list.finalize(); db.close() },
    recent() {
      return (db.query('SELECT path FROM recent ORDER BY rowid DESC LIMIT 8').all() as {path: string}[]).map(row => row.path)
    },
    remember(path: string) {
      db.query('INSERT OR REPLACE INTO recent VALUES(?)').run(path)
      db.exec('DELETE FROM recent WHERE rowid NOT IN (SELECT rowid FROM recent ORDER BY rowid DESC LIMIT 8)')
    },
    add(id: string, key: string, demo: boolean, spending?: import('../src/spending').Spending) {
      put.run(id, key, Number(demo))
      recordCost(id,spending)
    },
    investment(key:string) {
      return db.query('SELECT COUNT(*) AS runs, COUNT(usd) AS priced, SUM(usd) AS usd FROM runs LEFT JOIN investment USING(id) WHERE project=? AND demo=0').get(key) as {runs:number; priced:number; usd:number|null}
    },
    page(key: string, demo: boolean, offset = 0) {
      if (!Number.isSafeInteger(offset) || offset < 0) throw Error('잘못된 페이지')
      const rows = list.all(key, Number(demo), offset) as { id: string }[]
      return { ids: rows.slice(0, 50).map(row => row.id), more: rows.length > 50 }
    } }
}
