<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router'
import { useQuasar } from 'quasar'
import { command, sources, summary, useAlertPoll, type AlertItem, type AlertPage, type Summary } from '@/api/alerts'
import { getLogging } from '@/api/system'
import { useModalStore } from '@/stores/modal'

const route = useRoute()
const router = useRouter()
const modal = useModalStore()
const q = useQuasar()
const narrow = computed(() => q.screen.width < 900)
const archive = computed(() => route.query.view === 'history')
const http = computed(() => route.query.external_http === 'true')
const level = computed(() => String(route.query.level || ''))
const source = computed(() => String(route.query.source || ''))
const id = computed(() => String(route.query.id || ''))
const cursor = computed(() => Number(route.query.cursor || 0))
const page = ref<AlertPage>()
const selected = ref<AlertItem>()
const message = ref('')
const clearing = ref(false)
const names = { active: '活动中', cleared: '手动清除', recovered: '自动恢复', retired: '停止监测' }
const stages: Record<string, string> = {
  connection: '连接', auth: '授权', timeout: '等待响应', tls: 'TLS 握手', dns: '域名解析', proxy: '代理连接',
  execution: '任务执行', xml: 'XML 解析', submission: '提交任务', task: '任务回读', write: '本地写入',
  download: '下载', decode: '内容校验', generate: '生成文件', invalid: '响应校验', rate_limit: '限流',
  upstream: '上游服务', response: '响应', missing: '资源查询'
}
let listOffset = 0
let restoreScroll = false
function backToList() {
  restoreScroll = true
  void navigate({ cursor: route.query.cursor })
}
const levels = { error: '错误', warning: '警告' }
const options = [{ label: '全部来源', value: '' }, ...Object.entries(sources).map(([value, label]) => ({ value, label }))]
const targets: Record<string, string> = {
  valkey: '/basic?tab=cache&view=metrics', mongodb: '/basic?tab=database&view=metrics',
  downloader: '/downloader', indexer: '/indexer', tmdb: '/recognition', scraper: '/basic?tab=media',
  artwork: '/basic?tab=media', integration: '/basic?tab=service', system: '/service'
}
const format = (v: string) => new Date(v).toLocaleString('zh-CN', { hour12: false })
function navigate(patch: LocationQueryRaw, push = false) {
  const location = { query: { ...route.query, id: undefined, cursor: undefined, ...patch } }
  return push ? router.push(location) : router.replace(location)
}
function choose(item: AlertItem) {
  listOffset = window.scrollY
  void navigate({ id: item.id, cursor: route.query.cursor }, narrow.value)
}
const { refresh, busy, error } = useAlertPoll(() => route.fullPath, async () => {
  const identity = id.value
  const result = await command<AlertPage>('list_alerts', {
    view: archive.value ? 'history' : 'active', level: level.value || undefined,
    source: source.value || undefined, external_http: http.value, cursor: cursor.value, limit: 20
  })
  let detail = identity ? result.items.find(item => item.id === identity) : undefined
  if (identity && !detail) {
    const response = await command<{ alert: AlertItem }>('get_alert', { id: identity })
    detail = response.alert
  }
  return () => {
    summary.value = result.summary
    page.value = result
    selected.value = detail || result.items[0]
    if (restoreScroll && !identity) {
      restoreScroll = false
      void nextTick(() => window.scrollTo(0, listOffset))
    }
  }
}, () => { page.value = undefined; selected.value = undefined })

async function clear(item: AlertItem) {
  if (!await modal.confirm('确认已核对「' + item.title + '」？仅将这条告警移入历史，原任务和日志会保留。', '清除告警', '确认清除')) return
  clearing.value = true
  try {
    const result = await command<{ summary: Summary }>('clear_alert', { id: item.id, revision: item.revision })
    summary.value = result.summary
    message.value = '告警已清除，记录已移入历史。'
    if (id.value === item.id) await navigate({ cursor: route.query.cursor })
    else await refresh()
  } catch (cause) {
    modal.error(cause instanceof Error ? cause.message : '清除失败，请重新确认')
    await refresh()
  } finally {
    clearing.value = false
  }
}
async function showLog(item: AlertItem) {
  const link = item.log_ref
  if (!link) return
  try {
    const result = await getLogging(link.id - 1, '', link.stream_id)
    const line = result.stream_id === link.stream_id && result.loglist.find(entry => entry.id === link.id)
    await modal.alert(line ? line.time + ' · ' + line.text : '原日志已过期，仍可查看告警摘要。', '关联日志')
  } catch { modal.error('暂时无法读取关联日志') }
}
</script>

