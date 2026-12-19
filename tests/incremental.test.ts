import { test, expect } from 'bun:test'
import { mkdtempSync, rmSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { appendOutcome, routingSettings, settings, preferences, recordConfirmation, updatePreferences } from '../src/management'
import { outcomeIndex } from '../scripts/outcome-index'
import { catalog } from '../scripts/catalog'

test('only matching routes load outcome history, including confirmations after selection', () => {
  const root = mkdtempSync(join(tmpdir(),'breeder-route-'))
  const scope = {model:'worker', deployment:'active'}
  try {
    updatePreferences(root,'p',pref => {
      pref.auto = true
      pref.mode = 'observe'
      pref.comparisons = [{...scope, id:'route', mode:'route', percent:50, control:'baseline', candidate:'full'}]
      pref.outcomes.push({id:'one', ...scope, revision:1, at:1, strategy:'full', source:'session', status:'unknown'})
    })
    expect(routingSettings(root,'p',scope).outcomes).toHaveLength(1)
    const other = {...scope, model:'other'}
    expect(routingSettings(root,'p',other).outcomes).toEqual([])
    expect(routingSettings(root,'p',{...scope, deployment:'new'}).outcomes).toEqual([])
    appendOutcome(root,'p',pref => {
      expect(pref.outcomes).toEqual([])
      pref.outcomes.push({id:'two', ...other, revision:1, at:2, strategy:'baseline', source:'session'})
    },other)
    recordConfirmation(root,'p','one','success')
    appendOutcome(root,'p',pref => {
      expect(pref.outcomes).toMatchObject([{id:'one',passed:true},{id:'two'}])
    },scope)
  } finally { rmSync(root,{recursive:true}) }
})

test('incremental outcome index agrees with replay across confirmation, compaction and clear', () => {
  const root = mkdtempSync(join(tmpdir(),'breeder-index-'))
  const index = outcomeIndex()
  try {
    updatePreferences(root,'p',pref => { pref.mode = 'observe' })
    const append = (id:string, model:string) => appendOutcome(root,'p',pref => {
      pref.outcomes.push({id, model, revision:0, at:1, strategy:'baseline', source:'session', status:'unknown'})
    })
    append('one','worker')
    expect(settings(root,'p').outcomes).toHaveLength(0)
    expect(index.load(root,'p').pref).toEqual(preferences(root,'p'))
    const file = join(root,'manager','p.jsonl')
    const original = readFileSync(file,'utf8')
    recordConfirmation(root,'p','one','failure','기타')
    expect(readFileSync(file,'utf8').startsWith(original)).toBe(true)
    expect(() => recordConfirmation(root,'p','one','success')).toThrow()
    expect(index.load(root,'p').pref).toEqual(preferences(root,'p'))
    append('two','other')
    expect(index.load(root,'p','worker').pref.outcomes).toHaveLength(1)
    updatePreferences(root,'p',pref => { pref.retention = 30 })
    expect(index.load(root,'p','worker').pref.outcomes[0].passed).toBe(false)
    updatePreferences(root,'p',pref => { pref.outcomes = [] })
    expect(index.load(root,'p').models).toEqual([])
  } finally { index.close(); rmSync(root,{recursive:true,force:true}) }
})

test('indexed confirmation reads one current turn and respects external confirmations and removal', () => {
  const root = mkdtempSync(join(tmpdir(),'breeder-confirm-'))
  const index = outcomeIndex()
  try {
    for (const key of ['p','other']) {
      updatePreferences(root,key,pref => {
        pref.mode = 'observe'
        for (const id of ['one','two','three']) pref.outcomes.push({
          id, model:'worker', revision:0, at:1, strategy:'baseline', source:'session', status:'unknown',
        })
      })
    }
    index.load(root,'p')
    recordConfirmation(root,'p','one','success')
    const confirm = (key:string, id:string) => recordConfirmation(root,key,id,'failure','기타',index.lookup)
    expect(() => confirm('p','one')).toThrow()
    expect(index.lookup(root,'p','two').outcomes).toMatchObject([{id:'two'}])
    confirm('p','two')
    expect(index.load(root,'p').pref).toEqual(preferences(root,'p'))
    updatePreferences(root,'p',pref => { pref.outcomes = [] })
    expect(() => confirm('p','three')).toThrow()
    confirm('other','three')
    expect(preferences(root,'other').outcomes[2]).toMatchObject({passed:false,category:'기타'})
    expect(preferences(root,'p').outcomes).toEqual([])
  } finally { index.close(); rmSync(root,{recursive:true}) }
})

test('catalog skips unchanged reports and removes obsolete scopes', () => {
  const root = mkdtempSync(join(tmpdir(),'breeder-reports-'))
  const index = catalog(root,join(root,'legacy'))
  try {
    const dir = join(root,'run.1')
    mkdirSync(dir)
    const file = join(dir,'records.json')
    writeFileSync(file,JSON.stringify({kind:'evolution', project:'a'}))
    expect(index.rebuild()).toBe(1)
    expect(index.rebuild()).toBe(0)
    writeFileSync(file,JSON.stringify({kind:'evolution',project:'other'}))
    expect(index.rebuild()).toBe(1)
    expect(index.page('a',false).ids).toEqual([])
    expect(index.page('other',false).ids).toEqual(['run.1'])
    rmSync(file)
    index.rebuild()
    expect(index.page('other',false).ids).toEqual([])
  } finally { index.close(); rmSync(root,{recursive:true,force:true,maxRetries:3}) }
})
