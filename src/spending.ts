import type { Usage } from './index'

export type Role = 'worker' | 'optimizer' | 'judge' | 'harness'
type Prices = { inputPrice: number; outputPrice: number }
export type Limits = { requests: number; tokens?: number; cost?: number; inputPrice?: number; outputPrice?: number; rates?: Partial<Record<Role, Prices>> }
export type Ledger = Partial<Record<Role, { requests:number; input:number; output:number; unknown:number; usd:number | null }>>
export class Spending {
  requests = 0
  tokens = 0
  cost = 0
  ledger: Ledger = {}
  constructor(readonly limits: Limits) {
    for (const [key, value] of Object.entries(limits)) {
      if (key === 'rates') continue
      if (value !== undefined && (!Number.isFinite(value) || Number(value) <= 0 ||
        (['requests', 'tokens'].includes(key) && !Number.isSafeInteger(value)))) throw Error('Invalid limit: ' + key)
    }
    for (const rate of Object.values(limits.rates ?? {})) {
      if (![rate.inputPrice,rate.outputPrice].every(n => Number.isFinite(n) && n > 0)) throw Error('역할별 입력·출력 단가를 모두 확인하세요.')
    }
    if (limits.cost !== undefined && (!limits.inputPrice || !limits.outputPrice)) {
      throw Error('--max-cost requires --input-price and --output-price (USD per million tokens)')
    }
  }
  reserve(input: number, output: number, role: Role = 'worker', count = 1) {
    if (![input,output,count].every(n => Number.isSafeInteger(n) && n >= 0) || !count) throw Error('Invalid reservation')
    const { requests, tokens, cost } = this.limits
    const { inputPrice, outputPrice } = this.limits.rates?.[role] ?? this.limits
    const priced = !!inputPrice && !!outputPrice
    const price = (a: number, b: number) => priced ? (a * inputPrice! + b * outputPrice!) / 1e6 : 0
    const reserved = price(input, output)
    if (this.requests + count > requests || this.tokens + input + output > (tokens ?? Infinity) ||
        this.cost + reserved > (cost ?? Infinity)) throw Error('Request, token or cost limit reached')
    const row = this.ledger[role] ??= {requests:0, input:0, output:0, unknown:0, usd:priced ? 0 : null}
    row.requests += count
    row.unknown += count
    this.requests += count
    this.tokens += input + output
    this.cost += reserved
    let settled = false
    return (usage: Usage | null, actual = count) => {
      if (settled) throw Error('Already settled')
      if (!Number.isSafeInteger(actual) || actual < 1 || actual > count) throw Error('Invalid request count')
      settled = true
      row.requests -= count - actual
      this.requests -= count - actual
      row.unknown -= count - actual
      if (!usage || ![usage.inputTokens,usage.outputTokens].every(n => Number.isSafeInteger(n) && n >= 0)) return
      row.unknown -= actual
      row.input += usage.inputTokens
      row.output += usage.outputTokens
      if (priced) row.usd = price(row.input,row.output)
      this.tokens += usage.inputTokens + usage.outputTokens - input - output
      this.cost += price(usage.inputTokens,usage.outputTokens) - reserved
    }
  }
}
