<script setup lang="ts">
import { computed, nextTick, watch, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useQuasar } from 'quasar'
import PageHeader from '@/components/PageHeader.vue'
import AddDownloadDialog from '@/components/AddDownloadDialog.vue'
import AddRssMediaDialog from '@/components/AddRssMediaDialog.vue'
import { search, getSearchTaskList, getSearchTaskResult, searchTaskDelete, type SearchParams, type SearchTaskItem, type SearchTaskResultItem, type TaskTmdbInfo } from '@/api/media'
import { useModalStore } from '@/stores/modal'
import { doAction } from '@/api/request'
import { getPageScrollTarget, getPageScrollTop } from '@/utils/pageScroll'
import ScrollToTop from '@/components/ScrollToTop.vue'
import PosterPreview from '@/components/PosterPreview.vue'

const route = useRoute()
const modal = useModalStore()
const $q = useQuasar()

const keyword = ref(String(route.query.q || ''))
const searching = ref(false)
const tasks = ref<SearchTaskItem[]>([])
const selectedTask = ref<SearchTaskItem | null>(null)
const taskResults = ref<SearchTaskResultItem[]>([])
const loadingResults = ref(false)
const resultError = ref('')
const taskError = ref('')
const tmdbInfo = ref<TaskTmdbInfo | null>(null)
const siteFilter = ref<string[]>([])
const nameFilter = ref('')
const router = useRouter()
const narrow = ref($q.screen.width < 1040)
const inDetail = computed(() => narrow.value && route.hash === '#results' && !!selectedTask.value)
const showResults = computed(() => !narrow.value || inDetail.value)
const promotion = ref('')
const promotions = [{ label: '全部促销', value: '' }, { label: '免费', value: 'free' }, { label: '下载折扣', value: 'discount' }, { label: '上传加成', value: 'upload' }]
const taskList = ref<HTMLElement>()
const resultHeading = ref<HTMLElement>()
let listTop = 0
let pageTop = 0
const savedFilters = new Map<string, { sites: string[]; name: string; promotion: string }>()
const finished = (task: SearchTaskItem) => ['success', 'failed'].includes(task.status)
function backToTasks() {
  if (window.history.state?.searchDetail) router.back()
  else void router.replace({ query: route.query, hash: '' })
}

watch(inDetail, async detail => {
  await nextTick()
  if (detail) {
    getPageScrollTarget().scrollTo(0, 0)
    resultHeading.value?.focus({ preventScroll: true })
  } else if (narrow.value) {
    if (taskList.value) taskList.value.scrollTop = listTop
    getPageScrollTarget().scrollTo(0, pageTop)
    taskList.value?.querySelector<HTMLElement>('[aria-current=true]')?.focus({ preventScroll: true })
  }
})

const taskListLoading = ref(false)
let taskPollTimer: ReturnType<typeof setTimeout> | null = null
let resultRequestToken = 0
let pollActive = false

const uniqueSites = computed(() => Array.from(new Set(taskResults.value.map((item) => item.site).filter(Boolean))).sort())
const filteredResults = computed(() => {
  let results = taskResults.value
  if (promotion.value === 'free') results = results.filter(item => item.download_volume_factor === 0)
  if (promotion.value === 'discount') results = results.filter(item => item.download_volume_factor > 0 && item.download_volume_factor < 1)
  if (promotion.value === 'upload') results = results.filter(item => item.upload_volume_factor > 1)
  if (siteFilter.value?.length) results = results.filter((item) => siteFilter.value.includes(item.site))
  const query = (nameFilter.value || '').trim().toLowerCase()
  if (query) results = results.filter((item) => (item.torrent_name || '').toLowerCase().includes(query))
  return results
})
function statusMeta(status: string): { color: 'positive' | 'warning' | 'info' | 'negative' | 'grey-7'; label: string } {
  switch (status) {
    case 'running': return { color: 'warning', label: '搜索中' }
    case 'pending':
    case 'queued': return { color: 'info', label: '排队中' }
    case 'success': return { color: 'positive', label: '完成' }
    case 'failed': return { color: 'negative', label: '失败' }
    default: return { color: 'grey-7', label: status || '未知' }
  }
}

let listToken = 0
function clearResults() {
  resultRequestToken++
  loadingResults.value = false
  taskResults.value = []
  tmdbInfo.value = null
  resultError.value = ''
}

