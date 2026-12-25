<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import PageHeader from '@/components/PageHeader.vue'
import AddRssMediaDialog from '@/components/AddRssMediaDialog.vue'
import RssExcelImportDialog from '@/components/RssExcelImportDialog.vue'
import RssMediaDetailDialog from '@/components/RssMediaDetailDialog.vue'
import PosterPreview from './PosterPreview.vue'
import { useModalStore } from '@/stores/modal'
import { doAction } from '@/api'
import { getMovieRssList, getTvRssList, type RssMediaItem, type RssType } from '@/api/rss'

const props = defineProps<{ type: RssType }>()
const router = useRouter()
const modal = useModalStore()
const loading = ref(false)
const items = ref<RssMediaItem[]>([])
const loadError = ref('')
const nameFilter = ref('')
const addDialogVisible = ref(false)
const detailDialogVisible = ref(false)
const selectedItem = ref<RssMediaItem | null>(null)
const editRssid = ref<string | number>('')
const editDialogVisible = ref(false)
const importDialogVisible = ref(false)
const filterRuleMap = ref<Record<string, string>>({})

const title = computed(() => props.type === 'TV' ? '电视剧订阅' : '电影订阅')
const layout = ref<'list' | 'grid'>('grid')
const stateFilter = ref('')
const stateOptions = [
  { value: '', label: '全部状态' }, { value: 'R', label: '正在订阅' },
  { value: 'S', label: '正在搜索' }, { value: 'D', label: '队列中' }
]
const emptyDescription = computed(() => props.type === 'TV' ? '当前没有正在订阅的电视剧。' : '当前没有正在订阅的电影。')
const filteredItems = computed(() => {
  const query = (nameFilter.value || '').trim().toLowerCase()
  return items.value.filter(item => (!stateFilter.value || stateFilter.value === item.state)
    && (!query || [item.name, item.year, item.season].join(' ').toLowerCase().includes(query)))
})

async function loadFilterRules() {
  try {
    const response = await doAction<{
      code: number
      ruleGroups?: Array<{ id: number | string; name: string; default?: string }>
      initRules?: Array<{ id: number | string; name: string; default?: string }>
    }>('get_filterrules', {})
    if (response.code === 0) {
      // 内置规则在 initRules 中返回，不会出现在 ruleGroups 里。
      const groups = [...(response.initRules || []), ...(response.ruleGroups || [])]
      filterRuleMap.value = Object.fromEntries(groups.map((group) => [String(group.id), group.default === 'Y' ? '' : group.name]))
    }
  } catch { filterRuleMap.value = {} }
}

function ruleName(id: string | number) { return filterRuleMap.value[String(id)] ?? String(id) }

let requestId = 0
let refreshTimer: ReturnType<typeof setTimeout> | undefined

function scheduleRefresh() {
  clearTimeout(refreshTimer)
  refreshTimer = setTimeout(() => void load(), 3000)
}

onBeforeUnmount(() => {
  requestId++
  clearTimeout(refreshTimer)
})
async function load(options: { notify?: boolean } = {}) {
  const token = ++requestId
  loading.value = true
  try {
    const response = props.type === 'TV' ? await getTvRssList() : await getMovieRssList()
    if (token !== requestId) return
    if (response.code === 0) {
      items.value = Object.values(response.result || {})
      if (items.value.some(item => item.state === 'S')) scheduleRefresh()
      if (detailDialogVisible.value) {
        selectedItem.value = items.value.find(item => item.id === selectedItem.value?.id) ?? null
        if (!selectedItem.value) detailDialogVisible.value = false
      }
      loadError.value = ''
    } else {
      loadError.value = response.msg || `获取${title.value}失败`
      if (options.notify) modal.error(loadError.value)
    }
  } catch (error) {
    if (token !== requestId) return
    loadError.value = error instanceof Error ? error.message : `获取${title.value}失败`
    if (options.notify) modal.error(loadError.value)
  } finally { if (token === requestId) loading.value = false }
}

function stateLabel(state: string) {
  return stateOptions.find(option => state && option.value === state)?.label || '状态未知'
}

function episodeText(item: RssMediaItem) {
  if (props.type === 'TV') {
    if (!item.total || item.total <= 0) return ''
    if (item.lack == null) return '共 ' + item.total + ' 集'
    return Math.max(0, item.total - item.lack) + ' / ' + item.total + ' 集'
  }
  return item.total_ep && item.current_ep ? `${item.current_ep}/${item.total_ep}` : ''
}

