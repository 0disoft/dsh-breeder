export const repairAnswers: Record<string, string> = {
  pages: 'Math.ceil((x / 12))',
  percent: 'Math.min(100, Math.max(0, Math.floor(x)))',
  'wrap-minutes': '(((x % 60) + 60) % 60)',
  'distance-ten': 'Math.abs((x - 10))',
  fee: '(Math.max(0, Math.ceil((x - 2))) * 300)',
  even: '(Math.ceil((x / 2)) * 2)',
  blocks: 'Math.max(1, Math.ceil((x / 64)))',
  discount: 'Math.floor(((x * 85) / 100))',
  weekday: '((((x % 7) + 7) % 7) + 1)',
  deviation: 'Math.max(0, (Math.abs(x) - 5))',
}
