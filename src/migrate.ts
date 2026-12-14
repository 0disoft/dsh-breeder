import { existsSync, readFileSync, mkdirSync, linkSync, unlinkSync, rmSync, mkdtempSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { active, commitState, digest, readState, type State } from './project-state'
import { caseList, importCases } from './observations'
import { preferences, savePreferences } from './management'

// One explicitly approved scope. Never write to the 0.x tree or infer missing deployments.
export function migrate(root: string, key: string, approval?: string) {
  const old = join(dirname(dirname(root)), basename(root))
  const state = readState(root, key)
  const source = join(old, key + '.json')
  const prior: State = existsSync(source) ? JSON.parse(readFileSync(source, 'utf8')) : { key, revision: 0, stack: [] }
  if (state.revision || caseList(root,key).length || existsSync(join(root, 'manager', key + '.json'))) throw Error('이미 사용 중인 범위입니다.')
  if (prior.key !== key || !Array.isArray(prior.stack) || !Number.isSafeInteger(prior.revision) || prior.revision < prior.stack.length) throw Error('Invalid legacy state')
  for (const item of prior.stack) active({ ...prior, stack: [item] })
  const cases = caseList(old, key)
  const pref = preferences(old, key)
  const token = digest(JSON.stringify(['migrate-v1', root, key, prior, cases, pref]))
  if (!approval) return { strategy: active(prior), approvals: prior.stack.length, cases: cases.length, legacy: pref.outcomes.length, approve: token }
  if (approval !== token) throw Error('이관 승인 코드가 다릅니다.')
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const temp = mkdtempSync(join(root, '.migration-'))
  const created: string[] = []
  try {
    for (let i = 0; i < cases.length; i += 256) {
      const batch = cases.slice(i, i + 256)
      importCases(temp,key,batch,importCases(temp,key,batch).approval)
    }
    savePreferences(temp,key,{ mode: 'manual', retention: pref.retention, outcomes: [] })
    commitState(temp,readState(temp,key),prior.stack,true)
    for (const name of ['cases','manager']) {
      const ext = name === 'cases' ? '.jsonl' : '.json'
      const file = key + ext
      if (!existsSync(join(temp,name,file))) continue
      mkdirSync(join(root,name), { recursive: true, mode: 0o700 })
      const target = join(root,name,file)
      linkSync(join(temp,name,file),target)
      created.push(target)
    }
    const target = join(root,key + '.json')
    linkSync(join(temp,key + '.json'),target)
    created.push(target)
    return readState(root,key)
  } catch (error) {
    for (const path of created) unlinkSync(path)
    throw error
  } finally { rmSync(temp, { recursive: true, force: true }) }
}
