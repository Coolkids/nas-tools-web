import { doAction } from '@/api/request'

export type StorageService = 'valkey' | 'mongodb'
export type MetricWindow = '15m' | '1h' | '6h'
export type MetricValues = Record<string, number | null>
export type MetricPoint = MetricValues & { at: number; segment: number }
export interface StorageReport {
  code: number
  msg?: string
  service: StorageService
  mode: 'internal' | 'external'
  connection: 'online' | 'auth' | 'offline' | 'limited' | 'loading' | 'unknown' | 'stale'
  sampled_at: number | null
  last_success_at: number | null
  interval_seconds: number
  latest: MetricValues
  series: MetricPoint[]
  unavailable: Record<string, string>
  alert_id: string | null
}

export function getMetrics(service: StorageService, window: MetricWindow) {
  return doAction<StorageReport>('get_storage_metrics', { service, window }, { timeout: 10000 })
}

export function metric(value: number | null | undefined, unit = '') {
  if (value == null || !Number.isFinite(value)) return '—'
  if (unit === 'B') {
    const power = value > 0 ? Math.max(0, Math.min(4, Math.floor(Math.log(value) / Math.log(1024)))) : 0
    unit = ['B', 'KiB', 'MiB', 'GiB', 'TiB'][power]
    value /= 1024 ** power
  }
  return value.toLocaleString(undefined, { maximumFractionDigits: value > 0 && value < 0.1 ? 3 : 2 }) + (unit ? ' ' + unit : '')
}

export function clock(seconds?: number | null) {
  return seconds ? new Date(seconds * 1000).toLocaleTimeString('zh-CN', { hour12: false }) : '—'
}
