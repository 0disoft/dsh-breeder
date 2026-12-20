import { test, expect } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { summarizeTools } from '../src/tool-metrics'
import { observeTurns } from '../src/turns'
import { projectKey, readState, commitState } from '../src/project-state'
import { preferences, updatePreferences, confirmOutcome, trend } from '../src/management'

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'breeder-turns-'))
  const key = projectKey(root)
  const observe = observeTurns(root)
  const read = () => preferences(root, key)
  const session = { id: 'private-session', header: { cwd: root } }
  const send = (type: string, data = {}, id = session.id, time?: number) => observe({ ...session, id }, { type, data, time })
  const consent = (auto: boolean, recordTools = false) => updatePreferences(root, key, value => { value.mode = 'suggest'; value.auto = auto; value.recordTools = recordTools })
  const message = { message: { source: { model: 'worker' }, content: 'secret' }, usage: { inputTokens: 12, outputTokens: 3 } }
  return { root, key, read, send, consent, message, close: () => rmSync(root, { recursive: true }) }
}

test('legacy settings need new consent, revocation and strategy changes discard active turns', () => {
  const { root, key, read, send, consent, close } = fixture()
  try {
    updatePreferences(root, key, value => { value.mode = 'observe' })
    send('turn/start')
    consent(true)
    send('turn/end')
    send('turn/start')
    consent(false)
    send('turn/end')
    consent(true)
    send('turn/start')
    consent(false)
    consent(true)
    send('turn/end')
    send('turn/start')
    commitState(root, readState(root, key), [])
    send('turn/end')
    expect(read().outcomes).toHaveLength(0)
  } finally { close() }
})

test('isolated sessions, missing usage, cancellation, privacy and one-time confirmation', () => {
  const { root, key, read, send, consent, message, close } = fixture()
  try {
    consent(true)
    send('turn/start')
    send('turn/start', {}, 'other')
    send('assistant/message', message)
    send('assistant/message', message)
    send('assistant/message', message, 'other')
    send('assistant/message', {}, 'other')
    send('tool/result', { isError: true, text: 'secret' })
    send('turn/end', { reason: { kind: 'completed', text: 'secret' } })
    send('turn/end')
    send('turn/end', { reason: { kind: 'aborted' } }, 'other')
    const pref = read()
    const [done, aborted] = pref.outcomes
    expect(pref.outcomes).toHaveLength(2)
    expect(JSON.stringify(pref)).not.toMatch(/secret|private-session/)
    expect(done).toMatchObject({ status: 'unknown', tokens: 30, tools: 1, toolErrors: 1 })
    expect(aborted).toMatchObject({ status: 'cancelled', tokens: null, tools: 0 })
    const summary = () => trend(pref, readState(root, key), 'worker').current
    expect(summary()).toMatchObject({ total: 0, unknown: 1, cancelled: 1, rate: null, tokens: 30 })
    expect(() => confirmOutcome(pref, aborted.id!, 'failure')).toThrow()
    confirmOutcome(pref, done.id!, 'success')
    expect(() => confirmOutcome(pref, done.id!, 'failure')).toThrow()
    expect(summary()).toMatchObject({ total: 1, rate: 1, unknown: 0 })
  } finally { close() }
})

test('repeated errors suggest review without inventing failures or counting partial results', () => {
  const { root, key, read, send, consent, message, close } = fixture()
  try {
    consent(true)
    for (let i = 0; i < 3; i++) {
      send('turn/start')
      send('assistant/message', message)
      send('turn/end', { reason: { kind: 'max-tokens' } })
    }
    const pref = read()
    confirmOutcome(pref, pref.outcomes[0].id!, 'partial')
    expect(trend(pref, readState(root, key), 'worker')).toMatchObject({ suggest: true, current: { partial: 1, total: 0, signals: { limit: 3 } } })
  } finally { close() }
})

test('tool timing pairs host call IDs, excludes parallel overlap and retains no inputs', () => {
  const {read, send, consent, close, message} = fixture()
  try {
    consent(true,true)
    send('turn/start',{turn:1})
    send('assistant/message',message)
    const start = (callId:string,name:string,args:string,time:number) =>
      send('tool/call',{turn:1,callId,name,arguments:args},undefined,time)
    const finish = (callId:string,time:number,isError=false) =>
      send('tool/result',{turn:1,message:{source:{callId},isError}},undefined,time)
    start('private-one','read','{"x":"secret","y":1}',100)
    start('private-two','job_output','{}',120)
    finish('private-two',150)
    finish('private-two',151)
    finish('private-one',180,true)
    start('private-three','read','{"y":1,"x":"secret"}',200)
    finish('private-three',220)
    start('private-four','job_output','{}',230)
    send('turn/end',{turn:1,reason:{kind:'aborted'}})
    const row=read().outcomes[0]
    expect(row.tools).toBe(3)
    expect(row.toolErrors).toBe(1)
    expect(row.toolMetrics).toEqual({elapsedMs:100,tools:[
      {name:'read',calls:2,repeated:1,incomplete:0,errors:1,timed:2,totalMs:100,maxMs:80},
      {name:'job_output',calls:2,repeated:1,incomplete:1,errors:0,timed:1,totalMs:30,maxMs:30},
    ]})
    expect(JSON.stringify(row)).not.toMatch(/secret|private-/)
    expect(summarizeTools([{},row,row])).toMatchObject({elapsedMs:200,tools:[
      {name:'read',calls:4,totalMs:200,maxMs:80},{name:'job_output',incomplete:2,totalMs:60}
    ]})
  } finally { close() }
})

test('missing timestamps, late results and consent changes do not create fake timings', () => {
  const {read,send,consent,close}=fixture()
  try {
    consent(true)
    send('turn/start',{turn:1})
    send('tool/call',{turn:1,callId:'old',name:'read'})
    consent(false)
    send('turn/end',{turn:1})
    expect(read().outcomes).toHaveLength(0)
    consent(true,true)
    send('turn/start',{turn:2})
    send('tool/call',{turn:2,callId:'new',name:'read',arguments:'{}'})
    send('tool/result',{turn:1,callId:'old',isError:true})
    send('tool/result',{turn:2,message:{toolCallId:'new'}})
    send('turn/end',{turn:2})
    expect(read().outcomes[0]).toMatchObject({tools:1,toolErrors:0,toolMetrics:{tools:[
      {name:'read',timed:0,repeated:0,incomplete:0}
    ]}})
  } finally {close()}
})

test('existing observation consent does not disclose tool names and revocation discards in-flight details', () => {
  const {send,consent,read,close}=fixture()
  try {
    consent(true)
    const run=()=>{
      send('turn/start')
      send('tool/call',{callId:'a',name:'private_tool',arguments:'{}'})
      send('tool/result',{callId:'a'})
    }
    run()
    send('turn/end')
    expect(read().outcomes[0].tools).toBe(1)
    expect(read().outcomes[0].toolMetrics).toBeUndefined()
    consent(true,true)
    run()
    consent(true,false)
    send('turn/end')
    expect(read().outcomes).toHaveLength(1)
    expect(JSON.stringify(read())).not.toContain('private_tool')
  } finally {close()}
})
