import { mountManager } from '../manager/app.js'
import { translate } from '../src/messages'

export function mountEmbedded(root, language, send) {
  const container = document.createElement('div')
  const sheet = document.createElement('style')
  sheet.textContent = MANAGER_CSS
  container.innerHTML = MANAGER_HTML
  container.lang = language
  root.replaceChildren(sheet, container)
  const t = text => translate(text, language)
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) walker.currentNode.data = t(walker.currentNode.data)
  for (const element of container.querySelectorAll('[placeholder],[aria-label],[title]')) {
    for (const name of ['placeholder','aria-label','title']) {
      if (element.hasAttribute(name)) element.setAttribute(name, t(element.getAttribute(name)))
    }
  }
  let mounted = true
  const dispose = mountManager(root, async data => {
    if (!mounted) throw Error('Closed')
    const value = await send(data)
    if (!mounted) throw Error('Closed')
    return value
  }, t)
  return () => {
    mounted = false
    dispose()
  }
}
