export function overview($, result, demo, t = text => text) {
  $('overviewStrategy').textContent = result.strategy || t('복구 필요')
  const { current, prior } = result.trend
  const change = current.total && prior.total ? t('이전 대비 ') + ((current.rate - prior.rate) * 100).toFixed(1) + '%p' : t('비교할 확인 기록 부족')
  const action = result.running ? t('실험 진행 중') : !result.strategy ? t('전략 탭에서 복구하세요.') :
    result.pending.length ? t('미확인 결과 ') + result.pending.length + t('건을 확인하세요.') :
    result.changes.length ? t('재실험 제안을 검토하세요.') : result.ids.length ? t('전략 탭에서 검증 결과를 확인하세요.') : t('실험을 시작하세요.')
  $('overviewAction').textContent = (demo ? t('오프라인 연습') : change) + ' · ' + action
}