function filterSummary(item: RssMediaItem) {
  return [
    item.filter_rule && String(item.filter_rule) !== '0' ? ruleName(item.filter_rule) : '',
    item.filter_restype, item.filter_pix, item.filter_team, item.fuzzy_match ? '模糊匹配' : ''
  ].filter(Boolean).join(' · ')
}

function progressOf(item: RssMediaItem) {
  if (!item.total || item.total <= 0) return 0
  return Math.max(0, Math.min(100, Math.round(((item.total - (item.lack || 0)) * 100) / item.total)))
}

function openDetail(item: RssMediaItem) { selectedItem.value = item; detailDialogVisible.value = true }
function openEdit(id: string | number) { editRssid.value = id; editDialogVisible.value = true }
function goHistory() { void router.push({ path: '/rss_history', query: { t: props.type } }) }
function clearFilters() { nameFilter.value = ''; stateFilter.value = '' }
function onSuccess(message: string) { modal.success(message); void load() }
function onEditSuccess() { modal.success('编辑订阅成功'); editDialogVisible.value = false; void load() }

onMounted(() => { void loadFilterRules(); void load() })
</script>

<template>
  <div class="rss-page">
    <PageHeader :title="title">
      <template #actions>
        <q-btn color="primary" unelevated icon="add" label="新增订阅" @click="addDialogVisible = true" />
        <q-btn flat round icon="refresh" aria-label="刷新订阅" :loading="loading" @click="load({ notify: true })" />
        <q-btn flat round icon="more_horiz" aria-label="更多操作">
          <q-menu><q-list>
            <q-item clickable v-close-popup to="/rss_calendar"><q-item-section>订阅日历</q-item-section></q-item>
            <q-item clickable v-close-popup @click="goHistory"><q-item-section>订阅历史</q-item-section></q-item>
            <q-item clickable v-close-popup @click="importDialogVisible = true"><q-item-section>Excel 导入</q-item-section></q-item>
          </q-list></q-menu>
        </q-btn>
      </template>
    </PageHeader>
    <div class="toolbar">
      <q-input v-model="nameFilter" clearable outlined dense label="搜索片名、年份或季">
        <template #prepend><q-icon name="search" /></template>
      </q-input>
      <q-select v-model="stateFilter" outlined dense :options="stateOptions" emit-value map-options aria-label="订阅状态" />
      <span class="muted">{{ filteredItems.length }} 条订阅</span>
      <q-space />
      <q-btn-toggle v-model="layout" flat toggle-color="primary" :options="[
        { value: 'list', label: '列表', icon: 'view_list' }, { value: 'grid', label: '海报', icon: 'grid_view' }
      ]" />
    </div>
    <q-banner v-if="loadError" rounded class="q-mb-md" inline-actions>
      {{ loadError }}<template #action><q-btn flat color="primary" label="重试" @click="load()" /></template>
    </q-banner>
    <q-skeleton v-if="loading && !items.length" type="rect" height="100px" />
    <div v-else-if="!filteredItems.length && !loadError" class="empty-state">
      <template v-if="items.length">没有匹配的订阅<q-btn flat color="primary" label="清空筛选" @click="clearFilters" /></template>
      <template v-else>{{ emptyDescription }}<q-btn outline color="primary" label="新增订阅" @click="addDialogVisible = true" /></template>
    </div>
    <div v-else-if="filteredItems.length" :class="layout">
      <article v-for="item in filteredItems" :key="item.id">
        <PosterPreview class="poster" :src="item.poster || item.image" :alt="item.name" loading="lazy">
          <template #empty><q-icon name="movie" size="24px" /></template>
          <template #error><q-icon name="broken_image" /></template>
        </PosterPreview>
        <div class="copy">
          <button type="button" class="name" :title="item.name" @click="openDetail(item)">{{ item.name }}</button>
          <div class="meta muted">
            <span>{{ type === 'TV' ? '剧集' : '电影' }}</span><span v-if="item.year">{{ item.year }}</span>
            <span v-if="item.season && item.season !== 'S00'">{{ item.season }}</span>
            <span v-if="item.over_edition">洗版</span>
          </div>
        </div>
        <div class="rules muted" :title="filterSummary(item)">{{ filterSummary(item) }}</div>
        <div class="status">
          <q-badge outline :color="item.state === 'R' ? 'primary' : item.state === 'S' ? 'warning' : 'grey-7'" :label="stateLabel(item.state)" />
          <span v-if="episodeText(item)" class="muted">{{ episodeText(item) }}</span>
          <q-linear-progress v-if="type === 'TV' && item.total && item.total > 0 && item.lack != null" rounded size="4px" :value="progressOf(item) / 100" aria-label="订阅进度" />
        </div>
        <div class="actions">
          <q-btn flat color="primary" label="编辑" @click="openEdit(item.id)" />
          <q-btn flat label="详情" @click="openDetail(item)" />
        </div>
      </article>
    </div>

    <AddRssMediaDialog v-model="addDialogVisible" :type="type" @success="onSuccess('添加订阅成功')" @error="modal.error($event)" />
    <RssExcelImportDialog v-model="importDialogVisible" :type="type" @completed="load" @error="modal.error($event)" />
    <RssMediaDetailDialog v-model="detailDialogVisible" :item="selectedItem" :refreshing="loading" :type="type" @edit="openEdit" @removed="load" @refreshed="scheduleRefresh" />
    <AddRssMediaDialog v-model="editDialogVisible" :type="type" :rssid="editRssid" @success="onEditSuccess" @error="modal.error($event)" />
  </div>
