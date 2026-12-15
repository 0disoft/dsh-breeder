export function summary(bundle) {
  const meta = bundle?.['manifest.json']
  const rows = bundle?.['evaluation-summary.json']
  const number = n => n === null || (Number.isFinite(n) && n >= 0)
  if (meta?.format !== 'breeder-review-v1' || typeof meta.version !== 'string' || meta.version.length > 32 ||
      !['smoke','standard','repair'].includes(meta.suite) || !/^[a-f0-9]{64}$/.test(meta.conditions) ||
      !Array.isArray(rows) || !rows.length || rows.length > 32 || rows.some(row => !row ||
        typeof row.strategy !== 'string' || row.strategy.length > 160 || !Number.isSafeInteger(row.total) || row.total < 1 ||
        !Number.isSafeInteger(row.passed) || row.passed < 0 || row.passed > row.total ||
        ![row.tokens,row.p95,row.regression].every(number) || row.regression > 1)) {
    throw Error('유효한 Breeder 비교 패키지를 선택하세요.')
  }
  return { meta, rows }
}

export function comparison({ $, api, bind, download }) {
  let local, other
  const percent = n => n === null ? '—' : (n * 100).toFixed(1) + '%'
  function draw() {
    const body = $('comparison').querySelector('tbody')
    body.replaceChildren()
    $('comparison').hidden = !local
    $('compatibility').textContent = ''
    if (!local) return
    const base = summary(local)
    if (other) $('compatibility').textContent = other.meta.conditions === base.meta.conditions ?
      '검증 조건 일치 · 비교 실험은 참고용입니다.' : '검증 조건이 다릅니다. 성능 차이를 버전 변경의 효과로 볼 수 없습니다.'
    for (const [name,data] of [['기준',base],['비교',other]]) {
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
    other = summary(await api('bundle',{id}))
    $('referenceRun').value = id
    draw()
  }, 'change')
  bind('comparisonFile', async () => {
    const file = $('comparisonFile').files[0]
    clear()
    if (!file || file.size > 2000000) throw Error('2MB 이하의 비교 패키지를 선택하세요.')
    other = summary(JSON.parse(await file.text()))
    draw()
    $('compatibility').textContent = '외부 파일 · ' + $('compatibility').textContent
  }, 'change')
  return async function select(id) {
    local = null
    clear()
    $('bundle').disabled = $('referenceRun').disabled = $('comparisonFile').disabled = true
    $('referenceRun').replaceChildren(new Option('다른 기록 선택',''), ...Array.from($('runs').options)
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
