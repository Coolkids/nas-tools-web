<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { type QTableColumn, useQuasar } from 'quasar'
import StorageStatusCard from '@/components/StorageStatusCard.vue'
import StorageConnectionSettings from '@/components/StorageConnectionSettings.vue'
import CacheHotRefreshBadge from '@/components/CacheHotRefreshBadge.vue'
import DurationInput from '@/components/settings/DurationInput.vue'
import { formatDuration } from '@/utils/duration'
import { getRecognitionSettings } from '@/api/recognition'
import {
  clearSystemCache, getSystemCacheInfo, updateSystemCacheTtl,
  type CacheSnapshot, type SystemCache
} from '@/api/cache'
import { useModalStore } from '@/stores/modal'

const props = defineProps<{ inactive?: boolean }>()
const modal = useModalStore()
const $q = useQuasar()
const snapshot = ref<CacheSnapshot>()
const caches = computed(() => snapshot.value?.caches ?? [])
const backend = computed(() => snapshot.value?.backend)
const cooldown = ref(0)
let countdown: number | undefined

function updateCooldown(seconds: number) {
  window.clearInterval(countdown)
  cooldown.value = seconds
  if (seconds > 0) {
    countdown = window.setInterval(() => {
      if (--cooldown.value <= 0) window.clearInterval(countdown)
    }, 1000)
  }
}
const loading = ref(false)
const initialLoading = ref(true)
const clearing = ref('')
const ttlDialog = ref(false)
const ttlTarget = ref<SystemCache | null>(null)
const ttlSeconds = ref(3600)
const ttlVersion = ref('')
const ttlInvalid = ref<string | null>(null)
const ttlLoading = ref(false)
const ttlConflict = ref(false)
const ttlSaving = ref(false)
const ttlError = ref('')
const error = ref('')
const search = ref('')
const cacheType = ref('all')
const total = computed(() => entryCount(caches.value))
const missing = computed(() => snapshot.value?.missing_count ?? 0)
const totalMemory = computed(() => snapshot.value?.known_memory_bytes ?? null)
const latestStatsAt = computed(() => snapshot.value?.stats_at)
const memoryLabel = computed(() => latestStatsAt.value && missing.value ? '已统计内存' : '应用缓存内存')
const reasons: Record<string, string> = {
  loading: '统计中', permission: '当前账号缺少内存统计权限', command: '内存命令执行失败',
  no_sample: '未采到样本', timeout: '统计超时', budget: '扫描超出内存预算', unavailable: '统计暂不可用'
}
const notice = computed(() => {
  const data = snapshot.value
  if (!data) return ''
  if (data.snapshot_state === 'loading') return '正在统计应用缓存…'
  if (data.stats_error) return (reasons[data.stats_error] || '统计失败') + (data.stats_at ? '，上次统计已过期' : '')
  if (data.snapshot_state === 'stale') return '上次统计已过期，正在更新…'
  if (data.missing_count) {
    const denied = data.caches.some(row => row.memory_reason === 'permission')
    return (denied ? '当前账号缺少内存统计权限。' : '') + `缺少 ${data.missing_count} 项内存数据，仅显示已统计小计。`
  }
  return total.value === 0 ? '暂无缓存' : ''
})

function entryCount(rows: SystemCache[]) {
  return rows.length && rows.every(row => typeof row.entries === 'number')
    ? rows.reduce((sum, row) => sum + row.entries!, 0) : null
}

function memoryText(row: SystemCache) {
  if (hasMemoryStats(row)) return (row.memory_bytes ? '约 ' : '') + formatBytes(row.memory_bytes)
  return '— ' + (reasons[row.memory_reason || ''] || '暂不可用')
}

