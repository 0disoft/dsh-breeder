import translations from '../manager/messages.json'

const messages: Record<string, string[]> = translations
const keys = Object.keys(messages).sort((a,b) => b.length - a.length)
const pattern = new RegExp(keys.map(key => key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g')
export function translate(text: string, language = 'en') {
  if (language === 'ko' || !/[가-힣]/.test(text)) return text
  const index = Math.max(0, ['en','zh-Hans','hi','es','fr'].indexOf(language))
  return text.replace(pattern, key => messages[key][index])
}
