const $ = id => document.getElementById(id)
const secret = location.hash.slice(1) || sessionStorage.getItem('breeder')
if (secret) sessionStorage.setItem('breeder', secret)
history.replaceState(null, '', '/')
let scope, state, proposal, toastTimer, busy = false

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
    body: JSON.stringify({ ...scope, action, ...fields }),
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

async function report() {
  proposal = null
  $('apply').disabled = true
  $('candidate').textContent = '—'
  $('instruction').textContent = ''
  $('report').textContent = ''
  const id = $('runs').value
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
function renderTrend({ current, prior, decline, suggest }) {
  $('trend').textContent = '현재 ' + sample(current) + ' · 이전 ' + sample(prior)
  $('advice').textContent = state.mode === 'manual' ? '설정에서 관찰 또는 개선 제안 모드를 선택하세요.' :
    (decline ? '성공률이 10%p 이상 하락했습니다. ' : '') + (suggest ? '새 실험을 권장합니다.' : '')
  $('pass').disabled = $('fail').disabled = state.mode === 'manual'
}
async function cost() {
  const plan = await api('plan', { suite: $('suite').value })
  $('cost').textContent = plan.paid ? '최대 ' + plan.limit + '회 · 토큰 사용량에 따라 과금' : '유료 호출 없음'
  return plan
}
async function refresh(settings = false) {
  state = await api('status', { model: $('trackedModel').value.trim() })
  $('version').textContent = 'v' + state.version
  $('status').textContent = state.status
  $('run').disabled = state.running
  $('paidModel').hidden = scope.demo
  $('active').textContent = state.strategy + ' · 변경 ' + state.revision + '회'
  $('prompt').textContent = state.prompt
  $('rollback').disabled = !state.history.length
  $('history').textContent = ['baseline', ...state.history.map(item => item.id + ' · ' + new Date(item.approvedAt).toLocaleString())].join('\n')
  if (settings) {
    $('mode').querySelector('[value=scheduled]').disabled = !scope.demo
    $('mode').value = state.mode
    $('interval').hidden = state.mode !== 'scheduled'
    $('hours').value = state.hours || 24
    $('retention').value = state.retention
    $('schedule').textContent = state.hours ? '관리 서버 실행 중 ' + state.hours + '시간마다 기본 실험 · 실행 중이면 건너뜀' :
      state.mode === 'scheduled' ? '예약 중단됨 · 다시 저장하면 시작합니다.' : ''
  }
  renderTrend(state.trend)
  $('runs').replaceChildren(...state.ids.map(id => new Option(id, id)))
  $('runs').disabled = !state.ids.length
  await report()
  await cost()
  $('workspace').hidden = false
}
bind('open', async () => {
  scope = { path: $('path').value.trim(), type: $('type').value, demo: $('env').value === 'demo' }
  $('workspace').hidden = true
  await refresh(true)
})
bind('suite', cost, 'change')
bind('runs', report, 'change')
bind('run', async () => {
  const model = $('model').value.trim()
  const { limit, paid } = await cost()
  if (paid && !model) throw Error('모델 ID를 입력하세요.')
  if (paid && !confirm(model + ' 유료 API를 최대 ' + limit + '회 호출할까요? 금액 상한은 없습니다.')) return
  await api('run', { suite: $('suite').value, model, paid, limit })
  await refresh()
})
bind('apply', async () => {
  if (!proposal || !confirm($('candidate').textContent + ' 전략을 적용할까요?')) return
  await api('apply', proposal)
  await refresh()
  toast('전략을 적용했습니다.')
})
bind('rollback', async () => {
  const { target, approval } = await api('restore')
  if (!confirm(target + ' 전략으로 복구할까요?')) return
  await api('restore', { approval })
  await refresh()
  toast('전략을 복구했습니다.')
})
$('mode').onchange = () => $('interval').hidden = $('mode').value !== 'scheduled'
bind('save', async () => {
  await api('settings', { mode: $('mode').value, retention: Number($('retention').value), hours: Number($('hours').value) })
  await refresh(true)
  toast('설정을 저장했습니다.')
})
$('trackedModel').oninput = () => {
  $('trend').textContent = $('advice').textContent = ''
}
$('trackedModel').onchange = async () => {
  const model = $('trackedModel').value.trim()
  const project = scope
  try {
    const result = await api('status', { model })
    if (scope === project && model === $('trackedModel').value.trim() && result.revision === state.revision) renderTrend(result.trend)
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
bind('export', async () => {
  const data = await api('export')
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
  link.download = 'breeder-' + data.state.key.slice(0, 12) + '.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 4000)
})
setInterval(async () => {
  if (busy || $('workspace').hidden || (!state.running && !state.hours)) return
  const project = scope
  try {
    const result = await api('progress')
    if (!busy && project === scope && (state.running !== result.running || state.status !== result.status)) perform(refresh)
  } catch { $('status').textContent = '서버 연결 끊김' }
}, 1500)
