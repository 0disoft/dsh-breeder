import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { digest } from '../src/project-state'
import type { TrialDriver, RecordRow } from '../src/benchmark'
import type { Propose } from '../src/evolve'
import type { Spending } from '../src/spending'

// Reconstruct the search by replaying only the ordered, graded prefix. Never cache model text.
type Entry = { key: string; row?: RecordRow; proposal?: Awaited<ReturnType<Propose>> }
export function checkpoint(dir: string, config: object, spending: Spending, offline = false) {
  const file = join(dir, 'checkpoint.json')
  const signature = digest(JSON.stringify(config))
  let entries: Entry[] = []
  if (existsSync(file)) {
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    if (saved.signature !== signature || (saved.pending && !offline) || existsSync(join(dir, 'records.json'))) {
      throw Error('Configuration mismatch, unfinished request or completed experiment')
    }
    entries = saved.entries
    spending.requests = saved.requests
    spending.tokens = saved.tokens
    spending.cost = saved.cost
  }
  let cursor = 0
  function save(pending: boolean) {
    const { requests, tokens, cost } = spending
    writeFileSync(file + '.tmp', JSON.stringify({ signature, pending, entries, requests, tokens, cost }), { mode: 0o600 })
    renameSync(file + '.tmp', file)
  }
  function next(input: object) {
    const key = digest(JSON.stringify(input))
    const entry = entries[cursor++]
    if (entry && entry.key !== key) throw Error('Checkpoint diverged')
    return { entry, key }
  }
  let trialKey = ''
  return {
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
      if (!trialKey || row.status === 'error') return
      entries.push({ key: trialKey, row })
      trialKey = ''
      save(false)
    },
    proposer(propose: Propose): Propose {
      return async feedback => {
        const { entry, key } = next(feedback)
        if (entry) {
          if (!entry.proposal) throw Error('Missing proposal')
          return entry.proposal
        }
        if (!offline) save(true)
        const proposal = await propose(feedback)
        if (feedback.choices.some(choice => choice.id === proposal.id)) {
          entries.push({ key, proposal })
          save(false)
        }
        return proposal
      }
    },
  }
}
