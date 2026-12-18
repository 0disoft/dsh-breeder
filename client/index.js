window.__ModuleLoader__.load({
  id: 'dsh-breeder',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const sources = {
      baseline: '기본값', default: '내장 지침', project: '프로젝트 승인',
      policy: '모델별 승인', compare: '실사용 비교', route: '비교 결과 적용',
    }

    function Comparisons({ data, busy, rate }) {
      const [page, setPage] = React.useState(0)
      const pages = Math.ceil(data.rows.length / 10)
      const index = Math.min(page, Math.max(0, pages - 1))
      const ratings = { both: '둘 다 성공', full: '항상 검토만 성공', auto: '조건부만 성공', neither: '둘 다 실패' }
      return h('section', null,
        h('h3', null, '현재 세션의 검토 비교'),
        ...data.summary.split('\n').map((line, i) => h('p', { key: i }, line)),
        pages > 0 && h('table', null,
          h('thead', null, h('tr', null, ...['비교 코드', '항상 검토 토큰', '조건부 토큰', '평가'].map(label =>
            h('th', { key: label, scope: 'col' }, label)))),
          h('tbody', null, ...data.rows.slice(index * 10, index * 10 + 10).map(row =>
            h('tr', { key: row.code },
              h('th', { scope: 'row' }, row.code, row.identical && ' · 동일'),
              h('td', null, row.fullTokens), h('td', null, row.autoTokens),
              h('td', null, h('select', {
                'aria-label': row.code + ' 평가', disabled: busy, value: row.rating ?? '',
                onChange: event => rate(row, event.target.value),
              }, h('option', { value: '', disabled: true }, '미평가'),
              ...Object.entries(ratings).filter(([value]) => !row.identical || ['both', 'neither'].includes(value))
                .map(([value, label]) => h('option', { key: value, value }, label)))))))),
        pages > 1 && h('nav', null,
          h('button', { disabled: busy || !index, onClick: () => setPage(index - 1) }, '이전'),
          ' ' + (index + 1) + ' / ' + pages + ' ',
          h('button', { disabled: busy || index + 1 >= pages, onClick: () => setPage(index + 1) }, '다음')))
    }

    function Project({ sessionId, connection }) {
      const [state, setState] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState('')
      const generation = React.useRef(0)
      async function request(payload = { action: 'read' }) {
        const current = ++generation.current
        setBusy(true)
        setError('')
        try {
          const result = await connection.rpc.call('/api', 'dsh-breeder-settings', { sessionId, ...payload })
          if (current !== generation.current) return
          if (!result.ok) throw Error()
          setState(result.value)
        } catch {
          if (current === generation.current) {
            setState(null)
            setError('프로젝트 설정을 확인할 수 없어요. 세션을 확인하고 새로고침하세요.')
          }
        } finally {
          if (current === generation.current) setBusy(false)
        }
      }
      React.useEffect(() => {
        request()
        return () => { generation.current++ }
      }, [sessionId, connection])
      const last = state?.last
      return h('section', { 'aria-busy': busy },
        h('h2', null, state?.project ?? 'Breeder'),
        error && h('p', { role: 'alert' }, error),
        state && h(React.Fragment, null,
          h('label', null, h('input', {
            type: 'checkbox', checked: state.enabled, disabled: busy, onChange: () => request({ action: 'save', key: state.key, previous: state.enabled, enabled: !state.enabled }),
          }), ' 호환되는 내장 기본 지침 자동 적용'),
          h('p', null, '변경 사항은 다음 대화 턴부터 적용돼요.'),
          h('h3', null, '마지막 시스템 지침'),
          h('p', null, last ? [last.model, sources[last.source], last.strategy].filter(Boolean).join(' · ')
            : '이 세션에서 확인한 지침이 없어요.'),
          h('h3', null, '배포된 내장 지침'),
          state.policies.length ? h('ul', null, state.policies.map(p =>
            h('li', { key: p.model + ':' + p.task }, [p.model, p.task, p.strategy, p.release].join(' · '))))
            : h('p', null, '이번 버전에 포함된 내장 지침이 없어요.'),
          state.comparisons && h(Comparisons, {
            data: state.comparisons, busy,
            rate: (row, rating) => request({ action: 'rate', key: state.key, code: row.code, previous: row.rating, rating }),
          }),
          h('h3', null, '텍스트 검토'),
          h('p', null, '/breeder review 요청문 · 확인 후 계정 Flash 1214로 초안과 검토를 실행하고 필요할 때만 수정해요. 최대 3회 호출합니다.'),
          h('p', null, '/breeder review --auto 요청문 · 짧은 문장 변환은 1회만 호출해요. 실행 전에 선택 이유를 확인하세요.'),
          h('p', null, '/breeder review --compare 요청문 · 같은 초안으로 두 방식의 답변과 사용량을 비교해요. 최대 3회 호출합니다.'),
          h('p', null, '/breeder review --stats · 현재 세션의 비교 통계와 사용자 평가를 확인해요.'),
          h('p', null, '실험과 승인 정책은 대화창에서 /breeder 명령으로 관리하세요.')),
        h('button', { type: 'button', disabled: busy, onClick: () => request() }, busy ? '처리 중…' : '새로고침'))
    }

    function Page({ ctx }) {
      const current = ctx.uiSession.adapter.current
      const sessionId = React.useSyncExternalStore(listener => current.subscribe(listener), () => current.getSnapshot().key)
      return sessionId ? h(Project, { key: sessionId, sessionId, connection: ctx.connection })
        : h('p', null, '먼저 프로젝트 세션을 열어 주세요.')
    }

    return {
      inject: ['slots', 'connection', 'uiSession'],
      apply(ctx) {
        ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: 'dsh-breeder', order: 93, label: () => 'Breeder',
          inject: () => ({ ctx }),
        }, Page)))
      },
    }
  },
})
