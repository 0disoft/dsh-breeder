import { workflowPanel } from './workflow.js'
import { comparison } from './comparison.js'
import { overview } from './overview.js'

const $ = id => document.getElementById(id)
const secret = location.hash.slice(1) || sessionStorage.getItem('breeder')
if (secret) sessionStorage.setItem('breeder', secret)
history.replaceState(null, '', '/')
let scope, state, proposal, toastTimer, busy = false

for (const option of [...$('type').options]) {
  if (!option.value) continue
  for (const [trait,label] of Object.entries({scope:'변경 범위',regression:'회귀',validation:'입력 검증',compat:'호환성'})) {
    $('type').add(new Option(option.text + ' · ' + label,option.value + ':' + trait))
  }
}

function toast(message, kind = '') {
  clearTimeout(toastTimer)
  $('toast').className = kind
  $('toast').textContent = message
  $('toast').hidden = false
  toastTimer = setTimeout(() => $('toast').hidden = true, 4000)
}

async function api(action, fields = {}) {
  const response = await fetch('/api', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-breeder': secret },
    body: JSON.stringify({ ...scope, action, ...fields, api: 1 }),
  })
  if (response.status === 403) throw Error('연결이 만료됐습니다. 관리 화면을 다시 실행하세요.')
  const result = await response.json()
  if (!response.ok) throw Error(result.error)
  return result
}

async function perform(task) {
  if (busy) return
  busy = true
  document.querySelector('main').inert = true
  try { await task() }
  catch (error) { toast(error.message, 'error') }
  finally {
    document.querySelector('main').inert = false
    busy = false
  }
}

function bind(id, task, event = 'click') {
  $(id).addEventListener(event, () => perform(task))
}
for (const tab of document.querySelectorAll('[data-tab]')) {
  tab.onclick = () => {
    for (const page of document.querySelectorAll('.tab')) page.hidden = page.id !== tab.dataset.tab
    for (const button of document.querySelectorAll('[data-tab]')) button.setAttribute('aria-pressed', String(button === tab))
  }
}
for (const field of ['path', 'env', 'type']) {
  $(field).oninput = () => {
    scope = null
    $('workspace').hidden = true
    $('status').textContent = '연결 대기'
  }
}

const loadWorkflow = workflowPanel({$,api,bind,toast,download})
const selectExperiment = comparison({ $, api, bind, download })
for (const button of document.querySelectorAll('[data-go]')) {
  button.onclick = () => document.querySelector('[data-tab="' + button.dataset.go + '"]').click()
}
async function report() {
  proposal = null
  $('apply').disabled = true
  $('candidate').textContent = '—'
  $('instruction').textContent = ''
  $('report').textContent = ''
  const id = $('runs').value
  await selectExperiment(id)
  if (!id) return
  const result = await api('report', { id })
  $('report').textContent = result.report
  if (!result.plan) {
    $('instruction').textContent = result.reason
    return
  }
  const { recommended, counts, total, approval } = result.plan
  $('candidate').textContent = recommended + ' · 통과 ' + counts.join(' → ') + ' / ' + total
  $('instruction').textContent = result.prompt
  proposal = { id, approval }
  $('apply').disabled = false
}