<template>
  <section class="page-shell alerts">
    <header>
      <div><h1>告警中心</h1><span class="muted">活动告警 {{ summary?.active_count ?? '—' }} 条 · 每 15 秒更新</span></div>
      <q-btn flat color="primary" icon="refresh" label="刷新" :loading="busy" @click="refresh" />
    </header>
    <q-banner v-if="error" rounded role="alert">{{ error }} · 状态未更新 <q-btn flat label="返回列表" @click="router.replace('/alerts')" /></q-banner>
    <q-banner v-if="summary?.persistence === 'memory'" rounded>告警暂存于内存，重启可能丢失未保存的记录。</q-banner>
    <q-banner v-if="summary?.overflow" rounded>活动告警达到上限，部分新告警未记录。</q-banner>
    <div role="status" class="text-positive">{{ message }}</div>
    <div v-if="!narrow || !id">
      <q-tabs :model-value="archive ? 'history' : 'active'" align="left" active-color="primary"
        @update:model-value="value => navigate({ view: value === 'history' ? value : undefined })">
        <q-tab name="active" label="活动告警" /><q-tab name="history" label="历史记录" />
      </q-tabs>
      <div class="filters">
        <q-btn-toggle flat no-caps toggle-color="primary" :model-value="level"
          :options="[{ label: '全部', value: '' }, { label: '错误 ' + (page?.level_counts.error ?? '—'), value: 'error' }, { label: '警告 ' + (page?.level_counts.warning ?? '—'), value: 'warning' }]"
          @update:model-value="value => navigate({ level: value || undefined })" />
        <q-select dense outlined emit-value map-options :options="options" :model-value="source" aria-label="告警来源"
          @update:model-value="value => navigate({ source: value || undefined })" />
        <q-checkbox :model-value="http" label="仅外部 HTTP" @update:model-value="value => navigate({ external_http: value ? 'true' : undefined })" />
      </div>
    </div>
    <q-btn v-else flat icon="arrow_back" label="返回列表" @click="backToList" />
    <q-linear-progress v-if="busy && !page" indeterminate />
    <div v-if="page" class="split">
      <article v-if="!narrow || !id" class="panel">
        <div class="line muted">共 {{ page.total }} 条</div>
        <button v-for="item in page.items" :key="item.id" class="record" :aria-current="selected?.id === item.id"
          @click="choose(item)">
          <span class="line">
            <b :class="item.level"><q-icon :name="item.level === 'error' ? 'error_outline' : 'warning_amber'" size="18px" /> {{ levels[item.level] }}</b>
            <span>{{ sources[item.source] }}</span>
            <small v-if="item.external_http">HTTP</small>
            <small class="right">{{ archive ? names[item.state] : item.count + ' 次' }}</small>
          </span>
          <strong>{{ item.title }}</strong>
          <span class="line muted">{{ item.target }}<time class="right">{{ format(item.closed_at || item.last_at) }}</time></span>
        </button>
        <div v-if="!page.items.length" class="empty">
          <template v-if="source || level || http">没有符合条件的告警 <q-btn flat color="primary" label="重置筛选" @click="navigate({ level: undefined, source: undefined, external_http: undefined })" /></template>
          <template v-else>{{ archive ? '暂无历史记录' : '当前没有活动告警' }}</template>
        </div>
        <div v-if="cursor || page.next_cursor" class="line">
          <q-btn flat label="上一页" :disable="!cursor" @click="navigate({ cursor: Math.max(0, cursor - 20) })" />
          <q-btn flat label="下一页" :disable="!page.next_cursor" @click="navigate({ cursor: page.next_cursor })" />
        </div>
      </article>
      <article v-if="selected && (!narrow || id)" class="panel detail">
        <div class="line"><b :class="selected.level"><q-icon :name="selected.level === 'error' ? 'error_outline' : 'warning_amber'" size="20px" /> {{ levels[selected.level] }}</b>
          {{ sources[selected.source] }} · {{ names[selected.state] }}</div>
        <h2>{{ selected.title }}</h2>
        <p class="muted">{{ selected.target }} · {{ stages[selected.stage] || selected.stage }} · {{ selected.event }}</p>
        <p v-if="selected.description !== selected.title">{{ selected.description }}</p>
        <p v-if="selected.http" class="notice">{{ selected.http.method }} · {{ selected.http.status ?? '未收到响应' }} · {{ stages[selected.http.reason] || selected.http.reason }}
          <span v-if="selected.http.retry_after_seconds != null"> · 建议等待 {{ selected.http.retry_after_seconds }} 秒</span>
        </p>
        <h3>处理建议</h3><p>{{ selected.advice }}</p>
        <div class="actions">
          <q-btn outline color="primary" :to="selected.source === 'downloader' && selected.resolution === 'manual' ? '/downloading' : targets[selected.source]"
            :label="['valkey','mongodb'].includes(selected.source) ? '性能指标' : '前往相关页面'" />
          <q-btn v-if="selected.log_ref" flat label="关联日志" @click="showLog(selected)" />
          <q-btn v-if="selected.resolution === 'manual' && selected.state === 'active'" flat color="negative" label="清除告警" :loading="clearing" @click="clear(selected)" />
        </div>
        <h3>发生记录 · {{ selected.count }} 次</h3>
        <div class="timeline">
          <p>首次发生 <time>{{ format(selected.first_at) }}</time></p>
          <p>最近发生 <time>{{ format(selected.last_at) }}</time></p>
          <p v-if="selected.closed_at">{{ names[selected.state] }} <time>{{ format(selected.closed_at) }}</time><br />{{ selected.close_reason }}<span v-if="selected.closed_by"> · {{ selected.closed_by }}</span></p>
          <p v-else>{{ selected.resolution === 'auto' ? '等待自动恢复' : '等待管理员核对' }}</p>
        </div>
      </article>
    </div>
  </section>
