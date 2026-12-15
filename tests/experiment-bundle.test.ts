import { test, expect } from 'bun:test'
import { evolve } from '../src/evolve'
import { experimentBundle } from '../src/experiment-bundle'
import { summary } from '../manager/comparison.js'
import { review } from '../src/project'
import { digest } from '../src/project-state'
import { tmpdir } from 'node:os'

test('review package excludes private fields and is never local approval evidence', async () => {
  const run = await evolve({seed:42, budget:7, timeoutMs:1000},
    () => ({patch:{},usage:null,toolCalls:0,host:'private-host'}), async () => ({id:'full',usage:null}))
  const record = {...run,version:'1.9.0',model:'offline-replay',session:'private-session',source:'private-source',
    roles:{worker:{endpoint:'/private-path',key:'private-key'}},project:'private-project'}
  const bundle = experimentBundle(record)!
  expect(Object.keys(bundle)).toHaveLength(6)
  expect(summary(bundle).meta.version).toBe('1.9.0')
  expect(summary(bundle).rows[0].tokens).toBeNull()
  const altered = structuredClone(bundle)
  altered['evaluation-summary.json'][0].passed++
  expect(() => summary(altered)).toThrow()
  altered['manifest.json'].format = 'breeder-review-v1'
  expect(summary(altered).meta.format).toBe('breeder-review-v1')
  expect(JSON.stringify(bundle)).not.toContain('private-')
  expect(() => review(tmpdir(),digest('test'),true,JSON.stringify(bundle))).toThrow()
  const other = experimentBundle({...record,version:'1.8.0'})!
  expect(summary(other).meta.conditions).toBe(summary(bundle).meta.conditions)
  expect(summary(experimentBundle({...record,model:'other'})).meta.conditions).not.toBe(summary(bundle).meta.conditions)
  expect(() => summary({...bundle,'evaluation-summary.json':[{passed:999,total:1}]})).toThrow()
  run.validation!.records.pop()
  expect(experimentBundle(record)).toBeUndefined()
})