const groupNames = {
  '媒体识别与 AI': ['recognition_parse', 'recognition_identity', 'recognition_search', 'recognition_detail', 'recognition_episode', 'tmdb_metadata'],
  'TMDB 榜单': ['TmdbHotMoviesCache', 'TmdbHotTvsCache', 'TmdbNewMoviesCache', 'TmdbNewTvsCache', 'TmdbUpcomingMoviesCache', 'TmdbTrendingCache', 'tmdb_discover'],
  '媒体资料（TMDB、豆瓣、Bangumi）': [
    'tmdb_request', 'TmdbEnTitleCache', 'TmdbSeasonDetailCache',
    'douban_api', 'douban_detail', 'douban_user', 'bangumi'
  ],
  '图片与网页': ['fanart', 'wallpaper', 'web_request'],
  '资源搜索': ['TorznabCache'],
  '系统与认证': ['TokenCache', 'ConfigLoadCache']
}
const groupByName = new Map<string, string>()
for (const [label, names] of Object.entries(groupNames)) {
  for (const name of names) groupByName.set(name, label)
}
const query = computed(() => search.value?.trim().toLocaleLowerCase() || '')
const filtering = computed(() => Boolean(query.value) || cacheType.value !== 'all')
const filteredCaches = computed(() => caches.value.filter((cache) => {
  const matchesSearch = !query.value || `${groupByName.get(cache.name) || ''} ${cache.label} ${cache.name} ${cache.description || ''}`.toLocaleLowerCase().includes(query.value)
  const matchesType = cacheType.value === 'all'
    || (cacheType.value === 'recognition' && groupByName.get(cache.name) === '媒体识别与 AI')
    || (cacheType.value === 'wallpaper' && /wallpaper/i.test(`${cache.name} ${cache.label}`))
  return matchesSearch && matchesType
}))
const groups = computed(() => [...Object.keys(groupNames), '其他缓存'].flatMap(label => {
  const rows = filteredCaches.value.filter(cache => (groupByName.get(cache.name) ?? '其他缓存') === label)
  if (!rows.length) return []
  const entries = entryCount(rows)
  const known = rows.filter(hasMemoryStats)
  const subtotal = known.reduce((sum, row) => sum + row.memory_bytes!, 0)
  const absent = rows.length - known.length
  const memory = absent && !subtotal ? null : subtotal
  const share = !missing.value && totalMemory.value ? subtotal / totalMemory.value : null
  return [{ label, rows, entries, memory, absent, share }]
}))
const columns: QTableColumn<SystemCache>[] = [
  { name: 'label', label: '缓存类型', field: 'label', align: 'left' },
  { name: 'entries', label: '有效条数', field: 'entries', align: 'right', sortable: true },
  { name: 'memory_bytes', label: '内存占用（估算）', field: 'memory_bytes', align: 'right', sortable: true },
  { name: 'ttl_seconds', label: '有效期', field: 'ttl_seconds', align: 'right', sortable: true },
  { name: 'actions', label: '操作', field: 'name', align: 'right' }
]

function hasMemoryStats(cache: SystemCache) {
  return typeof cache.memory_bytes === 'number' && Number.isFinite(cache.memory_bytes) && cache.memory_bytes >= 0
}

function formatBytes(bytes?: number | null) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes === 0) return '0 B'
  const units = ['B', 'KiB', 'MiB', 'GiB']
  const unit = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  return `${(bytes / 1024 ** unit).toFixed(unit ? 2 : 0)} ${units[unit]}`
}

function formatTime(value?: number | null) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '统计时间未知'
  return `统计于 ${new Date(value * 1000).toLocaleString()}`
}

function formatTtl(value?: number) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  return formatDuration(value)
}

async function openTtlEditor(cache: SystemCache) {
  ttlTarget.value = cache
  ttlError.value = ''
  ttlInvalid.value = null; ttlConflict.value = false; ttlVersion.value = ''
  ttlSeconds.value = cache.ttl_seconds ?? 0
  ttlDialog.value = true
  ttlLoading.value = true
  try { ttlVersion.value = (await getRecognitionSettings()).version }
  catch (cause) { ttlError.value = (cause as Error).message }
  finally { ttlLoading.value = false }
}

async function reloadTtlVersion() {
  ttlLoading.value = true
  try { ttlVersion.value = (await getRecognitionSettings()).version; ttlConflict.value = false; ttlError.value = '已重新读取配置版本并保留输入，请核对后再保存。' }
  catch (cause) { ttlError.value = (cause as Error).message }
  finally { ttlLoading.value = false }
}

async function saveTtl() {
  if (!ttlTarget.value || ttlSaving.value || ttlLoading.value || ttlInvalid.value || !ttlVersion.value) return
  ttlError.value = ''
  const seconds = ttlSeconds.value
  if (!Number.isSafeInteger(seconds) || seconds < 0 || seconds > 36500 * 86400) {
    ttlError.value = '请输入大于 0 且不超过 36500 天的有效期'
    return
  }
  ttlSaving.value = true
  try {
    const result = await updateSystemCacheTtl(ttlTarget.value.name, seconds, seconds === 0 ? 'forever' : 'second', ttlVersion.value)
    if (result.code === 409) ttlConflict.value = true
    if (result.code !== 0) throw new Error(result.msg || '保存缓存有效期失败')
    modal.success(`${ttlTarget.value.label}有效期已保存`)
    ttlDialog.value = false
    await refresh()
  } catch (cause) {
    ttlError.value = cause instanceof Error ? cause.message : '保存缓存有效期失败'
  } finally {
    ttlSaving.value = false
  }
}