</template>

<style scoped>
.alerts { overflow-wrap: anywhere; }
h1, h2, h3 { font-weight: 600; line-height: 1.45; margin: 0 0 6px; }
h1 { font-size: 24px; }
h2 { font-size: 20px; margin-top: 18px; }
h3 { font-size: 15px; margin-top: 24px; }
header, .filters, .line, .actions { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; }
header { justify-content: space-between; margin-bottom: 14px; }
.filters { margin: 16px 0; }
.filters :deep(.q-select) { min-width: 148px; }
.muted, time, small { color: var(--text-secondary); font-size: 12px; }
.split { display: grid; grid-template-columns: minmax(0, 1.12fr) minmax(0, 1fr); gap: 18px; align-items: start; }
.panel { background: var(--surface); border: 1px solid var(--border-subtle); border-radius: 16px; overflow: hidden; }
.panel > .line { padding: 14px 18px; }
.record { display: block; width: 100%; padding: 16px 18px; text-align: left; background: none; border: 0; border-top: 1px solid var(--border-subtle); color: inherit; cursor: pointer; }
.record:hover, .record[aria-current=true], .notice { background: color-mix(in srgb, var(--q-primary) 8%, var(--surface)); }
.record[aria-current=true] { box-shadow: inset 3px 0 var(--q-primary); }
.record strong { display: block; margin: 7px 0; font-size: 16px; }
.right { margin-left: auto; }
.detail { padding: 22px; position: sticky; top: 78px; }
.detail > .line { padding: 0; }
.notice, .empty { padding: 16px; border-radius: 10px; }
.timeline { border-left: 2px solid var(--border-subtle); padding-left: 14px; }
time { font-variant-numeric: tabular-nums; }
.error { color: var(--q-negative); }
.warning { color: #c58415; }
@media (max-width: 899px) {
  .split { grid-template-columns: minmax(0, 1fr); }
  .detail { position: static; padding: 16px; }
  .filters { gap: 6px; }
  .filters :deep(.q-btn) { padding-inline: 8px; }
  .filters :deep(.q-select) { min-width: 126px; }
  .alerts :deep(.q-btn) { min-height: 44px; }
}
</style>
