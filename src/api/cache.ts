import { doAction } from '@/api/request'

export interface CacheHotRefreshStatus {
  supported: boolean
  enabled: boolean
  reason: string | null
}

export interface SystemCache {
  name: string
  label: string
  description?: string
  members?: string[]
  entries: number | null
  memory_reason?: string | null
  sample_count?: number
  memory_bytes?: number | null
  persistent: boolean
  backend?: string
  max_entries?: number | null
  bytes?: number | null
  max_bytes?: number | null
  store_bytes?: number | null
  ttl_seconds?: number
  stats_at?: number | null
  stats_estimated?: boolean
  hot_refresh?: CacheHotRefreshStatus
}

export interface CacheBackendStatus {
  backend: 'valkey'
  mode: 'internal' | 'external'
  host: string
  port: number
  db: number
  tls: boolean
}

export interface CacheSnapshot {
  code: number
  msg?: string
  caches: SystemCache[]
  backend?: CacheBackendStatus
  snapshot_state: 'loading' | 'ready' | 'partial' | 'stale' | 'unavailable'
  stats_refreshing: boolean
  refresh_after_seconds: number
  stats_error: string | null
  stats_at: number | null
  known_memory_bytes: number | null
  missing_count: number
}

export function getSystemCacheInfo(refresh = false) {
  return doAction<CacheSnapshot>('get_system_cache_info', { refresh })
}

export function clearSystemCache(name: string) {
  return doAction<{ code: number; msg?: string; cleared_entries: number }>('clear_system_cache', { name })
}

export type CacheTtlUnit = 'second' | 'minute' | 'hour' | 'day' | 'forever'

export function updateSystemCacheTtl(name: string, value: number | null, unit: CacheTtlUnit, expected_version?: string) {
  return doAction<{ code: number; msg?: string; ttl_seconds?: number }>('update_system_cache_ttl', { name, value, unit, expected_version })
}