let timer: number | undefined
let requestId = 0
let retryDelay = 15000

async function refresh(force = false, silent = false) {
  window.clearTimeout(timer)
  const id = ++requestId
  loading.value = !silent
  let delay = 15000
  try {
    const result = await getSystemCacheInfo(force)
    if (id !== requestId) return
    if (result.code !== 0) throw new Error(result.msg || '加载缓存信息失败')
    error.value = ''
    snapshot.value = result
    updateCooldown(result.refresh_after_seconds ?? 0)
    retryDelay = 15000
    if (result.stats_refreshing) delay = 1500
    else if (result.stats_error) delay = 30000
  } catch (cause) {
    if (id !== requestId) return
    error.value = (cause instanceof Error ? cause.message : '加载缓存信息失败') + (snapshot.value ? '，上次统计已过期' : '')
    delay = retryDelay
    retryDelay = Math.min(retryDelay * 2, 120000)
  } finally {
    if (id === requestId) {
      loading.value = false
      initialLoading.value = false
      if (!document.hidden && !props.inactive) timer = window.setTimeout(() => refresh(false, true), delay)
    }
  }
}

function visibilityChanged() {
  window.clearTimeout(timer)
  if (!document.hidden && !props.inactive) void refresh(false, true)
}

async function clear(name: string, label: string) {
  if (!await modal.confirm(`清理${label}后，系统将在需要时重新获取数据。`, `清理${label}`)) return
  clearing.value = name
  try {
    const result = await clearSystemCache(name)
    if (result.code !== 0) throw new Error(result.msg || '清理缓存失败')
    modal.success(`已清理 ${result.cleared_entries} 条缓存`)
    await refresh()
  } catch (cause) {
    modal.error(cause instanceof Error ? cause.message : '清理缓存失败')
  } finally {
    clearing.value = ''
  }
}


async function confirmLeave() {
  if (!ttlDialog.value) return true
  if (ttlSaving.value || !await modal.confirm('放弃当前有效期设置？', '离开缓存管理')) return false
  ttlDialog.value = false
  return true
}

watch(() => props.inactive, visibilityChanged)

onMounted(() => {
  document.addEventListener('visibilitychange', visibilityChanged)
  if (!document.hidden && !props.inactive) void refresh()
})
onBeforeUnmount(() => {
  requestId++
  window.clearInterval(countdown)
  window.clearTimeout(timer)
  document.removeEventListener('visibilitychange', visibilityChanged)
})
defineExpose({ refresh, confirmLeave })
</script>