function sample(row) {
  return row.total ? row.passed + '/' + row.total + ' (' + Math.round(row.rate * 100) + '%)' : '기록 없음'
}
const templates = [
  ['빈 문자열 여부', 'nonblank', 'contract', 'equals@1', '  ', false],
  ['앞뒤 공백 제거', 'trim', 'text', 'equals@1', ' hi ', 'hi'],
  ['JSON value 추출', 'unwrap', 'json', 'equals@1', { value: 42 }, 42],
  ['12개 단위 페이지 수', 'pages', 'numeric', 'equals@1', 37, 4],
  ['음수 수량 거부', 'bugfix-count', 'project', 'throws@1', -3, true],
  ['10% 할인 · 목표와 허용 오차', 'feature-discount', 'project', 'approximate@1', 150, [135, 0.001]],
  ['기존 ID 표기 유지', 'refactor-label', 'project', 'preserves@1', 3, 'ID-3'],
  ['사용법에 포함할 문구', 'docs-usage', 'project', 'contains@1', 2, 'tool'],
  ['사용법에서 제외할 문구', 'docs-usage', 'project', 'notContains@1', 2, 'deprecated'],
  ['프로필 필수 필드', 'data-profile', 'project', 'jsonSchema@1', ' Lee ', { name: 'string', active: 'boolean' }],
  ['설정값 범위', 'config-limit', 'project', 'range@1', -2, [1, 8]],
  ['페이지 수 · 도구 호출 상한', 'pages', 'policy', 'maxToolCalls@1', null, 5],
  ['포장 단위 수정 · 쓰기 허용 파일', 'packs', 'policy', 'fileScope@1', null, ['config.ts','solution.ts']],
]
$('draftTask').replaceChildren(...templates.map(([label,,,grader], index) => new Option(label + ' · ' + grader, index)))
function fillDraft() {
  const [,,kind,,input,expected] = templates[$('draftTask').value]
  $('draftInput').value = JSON.stringify(input)
  $('draftInput').disabled = kind === 'policy'
  $('draftExpected').value = JSON.stringify(expected)
  $('aiDraft').hidden = scope.demo || scope.account || kind === 'policy'
  $('draftNote').value = ''
}
$('draftTask').onchange = fillDraft
$('draftReason').onchange = () => {
  const suggested = { '요구사항 누락': 'contains@1', '기존 동작 변경': 'preserves@1', '예외 처리 누락': 'throws@1',
    '출력 형식 오류': 'jsonSchema@1', '도구 반복': 'maxToolCalls@1' }
  const grader = suggested[$('draftReason').value] || 'equals@1'
  $('draftTask').value = templates.findIndex(row => row[3] === grader)
  fillDraft()
}
bind('generateDraft', async () => {
  const [,task,kind,grader] = templates[$('draftTask').value]
  const fields = { task, kind, grader, note: $('draftNote').value.trim(), model: $('draftModel').value.trim() }
  const { request, approval } = await api('draft', fields)
  if (!confirm('DeepSeek API에 다음 내용을 전송할까요? 유료 1회, 응답 최대 256토큰입니다.\n' + JSON.stringify(request))) return
  const result = await api('draft', { ...fields, approval })
  $('draftInput').value = JSON.stringify(result.input)
  $('draftExpected').value = JSON.stringify(result.expected)
  toast('등록 전 AI가 제안한 입력과 기대값을 확인하세요.')
})
function clearReproduction(){
  for(const field of $('reproducePanel').querySelectorAll('input,textarea')) field.value=''
}
$('failureRecord').onchange=clearReproduction
bind('saveFailure',async()=>{
  const request={id:$('failureRecord').value,model:$('trackedModel').value.trim(),case:{
    prompt:$('failurePrompt').value.trim(),files:{'solution.js':$('failureCode').value},
    answer:{'solution.js':$('failureFix').value},example:[JSON.parse($('failureInput').value),JSON.parse($('failureExpected').value)],
    checks:JSON.parse($('failureChecks').value)}}
  const {actual,approval,added}=await api('reproduce',request)
  if(!added) return toast('이미 등록한 실패 기록이에요.')
  if(!confirm('실패 결과 '+JSON.stringify(actual)+' · 수정본 검사 통과. 이 내용을 프로젝트 검증 과제로 저장할까요?\n'+JSON.stringify(request.case,null,2))) return
  await api('reproduce',{...request,approval})
  clearReproduction()
  await refresh()
  toast('재현 과제를 등록했어요.')
})
bind('addDraft', async () => {
  const [,task,kind,grader] = templates[$('draftTask').value]
  const cases = [{ task, schema: 3, kind, split: 'holdout', grader,
    input: JSON.parse($('draftInput').value), expected: JSON.parse($('draftExpected').value) }]
  const { approval, added } = await api('import', { cases })
  if (!added) return toast('이미 등록한 사례입니다.')
  if (!confirm('다음 실험의 독립 검증에 사용할까요? 데스크톱 하네스가 필요합니다.\n' + JSON.stringify(cases[0]))) return
  await api('import', { cases, approval })
  await refresh()
  toast('검증 사례를 등록했습니다.')
})
let liveView
function showApproval() {
  const item = liveView.library.find(a => a.evidence === $('library').value)
  $('libraryInfo').textContent = item ? [item.revokedAt ? '승인 철회됨' : !item.valid ? '재검증 필요' : item.assigned ? '정책 지정됨' : '승인됨',
    '검증: ' + (item.verifiedAt || '시각 미기록') + ' · 과제 버전 ' + item.versions.tasks,
    '근거: ' + item.evidence, item.instruction].join('\n') : '이 범위에서 새로 승인한 전략이 없습니다.'
  $('assignPolicy').disabled = !item?.valid || item.assigned || !item.model.includes('@')
  $('unsetPolicy').disabled = !item?.assigned
  $('revokePolicy').disabled = !item || !!item.revokedAt
}
$('library').onchange = showApproval
for (const operation of ['assign','unset','revoke']) bind(operation + 'Policy', async () => {
  const id = $('library').value
  const label = $('library').selectedOptions[0].textContent
  const warning = operation === 'revoke' ? '이 승인을 철회하고 복구 목록에서도 제외할까요?' :
    operation === 'assign' ? '이 모델과 목표에 전략을 지정할까요?' : '선택 정책을 해제할까요?'
  if (!confirm(label + '\n' + warning + ' 진행 중인 실사용 비교는 종료됩니다.')) return
  await api('library', { id, operation, consent:true, revision:liveView.revision })
  await refresh()
  toast('승인 전략 설정을 반영했습니다.')
})
for (const operation of ['start','stop','route']) bind(operation + 'Live', async () => {
  const { selected, revision, live } = liveView
  const evidence = $('liveCandidate').value || undefined
  const candidate = operation === 'start' ? liveView.library.find(a => a.evidence === evidence)?.id ?? liveView.candidate : live?.candidate
  const percent = Number($('percent').value)
  const prompt = operation === 'start' ? '실제 세션의 약 ' + percent + '%에 ' + candidate + ' 전략을 사용할까요?' :
    operation === 'route' ? candidate + ' 전략을 이 모델에 사용할까요?' : '중단하고 기본 전략으로 돌아갈까요?'
  if (!confirm(selected + ' · ' + prompt)) return
  await api('live', { operation, evidence, model: selected, revision, percent, id: live?.id, consent: true })
  await refresh()
  toast('전략 선택 설정을 반영했습니다.')
})
function renderInvestment({investment,trend}) {
  const output = $('investment')
  output.textContent = ''
  if (!investment) return
  const {runs,priced,usd} = investment
  const cost = runs && runs === priced ? '$' + usd.toFixed(5) : '미확정'
  const parts = ['완료 실험 ' + runs + '건 · 누적 추정 비용 ' + cost]
  const before = trend.prior.usage
  const after = trend.current.usage
  if (before && after) {
    const input = before.input - after.input
    const outputTokens = before.output - after.output
    parts.push('작업당 평균 절감 ' + Math.round(input + outputTokens) + ' 토큰 / ' + ((before.ms-after.ms)/1000).toFixed(2) + '초')
    const a = Number($('input-price').value)
    const b = Number($('output-price').value)
    if (a > 0 && b > 0) {
      const saved = (input*a + outputTokens*b)/1e6
      parts.push('입력 단가 기준 참고값 $' + saved.toFixed(6))
      if (runs && priced === runs && saved > 0) parts.push('예상 손익분기 ' + Math.ceil(usd/saved) + '건')
    } else parts.push('비용 비교는 실험 탭에서 기본 단가를 입력하세요.')
  } else parts.push('비교에는 이전·현재 각각 사용량이 기록된 완료 작업 5건이 필요합니다.')
  output.textContent = parts.join(' · ')
}
for (const id of ['input-price','output-price']) {
  $(id).addEventListener('input', () => { if (state?.trend) renderInvestment(state) })
}
function renderTrend(result) {
  renderInvestment(result)
  liveView = result
  overview($, result, scope.demo)
  const { live, library, latest } = result
  $('selectionInfo').textContent = latest ? ['최근 선택', latest.taskType || '기본', latest.selectionReason, latest.model, latest.strategy].join(' · ') : ''
  $('library').replaceChildren(...library.slice().reverse().map(item => new Option([item.id,item.model,item.goal].join(' · '),item.evidence)))
  showApproval()
  const options = library.filter(a => a.valid && a.model === result.selected && a.id !== result.strategy)
  $('liveCandidate').replaceChildren(...options.map(a => new Option(a.id + ' · ' + a.goal,a.evidence)))
  if (result.candidate && !options.some(a => a.id === result.candidate)) $('liveCandidate').add(new Option(result.candidate,''))
  const candidate = options[0]?.id ?? result.candidate
  const running = live && live.mode !== 'stopped'
  $('livePanel').hidden = scope.demo
  $('liveCandidate').parentElement.hidden = !!running
  $('startLive').hidden = $('share').hidden = !!running
  $('startLive').disabled = !candidate || !result.auto || !result.selected || result.selected.startsWith('(')
  $('stopLive').hidden = !running
  $('routeLive').hidden = live?.mode !== 'compare' || !live.eligible
  const arm = (name, row) => name + ' · ' + row.sessions + '/' + live.target + '세션 · 성공 ' + sample(row) +
    ' · 미확인 ' + row.unknown + ' · 취소 ' + row.cancelled + ' · 부분 완료 ' + (row.missing - row.unknown - row.cancelled)
  const points = n => (100 * n).toFixed(1) + '%p'
  const health = live?.health
  $('liveHealth').hidden = !health || live.legacy
  if (health) {
    const summary = row => [sample(row), (row.tokens ?? '—') + ' 토큰', 'P95 ' + (row.p95 ?? '—') + 'ms',
      '도구 오류 ' + percentRate(row.toolRate), '미완료 ' + percentRate(row.incomplete)].join(' · ')
    $('liveHealth').textContent = '비교 당시: ' + summary(health.before) + ' / 적용 후 최근 ' + health.current.sessions + '턴: ' +
      summary(health.current) + (health.alerts.length ? ' / ' + health.alerts.join(', ') + ' — 재검증하거나 기본값 복귀를 검토하세요.' : '')
  }
  function percentRate(rate) { return rate == null ? '—' : (rate * 100).toFixed(1) + '%' }
  if (!live) {
    $('liveStats').textContent = candidate && result.auto ? result.strategy + ' 전략과 비교할 후보를 선택하세요.' : '자동 관찰 동의와 서로 다른 승인 전략 두 개가 필요합니다.'
  } else if (live.legacy) {
    $('liveStats').textContent = '이전 버전 비교는 적용되지 않습니다. ' + (running ? '중단 후 다시 시작하세요.' : '새 비교를 시작하세요.')
  } else {
    const status = !running ? '중단됨 · ' + (live.stopReason ?? '') : live.mode === 'route' ?
      (live.eligible ? '후보 전략 사용 중' : '근거 부족 · 기본 전략 사용 중') : '비교 중 · 후보 ' + live.percent + '%'
    const verdict = !live.ready ? '표본 수집 중' : !live.balanced ? '확인 부족 또는 취소 편차로 판단 보류' :
      live.eligible ? '전환 기준 충족' : '우위 불확실 또는 전환 기준 미달'
    const interval = live.interval ? '후보 − 현재 성공률 차이의 95% 신뢰구간: ' + points(live.interval.lower) + ' ~ ' + points(live.interval.upper) : ''
    $('liveStats').textContent = [status, arm(live.control,live.a), arm(live.candidate,live.b), interval, verdict].filter(Boolean).join(' / ')
  }
  $('category').replaceChildren(new Option('실패 유형 선택',''), ...result.categories.map(label => new Option(label,label)))
  const reasons = result.reasons.filter(item => item.count)
  const picker=$('failureRecord')
  const priorRecord=picker.value
  picker.replaceChildren(...result.records.map(r=>new Option(new Date(r.at).toLocaleString()+' · '+(r.category||'미분류'),r.id)))
  if(result.records.some(r=>r.id===priorRecord)) picker.value=priorRecord
  else clearReproduction()
  $('reproducePanel').hidden=!result.records.length
  $('saveFailure').disabled=!result.desktop
  $('draftPanel').hidden = !reasons.length
  $('draftReason').replaceChildren(...reasons.map(item => new Option(item.category + ' · ' + item.count + '건',item.category)))
  $('draftReason').onchange()
  $('addDraft').disabled = !result.desktop
  const { current, prior, decline, suggest, tokenSpike, restore } = result.trend
  $('recover').hidden = !restore
  $('models').replaceChildren(...result.models.map(model => new Option(model, model)))
  $('trackedModel').value = result.selected
  $('turn').replaceChildren(...result.pending.map(row => new Option(
    [new Date(row.at).toLocaleString(), row.strategy, row.reason, (row.tokens ?? '—') + ' 토큰'].join(' · '), row.id)))
  $('pending').hidden = !result.pending.length
  for (const [key, label, row] of [['currentStats', '현재', current], ['priorStats', '이전', prior]]) {
    const seconds = row.durationMs === null ? '—' : (row.durationMs / 1000).toFixed(1)
    $(key).textContent = label + ' · 자동 기록 ' + row.turns + '건 · 미확인 ' + row.unknown + ' · 취소 ' + row.cancelled + ' · 부분 완료 ' + row.partial +
      ' / 중앙값: ' + (row.tokens ?? '—') + ' 토큰 · ' + seconds + '초 · 도구 결과 ' + (row.tools ?? '—') + '회' +
      ' / 실행 오류 ' + row.signals.error + ' · 토큰 한도 ' + row.signals.limit + ' · 도구 오류 ' + row.signals.tool
  }
  $('trend').textContent = '현재 ' + sample(current) + ' · 이전 ' + sample(prior)
  $('advice').textContent = state.mode === 'manual' ? '설정에서 관찰 또는 개선 제안 모드를 선택하세요.' :
    (decline ? '성공률이 10%p 이상 하락했습니다. ' : '') + (tokenSpike ? '토큰 중앙값이 30% 이상 증가했습니다. ' : '') +
    (restore ? restore + ' 전략 복구를 검토하세요.' : suggest ? '새 실험을 권장합니다.' : '')
  $('recheck').hidden = !result.changes.length
  if (result.changes.length) $('recheck').textContent = '재실험 제안: ' + result.changes.join(' · ') + ' / ' + ($('cost').textContent || '실험 탭에서 작업 모델을 입력하세요.')
  $('pass').disabled = $('fail').disabled = state.mode === 'manual'
}
let offset = 0
function parameters() {
  const input = { portfolio: $('portfolio').value, adaptive: $('adaptive').value, concurrency: $('concurrency').value, goal: $('goal').value, rules: $('rules').value, suite: $('suite').value, 'validation-repeats': $('validation-repeats').value }
  if (!scope.demo) {
    for (const field of $('paidModel').querySelectorAll('input')) input[field.id] = field.value.trim()
  }
  return input
}
async function cost() {
  if(scope.account){
    $('workerName').textContent='DeepSeek 계정 · 진화 공정에서 벤치마크 실행'
    $('cost').textContent=''
    return
  }
  $('workerName').textContent = scope.demo ? '오프라인 연습' : $('model').value.trim() || '설정에서 작업 모델을 입력하세요.'
  $('cost').textContent = ''
  if (!state.strategy || (!scope.demo && !$('model').value.trim())) return
  const plan = await api('plan', parameters())
  const price = plan.limits.cost ? '예상 비용 상한 $' + plan.limits.cost : '비용 미확정'
  const scopeLabel = [$('suite').value, ...(plan.focus ?? [])].join(', ')
  $('cost').textContent = plan.paid ? '최대 ' + plan.limit + '회 · ' + price : '유료 호출 없음'
  if (liveView?.changes.length) $('recheck').textContent = '재실험 제안: ' + liveView.changes.join(' · ') +
    ' / 현재 계획: ' + scopeLabel + ' · ' + $('cost').textContent
  return plan
}
async function refresh(settings = false) {
  state = await api('status', { remember: settings, offset, model: $('trackedModel').value.trim() })
  const { cases } = await api('cases')
  $('caseList').textContent = cases.length ? JSON.stringify(cases, null, 2) : '등록한 사례 없음'
  $('availability').textContent = state.desktop ? '등록하면 최종 후보를 가상 파일에서 추가 검증합니다.' : '데스크톱 하네스 미감지 · 일반 실험만 가능합니다.'
  $('importCases').disabled = !state.desktop
  $('version').textContent = 'v' + state.version
  $('status').textContent = state.status
  $('run').disabled = state.running || !state.strategy
  $('prev').hidden = offset === 0
  $('next').hidden = !state.more
  $('modelSettings').hidden = $('paidModel').hidden = scope.demo || scope.account
  $('active').textContent = (state.strategy || '복구 필요') + ' · 변경 ' + state.revision + '회'
  $('prompt').textContent = state.prompt
  $('rollback').disabled = !state.canRollback
  $('history').textContent = ['baseline', ...state.history.map(item => item.kind + ' · ' + item.id + ' · ' + new Date(item.approvedAt).toLocaleString())].join('\n')
  if (settings) {
    $('mode').querySelector('[value=scheduled]').disabled = !scope.demo
    $('routeSetting').hidden = scope.demo || !!scope.type
    $('defaultSetting').hidden = scope.demo || !!scope.type
    $('defaultsEnabled').checked = state.defaultsEnabled
    $('defaultCount').textContent = state.defaultCount ? '내장 지침 ' + state.defaultCount + '개' : '이번 버전에 포함된 지침 없음'
    $('routing').checked = state.routing
    $('mode').value = state.mode
    $('auto').checked = state.auto
    modeFields()
    $('hours').value = state.hours || 24
    $('retention').value = state.retention
    $('schedule').textContent = state.hours ? '관리 서버 실행 중 ' + state.hours + '시간마다 기본 실험 · 실행 중이면 건너뜀' :
      state.mode === 'scheduled' ? '예약 중단됨 · 다시 저장하면 시작합니다.' : ''
  }
  renderTrend(state)
  $('runs').replaceChildren(new Option('실험 기록 선택', ''), ...state.ids.map(id => new Option(id, id)))
  $('runs').disabled = !state.ids.length
  if (state.ids.length) $('runs').value = state.ids[0]
  $('workspace').hidden = false
  await report()
  await cost()
}
async function recentProjects() {
  const { paths } = await api('recent')
  $('recent').replaceChildren(...paths.map(path => new Option(path, path)))
}
recentProjects().catch(error => toast(error.message, 'error'))
async function openProject(tab='overview') {
  offset = 0
  $('trackedModel').value = ''
  scope = { path: $('path').value.trim(), type: $('type').value, demo: $('env').value === 'demo', account:$('env').value==='account' }
  $('run').textContent=scope.account?'공정 경쟁 열기':'새 실험'
  $('workspace').hidden = true
  await refresh(true)
  await loadWorkflow(scope)
  if(scope.account && tab==='overview') tab='workflow'
  document.querySelector('[data-tab='+tab+']').click()
  await recentProjects()
}
bind('open',()=>openProject())
api('launch').then(({path,type,request,mode,linked})=>{
  if(!linked) $('env').querySelector('[value=account]').textContent='계정 · 하네스에서 /breeder 필요'
  if (path && !scope) {
    if(linked) $('env').value='account'
    $('path').value=path
    if (type) $('type').value=type
    if (request) {
      $('wfRequest').value=request
      $('wfAction').value=mode
      $('wfAutoRoute').checked=mode==='run'||mode==='compare'
      $('env').value=linked?'account':'live'
    }
    perform(()=>openProject('workflow'))
  }
}).catch(error=>toast(error.message,'error'))
bind('prev', async () => { offset = Math.max(0, offset - 50); await refresh() })
bind('next', async () => { offset += 50; await refresh() })
for (const field of document.querySelectorAll('#portfolio,#adaptive,#concurrency,#goal,#rules,#suite,#validation-repeats,#paidModel input')) {
  field.oninput = () => { $('cost').textContent = '' }
  field.onchange = () => { if (!busy) cost().catch(error => toast(error.message, 'error')) }
}
bind('runs', report, 'change')
bind('run', async () => {
  if(scope.account) return document.querySelector('[data-tab=workflow]').click()
  const plan = await cost()
  if (!plan) throw Error('작업 모델을 입력하세요.')
  const { limit, paid, roles, limits, signature } = plan
  if (paid) {
    const names = Object.values(roles).filter(Boolean).map(role => role.model + ' · ' + new URL(role.endpoint).host)
    if (plan.partitions && !confirm('가상 프로젝트의 지시문, 예시, 파일과 테스트 출력을 작업 모델에 전송할까요? 민감한 정보가 없는지 확인하세요.')) return
    if (plan.focus) names.push('하네스 검증: ' + plan.focus.join(', '))
    const cap = limits.cost ? '예상 비용 상한 $' + limits.cost : '금액 상한 없음'
    if (!confirm([...names, cap, '유료 API를 최대 ' + limit + '회 호출할까요?'].join('\n'))) return
  }
  await api('run', { ...parameters(), paid, limit, signature, sources:paid && !!plan.partitions })
  offset = 0
  await refresh()
})
bind('apply', async () => {
  if (!proposal || !confirm($('candidate').textContent + ' 전략을 적용할까요?')) return
  await api('apply', proposal)
  await refresh()
  toast('전략을 적용했습니다.')
})
for (const button of ['rollback', 'recover']) bind(button, async () => {
  const { target, approval } = await api('restore')
  if (!confirm(target + ' 전략으로 복구할까요?')) return
  await api('restore', { approval })
  await refresh()
  toast('전략을 복구했습니다.')
})
function modeFields() {
  $('interval').hidden = $('mode').value !== 'scheduled'
  $('consent').hidden = scope.demo || !['observe', 'suggest'].includes($('mode').value)
  if ($('consent').hidden) $('auto').checked = false
}
$('mode').onchange = modeFields
bind('reload', () => refresh(true))
for (const status of ['success', 'failure', 'partial']) bind(status, async () => {
  await api('confirm', { id: $('turn').value, status, category: status === 'failure' ? $('category').value || undefined : undefined })
  await refresh()
  toast('기존 기록에 결과를 반영했습니다.')
})
bind('save', async () => {
  await api('settings', { defaultsEnabled: $('defaultsEnabled').checked, routing: $('routing').checked, auto: $('auto').checked, mode: $('mode').value, retention: Number($('retention').value), hours: Number($('hours').value) })
  await refresh(true)
  toast('설정을 저장했습니다.')
})
$('trackedModel').oninput = () => {
  clearReproduction()
  $('reproducePanel').hidden = $('livePanel').hidden = $('draftPanel').hidden = true
  $('recover').hidden = true
  $('pending').hidden = true
  $('currentStats').textContent = $('priorStats').textContent = ''
  $('investment').textContent = $('trend').textContent = $('advice').textContent = ''
}
$('trackedModel').onchange = async () => {
  const model = $('trackedModel').value.trim()
  const project = scope
  try {
    const result = await api('status', { model })
    if (scope === project && model === $('trackedModel').value.trim() && result.revision === state.revision) renderTrend(result)
  } catch (error) { toast(error.message, 'error') }
}
for (const id of ['pass', 'fail']) bind(id, async () => {
  await api('outcome', { revision: state.revision, model: $('trackedModel').value.trim(), passed: id === 'pass' })
  await refresh()
  toast('작업 결과를 기록했습니다.')
})
for (const id of ['prune', 'clear']) bind(id, async () => {
  const all = id === 'clear'
  if (!confirm((all ? '모든' : state.retention + '일이 지난') + ' 성과 기록을 삭제할까요? 복구할 수 없습니다.')) return
  await api('clear', { all, confirm: true })
  await refresh()
  toast('성과 기록을 정리했습니다.')
})
bind('importCases', async () => {
  const file = $('caseFile').files[0]
  if (!file || file.size > 128000) throw Error('128KB 이하의 JSON 파일을 선택하세요.')
  const cases = JSON.parse(await file.text())
  const { approval, added } = await api('import', { cases })
  const discovery = cases.filter(row => row.split === 'discovery').length
  if (!confirm(added + '건을 추가할까요? 파일 내 탐색용 ' + discovery + '건은 전략 제안에 실패 통계를 사용합니다.')) return
  await api('import', { cases, approval })
  $('caseFile').value = ''
  await refresh()
  toast('프로젝트 사례를 저장했습니다.')
})
bind('exportCases', async () => download((await api('cases')).cases, 'breeder-cases.json'))
bind('export', async () => {
  const data = await api('export')
  download(data, 'breeder-' + data.state.key.slice(0, 12) + '.json')
})
function download(data, filename) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 4000)
}
setInterval(async () => {
  if (busy || $('workspace').hidden || (!state.running && !state.hours)) return
  const project = scope
  try {
    const result = await api('progress')
    if (!busy && project === scope && (state.running !== result.running || state.status !== result.status)) perform(refresh)
  } catch { $('status').textContent = '서버 연결 끊김' }
}, 1500)
