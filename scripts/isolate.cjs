const { newQuickJSWASMModuleFromVariant } = require('quickjs-emscripten-core')
const variant = require('@jitl/quickjs-wasmfile-release-sync').default
const { stripTypeScriptTypes } = require('node:module')
const engine = newQuickJSWASMModuleFromVariant(variant)

// No host functions, module loader, filesystem or environment are exposed to guest code.
async function check(files, inputs) {
  const wasm = await engine
  let source
  try {
    source = stripTypeScriptTypes(Object.values(files).join('\n'))
  } catch {
    return inputs.map(() => null)
  }
  return inputs.map(input => {
    const vm = wasm.newContext()
    try {
      vm.runtime.setMemoryLimit(8 * 1024 * 1024)
      vm.runtime.setMaxStackSize(256 * 1024)
      const deadline = Date.now() + 80
      vm.runtime.setInterruptHandler(() => Date.now() >= deadline)
      const result = vm.evalCode(source + '\n;solve(' + JSON.stringify(input) + ')', 'task.js', { type: 'global' })
      if (result.error) {
        result.error.dispose()
        return null
      }
      return result.value.consume(value => {
        if (vm.typeof(value) === 'number') return vm.getNumber(value)
        if (vm.typeof(value) === 'string') return vm.getString(value)
        if (vm.typeof(value) === 'boolean') return vm.dump(value)
        return null
      })
    } finally {
      vm.dispose()
    }
  })
}
module.exports = { check }
if (require.main === module) {
  const { files, inputs } = JSON.parse(require('node:fs').readFileSync(0, 'utf8'))
  check(files, inputs).then(values => console.log(JSON.stringify(values)))
}
