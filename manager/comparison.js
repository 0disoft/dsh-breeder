export function summary(bundle, t = text => text) {
  const meta = bundle?.['manifest.json']
  const rows = bundle?.['evaluation-summary.json']
  const number = n => n === null || (Number.isFinite(n) && n >= 0)
  if (!['breeder-review-v1','breeder-review-v2'].includes(meta?.format) || typeof meta.version !== 'string' || meta.version.length > 32 ||
      !['smoke','standard','repair'].includes(meta.suite) || !/^[a-f0-9]{64}$/.test(meta.conditions) ||
      !Array.isArray(rows) || !rows.length || rows.length > 32 || rows.some(row => !row ||
        typeof row.strategy !== 'string' || row.strategy.length > 160 || !Number.isSafeInteger(row.total) || row.total < 1 ||
        !Number.isSafeInteger(row.passed) || row.passed < 0 || row.passed > row.total ||
        ![row.tokens,row.p95,row.regression].every(number) || row.regression > 1)) {
    throw Error(t('유효한 Breeder 비교 패키지를 선택하세요.'))
  }
  if (meta.format === 'breeder-review-v2') {
    const results = bundle['results.jsonl'].split('\n').map(line => JSON.parse(line))
    const fail = () => { throw Error(t('개별 결과와 요약이 일치하지 않습니다.')) }
    const ids = new Set(rows.map(row => row.strategy))
    if (ids.size !== rows.length || !ids.has(meta.reference) || results.some(r => !ids.has(r.strategy))) fail()
    const key = r => r.task + ':' + r.repeat
    const prior = new Set(results.filter(r => r.strategy === meta.reference && !r.retry && r.passed).map(key))
    for (const row of rows) {
      const trials = results.filter(r => r.strategy === row.strategy)
      const final = trials.filter(r => !r.retry)
      const losses = final.filter(r => prior.has(key(r)) && !r.passed).length
      const times = new Map()
      for (const trial of trials) times.set(key(trial),(times.get(key(trial)) ?? 0) + trial.elapsedMs)
      const p95 = trials.every(t => Number.isFinite(t.elapsedMs)) ? [...times.values()].sort((a,b) => a-b)[Math.ceil(times.size * .95)-1] : null
      const tokens = row.passed && trials.every(t => Number.isFinite(t.tokens)) ? trials.reduce((n,t) => n+t.tokens,0)/row.passed : null
      if (final.length !== row.total || new Set(final.map(key)).size !== row.total || times.size !== row.total ||
          final.filter(r => r.passed).length !== row.passed || row.tokens !== tokens || row.p95 !== p95 ||
          row.regression !== (prior.size ? losses / prior.size : null)) fail()
    }
  }
  return { meta, rows }
}

export function comparison({ $, api, bind, download, t }) {
  let local, other
  const percent = n => n === null ? '—' : (n * 100).toFixed(1) + '%'
  function draw() {
    const body = $('comparison').querySelector('tbody')
    body.replaceChildren()
    $('comparison').hidden = !local
    $('compatibility').textContent = ''
    if (!local) return
    const base = summary(local, t)
    if (other) $('compatibility').textContent = other.meta.format === 'breeder-review-v2' && base.meta.format === other.meta.format && other.meta.conditions === base.meta.conditions ?
      t('검증 조건 일치 · 비교 실험은 참고용입니다.') : t('검증 조건이 다르거나 이전 형식입니다. 성능 차이를 버전 변경의 효과로 볼 수 없습니다.')
    for (const [name,data] of [[t('기준'),base],[t('비교'),other]]) {
      if (!data) continue
      for (const row of data.rows) {
        const tr = body.insertRow()
        for (const value of [name + ' ' + data.meta.version + ' · ' + data.meta.suite,row.strategy,
          row.passed + '/' + row.total,percent(row.passed / row.total),percent(row.regression),
          row.tokens?.toFixed(1) ?? '—',row.p95 === null ? '—' : row.p95 + 'ms']) tr.insertCell().textContent = value
      }
    }
  }
  function clear() {
    other = null
    $('referenceRun').value = $('comparisonFile').value = ''
    draw()
  }
  bind('resetCompare', clear)
  bind('bundle', () => download(local, 'breeder-review-' + $('runs').value + '.json'))
  bind('referenceRun', async () => {
    const id = $('referenceRun').value
    clear()
    if (!id) return
    other = summary(await api('bundle',{id}), t)
    $('referenceRun').value = id
    draw()
  }, 'change')
  bind('comparisonFile', async () => {
    const file = $('comparisonFile').files[0]
    clear()
    if (!file || file.size > 2000000) throw Error(t('2MB 이하의 비교 패키지를 선택하세요.'))
    other = summary(JSON.parse(await file.text()), t)
    draw()
    $('compatibility').textContent = t('외부 파일 · ') + $('compatibility').textContent
  }, 'change')
  return async function select(id) {
    local = null
    clear()
    $('bundle').disabled = $('referenceRun').disabled = $('comparisonFile').disabled = true
    $('referenceRun').replaceChildren(new Option(t('다른 기록 선택'),''), ...Array.from($('runs').options)
      .filter(option => option.value && option.value !== id).map(option => new Option(option.text,option.value)))
    if (!id) return
    try {
      local = await api('bundle',{id})
      draw()
      $('bundle').disabled = $('referenceRun').disabled = $('comparisonFile').disabled = false
    } catch (error) {
      local = null
      $('compatibility').textContent = error.message
    }
  }
}
