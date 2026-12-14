import type { Usage } from './index'

export type Limits = { requests: number; tokens?: number; cost?: number; inputPrice?: number; outputPrice?: number }
export class Spending {
  requests = 0
  tokens = 0
  cost = 0
  constructor(readonly limits: Limits) {
    for (const [key, value] of Object.entries(limits)) {
      if (value !== undefined && (!Number.isFinite(value) || value <= 0 ||
        (['requests', 'tokens'].includes(key) && !Number.isSafeInteger(value)))) throw Error('Invalid limit: ' + key)
    }
    if (limits.cost !== undefined && (!limits.inputPrice || !limits.outputPrice)) {
      throw Error('--max-cost requires --input-price and --output-price (USD per million tokens)')
    }
  }
  reserve(input: number, output: number) {
    const { requests, tokens, cost, inputPrice = 0, outputPrice = 0 } = this.limits
    const price = (a: number, b: number) => (a * inputPrice + b * outputPrice) / 1e6
    const reserved = price(input, output)
    if (this.requests >= requests || this.tokens + input + output > (tokens ?? Infinity) ||
        this.cost + reserved > (cost ?? Infinity)) throw Error('Request, token or cost limit reached')
    this.requests++
    this.tokens += input + output
    this.cost += reserved
    let settled = false
    return (usage: Usage | null) => {
      if (settled) throw Error('Already settled')
      settled = true
      if (!usage) return
      this.tokens += usage.inputTokens + usage.outputTokens - input - output
      this.cost += price(usage.inputTokens, usage.outputTokens) - reserved
    }
  }
}
