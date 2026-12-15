import { goals, type Goal } from './objective'
import { requestPlan, type Settings } from './evolve'
import { Spending } from './spending'
import { suiteFor } from './suite'
import { deployment, type State, digest } from './project-state'

export const numberFlags = ['concurrency', 'seed', 'budget', 'validation-repeats', 'retry-reserve', 'max-requests', 'max-tokens', 'max-cost', 'input-price', 'output-price', 'optimizer-input-price', 'optimizer-output-price', 'judge-input-price', 'judge-output-price', 'harness-input-price', 'harness-output-price'] as const
export const modelFlags = ['model', 'optimizer', 'judge'] as const
type Input = Partial<Record<typeof numberFlags[number] | typeof modelFlags[number] | 'suite' | 'goal' | 'rules' | 'adaptive' | 'portfolio', string>>
export const nativeEndpoint = 'https://api.deepseek.com/chat/completions'

// Endpoints and credentials come from the server environment only, never from the browser.
export function roleConfig(role: 'worker' | 'optimizer' | 'judge', model: string, env = process.env) {
  if (typeof model !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,159}$/.test(model) || model === 'offline-replay') throw Error('모델 ID를 확인하세요.')
  const prefix = 'BREEDER_' + role.toUpperCase()
  const base = env[prefix + '_BASE_URL']
  if (!base) return { model, endpoint: nativeEndpoint, credential: 'DEEPSEEK_API_KEY' }
  const url = new URL(base)
  if (url.username || url.password || url.search || url.hash || (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)))) throw Error('API 주소는 HTTPS 또는 로컬 주소여야 합니다.')
  return { model, endpoint: url.href.replace(/\/+$/, '') + '/chat/completions', credential: prefix + '_API_KEY' }
}

export function experimentPlan(input: Input, current?: Settings['current'], projectSpec?: Settings['projectSpec'], state?: State | null) {
  const suite = input.suite ?? 'smoke'
  if (suite !== 'smoke' && suite !== 'standard' && suite !== 'repair') throw Error('평가 세트를 확인하세요.')
  const number = (key: typeof numberFlags[number]) => input[key] === undefined ? undefined : Number(input[key])
  const offline = input.model === undefined
  if (offline && (input.optimizer !== undefined || input.judge !== undefined)) throw Error('작업 모델이 필요합니다.')
  const worker = offline ? undefined : roleConfig('worker', input.model!)
  const roles = worker ? { worker, optimizer: input.optimizer === undefined ? worker : roleConfig('optimizer', input.optimizer),
    judge: input.judge === undefined ? undefined : roleConfig('judge', input.judge) } : undefined
  if (projectSpec && worker && (worker.endpoint !== nativeEndpoint || !/^[a-zA-Z0-9._-]{1,80}$/.test(worker.model))) {
    throw Error('프로젝트 하네스 검증은 기본 DeepSeek 작업 모델만 지원합니다.')
  }
  const goal = input.goal ?? 'accuracy'
  if (!goals.includes(goal as Goal)) throw Error('최적화 목표를 확인하세요.')
  if (input.rules !== undefined && !['on', 'off'].includes(input.rules)) throw Error('규칙 생성 설정을 확인하세요.')
  if (input.adaptive !== undefined && !['on','off'].includes(input.adaptive)) throw Error('Invalid search mode')
  if (input.portfolio !== undefined && !['on','off'].includes(input.portfolio)) throw Error('Invalid portfolio mode')
  const inputPrice = number('input-price'), outputPrice = number('output-price')
  const prices = inputPrice && outputPrice ? {inputPrice,outputPrice} : undefined
  if (goal === 'cost' && !prices) throw Error('비용 목표에는 작업 모델의 입력·출력 단가가 필요합니다.')
  if (offline && ['speed','cost'].includes(goal)) throw Error('속도·비용 목표는 실제 모델에서만 사용할 수 있습니다.')
  if (goal === 'stability' && (number('validation-repeats') ?? 1) < 2) throw Error('안정성 목표는 검증을 2회 이상 반복하세요.')
  const options: Settings = { prices, portfolio: input.portfolio === 'on', adaptive: input.adaptive === 'on', concurrency: number('concurrency') ?? 1, goal:goal as Goal, rules: input.rules === 'on', replay: offline, projectSpec, suite, current, timeoutMs: offline ? 10000 : 30000, seed: number('seed') ?? 42,
    budget: number('budget') ?? (suiteFor(suite).discovery.length + 1) * 3,
    retryReserve: number('retry-reserve') ?? 1, validationRepeats: number('validation-repeats') ?? 1 }
  if (!Number.isSafeInteger(options.seed)) throw Error('시드는 정수여야 합니다.')
  const limit = requestPlan(options).limit + Number(!!roles?.judge) + 16 * (projectSpec?.focus.length ?? 0) + 8 * (projectSpec?.partitions?.discovery ?? 0)
  const rates: NonNullable<import('./spending').Limits['rates']> = {}
  for (const role of ['optimizer','judge','harness'] as const) {
    const inputPrice = number(role + '-input-price' as typeof numberFlags[number])
    const outputPrice = number(role + '-output-price' as typeof numberFlags[number])
    if (inputPrice !== undefined || outputPrice !== undefined) {
      if (!inputPrice || !outputPrice) throw Error('역할별 입력·출력 단가를 모두 입력하세요.')
      rates[role] = {inputPrice,outputPrice}
    }
  }
  const spending = new Spending({ rates, requests: number('max-requests') ?? limit, tokens: number('max-tokens'),
    cost: number('max-cost'), inputPrice: number('input-price'), outputPrice: number('output-price') })
  const signature = digest(JSON.stringify({ schema: 3, project: state?.key, revision: state?.revision, deployment: state && deployment(state), options, roles, limits: spending.limits }))
  return { options, roles, spending, signature, limit: offline ? 0 : Math.min(limit, spending.limits.requests) }
}
