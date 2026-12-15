const { newQuickJSWASMModuleFromVariant } = require('quickjs-emscripten-core')
const variant = require('@jitl/quickjs-wasmfile-release-sync').default
const { stripTypeScriptTypes } = require('node:module')
const engine = newQuickJSWASMModuleFromVariant(variant)

// No host functions, module loader, filesystem or environment are exposed to guest code.
async function check(files, inputs, detailed = false) {
  const invalid = detailed ? { kind: 'invalid' } : null
  if (Object.keys(files).every(name => /[.](json|md|txt|ini)$/.test(name))) {
    return inputs.map(name => {
      if (typeof name !== 'string' || !Object.hasOwn(files,name)) return invalid
      try {
        const value = name.endsWith('.json') ? JSON.parse(files[name]) : files[name]
        return detailed ? { kind:'value', value } : value
      } catch { return invalid }
    })
  }
  const wasm = await engine
  let source
  try {
    source = stripTypeScriptTypes(Object.values(files).join('\n'))
  } catch {
    return inputs.map(() => invalid)
  }
  return inputs.map(input => {
    const vm = wasm.newContext()
    try {
      vm.runtime.setMemoryLimit(8 * 1024 * 1024)
      vm.runtime.setMaxStackSize(256 * 1024)
      const deadline = Date.now() + 80
      vm.runtime.setInterruptHandler(() => Date.now() >= deadline)
      // Capture the JSON helpers before guest code can replace them.
      const argument = JSON.stringify(JSON.stringify(input))
      const runner = vm.evalCode('((input,stringify,finite)=>()=>{let value;' +
        'try{value=solve(input)}catch{return "throw"}' +
        'if(typeof value==="number"&&!finite(value))return "invalid";' +
        'return stringify(value)})(JSON.parse(' + argument + '),JSON.stringify,Number.isFinite)')
      if (runner.error) {
        runner.error.dispose()
        return invalid
      }
      // Evaluate the module separately: syntax errors and initialization failures are not throws by solve.
      const init = vm.evalCode(source + '\n;typeof solve === "function"', 'task.js', { type: 'global' })
      if (init.error) {
        init.error.dispose()
        runner.value.dispose()
        return invalid
      }
      if (!init.value.consume(v => vm.dump(v))) {
        runner.value.dispose()
        return invalid
      }
      const result = runner.value.consume(fn => vm.callFunction(fn, vm.undefined))
      if (result.error) {
        result.error.dispose()
        return invalid
      }
      const text = result.value.consume(v => vm.typeof(v) === 'string' ? vm.getString(v) : '')
      if (text === 'throw') return detailed ? {kind:'throw'} : null
      if (!text || text.length > 4096 || text === 'invalid') return invalid
      try {
        const value = JSON.parse(text)
        return detailed ? {kind:'value',value} : value
      } catch { return invalid }
    } finally {
      vm.dispose()
    }
  })
}
module.exports = { check }
if (require.main === module) {
  const { files, inputs, detailed } = JSON.parse(require('node:fs').readFileSync(0, 'utf8'))
  check(files, inputs, detailed).then(values => console.log(JSON.stringify(values)))
}
