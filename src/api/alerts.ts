import { onBeforeUnmount, ref, watch, type WatchSource } from 'vue'
import { doAction } from './request'

export const sources: Record<string, string> = {
  valkey: 'Valkey', mongodb: 'MongoDB', indexer: '索引器', downloader: '下载器',
  scraper: '媒体刮削', artwork: '图片资源', tmdb: 'TMDB', integration: '外部服务', system: '系统内部'
}
export interface Summary {
  active_count: number
  error_count: number
  warning_count: number
  persistence: 'file' | 'memory'
  overflow: boolean
}
export interface AlertItem {
  id: string
  revision: number
  state: 'active' | 'recovered' | 'cleared' | 'retired'
  resolution: 'auto' | 'manual'
  level: 'warning' | 'error'
  source: string
  title: string
  description: string
  target: string
  event: string
  stage: string
  advice: string
  first_at: string
  last_at: string
  closed_at: string | null
  closed_by: string | null
  close_reason: string | null
  count: number
  external_http: boolean
  http: { method: string; status: number | null; reason: string; retry_after_seconds?: number } | null
  log_ref?: { stream_id: string; id: number }
}
export interface AlertPage {
  items: AlertItem[]
  total: number
  next_cursor: number | null
  summary: Summary
  level_counts: Record<string, number>
}
export const summary = ref<Summary>()
export const stale = ref(false)
export async function command<T>(cmd: string, data = {}) {
  const result = await doAction<T & { code: number; msg?: string }>(cmd, data, { timeout: 10000 })
  if (result.code === 403 || result.code === -1) summary.value = undefined
  if (result.code !== 0) throw new Error(result.msg || '读取告警失败')
  return result
}

export function useAlertPoll(key: WatchSource<string>, load: () => Promise<() => void>, reset: () => void) {
  let timer: number | undefined
  let sequence = 0
  let delay = 15000
  let enabled = false
  const error = ref('')
  const busy = ref(false)
  async function refresh() {
    const id = ++sequence
    window.clearTimeout(timer)
    if (!enabled || document.hidden) return
    busy.value = true
    try {
      const apply = await load()
      if (id !== sequence) return
      apply()
      error.value = ''
      stale.value = false
      delay = 15000
    } catch (cause) {
      if (id !== sequence) return
      error.value = cause instanceof Error ? cause.message : '状态未更新'
      stale.value = true
      if (!summary.value) reset()
      delay = Math.min(120000, delay * 2)
    } finally {
      if (id === sequence) {
        busy.value = false
        if (enabled && !document.hidden) timer = window.setTimeout(refresh, delay)
      }
    }
  }
  watch(key, value => {
    enabled = Boolean(value)
    reset()
    void refresh()
  }, { immediate: true })
  document.addEventListener('visibilitychange', refresh)
  onBeforeUnmount(() => {
    sequence++
    window.clearTimeout(timer)
    document.removeEventListener('visibilitychange', refresh)
  })
  return { refresh, busy, error }
}
