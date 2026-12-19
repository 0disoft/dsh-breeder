import { Database } from 'bun:sqlite'
import { openSync, closeSync, fstatSync, readSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { settings, readEvents, confirmOutcome, type Outcome } from '../src/management'

// One disposable index per manager, scoped to the last open project. No persistent copy of private data.
export function outcomeIndex() {
  const db = new Database(':memory:')
  db.exec('CREATE TABLE turns(id TEXT UNIQUE, model TEXT, body TEXT); CREATE INDEX models ON turns(model)')
  let identity = '', offset = 0, modified = 0
  function sync(root: string, key: string) {
    const pref = settings(root,key)
    const file = join(root,'manager',key + '.jsonl')
    if (!existsSync(file)) {
      db.exec('DELETE FROM turns')
      identity = ''
      return pref
    }
    const fd = openSync(file,'r')
    try {
      const stat = fstatSync(fd)
      const next = JSON.stringify([file,stat.ino,stat.birthtimeMs])
      const reset = next !== identity || stat.size < offset || (stat.size === offset && stat.mtimeMs !== modified)
      const from = reset ? 0 : offset
      if (reset || stat.size > from) {
        const bytes = Buffer.alloc(stat.size-from)
        if (readSync(fd,bytes,0,bytes.length,from) !== bytes.length) throw Error('성과 기록을 다시 불러오세요.')
        db.transaction(() => {
          if (reset) db.exec('DELETE FROM turns')
          readEvents(bytes.toString('utf8'), row => {
            db.query('INSERT INTO turns VALUES(?,?,?)').run(row.id ?? null,row.model,JSON.stringify(row))
          }, event => {
            const old = db.query('SELECT body FROM turns WHERE id=?').get(event.confirm) as {body:string} | null
            if (!old) throw Error('Missing observation')
            const row: Outcome = JSON.parse(old.body)
            confirmOutcome({...pref,outcomes:[row]},event.confirm,event.status,event.category)
            db.query('UPDATE turns SET body=? WHERE id=?').run(JSON.stringify(row),event.confirm)
          })
        })()
        identity = next
        offset = stat.size
        modified = stat.mtimeMs
      }
    } finally { closeSync(fd) }
    return pref
  }

  function lookup(root: string, key: string, id: string) {
    const pref = sync(root,key)
    if (!identity) return pref
    const row = db.query('SELECT body FROM turns WHERE id=?').get(id) as {body:string} | null
    pref.outcomes = row ? [JSON.parse(row.body)] : []
    return pref
  }

  function load(root: string, key: string, model?: string) {
    const pref = sync(root,key)
    if (!identity) return { pref, models: [] as string[], selected: model || '' }
    const models = (db.query('SELECT model FROM turns GROUP BY model ORDER BY MAX(rowid) DESC').all() as {model:string}[]).map(r => r.model)
    const selected = model || models[0] || ''
    const rows = db.query('SELECT body FROM turns WHERE model=? ORDER BY rowid').all(selected) as {body:string}[]
    pref.outcomes = rows.map(row => JSON.parse(row.body))
    return { pref, models, selected }
  }
  return { load, lookup, close: () => db.close() }
}