async function fetchTaskList(options: { notify?: boolean } = {}) {
  if (taskListLoading.value && !options.notify) return
  const token = ++listToken
  taskListLoading.value = true
  try {
    const response = await getSearchTaskList()
    if (token !== listToken) return
    if (response.code === 0) {
      tasks.value = response.tasks || []
      taskError.value = ''
      if (selectedTask.value) {
        const previous = selectedTask.value
        const latest = tasks.value.find(task => task.keyword === previous.keyword)
        if (latest) {
          selectedTask.value = latest
          if (latest.status !== previous.status || latest.start_time !== previous.start_time) {
            clearResults()
            if (finished(latest)) void loadTaskResult(latest.keyword)
          }
        } else {
          clearResults()
          selectedTask.value = null
          if (route.hash === '#results') backToTasks()
        }
      }
      if (!selectedTask.value && !narrow.value && tasks.value.length && !searching.value) selectTask(tasks.value[0])
    } else {
      taskError.value = '搜索任务加载失败，可点击刷新重试。'
      if (options.notify) modal.error(taskError.value)
    }
  } catch (error) {
    if (token !== listToken) return
    taskError.value = '搜索任务加载失败，可点击刷新重试。'
    if (options.notify) modal.error(error instanceof Error ? error.message : taskError.value)
  } finally {
    if (token === listToken) {
      taskListLoading.value = false
    }
  }
}

function scheduleTaskPoll(delay = 5000) {
  if (taskPollTimer) clearTimeout(taskPollTimer)
  taskPollTimer = setTimeout(async () => {
    if (!pollActive) return
    if (document.visibilityState === 'visible') await fetchTaskList()
    if (pollActive) scheduleTaskPoll(5000)
  }, delay)
}

function onVisibilityChange() {
  if (document.visibilityState === 'visible') {
    void fetchTaskList()
    scheduleTaskPoll()
  } else if (taskPollTimer) {
    clearTimeout(taskPollTimer)
    taskPollTimer = null
  }
}

async function runSearch(params: SearchParams, promo = '') {
  if (searching.value) return
  searching.value = true
  try {
    const response = await search(params)
    if (response.code !== 0) {
      modal.error(response.msg || '搜索请求失败')
      return
    }
    if (!pollActive) return
    const cached = response.status === 'cached' && tasks.value.find(item => item.keyword === params.search_word)
    selectTask(cached || {
      keyword: params.search_word,
      status: response.status === 'running' ? 'running' : 'queued',
      start_time: '', end_time: '', message: ''
    }, true)
    promotion.value = promo
    await fetchTaskList({ notify: true })
  } catch (error) {
    modal.error(error instanceof Error ? error.message : '搜索请求失败')
  } finally {
    searching.value = false
  }
}

function doSearch() {
  const query = (keyword.value || '').trim()
  if (!query) {
    modal.warning('请输入搜索关键字')
    return
  }
  void runSearch({ search_word: query })
}

async function deleteTask(task: SearchTaskItem) {
  if (!await modal.confirm('将删除「' + task.keyword + '」的搜索记录及结果，已添加的下载任务不受影响。', '删除搜索记录')) return
  try {
    const response = await searchTaskDelete(task.keyword)
    if (response.code !== 0) {
      modal.error(response.msg || '删除失败')
      return
    }
    modal.success(`任务「${task.keyword}」已删除`)
    savedFilters.delete(task.keyword)
    tasks.value = tasks.value.filter(item => item.keyword !== task.keyword)
    if (selectedTask.value?.keyword === task.keyword) {
      clearResults()
      selectedTask.value = null
      if (route.hash === '#results') backToTasks()
    }
    await fetchTaskList({ notify: true })
  } catch (error) {
    modal.error(error instanceof Error ? error.message : '删除请求失败')
  }
}

async function loadTaskResult(keywordValue: string) {
  const token = ++resultRequestToken
  loadingResults.value = true
  resultError.value = ''
  tmdbInfo.value = null
  try {
    const response = await getSearchTaskResult(keywordValue)
    if (token !== resultRequestToken) return
    if (response.code !== 0) {
      resultError.value = '搜索结果加载失败'
      return
    }
    taskResults.value = response.results || []

    if (response.tmdb_info && (response.tmdb_info.poster || response.tmdb_info.overview)) tmdbInfo.value = response.tmdb_info
  } catch (error) {
    if (token === resultRequestToken) resultError.value = error instanceof Error ? error.message : '搜索结果加载失败'
  } finally {
    if (token === resultRequestToken) loadingResults.value = false
  }
}

