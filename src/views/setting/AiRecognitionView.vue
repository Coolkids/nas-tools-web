<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { type QTableColumn } from 'quasar'
import { dateFilters, day } from '@/components/recognition/tokenBilling'
import { recognitionReasonLabels } from '@/utils/recognitionReasons'
import ScrollToTop from '@/components/ScrollToTop.vue'
import RecognitionTracePanel from '@/components/recognition/RecognitionTracePanel.vue'
import RecognitionCleanupActions from '@/components/recognition/RecognitionCleanupActions.vue'
import LLMTokenUsage from '@/components/recognition/LLMTokenUsage.vue'
import { downloadRecognitionJsonl, downloadRecognitionXlsx, getRecognitionProviders, getRecognitionStatistics, listRecognitionHistory,
  submitRecognition, RecognitionAPIError, type RecognitionHistoryFilters, type RecognitionHistoryItem, type RecognitionStatistics } from '@/api/recognition'
import { durationLabel, recognitionStatuses, statusColor, statusLabel } from '@/utils/recognitionEvents'
const route = useRoute(), router = useRouter()
const draft = reactive({ title: '', status: '', source: '', provider_id: '', action_type: '', reason: '', date_from: day(-13), date_to: day(), type: '', cache_hit: '' })
const range = ref(14)
const exportDates = ref({ created_from: day(-13), created_to: day() })
function quickDate(n: number) {
  range.value = n
  draft.date_from = n ? day(1-n) : ''
  draft.date_to = n ? day() : ''
  search()
}
const applied = ref<RecognitionHistoryFilters>(dateFilters(draft.date_from,draft.date_to))
const records = shallowRef<RecognitionHistoryItem[]>([]), stats = shallowRef<RecognitionStatistics>()
const providers = ref<{ label: string; value: string }[]>([])
const page = ref(1), total = ref(0), loading = ref(false), error = ref(''), statsError = ref(''), exporting = ref(''), notice = ref('')
const detailOpen = ref(false), requestId = ref(''), submitting = ref(false), newTitle = ref(''), submitOpen = ref(false)
const pageSize = 20
let request: AbortController | undefined, statsRequest: AbortController | undefined
const canManage = computed(() => Boolean(stats.value?.can_manage))
const hasMore = computed(() => records.value.length < total.value)
const columns: QTableColumn<RecognitionHistoryItem>[] = [
  { name: 'title', label: '原始名称 / 最终结果', field: 'title', align: 'left', style: 'max-width: 360px; white-space: normal' },
  { name: 'status', label: '状态', field: 'status', align: 'left' }, { name: 'media_type', label: '类型', field: 'media_type', align: 'left' },
  { name: 'score', label: '匹配评分', field: 'score', align: 'left' }, { name: 'duration_ms', label: '总耗时', field: 'duration_ms', align: 'left' },
  { name: 'llm_usage', label: 'API Token', field: 'llm_usage', align: 'left' },
  { name: 'started_at', label: '开始时间', field: 'started_at', align: 'left' }, { name: 'detail', label: '详情', field: 'request_id', align: 'left' }
]
const modes = { all: '记录全部', failed: '只记录失败', none: '不记录' }
const typeName = (value: unknown) => value === 'movie' ? '电影' : value === 'tv' ? '电视剧' : '未确定'
const time = (value: string) => new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})
function resultLink(row: RecognitionHistoryItem) { return row.status === 'MATCHED' ? row.tmdb_url : null }
async function load(append = false) {
  request?.abort(); const active = new AbortController(); request = active; loading.value = true; error.value = ''
  const nextPage = append ? page.value + 1 : page.value
  try {
    const response = await listRecognitionHistory({ ...applied.value, page: nextPage, page_size: pageSize }, active.signal)
    if (active.signal.aborted) return
    const merged = new Map((append ? records.value : []).map(row => [row.request_id, row]))
    for (const row of response.items) merged.set(row.request_id, row)
    records.value = [...merged.values()]; total.value = response.total; page.value = nextPage
  } catch (cause) { if (!active.signal.aborted) error.value = (cause as Error).message }
  finally { if (!active.signal.aborted) loading.value = false }
}
async function loadStats() {
  statsRequest?.abort(); const active = new AbortController(); statsRequest = active; statsError.value = ''
  try { const value = await getRecognitionStatistics(applied.value, active.signal); if (!active.signal.aborted) stats.value = value }
  catch (cause) { if (!active.signal.aborted) statsError.value = (cause as Error).message }
}
function search() {
  const filters: RecognitionHistoryFilters = {}
  for (const [key, value] of Object.entries(draft)) if (value !== '' && value !== null) (filters as Record<string, unknown>)[key] = key === 'cache_hit' ? value === 'true' : String(value).trim()
  if (draft.date_from && draft.date_to && draft.date_from > draft.date_to) { error.value = '开始日期不能晚于结束日期'; return }
  exportDates.value = { created_from: draft.date_from, created_to: draft.date_to }
  const dates = dateFilters(draft.date_from,draft.date_to)
  if (dates.date_from) filters.date_from = dates.date_from
  if (dates.date_to) filters.date_to = dates.date_to
  stats.value = undefined
  applied.value = filters; page.value = 1; records.value = []; void load(); void loadStats()
}
function openDetail(id: string) { requestId.value = id; detailOpen.value = true; void router.replace({ query: { ...route.query, request_id: id } }) }
function refresh() { page.value = 1; void load(); void loadStats() }
async function submit() {
  if (!newTitle.value.trim() || submitting.value) return
  submitting.value = true; error.value = ''
  try {
    const task = await submitRecognition({ title: newTitle.value.trim(), idempotency_key: crypto.randomUUID() })
    submitOpen.value = false; openDetail(task.request_id)
  } catch (cause) { error.value = cause instanceof RecognitionAPIError && cause.status === 409 ? '任务接入状态已变化，请稍后重新提交。' : (cause as Error).message }
  finally { submitting.value = false }
}
async function exportRecords(format: 'jsonl' | 'xlsx') {
  exporting.value = format; notice.value = ''; error.value = ''
  try {
    const filters: Record<string, string> = {}
    for (const [key,value] of Object.entries(applied.value)) {
      if (key !== 'date_from' && key !== 'date_to') filters[key]=String(value)
    }
    for (const [key,value] of Object.entries(exportDates.value)) if (value) filters[key]=value
    const blob = await (format === 'jsonl' ? downloadRecognitionJsonl(filters) : downloadRecognitionXlsx(filters))
    const url = URL.createObjectURL(blob), link = document.createElement('a')
    link.href = url; link.download = `媒体识别记录.${format}`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
    notice.value = `${format.toUpperCase()} 导出已开始下载，范围与当前已查询条件一致。`
  } catch (cause) { error.value = (cause as Error).message || '导出失败' }
  finally { exporting.value = '' }
}
async function loadMore(_index: number, done: (stop?: boolean) => void) { if (!loading.value && hasMore.value) await load(true); done(!hasMore.value || Boolean(error.value)) }
watch(detailOpen, value => { if (!value && route.query.request_id) { const query = { ...route.query }; delete query.request_id; void router.replace({ query }) } })
watch(() => route.query.request_id, value => { if (typeof value === 'string' && value) { requestId.value = value; detailOpen.value = true } else detailOpen.value = false }, { immediate: true })
onMounted(() => {
  void load(); void loadStats()
  void getRecognitionProviders().then(value => { providers.value = value.providers.map(provider => ({ label: String(provider.display_name || provider.provider_id), value: String(provider.provider_id) })) }).catch(() => {})
})
onBeforeUnmount(() => { request?.abort(); statsRequest?.abort() })
</script>

