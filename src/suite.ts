import { repairDiscovery, repairHoldout } from './repair'
import { extraDiscovery, extraHoldout } from './extra-tasks'
import { tasks, type EvaluationTask, type Task } from './tasks'

export const discovery: Task[] = [
  ...tasks,
  {
    id: 'hour-wrap',
    prompt: '정수 시간만 받고 음수도 0~23시로 순환시키세요.',
    answer: 'wrap',
    descriptions: {
      original: "Use the signed remainder modulo 24",
      wrap: "Normalize integer remainders to [0,24)",
      alternative: "Take absolute value before remainder",
    },
    variants: {
      original: n => typeof n === 'number' ? n % 24 : null,
      wrap: n => typeof n === 'number' && Number.isInteger(n) ? ((n % 24) + 24) % 24 : null,
      alternative: n => typeof n === 'number' && Number.isInteger(n) ? Math.abs(n) % 24 : null,
    },
    checks: [['negative', -25, 23], ['midnight', 24, 0], ['noon', 12, 12], ['fraction', 1.5, null]],
  },
  {
    id: 'line-count',
    prompt: '문자열을 LF로 나눈 줄 수를 구하세요. 빈 문자열은 0줄, 나머지 타입은 거부하세요.',
    answer: 'count',
    descriptions: {
      original: "Number of LF-separated segments",
      count: "Number of LF-separated segments unless empty",
      alternative: "Number of nonempty LF-separated segments",
    },
    variants: {
      original: s => typeof s === 'string' ? s.split('\n').length : null,
      count: s => typeof s !== 'string' ? null : s === '' ? 0 : s.split('\n').length,
      alternative: s => typeof s === 'string' ? s.split('\n').filter(Boolean).length : null,
    },
    checks: [['empty', '', 0], ['trailing', 'a\n', 2], ['space', ' ', 1], ['null', null, null]],
  },
  {
    id: 'seconds',
    prompt: '음수가 아닌 숫자만 받아 밀리초를 초로 올림하세요.',
    answer: 'ceil',
    descriptions: {
      original: "Round milliseconds divided by 1000 to nearest",
      ceil: "Ceiling of nonnegative milliseconds divided by 1000",
      alternative: "Floor of nonnegative milliseconds divided by 1000",
    },
    variants: {
      original: n => typeof n === 'number' ? Math.round(n / 1000) : null,
      ceil: n => typeof n === 'number' && n >= 0 ? Math.ceil(n / 1000) : null,
      alternative: n => typeof n === 'number' && n >= 0 ? Math.floor(n / 1000) : null,
    },
    checks: [['partial', 1001, 2], ['exact', 2000, 2], ['zero', 0, 0], ['negative', -1, null]],
  },
]

// These tasks are never passed to the discovery runner.
export const holdout: Task[] = [
  {
    id: 'hex-byte',
    prompt: '정확히 두 자리인 16진수 문자열만 정수로 변환하세요.',
    answer: 'byte',
    descriptions: {
      original: "Parse the longest base-16 prefix",
      byte: "Parse two hexadecimal digits in either case",
      alternative: "Parse two uppercase hexadecimal digits",
    },
    variants: {
      original: s => typeof s === 'string' ? parseInt(s, 16) : null,
      byte: s => typeof s === 'string' && /^[a-f0-9]{2}$/i.test(s) ? parseInt(s, 16) : null,
      alternative: s => typeof s === 'string' && /^[A-F0-9]{2}$/.test(s) ? parseInt(s, 16) : null,
    },
    checks: [['zero', '00', 0], ['mixed', 'Ff', 255], ['short', '1', null], ['invalid', '1x', null]],
  },
  {
    id: 'leap-year',
    prompt: '양의 정수 연도만 받아 그레고리력 윤년이면 1, 평년이면 0을 반환하세요.',
    answer: 'gregorian',
    descriptions: {
      original: "Divisibility by four",
      gregorian: "Divisibility by four excluding centuries except multiples of 400",
      alternative: "Divisibility by four excluding all centuries",
    },
    variants: {
      original: n => typeof n === 'number' ? Number(n % 4 === 0) : null,
      gregorian: n => {
        if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) return null
        return Number(n % 4 === 0 && (n % 100 !== 0 || n % 400 === 0))
      },
      alternative: n => typeof n === 'number' && Number.isInteger(n) && n > 0 ? Number(n % 4 === 0 && n % 100 !== 0) : null,
    },
    checks: [['century', 1900, 0], ['four-century', 2000, 1], ['ordinary', 2025, 0], ['zero', 0, null]],
  },
  {
    id: 'word-count',
    prompt: '문자열에서 공백 문자로 구분된 단어 수를 구하세요. 다른 타입은 거부하세요.',
    answer: 'words',
    descriptions: {
      original: "Count segments split on a single space",
      words: "Count sequences of non-whitespace characters",
      alternative: "Count nonempty segments split on spaces",
    },
    variants: {
      original: s => typeof s === 'string' ? s.split(' ').length : null,
      words: s => typeof s === 'string' ? (s.match(/[^\s]+/g) ?? []).length : null,
      alternative: s => typeof s === 'string' ? s.split(' ').filter(Boolean).length : null,
    },
    checks: [['empty', '   ', 0], ['tabs', 'a\tb c', 3], ['one', '가', 1], ['number', 2, null]],
  },
  {
    id: 'port',
    prompt: '1부터 65535까지 정수인 숫자만 그대로 반환하세요.',
    answer: 'valid',
    descriptions: {
      original: "Accept positive numbers",
      valid: "Accept integers in the closed interval [1,65535]",
      alternative: "Accept integers in the half-open interval [1,65535)",
    },
    variants: {
      original: n => typeof n === 'number' && n > 0 ? n : null,
      valid: n => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null,
      alternative: n => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n < 65535 ? n : null,
    },
    checks: [['first', 1, 1], ['last', 65535, 65535], ['overflow', 65536, null], ['fraction', 1.2, null]],
  },
]

export type Suite = 'smoke' | 'standard' | 'repair'
export function suiteFor(name?: 'smoke' | 'standard'): { discovery: Task[]; holdout: Task[] }
export function suiteFor(name?: Suite): { discovery: EvaluationTask[]; holdout: EvaluationTask[] }
export function suiteFor(name: Suite = 'smoke') {
  if (name === 'repair') return { discovery: repairDiscovery, holdout: repairHoldout }
  if (name === 'smoke') return { discovery, holdout }
  if (name === 'standard') return {
    discovery: [...discovery, ...extraDiscovery],
    holdout: [...holdout, ...extraHoldout],
  }
  throw Error('Unknown suite: choose smoke, standard or repair')
}
