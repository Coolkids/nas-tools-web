export const items = ['hit', 'miss', 'output']
export const labels = ['输入 · 缓存命中', '输入 · 缓存未命中', '输出']
export const periods = ['peak', 'idle']
export const rates = periods.flatMap((p) => items.map((k) => p + '_' + k))
export const validRate = (v: unknown) => typeof v === 'string' && /^[0-9]{1,9}(?:[.][0-9]{1,7})?$/.test(v)
export function money(value: unknown) {
  if (value == null) return '未计价'
  const n = Number(value)
  return (
    '¥' +
    (n >= 999.5
      ? n.toExponential(2)
      : n.toLocaleString('en-US', { minimumSignificantDigits: 3, maximumSignificantDigits: 3 }))
  )
}
export const count = (n: unknown) => (typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n.toLocaleString('en-US') : '未提供')

// 单价先转成千万分之一元，乘以用量后仅在最终除法舍入。
export function estimate(pricing: Record<string, string | null>, period: string, counts: string[]) {
  let sum = 0n
  for (const [i, key] of items.entries()) {
    const rate = pricing[period + '_' + key]
    if (!/^[0-9]{1,15}$/.test(counts[i])) return null
    if (!BigInt(counts[i])) continue
    if (!rate || !validRate(rate)) return null
    const [whole, fraction = ''] = rate.split('.')
    sum += BigInt(whole + fraction.padEnd(7, '0')) * BigInt(counts[i])
  }
  return (sum + 500000n) / 1000000n
}
export function dateFilters(from: string, to: string) {
  return {
    date_from: from ? from + 'T00:00:00+08:00' : undefined,
    date_to: to ? new Date(Date.parse(to + 'T00:00:00+08:00') + 86400000).toISOString() : undefined,
  }
}
export const day = (offset = 0) => new Date(Date.now() + 28800000 + offset * 86400000).toISOString().slice(0, 10)
