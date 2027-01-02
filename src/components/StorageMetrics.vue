<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { clock, getMetrics, metric, type MetricWindow, type StorageReport, type StorageService } from '@/api/storageMetrics'
import StorageTrend from './StorageTrend.vue'

const props = defineProps<{ service: StorageService }>()
const period = ref<MetricWindow>('1h')
const spans = { '15m': 900, '1h': 3600, '6h': 21600 }
const options = [
  { value: '15m', label: '15 分钟' }, { value: '1h', label: '1 小时' }, { value: '6h', label: '6 小时' }
]
const report = ref<StorageReport>()
const busy = ref(false)
const error = ref('')
const db = computed(() => props.service === 'mongodb')
const external = computed(() => !db.value && report.value?.mode === 'external')
const values = computed<StorageReport['latest']>(() => error.value ? {} : report.value?.latest ?? {})
const end = computed(() => report.value?.sampled_at || Date.now() / 1000)
const reasons: Record<string, string> = {
  auth: '认证失败', idle: '暂无访问', collecting: '采集中', loading: '统计中', permission: '缺少统计权限',
  unavailable: '统计暂不可用', partial: '仅含已统计项', offline: '连接中断', stale: '数据已过期',
  unknown: '状态未知', limited: '探测权限受限', timeout: '统计超时', budget: '扫描超出预算'
}
function reason(key: string) {
  if (error.value) return '状态未更新'
  return reasons[report.value?.unavailable[key] || '']
}
function row(key: string, label: string, unit = '', hint = '', icon = '') {
  return { key, label, icon, value: metric(values.value[key], unit), hint: reason(key) || hint }
}
const cards = computed(() => {
  const v = values.value
  const ping = row('latency_ms', '连接延迟', 'ms', 'PING 往返耗时', 'speed')
  if (db.value) return [
    ping, row('read', '读取速率', '次/秒', '应用读命令', 'south'),
    row('write', '写入速率', '次/秒', '应用写命令', 'north'),
    row('total_bytes', '整库物理占用', 'B', '含数据与索引', 'storage')
  ]
  const cache = row('app_bytes', v.missing_count ? '已统计缓存内存' : '应用缓存内存', 'B',
    '估算 · ' + metric(v.entries, '条'), 'layers')
  if (external.value) return [cache, row('entries', '缓存条数', '条', '当前应用', 'list'), ping]
  return [cache, row('used_memory', '实例已用内存', 'B',
    v.maxmemory === 0 ? '未设置内存上限' : '上限 ' + metric(v.maxmemory, 'B'), 'memory'),
    row('hit_rate', '实例命中率', '%', '最近 5 分钟', 'pie_chart'), ping]
})
const facts = computed(() => db.value ? [
  row('storage_bytes', '数据分配空间', 'B'), row('index_bytes', '索引占用', 'B'), row('data_bytes', '逻辑数据量', 'B')
] : [
  row('connected_clients', '客户端连接'), row('used_memory_peak', '内存峰值', 'B'),
  row('expired_keys', '近 5 分钟过期键'), row('evicted_keys', '近 5 分钟淘汰键')
])
const notice = computed(() => {
  const r = report.value
  if (error.value) return error.value
  if (!r || r.connection === 'loading') return '正在等待首次采样…'
  if (r.connection === 'offline') return '连接中断，已保留中断前的趋势。上次成功 ' + clock(r.last_success_at)
  if (r.connection !== 'online') return reasons[r.connection] || '连接状态未知'
  if (db.value && r.unavailable.total_bytes) return 'dbStats：' + reason('total_bytes') + '。应用读写和延迟仍可查看。'
  if (r.unavailable.used_memory) return 'INFO：' + reason('used_memory')
  if (r.unavailable.app_bytes === 'loading') return '正在统计应用缓存…'
  if (r.latest.app_bytes == null && r.unavailable.app_bytes) return '应用缓存内存：' + reason('app_bytes')
  if (r.latest.missing_count) return `缓存内存缺少 ${r.latest.missing_count} 项，详见缓存管理。`
  return ''
})
let sequence = 0
let timer: number | undefined
let delay = 15000
async function refresh() {
  window.clearTimeout(timer)
  const id = ++sequence
  if (document.hidden) return
  busy.value = true
  try {
    const result = await getMetrics(props.service, period.value)
    if (id !== sequence) return
    if (result.code !== 0) throw new Error(result.msg || '获取性能指标失败')
    report.value = result
    error.value = ''
    delay = result.connection === 'loading' || result.unavailable.app_bytes === 'loading' ? 2000 : 15000
  } catch (cause) {
    if (id !== sequence) return
    error.value = (cause instanceof Error ? cause.message : '获取性能指标失败') + '，状态未更新'
    delay = Math.min(120000, Math.max(15000, delay * 2))
  } finally {
    if (id === sequence) {
      busy.value = false
      if (!document.hidden) timer = window.setTimeout(refresh, delay)
    }
  }
}
watch([period, () => props.service], () => {
  report.value = undefined
  error.value = ''
  void refresh()
})
onMounted(() => {
  document.addEventListener('visibilitychange', refresh)
  void refresh()
})
onBeforeUnmount(() => {
  sequence++
  window.clearTimeout(timer)
  document.removeEventListener('visibilitychange', refresh)
})
</script>