<template>
  <section class="cache-management q-mb-lg">
    <div class="row items-center q-gutter-sm q-mb-md">
      <div class="text-subtitle1">系统缓存 · {{ total ?? '—' }} 条</div>
      <div class="text-caption text-secondary">{{ memoryLabel }} {{ formatBytes(totalMemory) }}</div>
      <div v-if="loading && !initialLoading" class="text-caption text-secondary" role="status" aria-live="polite">更新中，保留上次统计</div>
      <q-space />
      <q-btn flat color="primary" icon="refresh" :label="cooldown ? `重新统计（${cooldown}s）` : '重新统计'"
        :loading="loading || snapshot?.stats_refreshing" :disable="Boolean(clearing) || cooldown > 0" @click="refresh(true)" />
    </div>
    <div v-if="initialLoading" class="cache-loading-skeleton" role="status" aria-live="polite" aria-label="正在加载缓存状态" aria-busy="true">
      <div class="cache-metrics">
        <q-skeleton v-for="index in 4" :key="index" type="rect" height="92px" class="cache-metric" />
      </div>
      <q-skeleton type="rect" height="280px" class="cache-loading-table" />
    </div>
    <template v-else>
    <StorageStatusCard class="cache-status-card q-mb-md"
      title="Valkey" :subtitle="backend?.mode === 'internal' ? '容器内置服务' : backend ? '外部服务' : '连接状态暂不可用'"
      :status="error ? 'error' : latestStatsAt && !snapshot?.stats_error ? 'ok' : 'unknown'" :status-label="error ? '刷新失败' : latestStatsAt && !snapshot?.stats_error ? '最近统计成功' : '连接状态未知'" icon="storage">
      <template #details>
        <div v-if="backend" class="cache-status-details">
          <span>{{ backend.host }}:{{ backend.port }} · DB {{ backend.db }}</span>
          <span>{{ backend.tls ? '已启用 TLS' : '未启用 TLS' }}</span>
        </div>
      </template>
      <template #notice><StorageConnectionSettings kind="valkey" @changed="refresh()" /></template>
    </StorageStatusCard>
    <div v-if="backend" class="cache-metrics q-mb-md">
      <q-card flat bordered class="cache-metric"><span>有效条数</span><strong>{{ total?.toLocaleString() ?? '—' }}</strong><small>当前活动命名空间</small></q-card>
      <q-card flat bordered class="cache-metric"><span>{{ memoryLabel }}（估算）</span><strong>{{ formatBytes(totalMemory) }}</strong><small>仅含当前应用登记的缓存</small></q-card>
      <q-card flat bordered class="cache-metric"><span>缓存分组</span><strong>{{ groups.length }}</strong><small>按当前筛选统计</small></q-card>
      <q-card flat bordered class="cache-metric"><span>最近统计</span><strong>{{ latestStatsAt ? new Date(latestStatsAt * 1000).toLocaleTimeString() : '暂不可用' }}</strong><small>{{ latestStatsAt ? new Date(latestStatsAt * 1000).toLocaleDateString() : '统计时间未知' }}</small></q-card>
    </div>
    <div class="text-caption text-secondary q-mb-md">展开分组，可单独设置每项缓存的有效期或清理该项。</div>
    <q-banner v-if="error" role="alert" class="bg-negative text-white q-mb-md" rounded>{{ error }}</q-banner>
    <q-banner v-if="notice && !error" role="status" class="q-mb-md" :class="snapshot?.stats_error || snapshot?.snapshot_state === 'partial' ? 'bg-warning text-dark' : 'bg-transparent'" rounded>{{ notice }}</q-banner>
    <div class="cache-filters q-mb-sm">
      <q-input v-model="search" outlined dense clearable label="搜索缓存名称" class="cache-search"><template #prepend><q-icon name="search" /></template></q-input>
      <q-select v-model="cacheType" outlined dense emit-value map-options label="类型筛选" class="cache-type-filter" :options="[
        { value: 'all', label: '全部缓存' }, { value: 'recognition', label: '识别 / AI' }, { value: 'wallpaper', label: '登录壁纸' }
      ]" />
    </div>
    <section class="cache-groups" aria-label="缓存分组">
      <details v-for="group in groups" :key="group.label" :open="filtering">
        <summary>
          <span class="cache-group-title">{{ group.label }} <small>{{ group.rows.length }} 项</small></span>
          <span class="cache-group-count">{{ group.entries ?? '—' }} 条</span>
          <span class="cache-group-memory">
            {{ group.absent && group.entries !== null ? '已统计 ' : '' }}{{ formatBytes(group.memory) }}
            <small v-if="group.absent && group.entries !== null">（缺 {{ group.absent }} 项）</small>
            <template v-else-if="group.share !== null">
              {{ (group.share * 100).toFixed(1) }}%
              <q-linear-progress rounded size="4px" class="q-mt-xs" :value="group.share" />
            </template>
          </span>
          <q-icon name="expand_more" size="20px" aria-hidden="true" />
        </summary>
        <q-table flat :rows="group.rows" :columns="columns" row-key="name" :loading="loading" :grid="$q.screen.lt.sm" :pagination="{ rowsPerPage: 0, sortBy: 'entries', descending: true }" hide-pagination no-data-label="暂无符合条件的缓存" wrap-cells>
          <template #item="props">
            <q-card flat bordered class="cache-card q-ma-xs">
              <q-card-section class="row items-start no-wrap q-pb-sm">
                <div class="col"><div class="text-subtitle2 row items-center q-gutter-x-sm q-gutter-y-xs"><span>{{ props.row.label }}</span><CacheHotRefreshBadge :status="props.row.hot_refresh" /></div><div v-if="props.row.description" class="text-caption text-secondary">{{ props.row.description }}</div><div class="text-caption text-secondary">{{ props.row.entries ?? '—' }} 条有效缓存<span v-if="props.row.max_entries === 1"> · 上限 1 条</span></div></div>
                <q-btn flat dense color="negative" label="清理" :loading="clearing === props.row.name" :disable="loading || Boolean(clearing)" @click="clear(props.row.name, props.row.label)" />
              </q-card-section>
              <q-separator />
              <q-card-section class="text-caption cache-card-stats">
                <div>内存占用{{ props.row.stats_estimated ? '（估算）' : '' }}：{{ memoryText(props.row) }}</div>
                <div v-if="typeof props.row.bytes === 'number'">缓存数据量：{{ formatBytes(props.row.bytes) }}</div>
                <div>有效期：{{ formatTtl(props.row.ttl_seconds) }}</div>
                <div>{{ formatTime(props.row.stats_at) }}</div>
              </q-card-section>
              <q-card-actions align="right"><q-btn flat color="primary" icon="schedule" label="有效期设置" :disable="loading || Boolean(clearing) || ttlSaving" @click="openTtlEditor(props.row)" /></q-card-actions>
            </q-card>
          </template>
          <template #body-cell-label="props">
            <q-td :props="props"><div class="row items-center q-gutter-x-sm q-gutter-y-xs"><span>{{ props.row.label }}</span><CacheHotRefreshBadge :status="props.row.hot_refresh" /></div><div v-if="props.row.description" class="text-caption text-secondary">{{ props.row.description }}</div></q-td>
          </template>
          <template #body-cell-entries="props">
            <q-td :props="props">{{ props.row.entries ?? '—' }}<q-badge v-if="props.row.max_entries === 1" class="q-ml-sm" color="grey">上限 1 条</q-badge></q-td>
          </template>
          <template #body-cell-memory_bytes="props">
            <q-td :props="props">
              <div>{{ memoryText(props.row) }}</div>
              <div v-if="typeof props.row.bytes === 'number'" class="text-caption text-secondary">数据量 {{ formatBytes(props.row.bytes) }}</div>
            </q-td>
          </template>
          <template #body-cell-ttl_seconds="props"><q-td :props="props">{{ formatTtl(props.row.ttl_seconds) }}</q-td></template>
          <template #body-cell-actions="props">
            <q-td :props="props" class="cache-row-actions"><q-btn flat dense color="primary" icon="schedule" label="有效期设置" :disable="loading || Boolean(clearing) || ttlSaving" @click="openTtlEditor(props.row)" /><q-btn flat dense color="negative" label="清理" :loading="clearing === props.row.name" :disable="loading || Boolean(clearing) || ttlSaving" @click="clear(props.row.name, props.row.label)" /></q-td>
          </template>
        </q-table>
      </details>
      <div v-if="!groups.length" class="text-center text-secondary q-pa-lg">暂无符合条件的缓存</div>
    </section>

    <q-card flat bordered class="cache-maintenance-card q-mt-md">
      <div><div class="text-subtitle1">维护操作</div><div class="text-caption text-secondary">清理缓存后，后续请求会在需要时重新获取数据。</div></div>
      <q-btn outline color="negative" label="清理全部缓存" :loading="clearing === 'all'" :disable="loading || Boolean(clearing)" @click="clear('all', '全部缓存')" />
    </q-card>

    <q-dialog v-model="ttlDialog" persistent :maximized="$q.screen.lt.sm">
      <q-card class="cache-ttl-dialog">
        <q-card-section class="row items-center no-wrap">
          <div><div class="text-h6">{{ ttlTarget?.label }}有效期设置</div><div v-if="ttlTarget?.description" class="text-caption text-secondary">{{ ttlTarget.description }}</div></div>
          <q-space /><q-btn flat round dense icon="close" aria-label="关闭" :disable="ttlSaving" @click="ttlDialog = false" />
        </q-card-section>
        <q-separator />
        <q-card-section class="cache-ttl-fields">
          <div class="text-body2 text-secondary">当前有效期：{{ formatTtl(ttlTarget?.ttl_seconds) }}。新有效期用于后续写入，已有缓存保留原到期时间。</div>
          <DurationInput v-model="ttlSeconds" label="有效时长" allow-forever :disable="ttlSaving || ttlLoading" @validity="ttlInvalid = $event" />
          <q-linear-progress aria-label="读取有效期设置" v-if="ttlLoading" indeterminate />
          <div v-if="ttlError" class="text-negative" role="alert">{{ ttlError }}</div>
          <q-btn v-if="ttlConflict" flat color="primary" label="重新读取并保留输入" @click="reloadTtlVersion" />
        </q-card-section>
        <q-separator />
        <q-card-actions align="right"><q-btn flat label="取消" :disable="ttlSaving" @click="ttlDialog = false" /><q-btn color="primary" unelevated label="保存" :loading="ttlSaving" :disable="ttlLoading || Boolean(ttlInvalid) || !ttlVersion || ttlConflict" @click="saveTtl" /></q-card-actions>
      </q-card>
    </q-dialog>

    </template>
  </section>
