import {holdout,discovery,screen} from '../src/hard-suite'
import {fingerprint} from '../src/workflow'
import type {arena} from '../src/arena'
import {strict as assert} from 'node:assert'

const dir='.cache/hard-v1/'
const search=await Bun.file(dir+'search.json').json()
const evaluation=await Bun.file(dir+'evaluate.json').json()
assert.equal(search.dataset,fingerprint([...discovery,...screen]))
assert.equal(evaluation.holdout,fingerprint(holdout))
const rows:Awaited<ReturnType<typeof arena>>['rows']=evaluation.rows
assert.equal(rows.length,holdout.length*14)
const ids=[...'ABCDEFG']
const names=['Flash 기본','Flash full','Flash 선발 지침','Flash 이중 풀이','Flash 선발 공정','Pro 기본','Pro 선발 공정']
const lines=['# Hard v1','', '중간 검증 '+(search.screening?'통과':'실패')+' · 배포 제외 · 과제당 2회', '',
  '|실험군|통과/60|두 번 통과/30|평균 토큰|평균 초|추정 USD|같은 비용 누적 통과|',
  '|---|---:|---:|---:|---:|---:|---:|']
const groups=ids.map(id=>rows.filter(row=>row.arm===id))
const costs=groups.map(group=>group.reduce((sum,row)=>sum+row.cost,0))
const cap=Math.min(...costs)
for(const [i,group] of groups.entries()){
  const wins=group.filter(r=>r.passed).length
  const stable=holdout.filter(t=>group.filter(r=>r.task===t.id && r.passed).length===2).length
  const tokens=group.flatMap(r=>r.steps).reduce((s,t)=>s+(t.usage?t.usage.inputTokens+t.usage.outputTokens:0),0)
  const ms=group.reduce((s,r)=>s+r.ms,0)
  let used=0,count=0
  for(const row of group){
    used+=row.cost
    if(used>cap)break
    if(row.passed)count++
  }
  lines.push('|'+[ids[i]+' '+names[i],wins,stable,(tokens/group.length).toFixed(1),(ms/group.length/1000).toFixed(2),costs[i].toFixed(6),count].join('|')+'|')
}
lines.push('', '동일 비용은 최저 지출 $'+cap.toFixed(6)+'까지 같은 순서로 완료된 결과를 집계한 참고치입니다.','',
  '탐색과 평가 합산 추정 $'+(search.spend.cost+evaluation.spend.cost).toFixed(6)+' · 추가 진단 별도',
  '', '## 과제별 통과 횟수', '', '|과제|A|B|C|D|E|F|G|','|---|---|---|---|---|---|---|---|')
for(const t of holdout){
  const scores=groups.map(group=>{
    const pair=group.filter(row=>row.task===t.id)
    assert.deepEqual(pair.map(r=>r.repeat),[0,1])
    return pair.filter(r=>r.passed).length
  })
  lines.push('|'+[t.id,...scores].join('|')+'|')
}
await Bun.write(dir+'report.md',lines.join('\n')+'\n')
console.log(lines.slice(0,14).join('\n'))