<template>
  <section class="performance">
    <div class="toolbar">
      <div>
        <h2>{{ db ? 'MongoDB' : 'Valkey' }} 性能指标</h2>
        <small>每 15 秒采样 · 最近探测 {{ clock(report?.sampled_at) }}</small>
      </div>
      <q-btn flat color="primary" icon="refresh" label="刷新" :loading="busy" @click="refresh" />
    </div>
    <q-banner v-if="notice" rounded role="status" class="notice">
      {{ notice }}
      <template v-if="report?.alert_id" #action>
        <q-btn flat label="查看告警" :to="{ path: '/alerts', query: { id: report.alert_id } }" />
      </template>
    </q-banner>
    <q-linear-progress v-if="!report && busy" indeterminate />
    <template v-if="report">
      <div class="cards" :class="{ external }">
        <article v-for="card in cards" :key="card.key" class="panel kpi">
          <span><q-icon :name="card.icon" size="18px" /> {{ card.label }}</span>
          <strong>{{ card.value }}</strong>
          <small>{{ card.hint }}</small>
        </article>
      </div>
      <div class="toolbar">
        <small>每 {{ report.interval_seconds }} 秒一个数据点 · 截至 {{ clock(report.sampled_at) }}</small>
        <q-btn-toggle v-model="period" no-caps flat toggle-color="primary" :options="options" aria-label="时间范围" />
      </div>
      <StorageTrend :key="period" class="panel" :points="report.series" :span="spans[period]" :end="end"
        :empty-label="reason(db ? 'read' : external ? 'latency_ms' : 'commands')"
        :title="db ? '应用读写速率' : external ? '连接延迟趋势' : '实例命令吞吐量'"
        :lines="db ? [{key:'read',label:'读取'}, {key:'write',label:'写入'}] : external ? [{key:'latency_ms',label:'往返'}] : [{key:'commands',label:'命令'}]"
        :unit="external ? 'ms' : '次/秒'" />
      <div v-if="!external" class="pair">
        <StorageTrend class="panel" :points="report.series" :span="spans[period]" :end="end"
          :empty-label="reason(db ? 'p95_ms' : 'used_memory')"
          :title="db ? '命令耗时 P95' : '实例内存趋势'" :unit="db ? 'ms' : 'B'"
          :lines="db ? [{key:'p95_ms',label:'读写命令'}] : [{key:'used_memory',label:'已用内存'}]" />
        <article class="panel">
          <h3>{{ db ? '存储分布' : '实例统计' }}</h3>
          <template v-if="db">
            <small>空间采样 {{ clock(values.space_at) }}</small>
            <q-linear-progress v-if="values.total_bytes && values.storage_bytes != null" rounded size="12px" class="q-my-md"
              :value="values.storage_bytes / values.total_bytes" color="primary" track-color="teal" />
          </template>
          <div v-for="item in facts" :key="item.key" class="fact">
            <span>{{ item.label }}</span><b>{{ item.value === '—' && item.hint ? item.hint : item.value }}</b>
          </div>
        </article>
      </div>
      <small v-if="db">仅统计当前业务库的成功读写命令，批量操作按命令计。P95 为耗时直方图估算值，空间每 5 分钟采样。</small>
      <small v-else>缓存采样 {{ clock(values.cache_at) }} · {{ external ? '外部服务仅统计当前应用。' : '应用缓存为抽样估算，实例指标涵盖整个 Valkey，包含监控命令。两种内存读数不可相加。' }}</small>
    </template>
  </section>
</template>

<style scoped>
.performance { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; container-type: inline-size; }
.toolbar, .fact { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
h2, h3 { margin: 0 0 6px; font-weight: 600; line-height: 1.45; font-size: 20px; }
h3 { font-size: 16px; }
small, .kpi span, .fact span { font-size: 12px; color: var(--text-secondary); }
.notice { background: color-mix(in srgb, var(--q-warning) 14%, var(--surface)); }
.cards, .pair { display: grid; gap: 12px; grid-template-columns: repeat(4, minmax(0, 1fr)); }
.external { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.pair { grid-template-columns: 1.3fr 1fr; }
.panel { border-radius: 16px; background: var(--surface); border: 1px solid var(--border-subtle); padding: 18px; min-width: 0; }
.kpi { display: flex; gap: 8px; flex-direction: column; overflow-wrap: anywhere; }
.kpi strong { font-size: clamp(18px, 2.6cqw, 25px); line-height: 1.35; font-variant-numeric: tabular-nums; }
.kpi i { color: var(--q-primary); }
.kpi:nth-child(2) i { color: #10a58e; }
.kpi:nth-child(3) i { color: #9765db; }
.kpi:nth-child(4) i { color: #dd8627; }
.fact { padding: 15px 0; border-bottom: 1px solid var(--border-subtle); font-variant-numeric: tabular-nums; }
.fact:last-child { border-bottom: none; }
@container (max-width: 740px) {
  .cards { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .pair { grid-template-columns: minmax(0, 1fr); }
  .panel { padding: 12px; }
  .external .kpi:first-child { grid-column: 1 / -1; }
  .toolbar :deep(.q-btn) { padding-inline: 8px; min-height: 44px; }
}
</style>