</template>

<style scoped>
.cache-groups { border: 1px solid var(--border-subtle); border-radius: 12px; background: var(--surface); }
.cache-groups details + details { border-top: 1px solid var(--border-subtle); }
.cache-groups summary { display: grid; grid-template-columns: 1fr auto 112px 20px; gap: 16px; align-items: center; padding: 16px; cursor: pointer; list-style: none; font-variant-numeric: tabular-nums; }
.cache-groups summary::-webkit-details-marker { display: none; }
.cache-groups summary:focus-visible { outline: 2px solid var(--q-primary); outline-offset: -3px; }
.cache-groups summary:hover, .cache-groups details[open] summary { background: color-mix(in srgb, var(--q-primary) 6%, transparent); }
.cache-groups details[open] summary .q-icon { transform: rotate(180deg); }
.cache-group-title { font-weight: 600; }
.cache-group-title small, .cache-group-memory { color: var(--text-secondary); font-size: 12px; font-weight: 400; }
.cache-group-title small { margin-left: 6px; white-space: nowrap; }
.cache-group-memory { text-align: right; }
@media (max-width: 599px) {
  .cache-groups summary { grid-template-columns: 1fr auto 20px; gap: 3px 8px; padding: 12px; }
  .cache-group-title, .cache-groups summary .q-icon { grid-row: span 2; }
  .cache-group-count { text-align: right; }
  .cache-group-memory { grid-column: 2; grid-row: 2; }
}
.cache-card { width: 100%; }
.cache-management :deep(.q-btn) { min-height: 44px; }
.cache-loading-skeleton { display: grid; gap: 14px; }
.cache-loading-skeleton .q-skeleton { background: var(--surface); }
.cache-loading-table { border: 1px solid var(--border-subtle); border-radius: 12px; }
.cache-card-stats { display: grid; gap: 4px; overflow-wrap: anywhere; }
.cache-status-card { padding: 16px 18px; }
.cache-metric, .cache-maintenance-card { border-color: var(--border-subtle); border-radius: 16px; background: var(--surface); }
.cache-status-details { display: flex; flex-wrap: wrap; gap: 8px 18px; margin: 12px 0 0 60px; color: var(--text-secondary); font-size: 12px; overflow-wrap: anywhere; }
.cache-metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; }
.cache-metric { padding: 14px 16px; min-width: 0; display: flex; flex-direction: column; gap: 6px; }.cache-metric span, .cache-metric small { color: var(--text-secondary); font-size: 12px; }.cache-metric strong { font-size: 22px; overflow-wrap: anywhere; }
.cache-maintenance-card { padding: 16px 18px; display: flex; justify-content: space-between; align-items: center; gap: 14px; }
.cache-filters { display: grid; grid-template-columns: minmax(180px, 1fr) minmax(180px, 260px); gap: 10px; }
.cache-search, .cache-type-filter { min-width: 0; }
.cache-row-actions { white-space: nowrap; }
.cache-ttl-dialog { width: 560px; max-width: calc(100vw - 32px); display: flex; flex-direction: column; }
.cache-ttl-fields { display: grid; gap: 20px; }
.cache-ttl-inputs { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 16px; }
.cache-ttl-inputs.is-permanent { grid-template-columns: minmax(0, 1fr); }
@media (max-width: 599px) {
  .cache-ttl-dialog { width: 100%; max-width: 100vw; min-height: 100dvh; }.cache-ttl-fields { flex: 1; align-content: start; }.cache-ttl-dialog :deep(.q-card__actions) { padding-bottom: calc(12px + var(--safe-bottom)); }
  .cache-ttl-inputs { grid-template-columns: minmax(0, 1fr); }
  .cache-filters { grid-template-columns: minmax(0, 1fr); }
  .cache-metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }.cache-metric { padding: 12px; }.cache-metric strong { font-size: 18px; }
  .cache-status-card { padding: 14px; }.cache-status-details { margin-left: 0; flex-direction: column; gap: 6px; }
  .cache-maintenance-card { align-items: stretch; flex-direction: column; }.cache-maintenance-card :deep(.q-btn) { min-height: 44px; }
}
</style>