function selectTask(task: SearchTaskItem, reset = false) {
  if (narrow.value && !inDetail.value) {
    listTop = taskList.value?.scrollTop ?? 0
    pageTop = getPageScrollTop(getPageScrollTarget())
    if (route.hash !== '#results') void router.push({ query: route.query, hash: '#results', state: { searchDetail: true } })
  }
  if (!reset && selectedTask.value?.keyword === task.keyword) return
  if (selectedTask.value) savedFilters.set(selectedTask.value.keyword, {
    sites: siteFilter.value || [], name: nameFilter.value || '', promotion: promotion.value
  })
  clearResults()
  selectedTask.value = task
  const saved = reset ? undefined : savedFilters.get(task.keyword)
  siteFilter.value = saved?.sites ?? []
  nameFilter.value = saved?.name ?? ''
  promotion.value = saved?.promotion ?? ''
  if (finished(task)) void loadTaskResult(task.keyword)
}

watch(narrow, small => {
  if (!small && !selectedTask.value && tasks.value.length && !searching.value) selectTask(tasks.value[0])
})

function freeText(task: SearchTaskResultItem): string | null {
  if (!Number.isFinite(task.download_volume_factor)) return null
  if (task.download_volume_factor === 0) return 'FREE'
  if (task.download_volume_factor !== 1) return `${Math.round(task.download_volume_factor * 100)}%DL`
  return null
}

function uploadText(task: SearchTaskResultItem): string | null {
  if (Number.isFinite(task.upload_volume_factor) && task.upload_volume_factor !== 1) return `${Math.round(task.upload_volume_factor * 100)}%UL`
  return null
}

const downloadDialogVisible = ref(false)
const pendingTorrent = ref<SearchTaskResultItem | null>(null)
function openTorrent(task: SearchTaskResultItem) {
  if (!task.id) {
    modal.info('无可用下载链接')
    return
  }
  pendingTorrent.value = task
  downloadDialogVisible.value = true
}

