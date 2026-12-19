export type UsageSummary = { calls: number; tokens: number; ms: number }
export type StopReason = 'cancelled' | 'timeout' | 'limit' | 'failed'

export function stopReason(error: unknown): StopReason {
  if (error instanceof Error) {
    if (error.name === 'TimeoutError') return 'timeout'
    if (error.name === 'AbortError') return 'cancelled'
    if (error.message === 'Graph call limit reached' || error.message === 'Graph execution limit reached') return 'limit'
  }
  return 'failed'
}

export function reviewBudget(limit: number) {
  const start = performance.now()
  let calls = 0
  let tokens = 0
  return {
    begin() {
      if (calls >= limit) throw Error('Graph call limit reached')
      calls++
    },
    record(count: number) { tokens += count },
    snapshot(): UsageSummary {
      return { calls, tokens, ms: Math.round(performance.now() - start) }
    },
  }
}
