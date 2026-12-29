<script setup lang="ts">
import { computed, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { useQuasar } from 'quasar'
import { useDownloadStream } from '@/composables/useDownloadStream'
import PageHeader from '@/components/PageHeader.vue'
import OverviewSection from '@/components/OverviewSection.vue'
import { useModalStore } from '@/stores/modal'
import {
  getLibraryMediacount, getLibrarySpacesize, getTransferStatistics,
  getLibraryPlayhistory, startMediaSync
} from '@/api/system'

const modal = useModalStore()
const $q = useQuasar()
const mediaSyncStarting = ref(false)

function useSection<T extends { code: number; reason?: string }>(fetchData: () => Promise<T>) {
  const data = shallowRef<T>()
  const state = ref<'loading' | 'ready' | 'failed' | 'unconfigured'>('loading')
  let pending = false
  async function reload() {
    if (pending) return
    pending = true
    state.value = 'loading'
    try {
      const result = await fetchData()
      data.value = result
      state.value = result.code === 0 ? 'ready' : result.reason === 'not_configured' ? 'unconfigured' : 'failed'
    } catch {
      state.value = 'failed'
    } finally {
      pending = false
    }
  }
  return reactive({ data, state, reload })
}

const media = useSection(getLibraryMediacount)
const space = useSection(getLibrarySpacesize)
const downloadLimit = computed(() => $q.screen.lt.sm ? 1 : 3)
const downloads = useDownloadStream()
const stats = useSection(getTransferStatistics)
const history = useSection(getLibraryPlayhistory)
const sections = [media, space, stats, history]
const loading = computed(() => downloads.state === 'loading' || sections.some(section => section.state === 'loading'))
function refreshSections() {
  sections.forEach(section => void section.reload())
}
function refresh() {
  downloads.reload()
  refreshSections()
}
onMounted(refreshSections)

const metrics = computed(() => {
  const counts = media.data
  return [
    { label: '电影', value: counts?.Movie },
    { label: '剧集', value: counts?.Series },
    { label: '集数', value: counts?.Episodes },
    { label: '音乐', value: counts?.Music },
    { label: '用户', value: counts?.User }
  ].filter(item => item.value != null && item.value !== '')
})

const tasks = computed(() => downloads.tasks.map(task => ({
  ...task,
  displayName: task.title || task.name,
  percent: Math.min(100, Math.max(0, Number(task.progress) || 0)),
  status: ['Paused', 'Stopped', 'Stoped'].includes(task.state) ? '已暂停' : task.speed?.split('↑')[0].trim() || task.state
})))
const downloadPage = ref(0)
const downloadPages = computed(() => {
  const size = downloadLimit.value
  return Array.from({ length: Math.ceil(tasks.value.length / size) }, (_, index) =>
    tasks.value.slice(index * size, (index + 1) * size))
})
const downloadRange = computed(() => {
  const start = downloadPage.value * downloadLimit.value + 1
  const end = Math.min(start + downloadLimit.value - 1, tasks.value.length)
  return `${start === end ? start : `${start}–${end}`} / ${tasks.value.length}`
})
const motionAllowed = !window.matchMedia('(prefers-reduced-motion: reduce)').matches
const autoRotate = ref(motionAllowed)
const hovering = ref(false)
watch([downloadLimit, () => downloadPages.value.length], ([size, length], [oldSize]) => {
  // 屏幕宽度变化时保留当前首条任务，任务减少时回到最后一个有效页。
  downloadPage.value = Math.max(0, Math.min(Math.floor(downloadPage.value * oldSize / size), length - 1))
})
function moveDownloads(direction: number) {
  autoRotate.value = false
  const length = downloadPages.value.length
  downloadPage.value = (downloadPage.value + direction + length) % length
}

const capacity = computed(() => Number.parseFloat(space.data?.TotalSpace?.replace(/,/g, '') || '') > 0)
const used = computed(() => {
  const value = Number.parseFloat(String(space.data?.UsedPercent))
  return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : null
})

const shortcuts = [
  { label: '文件管理', icon: 'folder_open', to: '/mediafile' },
  { label: '剧集订阅', icon: 'live_tv', to: '/tv_rss' },
  { label: '转移历史', icon: 'swap_horiz', to: '/history' },
  { label: '名称识别测试', icon: 'manage_search', to: '/service?tool=name-test' }
]

// 电影和剧集的统计日期可能不同，按日期合并后再计算每天的总量。
const days = computed(() => {
  const data = stats.data
  if (!data) return []
  const movies = new Map(data.MovieChartLabels.map((date, i) => [date, Number(data.MovieNums[i]) || 0]))
  const series = new Map(data.TvChartLabels.map((date, i) => [date, i]))
  return [...new Set([...movies.keys(), ...series.keys()])].sort().map(date => {
    const i = series.get(date)
    const movie = movies.get(date) ?? 0
    const tv = i == null ? 0 : Number(data.TvNums[i]) || 0
    const anime = i == null ? 0 : Number(data.AnimeNums[i]) || 0
    return { date, movie, tv, anime, total: movie + tv + anime }
  })
})
const categories = [
  { key: 'movie', label: '电影' },
  { key: 'tv', label: '剧集' },
  { key: 'anime', label: '动漫' }
] as const
const tickStep = computed(() => Math.ceil(Math.max(1, ...days.value.map(day => day.total)) / 4))
const axisMax = computed(() => tickStep.value * 4)
const totals = computed(() => days.value.reduce((sum, day) => ({
  movie: sum.movie + day.movie, tv: sum.tv + day.tv,
  anime: sum.anime + day.anime, total: sum.total + day.total
}), { movie: 0, tv: 0, anime: 0, total: 0 }))

async function syncMediaLibrary() {
  if (mediaSyncStarting.value) return
  mediaSyncStarting.value = true
  try {
    const result = await startMediaSync()
    if (result.code === 0) modal.success('已提交媒体库同步请求')
    else modal.error(result.msg || '媒体库同步请求失败')
  } catch (error) {
    modal.error(error instanceof Error ? error.message : '媒体库同步请求失败')
  } finally {
    mediaSyncStarting.value = false
  }
}

</script>

<template>
  <div class="overview">
    <PageHeader title="概览">
      <template #actions>
        <q-btn flat round icon="refresh" aria-label="刷新概览" :loading="loading" @click="refresh" />
        <q-btn v-if="$q.screen.lt.sm" flat round icon="more_vert" aria-label="更多操作" :loading="mediaSyncStarting">
          <q-menu>
            <q-list><q-item v-close-popup clickable @click="syncMediaLibrary"><q-item-section>同步媒体库</q-item-section></q-item></q-list>
          </q-menu>
        </q-btn>
        <q-btn v-else outline color="primary" icon="sync" label="同步媒体库" :loading="mediaSyncStarting" @click="syncMediaLibrary" />
      </template>
    </PageHeader>

    <div class="dashboard">
      <OverviewSection class="full" title="媒体库" :state="media.state" :empty="metrics.length ? '' : '暂无媒体统计'" @retry="media.reload">
        <template #metrics>
          <dl class="metrics">
            <div v-for="item in metrics" :key="item.label">
              <dt>{{ item.label }}</dt><dd>{{ item.value }}</dd>
            </div>
          </dl>
        </template>
      </OverviewSection>

      <OverviewSection class="downloads" :title="downloads.title" :state="downloads.state" :empty="tasks.length ? '' : '当前没有下载任务'" @retry="downloads.reload">
        <template #action><RouterLink to="/downloading">查看全部</RouterLink></template>
        <div role="group" aria-roledescription="轮播" aria-label="下载任务"
             @mouseenter="hovering = true" @mouseleave="hovering = false"
             @keydown.left.prevent="moveDownloads(-1)" @keydown.right.prevent="moveDownloads(1)">
          <q-carousel v-model="downloadPage" class="download-carousel" :height="downloadPages.length > 1 ? `calc(${downloadLimit * 1.5}rem + ${downloadLimit * 30}px)` : 'auto'"
                      :animated="motionAllowed" infinite :swipeable="downloadPages.length > 1"
                      :autoplay="autoRotate && !hovering && downloadPages.length > 1 ? 7000 : false"
                      @focusin="autoRotate = false" @touchstart.passive="autoRotate = false">
            <q-carousel-slide v-for="(group, index) in downloadPages" :key="index" :name="index"
                              class="download-slide" :aria-label="`第 ${index + 1} 页，共 ${downloadPages.length} 页`">
              <RouterLink v-for="task in group" :key="task.id" class="task" to="/downloading">
                <span class="filename" :title="task.name">{{ task.displayName }}</span>
                <span>{{ task.percent }}%</span>
                <span class="speed" :title="task.status">{{ task.status }}</span>
                <q-linear-progress rounded size="6px" :value="task.percent / 100" :aria-label="task.displayName" />
              </RouterLink>
            </q-carousel-slide>
          </q-carousel>
          <div v-if="downloadPages.length > 1" class="download-controls">
            <q-btn flat round dense :icon="autoRotate ? 'pause' : 'play_arrow'"
                   :aria-label="autoRotate ? '暂停轮播' : '开始轮播'" @click="autoRotate = !autoRotate" />
            <q-btn flat round dense icon="chevron_left" aria-label="上一页下载任务" @click="moveDownloads(-1)" />
            <span :aria-live="autoRotate ? 'off' : 'polite'" aria-atomic="true">{{ downloadRange }}</span>
            <q-btn flat round dense icon="chevron_right" aria-label="下一页下载任务" @click="moveDownloads(1)" />
          </div>
        </div>
      </OverviewSection>

      <OverviewSection class="storage" title="存储空间" :state="space.state" :empty="capacity ? '' : '暂无容量信息'" @retry="space.reload">
        <div class="capacity">已用 <strong>{{ space.data?.UsedSapce || '—' }}</strong> / {{ space.data?.TotalSpace }}</div>
        <q-linear-progress v-if="used !== null" rounded size="8px" :value="used / 100" aria-label="空间使用率" />
        <div class="remaining"><span>可用 {{ space.data?.FreeSpace || '—' }}</span><span v-if="used !== null">{{ used }}% 已用</span></div>
      </OverviewSection>

      <nav class="full shortcuts" aria-label="快捷入口">
        <RouterLink v-for="action in shortcuts" :key="action.to" :to="action.to">
          <q-icon :name="action.icon" size="20px" aria-hidden="true" /><span>{{ action.label }}</span>
        </RouterLink>
      </nav>

      <OverviewSection title="转移统计" :state="stats.state" :empty="days.length ? '' : '近 30 天暂无转移记录'" @retry="stats.reload">
        <template #action><span class="muted">近 30 天</span></template>
        <figure class="trend">
          <figcaption>
            <strong>合计 {{ totals.total }}</strong>
            <span v-for="item in categories" :key="item.key">
              <i :class="item.key" />{{ item.label }} {{ totals[item.key] }}
            </span>
          </figcaption>
          <div class="plot">
            <div class="axis" aria-hidden="true">
              <span v-for="n in [4, 3, 2, 1, 0]" :key="n">{{ n * tickStep }}</span>
            </div>
            <div class="bars">
              <div v-for="(day, index) in days" :key="day.date" class="day" tabindex="0" role="img"
                :aria-label="day.date + '，合计 ' + day.total + '，电影 ' + day.movie + '，剧集 ' + day.tv + '，动漫 ' + day.anime">
                <div class="stack" :style="{ height: day.total / axisMax * 100 + '%' }">
                  <span v-if="days.length <= 5" class="count">{{ day.total }}</span>
                  <i v-for="item in categories" :key="item.key" :class="item.key" :style="{ flexGrow: day[item.key] }" />
                </div>
                <span v-if="index === days.length - 1 || (index % Math.ceil(days.length / 4) === 0 && days.length - 1 - index >= days.length / 5)"
                  class="date">{{ day.date.slice(5) }}</span>
                <q-tooltip>{{ day.date }} · 合计 {{ day.total }}<br>电影 {{ day.movie }}　剧集 {{ day.tv }}　动漫 {{ day.anime }}</q-tooltip>
              </div>
            </div>
          </div>
          <details>
            <summary>每日明细</summary>
            <div class="scroll-area">
              <table aria-label="每日转移数量">
                <thead><tr><th>日期</th><th>电影</th><th>剧集</th><th>动漫</th><th>合计</th></tr></thead>
                <tbody>
                  <tr v-for="day in days" :key="day.date">
                    <th scope="row">{{ day.date.slice(5) }}</th>
                    <td>{{ day.movie }}</td><td>{{ day.tv }}</td><td>{{ day.anime }}</td><td>{{ day.total }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </details>
        </figure>
      </OverviewSection>

      <OverviewSection title="播放历史" :state="history.state" :empty="history.data?.result?.length ? '' : '暂无播放记录'" @retry="history.reload">
        <ul class="scroll-area" tabindex="0" aria-label="播放和登录活动">
          <li v-for="(entry, i) in history.data?.result" :key="i">
            <q-icon :name="entry.type === 'LG' ? 'person' : 'play_circle_outline'" size="20px" aria-hidden="true" />
            <div>{{ entry.event }}<small>{{ entry.date }}</small></div>
          </li>
        </ul>
      </OverviewSection>
    </div>
  </div>
</template>

<style scoped>
.overview { color: var(--text-primary); container-type: inline-size; font-variant-numeric: tabular-nums; }
.overview :deep(.header-actions) { width: auto; margin-inline-start: auto; padding: 0; gap: 4px; }
.overview :deep(.page-header) { align-items: center; }
.dashboard { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: clamp(12px, 2cqi, 24px); }
.dashboard > section { grid-column: span 6; }
.dashboard > .downloads { grid-column: span 8; }
.dashboard > .storage { grid-column: span 4; }
.dashboard > .full { grid-column: 1 / -1; }
.metrics { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); margin: 0; }
.metrics div { padding-inline: 1.6cqi; overflow-wrap: anywhere; }
.metrics div + div { border-inline-start: 1px solid var(--border-subtle); }
dt, .muted, .speed, .remaining, small, th { color: var(--text-secondary); }
dd { margin: 4px 0 0; font-size: clamp(1.35rem, 2.5cqi, 2rem); line-height: 1.25; font-weight: 600; }
a { color: var(--q-primary); text-decoration: none; }
a:hover, .shortcuts a:hover > span { text-decoration: underline; }
.download-carousel { background: transparent; color: inherit; }
.download-carousel .download-slide { padding: 0; }
.download-controls { display: flex; align-items: center; justify-content: center; gap: 6px; color: var(--text-secondary); }
.download-controls span { min-width: 5em; font-size: .8125rem; text-align: center; }
.download-controls .q-btn { min-width: 36px; min-height: 36px; }
.task { line-height: 1.5rem; display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 28%); align-items: center; gap: 8px 12px; padding-block: 8px; color: inherit; }
.filename, .speed { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.speed { text-align: end; font-size: .8125rem; }
.task .q-linear-progress { grid-column: 1 / -1; }
.capacity { margin-block: 16px; overflow-wrap: anywhere; }
.capacity strong { font-size: 1.25rem; }
.remaining { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.remaining { margin-top: 10px; flex-wrap: wrap; font-size: .8125rem; }
.shortcuts { display: grid; grid-template-columns: repeat(4, 1fr); }
.shortcuts a { display: flex; justify-content: center; align-items: center; min-height: 44px; gap: 8px; color: inherit; }
.shortcuts a:hover { text-decoration: none; }
.shortcuts .q-icon { color: var(--q-primary); }
.scroll-area { max-block-size: 20rem; overflow: auto; margin: 0; padding: 0; }
table { width: 100%; border-collapse: collapse; text-align: end; }
th, td { padding: 9px 4px; font-weight: 400; white-space: nowrap; }
th:first-child { text-align: start; }
thead th { position: sticky; top: 0; z-index: 1; background: var(--surface); }
.trend { margin: 0; }
.trend figcaption { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; }
.trend strong { margin-inline-end: auto; font-size: 1.125rem; }
.trend figcaption i { display: inline-block; width: 10px; height: 10px; margin-inline-end: 6px; border-radius: 3px; }
.movie { background: #3656ce; }
.tv { background: #9582d8; }
.anime { background: #8dbbfa; }
.plot { display: flex; gap: 10px; height: 12rem; margin: 36px 0 32px; font-size: .8125rem; }
.axis { display: flex; flex-direction: column; justify-content: space-between; text-align: end; color: var(--text-secondary); line-height: 0; }
.bars { display: flex; flex: 1; padding-inline: 16px; background: repeating-linear-gradient(to top, var(--border-subtle) 0 1px, transparent 1px 25%); border-top: 1px solid var(--border-subtle); }
.day { flex: 1; position: relative; display: flex; justify-content: center; align-items: end; }
.stack { position: relative; display: flex; flex-direction: column-reverse; width: min(72%, 52px); }
.stack i { flex-basis: 0; }
.count, .date { position: absolute; left: 50%; transform: translateX(-50%); white-space: nowrap; }
.count { bottom: calc(100% + 4px); font-weight: 600; }
.date { top: calc(100% + 6px); color: var(--text-secondary); }
.trend summary { cursor: pointer; color: var(--q-primary); padding-block: 10px; }
li, tbody tr { border-block-start: 1px solid var(--border-subtle); }
li { display: flex; gap: 10px; padding-block: 10px; overflow-wrap: anywhere; }
li .q-icon { flex: none; color: var(--text-secondary); }
small { display: block; margin-top: 4px; font-size: .8125rem; }
@container (max-width: 48rem) {
  .dashboard > section, .dashboard > .downloads, .dashboard > .storage { grid-column: 1 / -1; }
  .dashboard { grid-template-columns: minmax(0, 1fr); gap: 14px; }
}
@container (max-width: 35rem) {
  .metrics { grid-auto-flow: row; grid-template-columns: repeat(2, minmax(0, 1fr)); row-gap: 16px; }
  .metrics div:nth-child(odd) { border: 0; }
  .metrics div:nth-child(even) { padding-inline-start: 16px; }
  .shortcuts a { flex-direction: column; gap: 4px; font-size: .8125rem; text-align: center; }
  .task { column-gap: 6px; }
  th, td { padding-inline: 2px; font-size: .8125rem; }
}
</style>
