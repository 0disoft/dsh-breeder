import {expect, test} from 'bun:test'
import {classify} from '../src/turns'
import {reviewRoute} from '../src/chat-review'

const cases = [
  ['Fix the bug','버그 수정','修复错误','बग ठीक करें','Corrige el error','Corrige le bug'],
  ['Add a feature','기능 추가','添加功能','सुविधा जोड़ें','Añade una función','Ajoute une fonctionnalité'],
  ['Refactor this','리팩터링','重构代码','रिफैक्टर करें','Refactoriza esto','Refactorise ceci'],
  ['Update the docs','문서 수정','更新文档','दस्तावेज़ अपडेट करें','Actualiza la documentación','Mets à jour la documentation'],
  ['Do not fix the bug','버그 수정하지 마','不要修复错误','बग ठीक मत करें','No corrija el error','Ne corrige pas le bug'],
  ['Fix the bug and refactor this','버그 수정 및 리팩터링','修复错误并重构','बग ठीक करें और रिफैक्टर करें','Corrige el error y refactoriza esto','Corrige le bug et refactorise ceci'],
]
test('six languages agree on work types and abstain on negative and compound tasks', () => {
  const expected = ['bugfix','feature','refactor','docs',undefined,undefined]
  cases.forEach((group, i) => group.forEach(text => expect(classify(text)).toBe(expected[i])))
})
test('review routing independently identifies simple and constrained translation', () => {
  const simple = ['Translate this','이 글 번역','翻译这句话','अनुवाद करें','Traduce esto','Traduis ceci']
  const constraints = [' preserve code',' 코드 유지',' 保留代码',' कोड जाँच',' conserva el código',' conserve le code']
  simple.forEach((text, index) => {
    expect(reviewRoute(text).review).toBe(false)
    expect(reviewRoute(text + constraints[index]).review).toBe(true)
  })
})
