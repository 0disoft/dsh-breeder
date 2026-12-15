import { createHmac, randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { appendFileSync, mkdirSync, existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { digest } from '../src/project-state'
import { TrialFailure, type FailureKind, type TrialDriver, type RecordRow } from '../src/benchmark'
import type { Propose } from '../src/evolve'
import type { Spending } from '../src/spending'

import { compose } from '../src/strategy'
type Entry = { discovery?: { version?: string; failures: Record<string,number> }; retry?: FailureKind; key: string; row?: RecordRow; proposal?: Awaited<ReturnType<Propose>> }
export function checkpoint(dir: string, config: object, spending: Spending, offline = false) {
  const file = join(dir, 'checkpoint.json')
  const events = join(dir, 'events.jsonl')
  const signature = digest(JSON.stringify({ schema: 3, dir, config, offline }))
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
    spending.ledger = saved.ledger ?? {}
  }
  const remaining = new Map(entries.map(entry => [entry.key, entry]))
  const pending = new Map<string, string>()
  const seen = new Set<string>()
  const occurrences = new Map<string, number>()
  if (remaining.size !== entries.length) throw Error('Duplicate checkpoint entry')
  function save(entry?: Entry) {
    if (entry) {
      const line = JSON.stringify(entry)
      appendFileSync(events, line + '\n', { mode: 0o600 })
      chain = digest(chain + line)
      entries.push(entry)
    }
    const { requests, tokens, cost } = spending
    const payload = JSON.stringify({ signature, pending: pending.size > 0, uncertain: [...pending.keys()], chain, count: entries.length, requests, tokens, cost, ledger: spending.ledger })
    writeFileSync(file + '.tmp', JSON.stringify({ payload, mac: sign(payload) }), { mode: 0o600 })
    renameSync(file + '.tmp', file)
  }
  function next(input: object, id?: string) {
    const fingerprint = digest(JSON.stringify(input))
    const occurrence = occurrences.get(fingerprint) ?? 0
    occurrences.set(fingerprint, occurrence + 1)
    const attempt = id ?? fingerprint + ':' + occurrence
    if (seen.has(attempt)) throw Error('Duplicate execution')
    seen.add(attempt)
    const key = digest(JSON.stringify([attempt, fingerprint]))
    const entry = remaining.get(key)
    if (entry) remaining.delete(key)
    else {
      if (remaining.size) throw Error('Checkpoint diverged')
      pending.set(attempt, key)
      if (!offline) save()
    }
    return { entry, key, attempt }
  }
  function finish(attempt: string, entry: Entry) {
    if (pending.get(attempt) !== entry.key) throw Error('Duplicate or unmatched completion')
    pending.delete(attempt)
    save(entry)
  }
  return {
    verify() {
      if (remaining.size || pending.size) throw Error('Incomplete checkpoint replay')
    },
    async discovery(call: () => Promise<NonNullable<Entry['discovery']>>) {
      const {entry,key,attempt} = next({phase:'project-discovery'})
      if (entry?.discovery) return entry.discovery
      const discovery = await call()
      finish(attempt,{key,discovery})
      return discovery
    },
    markPending() { pending.set('harness', 'reserved'); save() },
    async advisory(call: () => Promise<string>) {
      pending.set('judge', 'reserved')
      save()
      try { return await call() } catch { return 'unavailable' }
    },
    driver(execute: TrialDriver): TrialDriver {
      return async request => {
        if (!request.attemptId) throw Error('Missing attempt ID')
        const { entry } = next(request, request.attemptId)
        if (entry) {
          if (!entry.row) throw Error('Missing trial')
          return { restored: entry.row }
        }
        return execute(request)
      }
    },
    progress(row: RecordRow) {
      const key = row.attemptId && pending.get(row.attemptId)
      if (!key || !row.attemptId) throw Error('Unmatched trial')
      finish(row.attemptId, { key, row })
    },
    proposer(propose: Propose): Propose {
      return async feedback => {
        const { entry, key, attempt } = next(feedback)
        if (entry) {
          if (entry.retry) throw new TrialFailure(entry.retry)
          if (!entry.proposal) throw Error('Missing proposal')
          return entry.proposal
        }
        let proposal
        try { proposal = await propose(feedback) }
        catch (error) {
          if (error instanceof TrialFailure && error.retryable) finish(attempt, { key, retry: error.kind })
          throw error
        }
        const base = feedback.choices.find(choice => choice.id === proposal.id)
        if (base && (proposal.steps === undefined || compose(base, proposal.steps))) {
          finish(attempt, { key, proposal })
        } else finish(attempt, { key, proposal: { id: null, usage: proposal.usage } })
        return proposal
      }
    },
  }
}
