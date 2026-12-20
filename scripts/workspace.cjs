const { isDeepStrictEqual } = require('node:util')
const { check } = require('./isolate.cjs')

function workspace(initial, example) {
  const files = { ...initial }
  const events = []
  async function inspect(names) {
    if (!Array.isArray(names) || !names.length || names.length > 8 ||
        new Set(names).size !== names.length ||
        names.some(name => typeof name !== 'string' || !Object.hasOwn(initial, name))) {
      throw Error('Invalid inspection')
    }
    const sources = await Promise.all(names.map(file => act({op:'read',file})))
    return {files:Object.fromEntries(names.map((file,i)=>[file,sources[i]])), test:await act({op:'test'})}
  }
  async function act(action) {
    if (!action || typeof action !== 'object') throw Error('Invalid action')
    const { op, file, source } = action
    if (op === 'test') {
      const [result] = await check(files, [example[0]], true)
      const actual = result.value
      const pass = result.kind === 'value' && isDeepStrictEqual(actual, example[1])
      events.push({ op, pass })
      return { actual, pass }
    }
    if (typeof file !== 'string' || !Object.hasOwn(initial, file)) throw Error('Forbidden file')
    if (op === 'read') {
      events.push({ op, file })
      return files[file]
    }
    if (op !== 'write' || typeof source !== 'string' || !source.length || source.length > 4096) throw Error('Invalid write')
    files[file] = source
    events.push({ op, file })
    return 'updated'
  }
  return { files, events, act, inspect }
}
module.exports = { workspace }