function openPage(url: string) {
  if (/^https?:\/\//i.test(url)) window.open(url, '_blank', 'noopener,noreferrer')
}

const rssDialogVisible = ref(false)
const rssTypePickerVisible = ref(false)
const rssKeyword = ref('')
const rssType = ref<'MOV' | 'TV'>('MOV')
const pendingRssTask = ref<SearchTaskItem | null>(null)

function openRssSubscribe(task: SearchTaskItem) {
  pendingRssTask.value = task
  rssTypePickerVisible.value = true
}

function chooseRssType(type: 'MOV' | 'TV') {
  rssType.value = type
  rssKeyword.value = pendingRssTask.value?.keyword || ''
  rssTypePickerVisible.value = false
  rssDialogVisible.value = true
}

function onDownloadSuccess() {
  modal.success(`${pendingTorrent.value?.site || ''} ${pendingTorrent.value?.torrent_name || ''} 添加下载成功！`)
  downloadDialogVisible.value = false
}

function onDownloadError(message: string) { modal.error(`添加下载失败：${message}`) }
function onRssSuccess() { modal.success('添加订阅成功'); rssDialogVisible.value = false }
function onRssError(message: string) { modal.error(message || '添加订阅失败') }

const showAdvanced = ref(false)
const advancedForm = reactive({ type: '', name: '', year: '', season: '', restype: '', pix: '', promotion: '', rule: '' as string | number })
const restypeDict: Record<string, string> = { BLURAY: 'BluRay', REMUX: 'REMUX', DOLBY: 'Dolby', WEB: 'WEB-DL', HDTV: 'HDTV', UHD: 'UHD', HDR: 'HDR', '3D': '3D' }
const pixDict: Record<string, string> = { '8k': '8K', '4k': '4K', '1080p': '1080p', '720p': '720p' }
const seasonOptions = computed(() => [{ value: '', label: '全部' }, ...Array.from({ length: 20 }, (_, index) => ({ value: `S${String(index + 1).padStart(2, '0')}`, label: `第${index + 1}季` }))])
const filterRules = ref<Array<{ id: number; name: string }>>([])

async function loadFilterRules() {
  try {
    const response = await doAction<{ code: number; ruleGroups?: Array<{ id: number; name: string }> }>('get_filterrules', {})
    if (response.code === 0) filterRules.value = response.ruleGroups || []
  } catch {
    filterRules.value = []
  }
}

function openAdvancedDialog() {
  advancedForm.type = ''
  advancedForm.name = keyword.value || ''
  advancedForm.year = ''
  advancedForm.season = ''
  advancedForm.restype = ''
  advancedForm.pix = ''
  advancedForm.promotion = ''
  advancedForm.rule = ''
  void loadFilterRules()
  showAdvanced.value = true
}

function doAdvancedSearch() {
  const name = (advancedForm.name || '').trim()
  if (!name) {
    modal.warning('请输入电影/电视剧名称')
    return
  }
  let query = advancedForm.type ? advancedForm.type + ' ' + name : name
  if (advancedForm.year) query += ` ${advancedForm.year}`
  if (advancedForm.season) query += ` ${advancedForm.season}`
  const filters: Record<string, unknown> = {}
  if (advancedForm.restype) filters.restype = advancedForm.restype
  if (advancedForm.pix) filters.pix = advancedForm.pix
  if (advancedForm.rule) filters.rule = advancedForm.rule
  showAdvanced.value = false
  keyword.value = query
  void runSearch({ search_word: query, filters, unident: true }, advancedForm.promotion)
}

function readInitialSearch(): SearchParams | null {
  const query = (keyword.value || '').trim()
  if (!query) return null
  let filters: Record<string, unknown> | undefined
  const rawFilters = route.query.filters ?? window.history.state?.subscriptionFilters
  if (typeof rawFilters === 'string') {
    try { filters = JSON.parse(rawFilters) as Record<string, unknown> } catch { filters = undefined }
  }
  const { tmdbid, media_type } = route.query
  return {
    search_word: query, filters, unident: route.query.unident === 'true',
    tmdbid: typeof tmdbid === 'string' ? tmdbid : undefined,
    media_type: typeof media_type === 'string' ? media_type : undefined
  }
}

watch(() => [route.query.q, route.query.filters, route.query.unident, route.query.tmdbid, route.query.media_type] as const, (values, old) => {
  if (values.every((v, i) => v === old[i])) return
  keyword.value = String(route.query.q || '')
  const params = readInitialSearch()
  if (params) void runSearch(params)
})

onMounted(() => {
  pollActive = true
  void fetchTaskList()
  scheduleTaskPoll()
  document.addEventListener('visibilitychange', onVisibilityChange)
  const initialSearch = readInitialSearch()
  if (initialSearch) void runSearch(initialSearch)
})

onBeforeUnmount(() => {
  pollActive = false
  listToken++
  if (taskPollTimer) clearTimeout(taskPollTimer)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  resultRequestToken += 1
})
</script>

<template>
  <div class="search-page">
    <q-resize-observer @resize="narrow = $event.width < 960" />
    <div v-show="!inDetail">
      <PageHeader title="资源搜索" />
      <form class="search-form" role="search" aria-label="资源搜索" @submit.prevent="doSearch">
        <q-input v-model="keyword" outlined dense clearable aria-label="搜索关键词" placeholder="电影、剧集名称或关键词">
          <template #prepend><q-icon name="search" /></template>
        </q-input>
        <q-btn unelevated color="primary" type="submit" label="搜索" :loading="searching" />
        <q-btn flat icon="tune" :label="$q.screen.lt.sm ? undefined : '高级搜索'" aria-label="高级搜索" @click="openAdvancedDialog" />
      </form>
    </div>
    <q-banner v-if="taskError" rounded inline-actions class="q-mb-md">
      {{ taskError }}
      <template #action><q-btn flat color="primary" label="重试" @click="fetchTaskList()" /></template>
    </q-banner>
    <div class="workspace" :class="{ narrow }">
      <aside v-show="!inDetail" class="panel" aria-label="搜索任务">
        <header>
          <h2>搜索任务 <small>{{ tasks.length }}</small></h2>
          <q-btn flat round icon="refresh" aria-label="刷新任务" @click="fetchTaskList({ notify: true })" />
        </header>
        <div ref="taskList" class="tasks">
          <div v-for="task in tasks" :key="task.keyword" class="task" :class="{ selected: task.keyword === selectedTask?.keyword }">
            <button type="button" :aria-current="task.keyword === selectedTask?.keyword" @click="selectTask(task)">
              <strong>{{ task.keyword }}</strong>
              <span class="meta"><span :class="'text-' + statusMeta(task.status).color">{{ statusMeta(task.status).label }}</span>
                <time :title="task.start_time">{{ task.start_time?.slice(5, 16) }}</time>
              </span>
            </button>
            <q-btn round flat icon="more_vert" :aria-label="task.keyword + '的操作'">
              <q-menu><q-list>
                <q-item v-close-popup clickable @click="openRssSubscribe(task)"><q-item-section>添加订阅</q-item-section></q-item>
                <q-item v-if="finished(task)" v-close-popup clickable class="text-negative" @click="deleteTask(task)"><q-item-section>删除搜索记录</q-item-section></q-item>
              </q-list></q-menu>
            </q-btn>
          </div>
          <p v-if="!tasks.length && !taskError" class="empty">{{ taskListLoading ? '正在读取任务…' : '暂无搜索任务' }}</p>
        </div>
      </aside>
      <section v-show="showResults" class="panel results" aria-label="搜索结果">
        <header ref="resultHeading" tabindex="-1">
          <q-btn v-if="inDetail" flat round icon="arrow_back" aria-label="返回搜索任务" @click="backToTasks" />
          <h2>{{ selectedTask?.keyword || '搜索结果' }}</h2>
          <template v-if="selectedTask">
            <small role="status">{{ statusMeta(selectedTask.status).label }}<template v-if="finished(selectedTask) && !loadingResults && !resultError"> · {{ taskResults.length }} 条</template></small>
            <q-btn flat round icon="subscriptions" aria-label="添加订阅" @click="openRssSubscribe(selectedTask)" />
          </template>
        </header>
        <p v-if="!selectedTask" class="empty">输入关键词搜索，或选择已有任务查看结果</p>
        <template v-else>
          <div class="task-info">
            <span v-if="selectedTask.start_time">开始 {{ selectedTask.start_time }}</span>
            <span v-if="selectedTask.end_time">结束 {{ selectedTask.end_time }}</span>
            <span v-if="selectedTask.message" :class="{ 'text-negative': selectedTask.status === 'failed' }">{{ selectedTask.message }}</span>
          </div>
          <div v-if="!finished(selectedTask)" class="empty" role="status">
            <q-linear-progress indeterminate class="q-mb-md" />{{ statusMeta(selectedTask.status).label }}，完成后自动更新结果
          </div>
          <q-skeleton v-else-if="loadingResults" type="rect" height="100px" class="q-ma-md" />
          <div v-else-if="resultError" class="empty" role="alert">{{ resultError }} <q-btn flat color="primary" label="重试" @click="loadTaskResult(selectedTask.keyword)" /></div>
          <template v-else>
            <details v-if="tmdbInfo" class="media">
              <summary>{{ tmdbInfo.title || '媒体信息' }} {{ tmdbInfo.year }}</summary>
              <div><PosterPreview v-if="tmdbInfo.poster" :src="tmdbInfo.poster" ratio=".67" class="poster" />{{ tmdbInfo.overview }}</div>
            </details>
            <template v-if="taskResults.length">
              <div class="filters">
                <q-input v-model="nameFilter" outlined dense clearable label="筛选资源名称" />
                <q-select v-model="siteFilter" outlined dense multiple clearable :options="uniqueSites" label="站点" :display-value="siteFilter?.join('、')" />
                <q-select v-model="promotion" outlined dense :options="promotions" emit-value map-options label="促销" />
                <small>{{ filteredResults.length }} 条</small>
              </div>
              <div v-if="!filteredResults.length" class="empty">没有匹配的资源
                <q-btn flat color="primary" label="清空筛选" @click="siteFilter = []; nameFilter = ''; promotion = ''" />
              </div>
              <template v-else>
                <div class="resource labels" aria-hidden="true"><span>资源名称</span><span>站点</span><span>大小</span><span>做种</span><span>操作</span></div>
                <q-virtual-scroll :key="selectedTask.keyword" class="resources" aria-label="资源列表" :items="filteredResults" :virtual-scroll-item-size="108">
                  <template #default="{ item }">
                    <article :key="item.id" class="resource">
                      <div class="copy">
                        <strong>{{ item.torrent_name }}</strong>
                        <details v-if="item.description || item.title">
                          <summary>{{ item.title || '资源说明' }}</summary>{{ item.description }}
                        </details>
                        <span v-if="item.type === 'MOV' || item.type === 'TV'" class="tag">{{ item.type === 'MOV' ? '电影' : '剧集' }}</span>
                        <span v-if="freeText(item)" class="tag">{{ freeText(item) }}</span>
                        <span v-if="uploadText(item)" class="tag">{{ uploadText(item) }}</span>
                      </div>
                      <span>{{ item.site }}</span><span>{{ item.size }}</span><span><span class="seed-label">做种 </span>{{ item.seeders ?? '—' }}</span>
                      <div class="actions">
                        <q-btn flat round icon="open_in_new" aria-label="查看站点" :disable="!item.pageurl" @click="openPage(item.pageurl)" />
                        <q-btn unelevated color="primary" label="下载" @click="openTorrent(item)" />
                      </div>
                    </article>
                  </template>
                </q-virtual-scroll>
              </template>
            </template>
            <p v-else class="empty">{{ selectedTask.status === 'failed' ? '搜索失败，请重新搜索' : '没有找到资源，可更换关键词或放宽条件' }}</p>
          </template>
        </template>
      </section>
    </div>

    <AddDownloadDialog v-model="downloadDialogVisible" mode="search" :torrent-id="pendingTorrent?.id" :title="pendingTorrent ? `添加下载【${pendingTorrent.site}】${pendingTorrent.torrent_name}` : '添加下载'" @success="onDownloadSuccess" @error="onDownloadError" />
    <AddRssMediaDialog v-model="rssDialogVisible" :type="rssType" :initial-name="rssKeyword" :initial-keyword="rssKeyword" @success="onRssSuccess" @error="onRssError" />

    <q-dialog v-model="rssTypePickerVisible">
      <q-card class="type-picker-card"><q-card-section><div class="text-h6">选择订阅类型</div><div class="text-body2 text-grey-7 q-mt-sm">请选择要订阅的媒体类型</div></q-card-section><q-card-actions align="right"><q-btn flat label="取消" v-close-popup /><q-btn outline color="primary" label="电视剧" @click="chooseRssType('TV')" /><q-btn color="primary" unelevated label="电影" @click="chooseRssType('MOV')" /></q-card-actions></q-card>
    </q-dialog>

    <q-dialog v-model="showAdvanced" :maximized="$q.screen.lt.sm">
      <q-card class="advanced-card">
        <q-card-section class="row items-center"><div class="text-h6">高级搜索</div><q-space /><q-btn flat round icon="close" aria-label="关闭" v-close-popup /></q-card-section>
        <q-separator />
        <q-form @submit.prevent="doAdvancedSearch">
          <q-card-section class="advanced-form">
            <q-select v-model="advancedForm.type" outlined label="类型" :options="[{ label: '全部', value: '' }, { label: '电影', value: '电影' }, { label: '电视剧', value: '电视剧' }]" emit-value map-options />
            <q-input v-model="advancedForm.name" outlined label="名称" placeholder="电影 / 电视剧名称" />
            <q-input v-model="advancedForm.year" outlined label="年份" placeholder="20xx" inputmode="numeric" />
            <q-select v-model="advancedForm.season" outlined label="季" :options="seasonOptions" emit-value map-options />
            <q-select v-model="advancedForm.restype" outlined label="质量" :options="[{ label: '全部', value: '' }, ...Object.entries(restypeDict).map(([value, label]) => ({ label, value }))]" emit-value map-options />
            <q-select v-model="advancedForm.pix" outlined label="分辨率" :options="[{ label: '全部', value: '' }, ...Object.entries(pixDict).map(([value, label]) => ({ label, value }))]" emit-value map-options />
            <q-select v-model="advancedForm.promotion" outlined label="促销（结果筛选）" :options="promotions" emit-value map-options />
            <q-select v-model="advancedForm.rule" outlined label="规则" :options="[{ id: '', name: '全部' }, ...filterRules]" option-label="name" option-value="id" emit-value map-options />
          </q-card-section>
          <q-card-actions align="right"><q-btn flat label="取消" v-close-popup /><q-btn color="primary" unelevated type="submit" label="开始搜索" :loading="searching" /></q-card-actions>
        </q-form>
      </q-card>
    </q-dialog>
    <ScrollToTop />
  </div>
</template>

<style scoped>
.search-page { position: relative; color: var(--text-primary); container-type: inline-size; }
.search-form, .filters, .workspace, .resource, .advanced-form { display: grid; gap: 12px; align-items: center; }
.search-form { grid-template-columns: minmax(0, 1fr) auto auto; margin-bottom: 20px; }
.search-form .q-btn, .actions .q-btn { min-height: 44px; }
.workspace { grid-template-columns: 16rem minmax(0, 1fr); align-items: start; gap: 20px; }
.workspace.narrow { grid-template-columns: minmax(0, 1fr); }
.panel { min-width: 0; border: 1px solid var(--border-subtle); background: var(--surface); border-radius: 12px; overflow: clip; }
header, .task, .meta, .task-info, .actions, .media div { display: flex; gap: 8px; align-items: center; }
header { min-height: 60px; padding: 8px 14px; border-bottom: 1px solid var(--border-subtle); }
h2 { margin: 0; flex: 1; font-size: 1.0625rem; line-height: 1.4; font-weight: 600; overflow-wrap: anywhere; }
small, .meta, .task-info, summary, .labels, .empty { color: var(--text-secondary); font-size: .875rem; font-weight: 400; }
.tasks, .resources { max-height: max(22rem, 62dvh); overflow: auto; }
.task { padding: 2px 6px 2px 0; }
.task + .task, article { border-top: 1px solid var(--border-subtle); }
.task.selected { background: var(--primary-soft); box-shadow: inset 3px 0 var(--q-primary); }
.task button:first-child { flex: 1; min-width: 0; font: inherit; color: inherit; background: transparent; border: 0; text-align: start; cursor: pointer; padding: 12px 14px; overflow-wrap: anywhere; outline-offset: -3px; }
.meta { margin-top: 6px; font-size: .8125rem; justify-content: space-between; }
.task-info { flex-wrap: wrap; padding: 10px 16px; font-size: .8125rem; gap: 4px 16px; overflow-wrap: anywhere; }
.empty { padding: 32px 14px; margin: 0; text-align: center; }
.media { padding: 0 16px 12px; }
.media div { margin-top: 8px; align-items: start; }
.poster { flex: 0 0 72px; }
summary { cursor: pointer; padding-block: 4px; overflow-wrap: anywhere; }
.filters > * { min-width: 0; }
.filters { grid-template-columns: minmax(0, 2fr) minmax(0, 1.3fr) minmax(0, 1fr) auto; padding: 8px 16px 16px; }
.resource { grid-template-columns: minmax(0, 1fr) 5rem 5rem 3rem 7rem; padding: 14px 16px; overflow-wrap: anywhere; }
.labels { background: var(--surface-muted); padding-block: 10px; }
.actions { justify-content: end; gap: 2px; }
.tag { display: inline-block; padding: 2px 6px; margin: 5px 6px 0 0; border-radius: 4px; color: var(--q-primary); background: var(--primary-soft); font-size: .75rem; }
.seed-label { display: none; }
.advanced-card { width: min(720px, 94vw); max-width: none; }
.advanced-form { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
.type-picker-card { width: 360px; }
@container (max-width: 959px) {
  .tasks { max-height: none; }
  .results header { position: sticky; top: var(--app-header-height, 0px); background: var(--surface); z-index: 2; }
}
@container (max-width: 42rem) {
  .search-form, .filters { gap: 8px; }
  .search-form .q-btn { padding-inline: 10px; }
  .filters { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .filters > :first-child { grid-column: 1 / -1; }
  .filters small { grid-column: 1 / -1; }
  .resource { display: flex; flex-wrap: wrap; gap: 8px 12px; font-size: .8125rem; }
  .copy { width: 100%; font-size: .9375rem; }
  .labels { display: none; }
  .seed-label { display: inline; }
  .actions { margin-inline-start: auto; }
  .results header { padding-inline: 6px; }
}
@media (max-width: 599px) {
  .advanced-form { grid-template-columns: 1fr; }
  .advanced-card { width: 100%; min-height: 100dvh; }
}
</style>
