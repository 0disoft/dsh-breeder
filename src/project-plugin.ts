import { isAbsolute } from 'node:path'
import { apply as applyTrial, strategies } from './index'
export { strategies, parentIds } from './index'
import { workTypes, active, projectKey, readState, storage } from './project-state'

export const name = 'dsh-breeder-project'
export const inject = ['systemPrompt']

type Context = {
  systemPrompt: {
    section(section: {
      name: string
      order: number
      interpolate: boolean
      text(input: { session: { header: { cwd?: string } } }): string
    }): void
  }
}

export function apply(ctx: Context & Parameters<typeof applyTrial>[0], trial?: Parameters<typeof applyTrial>[1]) {
  if (trial?.sessionId) return applyTrial(ctx, trial)
  const root = storage(false)
  ctx.systemPrompt.section({
    name, order: 100, interpolate: false,
    text({ session }) {
      const cwd = session?.header?.cwd
      if (!cwd || !isAbsolute(cwd)) return ''
      try {
        const type = process.env.BREEDER_TASK_TYPE
        if (type && workTypes.includes(type)) {
          const scoped = readState(root, projectKey(cwd, type))
          if (scoped.stack.length) return strategies[active(scoped)]
        }
        const state = readState(root, projectKey(cwd))
        return strategies[active(state)]
      } catch {
        // A missing directory or stale approval must never inject an unverified instruction.
        return ''
      }
    },
  })
}
