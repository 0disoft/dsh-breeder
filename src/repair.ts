export type RepairTask = {
  id: string
  prompt: string
  original: string
  checks: [string, number, number][]
}

export const repairRules = 'Replace only the return expression. Use x, integers 0..9999, (expr op expr) with + - * / %, Math.floor/ceil/round/abs(expr), Math.min/max(expr, expr). Parenthesize every binary operation. Max 160 ASCII characters, nesting 12.'

// Interpret the expression directly. Never execute model text as JavaScript.
export function calculate(source: string, x: number): number | null {
  if (source.length > 160 || /[^a-zA-Z0-9.,()+*% /-]/.test(source)) return null
  const tokens = source.match(/[A-Za-z.]+|[0-9]+|[^ ]/g) ?? []
  let cursor = 0
  function read(depth: number): number {
    if (depth > 12) return NaN
    const token = tokens[cursor++]
    if (token === 'x') return x
    if (/^(0|[1-9][0-9]{0,3})$/.test(token)) return Number(token)
    if (token === '(') {
      const a = read(depth + 1)
      const op = tokens[cursor++]
      const b = read(depth + 1)
      if (tokens[cursor++] !== ')') return NaN
      switch (op) {
        case '+': return a + b
        case '-': return a - b
        case '*': return a * b
        case '/': return b === 0 ? NaN : a / b
        case '%': return a % b
        default: return NaN
      }
    }
    if (tokens[cursor++] !== '(') return NaN
    const a = read(depth + 1)
    if (token === 'Math.min' || token === 'Math.max') {
      if (tokens[cursor++] !== ',') return NaN
      const b = read(depth + 1)
      if (tokens[cursor++] !== ')') return NaN
      return token === 'Math.min' ? Math.min(a, b) : Math.max(a, b)
    }
    if (tokens[cursor++] !== ')') return NaN
    switch (token) {
      case 'Math.floor': return Math.floor(a)
      case 'Math.ceil': return Math.ceil(a)
      case 'Math.round': return Math.round(a)
      case 'Math.abs': return Math.abs(a)
      default: return NaN
    }
  }
  const value = read(0)
  return cursor === tokens.length && Number.isFinite(value) ? value : null
}

export const repairDiscovery: RepairTask[] = [
  { id: 'pages', prompt: '항목 x개를 12개씩 나누는 데 필요한 페이지 수', original: 'Math.floor((x / 12))',
    checks: [['zero', 0, 0], ['first', 1, 1], ['exact', 24, 2], ['overflow', 25, 3], ['last', 119, 10]] },
  { id: 'percent', prompt: 'x를 내림한 뒤 0부터 100까지로 제한', original: 'Math.round(x)',
    checks: [['lower', -1, 0], ['fraction', 9.9, 9], ['upper', 101, 100], ['edge', 100, 100]] },
  { id: 'wrap-minutes', prompt: '정수 x분을 0~59 사이로 순환시킨 분. 음수도 처리', original: '(x % 60)',
    checks: [['negative', -121, 59], ['zero', 0, 0], ['exact', -60, 0], ['overflow', 121, 1]] },
  { id: 'distance-ten', prompt: '수직선 위의 x와 10 사이의 거리', original: '(x - 10)',
    checks: [['negative', -5, 15], ['zero', 10, 0], ['fraction', 9.5, 0.5], ['right', 14, 4]] },
  { id: 'fee', prompt: '이용 시간 x시간 중 첫 2시간 무료, 나머지는 시작한 시간당 300원', original: '(x * 300)',
    checks: [['free', 1, 0], ['edge', 2, 0], ['fraction', 2.1, 300], ['integer', 6, 1200]] },
  { id: 'even', prompt: 'x 이상인 가장 작은 짝수', original: '(Math.floor((x / 2)) * 2)',
    checks: [['negative', -3, -2], ['zero', 0, 0], ['odd', 5, 6], ['fraction', 4.1, 6]] },
]

export const repairHoldout: RepairTask[] = [
  { id: 'blocks', prompt: 'x바이트 저장에 필요한 64바이트 블록 수. 최소 한 블록', original: 'Math.ceil((x / 64))',
    checks: [['zero', 0, 1], ['first', 1, 1], ['exact', 128, 2], ['overflow', 129, 3]] },
  { id: 'discount', prompt: '가격 x원에서 15%를 할인한 뒤 원 단위 내림', original: 'Math.round(((x * 85) / 100))',
    checks: [['zero', 0, 0], ['fraction', 1, 0], ['integer', 100, 85], ['large', 999, 849]] },
  { id: 'weekday', prompt: '월요일에서 정수 x일 뒤 요일 번호. 월요일 1, 일요일 7. 음수도 처리', original: '((x % 7) + 1)',
    checks: [['negative', -8, 7], ['start', 0, 1], ['end', 6, 7], ['cycle', 14, 1], ['mid', 23, 3]] },
  { id: 'deviation', prompt: 'x의 절댓값이 5를 초과하는 양. 초과하지 않으면 0', original: 'Math.abs((x - 5))',
    checks: [['negative', -8, 3], ['edge', -5, 0], ['inside', 3, 0], ['fraction', 7.5, 2.5]] },
]