</template>

<style scoped>
.rss-page { max-width: 1600px; margin: auto; color: var(--text-primary); container-type: inline-size; }
.rss-page :deep(.header-actions) { width: auto; padding: 0; gap: 4px; margin-inline-start: auto; }
.rss-page :deep(.page-header) { align-items: center; }
.toolbar, .meta, .actions, .status { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.toolbar { margin-bottom: 16px; }
.toolbar .q-input { width: min(20rem, 100%); }
.toolbar .q-select { min-width: 8rem; }
.muted { color: var(--text-secondary); font-size: .8125rem; }
.empty-state { display: grid; justify-items: center; gap: 12px; padding-block: 56px; }
.list, .grid article { border: 1px solid var(--border-subtle); background: var(--surface); border-radius: 12px; }
article { display: grid; gap: 8px 18px; align-items: center; padding: 12px 18px; min-width: 0; }
.list article { grid-template-columns: 52px minmax(0, 1.6fr) minmax(0, 1fr) 10rem auto; }
.list article + article { border-top: 1px solid var(--border-subtle); }
.poster { display: grid; place-items: center; width: 100%; aspect-ratio: 2 / 3; overflow: hidden; border-radius: 7px; background: var(--surface-muted); }
.copy, .rules { min-width: 0; }
.name, .rules { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.name { color: inherit; background: none; border: 0; padding: 0; cursor: pointer; max-width: 100%; font: inherit; font-weight: 600; font-size: 1rem; line-height: 1.6; }
.meta { margin-top: 3px; gap: 6px; }
.grid .rules:empty, .list .rules:empty { display: none; }
.list .status { grid-column: 4; }
.status { gap: 6px; font-size: .8125rem; color: var(--q-primary); justify-content: space-between; }
.actions { gap: 0; }
.actions .q-btn { min-height: 44px; padding-inline: 10px; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(168px, 1fr)); gap: 16px; }
.grid article { display: flex; flex-direction: column; align-items: stretch; padding: 10px; gap: 6px; }
.grid .status { margin-block-start: auto; }
@supports (grid-template-rows: subgrid) {
  .grid article { display: grid; grid-row: span 5; grid-template-columns: minmax(0, 1fr); grid-template-rows: subgrid; }
  .grid .status { grid-row: 4; align-self: start; margin-block-start: 0; }
  .grid .actions { grid-row: 5; }
}
.grid .actions { justify-content: space-between; }
@container (max-width: 52rem) {
  .list article { grid-template-columns: 66px minmax(0, 1fr) auto; gap: 4px 10px; padding: 12px; }
  .list .poster { grid-row: 1 / 4; }
  .list .actions { grid-column: 3; grid-row: 1 / 4; flex-direction: column; }
  .list .status { grid-column: 2; justify-content: start; }
}
@container (max-width: 36rem) {
  .toolbar { display: grid; grid-template-columns: minmax(0, 1fr) auto; }
  .toolbar .q-space { display: none; }
  .toolbar .q-field { min-width: 0; }
  .toolbar .q-btn-group { justify-self: end; }
  .toolbar :deep(.q-btn) { padding-inline: 6px; min-height: 44px; }
  .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
  .grid .actions .q-btn { padding-inline: 6px; }
  .list .actions .q-btn { padding-inline: 6px; }
}
</style>
