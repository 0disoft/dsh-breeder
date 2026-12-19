import {readFileSync} from 'node:fs'
import {comparable,defaultFor,goals,releaseCatalog} from '../src/default-policy'
import {pinnedFlash} from '../src/flash-model'
import {version} from '../package.json'

// Inputs are the aggregate JSON files emitted by review-default.ts --approve.
export function selectDefaults(entries:unknown[]) {
  const verified = releaseCatalog(entries)
  if (!verified.length || verified.length !== entries.length) throw Error('Expected approved independent reports')
  const groups = new Map<string,typeof verified>()
  for (const item of verified) {
    const [provider,id] = item.model.includes('@') ? item.model.split('@') : ['deepseek',item.model]
    if (!['deepseek','deepseek-account'].includes(provider) || !pinnedFlash(id) || item.release !== version)
      throw Error('Expected current release and explicit DeepSeek V4.1 Flash 1214 evidence')
    const key = JSON.stringify([item.model,item.task])
    const group = groups.get(key) ?? []
    group.push(item)
    groups.set(key,group)
  }
  const winners = new Set<typeof verified[number]>()
  for (const group of groups.values()) {
    if (!comparable(group)) throw Error('Candidates require identical baseline and holdout tasks')
    const {model,task} = group[0]
    for (const goal of goals) {
      const winner = defaultFor(model,task === 'general' ? undefined : task,group,{goal})
      if (!winner) throw Error('No eligible instruction')
      winners.add(winner)
    }
  }
  return [...winners].sort((a,b)=>a.fingerprint.localeCompare(b.fingerprint))
}

if (import.meta.main) {
  const files = process.argv.slice(2)
  if (!files.length) throw Error('Usage: bun scripts/select-defaults.ts approved-report.json [...]')
  console.log(JSON.stringify(selectDefaults(files.map(file=>JSON.parse(readFileSync(file,'utf8')))),null,2))
}
