export function overview($, result, demo) {
  $('overviewStrategy').textContent = result.strategy || '복구 필요'
  const { current, prior } = result.trend
  const change = current.total && prior.total ? '이전 대비 ' + ((current.rate - prior.rate) * 100).toFixed(1) + '%p' : '비교할 확인 기록 부족'
  const action = result.running ? '실험 진행 중' : !result.strategy ? '전략 탭에서 복구하세요.' :
    result.pending.length ? '미확인 결과 ' + result.pending.length + '건을 확인하세요.' :
    result.changes.length ? '재실험 제안을 검토하세요.' : result.ids.length ? '전략 탭에서 검증 결과를 확인하세요.' : '실험을 시작하세요.'
  $('overviewAction').textContent = (demo ? '오프라인 연습' : change) + ' · ' + action
}