<template>
  <div class="page-shell recognition-history">
    <header class="record-top">
      <h1>媒体识别记录</h1>
      <div class="actions">
        <q-btn flat icon="event" :label="range<0?'自定义':range?'近 '+range+' 天':'全部时间'" icon-right="expand_more">
          <q-menu><q-list><q-item v-for="n in [0,1,7,14,30]" :key="n" clickable v-close-popup @click="quickDate(n)"><q-item-section>{{ n?'近 '+n+' 天':'全部时间' }}</q-item-section></q-item></q-list></q-menu>
        </q-btn>
        <q-btn outline icon="file_download" :label="$q.screen.lt.sm?'':'导出'" aria-label="导出记录" :loading="!!exporting">
          <q-menu><q-list><q-item v-for="format in (['jsonl','xlsx'] as const)" :key="format" clickable v-close-popup @click="exportRecords(format)"><q-item-section>导出 {{ format==='xlsx'?'Excel':'JSONL' }}</q-item-section></q-item></q-list></q-menu>
        </q-btn>
        <q-btn color="primary" unelevated icon="play_arrow" label="发起识别" @click="submitOpen=true"/>
      </div>
      <div v-if="stats" class="record-mode" aria-label="历史覆盖范围">
        <q-icon name="history" size="18px"/>记录方式 <b>{{ modes[stats.record_mode] }}</b>
        <q-btn dense flat round icon="info_outline" size="sm" aria-label="统计说明"><q-popup-proxy><q-card class="q-pa-md" style="max-width:360px">
          {{ stats.coverage_description }}。用量仅按北京时间日期筛选，包含仅解析与连接测试，不受记录清理影响。
          <p v-if="stats.record_mode==='failed'">保留失败、超时、待确认和异常中断，不能推算整体成功率。</p>
          <p>统计样本 {{ stats.saved_count }} 条 <span v-if="stats.success_rate!=null"> · 匹配率 {{ (stats.success_rate*100).toFixed(1) }}%</span> <span v-if="stats.p95_duration_ms!=null"> · P95 {{ durationLabel(stats.p95_duration_ms) }}</span></p>
        </q-card></q-popup-proxy></q-btn>
        已保存 {{ total }} 条
        <q-btn v-if="canManage" flat dense color="primary" label="记录设置" icon-right="north_east" to="/basic?tab=ai&section=records"/>
      </div>
    </header>
    <q-banner v-if="error" class="history-banner text-negative" role="alert">{{ error }}<q-btn flat label="重新查询记录" :disable="loading" @click="load()" /></q-banner>
    <q-banner v-if="notice" class="history-banner" role="status">{{ notice }}</q-banner>
    <LLMTokenUsage v-if="stats" aggregate :dates="exportDates" :usage="stats.llm_usage" :manage="canManage" :trend="stats.usage_trend?.slice(-30).map(r=>r.total_tokens||0)"/>
    <q-banner v-if="statsError" class="history-banner" role="alert">统计范围暂不可用：{{ statsError }}<q-btn flat label="重新读取统计" @click="loadStats" /></q-banner>
    <q-card flat bordered>
      <q-card-section class="history-filters"><q-input v-model="draft.title" label="原始名称" outlined dense clearable @keyup.enter="search" /><q-select v-model="draft.status" :options="Object.entries(recognitionStatuses).filter(([key]) => key === key.toUpperCase()).map(([value, label]) => ({ value, label }))" label="识别状态" emit-value map-options clearable outlined dense /><q-select v-model="draft.type" :options="[{ label: '电影', value: 'movie' }, { label: '电视剧', value: 'tv' }]" label="媒体类型" emit-value map-options clearable outlined dense /><q-btn color="primary" label="查询记录" :loading="loading" @click="search" /></q-card-section>
      <q-expansion-item label="更多筛选" icon="tune" class="advanced-filters"><div class="history-filters"><q-input v-model="draft.source" label="业务来源" outlined dense clearable /><q-select v-model="draft.provider_id" :options="providers" label="识别方式" emit-value map-options clearable outlined dense /><q-input v-model="draft.action_type" label="动作或节点 ID" outlined dense clearable /><q-input v-model="draft.reason" label="失败原因码" outlined dense clearable /><q-input @update:model-value="range=-1" v-model="draft.date_from" type="date" label="开始日期" outlined dense clearable /><q-input @update:model-value="range=-1" v-model="draft.date_to" type="date" label="结束日期" outlined dense clearable /><q-select v-model="draft.cache_hit" :options="[{ label: '缓存命中', value: 'true' }, { label: '未命中缓存', value: 'false' }]" label="缓存情况" emit-value map-options clearable outlined dense /></div></q-expansion-item>
      <div v-if="!$q.screen.lt.sm" class="history-table"><q-table @row-click="(_,row) => openDetail(row.request_id)" :rows="records" :columns="columns" row-key="request_id" flat :loading="loading" hide-pagination :rows-per-page-options="[0]" no-data-label="暂无已保存的媒体识别记录">
        <template #body-cell-title="cell"><q-td :props="cell"><div class="namecell"><q-icon :name="cell.row.media_type==='tv'?'live_tv':'movie'" class="mediaicon" :class="{tv:cell.row.media_type==='tv'}"/><div><strong>{{ cell.row.title || '（空名称）' }}</strong><div v-if="cell.row.result_title" class="text-primary"><a v-if="resultLink(cell.row)" @click.stop :href="resultLink(cell.row)!" target="_blank" rel="noopener noreferrer">{{ cell.row.result_title }} ({{ cell.row.tmdb_id }})</a><span v-else>{{ cell.row.result_title }}<span v-if="cell.row.tmdb_id"> ({{ cell.row.tmdb_id }})</span></span></div><div v-if="cell.row.failure_code" class="reason">{{ recognitionReasonLabels[cell.row.failure_code] || cell.row.failure_code }}</div><div class="text-caption text-secondary">{{ cell.row.source }}<span v-if="cell.row.cache_source"> · 缓存 {{ cell.row.cache_source }}</span></div></div></div></q-td></template>
        <template #body-cell-status="cell"><q-td :props="cell"><span :class="'state text-'+statusColor(cell.row.status)">{{ statusLabel(cell.row.status) }}</span></q-td></template>
        <template #body-cell-media_type="cell"><q-td :props="cell">{{ typeName(cell.row.media_type) }}</q-td></template>
        <template #body-cell-score="cell"><q-td :props="cell">{{ typeof cell.row.score === 'number' ? cell.row.score.toFixed(4) : '未记录' }}</q-td></template>
        <template #body-cell-duration_ms="cell"><q-td :props="cell">{{ durationLabel(cell.row.duration_ms) }}</q-td></template>
        <template #body-cell-llm_usage="cell"><q-td :props="cell"><LLMTokenUsage :usage="cell.row.llm_usage" compact /></q-td></template>
        <template #body-cell-started_at="cell"><q-td :props="cell">{{ time(cell.row.started_at) }}</q-td></template>
        <template #body-cell-detail="cell"><q-td :props="cell"><q-btn flat round icon="chevron_right" aria-label="查看流程" @click.stop="openDetail(cell.row.request_id)" /></q-td></template>
      </q-table></div>
      <q-infinite-scroll v-else :disable="!hasMore || loading || Boolean(error)" :offset="150" @load="loadMore"><div class="mobile-history"><article v-for="row in records" :key="row.request_id" class="mobile-history-record"><div class="namecell">
          <q-icon :name="row.media_type==='tv'?'live_tv':'movie'" class="mediaicon" :class="{tv:row.media_type==='tv'}"/>
          <div class="col"><h3>{{ row.title || '（空名称）' }}</h3>
            <div v-if="row.failure_code" class="reason">{{ recognitionReasonLabels[row.failure_code] || row.failure_code }}</div>
            <a v-if="resultLink(row)" :href="resultLink(row)!" target="_blank" rel="noopener noreferrer">{{ row.result_title || row.tmdb_id }}</a>
            <div v-else-if="row.result_title">{{ row.result_title }}</div>
          </div>
          <span :class="'state text-'+statusColor(row.status)">{{ statusLabel(row.status) }}</span>
        </div>
        <div class="row items-center justify-between q-mt-sm">
          <div class="text-caption text-secondary">{{ time(row.started_at) }} · {{ durationLabel(row.duration_ms) }}<br/>{{ typeName(row.media_type) }} · {{ row.source }} · 评分 {{ row.score ?? '—' }}</div>
          <LLMTokenUsage :usage="row.llm_usage" compact/>
          <q-btn flat round icon="chevron_right" aria-label="查看流程" @click="openDetail(row.request_id)"/>
        </div></article></div></q-infinite-scroll>
      <q-card-section v-if="!records.length && !loading" class="history-empty">暂无已保存记录。升级会清理旧识别历史；当前记录策略、筛选条件及历史清理都会影响可见范围。</q-card-section>
      <q-card-section class="history-pagination"><span class="text-caption text-secondary">共 {{ total }} 条已保存记录</span><q-pagination v-if="!$q.screen.lt.sm && total > pageSize" v-model="page" :max="Math.ceil(total / pageSize)" :max-pages="5" direction-links aria-label="记录分页" @update:model-value="load()" /><q-btn v-if="$q.screen.lt.sm && hasMore" flat color="primary" label="加载更多记录" :loading="loading" @click="load(true)" /></q-card-section>
    </q-card>
    <q-card v-if="canManage" flat bordered class="q-mt-lg"><q-card-section><h2 class="cleanup-title">清理识别记录</h2><RecognitionCleanupActions @completed="refresh" /></q-card-section></q-card>
    <q-dialog v-model="detailOpen" :maximized="$q.screen.lt.sm" no-route-dismiss><q-card class="history-detail-dialog"><q-card-section class="row items-center recognition-detail-heading"><h2 class="detail-title">识别记录详情</h2><q-space /><q-btn flat round icon="close" aria-label="关闭识别详情" v-close-popup /></q-card-section><q-separator /><q-card-section><RecognitionTracePanel v-if="detailOpen && requestId" :request-id="requestId" :can-manage="canManage" @follow="openDetail" @completed="refresh" /></q-card-section></q-card></q-dialog>
    <q-dialog v-model="submitOpen" persistent><q-card class="new-recognition-dialog"><q-card-section><h2 class="detail-title">发起媒体识别</h2><p>使用当前设置创建只读识别任务，可实时查看进度；关闭详情不会取消任务。</p><q-input v-model="newTitle" label="待识别名称" outlined maxlength="2048" @keyup.enter="submit" /><p v-if="error" class="text-negative" role="alert">{{ error }}</p></q-card-section><q-card-actions align="right"><q-btn flat label="取消" :disable="submitting" v-close-popup /><q-btn color="primary" label="开始识别" :disable="!newTitle.trim()" :loading="submitting" @click="submit" /></q-card-actions></q-card></q-dialog>
    <ScrollToTop />
  </div>
