import { createHmac, randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { appendFileSync, mkdirSync, existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { digest } from '../src/project-state'
import { TrialFailure, type FailureKind, type TrialDriver, type RecordRow } from '../src/benchmark'
import type { Propose } from '../src/evolve'
import type { Spending } from '../src/spending'

// Reconstruct the search by replaying only the ordered, graded prefix. Never cache model text.
type Entry = { retry?: FailureKind; key: string; row?: RecordRow; proposal?: Awaited<ReturnType<Propose>> }
export function checkpoint(dir: string, config: object, spending: Spending, offline = false) {
  const file = join(dir, 'checkpoint.json')
  const events = join(dir, 'events.jsonl')
  const signature = digest(JSON.stringify({ dir, config, offline }))
  const keys = join(homedir(), '.dsh-breeder')
  const path = join(keys, 'checkpoint.key')
  if (!offline && !existsSync(path)) {
    mkdirSync(keys, { recursive: true, mode: 0o700 })
    writeFileSync(path, randomBytes(32), { flag: 'wx', mode: 0o600 })
  }
  const secret = offline ? signature : readFileSync(path)
  const sign = (payload: string) => createHmac('sha256', secret).update(payload).digest('hex')
  let chain = signature
  const entries: Entry[] = []
  if (existsSync(file)) {
    const { payload, mac } = JSON.parse(readFileSync(file, 'utf8'))
    if (!payload || sign(payload) !== mac) throw Error('Invalid checkpoint signature')
    const saved = JSON.parse(payload)
    if (saved.signature !== signature || saved.pending || existsSync(join(dir, 'records.json'))) {
      throw Error('Configuration mismatch, unfinished request or completed experiment')
    }
    if (existsSync(events)) {
      for (const line of readFileSync(events, 'utf8').trimEnd().split('\n')) {
        chain = digest(chain + line)
        entries.push(JSON.parse(line))
      }
    }
    if (chain !== saved.chain || entries.length !== saved.count) throw Error('Invalid checkpoint events')
    spending.requests = saved.requests
    spending.tokens = saved.tokens
    spending.cost = saved.cost
  }
  const restored = entries.length
  let cursor = 0
  function save(pending: boolean, entry?: Entry) {
    if (entry) {
      const line = JSON.stringify(entry)
      appendFileSync(events, line + '\n', { mode: 0o600 })
      chain = digest(chain + line)
      entries.push(entry)
    }
    const { requests, tokens, cost } = spending
    const payload = JSON.stringify({ signature, pending, chain, count: entries.length, requests, tokens, cost })
    writeFileSync(file + '.tmp', JSON.stringify({ payload, mac: sign(payload) }), { mode: 0o600 })
    renameSync(file + '.tmp', file)
  }
  function next(input: object) {
    const key = digest(JSON.stringify(input))
    const entry = cursor < restored ? entries[cursor++] : undefined
    if (entry && entry.key !== key) throw Error('Checkpoint diverged')
    return { entry, key }
  }
  let trialKey = ''
  return {
    verify() {
      if (cursor !== restored) throw Error('Incomplete checkpoint replay')
    },
    markPending() { save(true) },
    async advisory(call: () => Promise<string>) {
      save(true)
      try { return await call() } catch { return 'unavailable' }
    },
    driver(execute: TrialDriver): TrialDriver {
      return async request => {
        const { entry, key } = next(request)
        if (entry) {
          if (!entry.row) throw Error('Missing trial')
          return { restored: entry.row }
        }
        trialKey = key
        if (!offline) save(true)
        return execute(request)
      }
    },
    progress(row: RecordRow) {
      if (!trialKey) return
      save(false, { key: trialKey, row })
      trialKey = ''
    },
    proposer(propose: Propose): Propose {
      return async feedback => {
        const { entry, key } = next(feedback)
        if (entry) {
          if (entry.retry) throw new TrialFailure(entry.retry)
          if (!entry.proposal) throw Error('Missing proposal')
          return entry.proposal
        }
        if (!offline) save(true)
        let proposal
        try { proposal = await propose(feedback) }
        catch (error) {
          if (error instanceof TrialFailure && error.retryable) save(false, { key, retry: error.kind })
          throw error
        }
        if (feedback.choices.some(choice => choice.id === proposal.id)) {
          save(false, { key, proposal })
        }
        return proposal
      }
    },
  }
}
