import { Database } from 'bun:sqlite'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { Driver, Response } from '../src/benchmark'
import { digest } from '../src/project-state'
import { versions } from '../src/versions'
import { version } from '../package.json'
import { executable } from './desktop'

export function replayEnvironment() {
  const files = ['scripts/host.cjs','scripts/replay.ts','tests/fixtures/evolution-fixture.ts','scripts/breed.json','tests/fixtures/repair-answers.ts','dist/index.js']
  const host = executable && statSync(executable)
  return digest(JSON.stringify(['offline-replay', version, versions, process.platform, process.arch, process.version,
    executable, host && [host.size,host.mtimeMs], files.map(file => digest(readFileSync(join(import.meta.dir,'..',file),'utf8')))]))
}

// Store only fixture responses; grade again with the current evaluator on every hit.
export function replayCache(path: string, environment: string, execute: Driver) {
  const db = new Database(path, { create:true })
  db.exec('PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS replay(key TEXT PRIMARY KEY, body TEXT, checksum TEXT)')
  const lookup = db.prepare('SELECT body,checksum FROM replay WHERE key=?')
  const save = db.prepare('INSERT OR REPLACE INTO replay VALUES(?,?,?)')
  const driver: Driver = request => {
    const { phase, taskHash, strategyHash, task, instruction, strategy, timeoutMs } = request
    if (!taskHash || !strategyHash || !['initial','guided','random'].includes(phase ?? '')) return execute(request)
    const key = digest(JSON.stringify([environment, taskHash, strategyHash, strategy, task, instruction, timeoutMs]))
    const hit = lookup.get(key) as {body:string; checksum:string} | null
    if (hit && hit.checksum === digest(key + hit.body)) {
      const response: Response = JSON.parse(hit.body)
      return {...response, cached:true}
    }
    const response = execute(request)
    if (response !== 'timeout' && response.host) {
      const body = JSON.stringify(response)
      save.run(key, body, digest(key + body))
    }
    return response
  }
  return {driver, close() {
    db.exec('DELETE FROM replay WHERE rowid IN (SELECT rowid FROM replay ORDER BY rowid DESC LIMIT -1 OFFSET 4096)')
    db.close()
  }}
}
