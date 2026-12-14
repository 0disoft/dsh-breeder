import { tasks, type Task } from './tasks'

export const discovery: Task[] = [
  ...tasks,
  {
    id: 'hour-wrap',
    prompt: '정수 시간만 받고 음수도 0~23시로 순환시키세요.',
    variants: {
      original: n => typeof n === 'number' ? n % 24 : null,
      wrap: n => typeof n === 'number' && Number.isInteger(n) ? ((n % 24) + 24) % 24 : null,
    },
    checks: [['negative', -25, 23], ['midnight', 24, 0], ['noon', 12, 12], ['fraction', 1.5, null]],
  },
  {
    id: 'line-count',
    prompt: '문자열을 LF로 나눈 줄 수를 구하세요. 빈 문자열은 0줄, 나머지 타입은 거부하세요.',
    variants: {
      original: s => typeof s === 'string' ? s.split('\n').length : null,
      count: s => typeof s !== 'string' ? null : s === '' ? 0 : s.split('\n').length,
    },
    checks: [['empty', '', 0], ['trailing', 'a\n', 2], ['space', ' ', 1], ['null', null, null]],
  },
  {
    id: 'seconds',
    prompt: '음수가 아닌 숫자만 받아 밀리초를 초로 올림하세요.',
    variants: {
      original: n => typeof n === 'number' ? Math.round(n / 1000) : null,
      ceil: n => typeof n === 'number' && n >= 0 ? Math.ceil(n / 1000) : null,
    },
    checks: [['partial', 1001, 2], ['exact', 2000, 2], ['zero', 0, 0], ['negative', -1, null]],
  },
]

// These tasks are never passed to the discovery runner.
export const holdout: Task[] = [
  {
    id: 'hex-byte',
    prompt: '정확히 두 자리인 16진수 문자열만 정수로 변환하세요.',
    variants: {
      original: s => typeof s === 'string' ? parseInt(s, 16) : null,
      byte: s => typeof s === 'string' && /^[a-f0-9]{2}$/i.test(s) ? parseInt(s, 16) : null,
    },
    checks: [['zero', '00', 0], ['mixed', 'Ff', 255], ['short', '1', null], ['invalid', '1x', null]],
  },
  {
    id: 'leap-year',
    prompt: '양의 정수 연도만 받아 그레고리력 윤년이면 1, 평년이면 0을 반환하세요.',
    variants: {
      original: n => typeof n === 'number' ? Number(n % 4 === 0) : null,
      gregorian: n => {
        if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) return null
        return Number(n % 4 === 0 && (n % 100 !== 0 || n % 400 === 0))
      },
    },
    checks: [['century', 1900, 0], ['four-century', 2000, 1], ['ordinary', 2025, 0], ['zero', 0, null]],
  },
  {
    id: 'word-count',
    prompt: '문자열에서 공백 문자로 구분된 단어 수를 구하세요. 다른 타입은 거부하세요.',
    variants: {
      original: s => typeof s === 'string' ? s.split(' ').length : null,
      words: s => typeof s === 'string' ? (s.match(/[^\s]+/g) ?? []).length : null,
    },
    checks: [['empty', '   ', 0], ['tabs', 'a\tb c', 3], ['one', '가', 1], ['number', 2, null]],
  },
  {
    id: 'port',
    prompt: '1부터 65535까지 정수인 숫자만 그대로 반환하세요.',
    variants: {
      original: n => typeof n === 'number' && n > 0 ? n : null,
      valid: n => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null,
    },
    checks: [['first', 1, 1], ['last', 65535, 65535], ['overflow', 65536, null], ['fraction', 1.2, null]],
  },
]