</template>
<style scoped>
 .record-top{display:grid;grid-template-columns:1fr auto;align-items:center;gap:6px;margin-bottom:18px}
.record-top h1{font-size:clamp(21px,3vw,28px);font-weight:700;margin:0;line-height:1.4}
.actions,.record-mode,.namecell{display:flex;gap:10px;align-items:center}
.record-mode,.reason{color:var(--text-secondary);font-size:13px}
.record-mode{gap:7px;flex-wrap:wrap}.actions{grid-row:1/3;grid-column:2;flex-wrap:wrap}
.actions .q-btn,.history-filters .q-btn{border-radius:9px}
.record-mode b{color:var(--text-primary)}
.recognition-history>.q-card{border-radius:15px}
.history-table :deep(th){color:var(--text-secondary);background:var(--surface-muted)}
.history-table :deep(td){padding:13px 10px}
.history-table strong{font-size:14px}
.mediaicon{padding:10px;border-radius:10px;color:var(--q-primary);background:var(--primary-soft);font-size:20px}
.mediaicon.tv{color:#8053de;background:#8855de18}
.state{display:inline-flex;align-items:center;gap:6px;font-size:12px;white-space:nowrap;border-radius:7px;background:color-mix(in srgb,currentColor 10%,transparent);padding:4px 9px}
.state:before{content:'';width:7px;height:7px;background:currentColor;border-radius:50%}
@media(max-width:850px){.record-top{display:flex;flex-wrap:wrap;justify-content:space-between}.actions{gap:5px}.actions .q-btn{padding:5px 8px;font-size:13px}.record-mode{font-size:12px}.namecell{align-items:start}.mobile-history-record .namecell h3{line-height:1.5;margin:0 0 4px}.namecell .col{min-width:0}.history-filters{grid-template-columns:1fr 1fr}}
.history-banner { margin-bottom: 16px; background: var(--surface-muted); border-radius: 8px; }.history-filters { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)) auto; gap: 12px; }.advanced-filters { padding: 0 16px 16px; }.advanced-filters .history-filters { padding-top: 12px; }.history-table { overflow-x: auto; }.history-table :deep(.q-table) { min-width: 850px; }.history-table strong { display: block; overflow-wrap: anywhere; }.history-pagination { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; }.mobile-history-record { padding: 18px; border-bottom: 1px solid var(--border-subtle); overflow-wrap: anywhere; }.mobile-history-record h3 { font-size: 15px; margin: 12px 0; }.mobile-history-record p { margin: 8px 0; }.history-empty { color: var(--text-secondary); line-height: 1.7; }.recognition-detail-heading { position: sticky; top: 0; z-index: 10; background: var(--surface); }.history-detail-dialog { width: 1200px; max-width: 96vw; }.detail-title,.cleanup-title { margin: 0; font-size: 19px; font-weight: 650; }.cleanup-title { margin-bottom: 16px; }.new-recognition-dialog { width: 520px; max-width: 94vw; }.new-recognition-dialog p { color: var(--text-secondary); font-size: 13px; line-height: 1.7; }@media(max-width: 767px) { .history-filters { grid-template-columns: repeat(2, minmax(0, 1fr)); }.history-detail-dialog { max-width: 100vw; }.detail-title { font-size: 18px; } }
</style>
