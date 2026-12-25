<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useQuasar } from 'quasar'
import { doAction } from '@/api'
import { getMovieRssList, getTvRssList, type RssMediaItem } from '@/api/rss'
import { proxyDoubanImage } from '@/api/discovery'
import PageHeader from '@/components/PageHeader.vue'

interface CalendarEvent {
  id: string | number
  title: string
  start: string
  poster?: string
  vote_average?: string | number
  year?: string
  type: string
  rssid?: string | number
}
type CalendarResponse = Partial<CalendarEvent> & { code: number; events?: CalendarEvent[] }

const $q = useQuasar()
const mode = ref<'month' | 'week' | 'schedule'>($q.screen.lt.sm ? 'schedule' : 'month')
const modes = [{ label: '月历', value: 'month' }, { label: '周历', value: 'week' }, { label: '日程', value: 'schedule' }]
const loading = ref(false)
const loadError = ref('')
const current = ref(new Date())
const events = ref<CalendarEvent[]>([])
const strip = ref<HTMLElement>()
const today = ref(new Date())
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
const weekdays = ['一', '二', '三', '四', '五', '六', '日']
let disposed = false

async function load() {
  if (loading.value) return
  loading.value = true
  loadError.value = ''
  const collected: CalendarEvent[] = []
  const jobs: Array<{ media: RssMediaItem; movie: boolean }> = []
  const errors: string[] = []
  let missing = 0
  try {
    const lists = await Promise.allSettled([getMovieRssList(), getTvRssList()])
    lists.forEach((response, index) => {
      const movie = index === 0
      if (response.status === 'rejected' || response.value.code !== 0) {
        errors.push((movie ? '电影' : '剧集') + '订阅读取失败')
        return
      }
      for (const media of Object.values(response.value.result || {})) {
        if (media.tmdbid) jobs.push({ media, movie })
        else missing++
      }
    })
    // 按订阅查询远程日期，限制并发，离开页面后停止领取新任务。
    async function worker() {
      while (!disposed) {
        const job = jobs.pop()
        if (!job) return
        const { media, movie } = job
        try {
          const season = media.season ? Number(media.season.replace(/^S/, '')) : undefined
          const result = await doAction<CalendarResponse>(movie ? 'movie_calendar_data' : 'tv_calendar_data', {
            id: String(media.tmdbid), rssid: media.id, name: media.name, season
          })
          if (result.code !== 0) { missing++; continue }
          // 豆瓣剧集只有单条上映日期，TMDB 剧集按集返回。
          for (const entry of result.events ?? [result]) {
            const start = entry.start?.slice(0, 10)
            if (!start || !/^\d{4}-\d{2}-\d{2}$/.test(start)) continue
            collected.push({
              ...entry, start, id: media.tmdbid, rssid: media.id,
              title: entry.title || media.name, type: movie ? 'MOV' : 'TV'
            })
          }
        } catch { missing++ }
      }
    }
    await Promise.all(Array.from({ length: 4 }, worker))
    if (missing) errors.push(missing + ' 条订阅未能取得日期')
    loadError.value = errors.join('，')
    events.value = collected.sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title, 'zh-CN', { numeric: true }))
  } catch {
    loadError.value = '无法读取订阅日程，请重试'
  } finally {
    loading.value = false
  }
}

function key(date: Date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
}
const active = computed(() => key(current.value))
const month = computed(() => active.value.slice(0, 7))
const days = computed(() => {
  const year = current.value.getFullYear()
  const m = current.value.getMonth()
  const first = mode.value === 'week' ? current.value : new Date(year, m, 1)
  const offset = mode.value === 'schedule' ? 0 : (first.getDay() + 6) % 7
  const count = new Date(year, m + 1, 0).getDate()
  const length = mode.value === 'week' ? 7 : mode.value === 'month' ? Math.ceil((offset + count) / 7) * 7 : count
  return Array.from({ length }, (_, i) => new Date(year, m, first.getDate() - offset + i))
})
const byDay = computed(() => {
  const grouped = new Map<string, CalendarEvent[]>()
  for (const event of events.value) {
    const group = grouped.get(event.start) || []
    group.push(event)
    grouped.set(event.start, group)
  }
  return grouped
})
function eventsOf(day: Date) { return byDay.value.get(key(day)) || [] }
const agenda = computed(() => {
  if (mode.value === 'month') return [current.value]
  return days.value.filter(day => key(day) === active.value || eventsOf(day).length)
})
const period = computed(() => mode.value === 'week'
  ? key(days.value[0]) + ' 至 ' + key(days.value[6])
  : current.value.getFullYear() + ' 年 ' + (current.value.getMonth() + 1) + ' 月')
function move(step: number) {
  const date = new Date(current.value)
  if (mode.value === 'week') date.setDate(date.getDate() + 7 * step)
  else date.setMonth(date.getMonth() + step, 1)
  current.value = date
}
function revealDay() {
  const selected = strip.value?.querySelector<HTMLElement>('[aria-pressed=true]')
  if (selected && strip.value) strip.value.scrollLeft = selected.offsetLeft - (strip.value.clientWidth - selected.clientWidth) / 2
}
async function selectDay(day: Date) {
  current.value = day
  await nextTick()
  revealDay()
  document.getElementById('agenda-' + key(day))?.scrollIntoView({ block: 'nearest' })
}
function goToday() {
  today.value = new Date()
  void selectDay(today.value)
}
watch([mode, active], revealDay, { flush: 'post' })
onMounted(() => { revealDay(); void load() })
onBeforeUnmount(() => { disposed = true })
</script>

<template>
  <div class="calendar">
    <PageHeader title="订阅日历">
      <template #actions>
        <q-btn-toggle v-model="mode" :options="modes" flat toggle-color="primary" />
        <q-btn flat round icon="refresh" aria-label="刷新订阅日历" :loading="loading" @click="load" />
      </template>
    </PageHeader>
    <q-banner v-if="loadError" rounded inline-actions class="q-mb-md">
      {{ loadError }}<template #action><q-btn flat color="primary" label="重试" @click="load" /></template>
    </q-banner>
    <div class="panel">
      <header>
        <q-btn flat round icon="chevron_left" aria-label="上一周期" @click="move(-1)" />
        <strong>{{ period }}</strong>
        <q-btn flat round icon="chevron_right" aria-label="下一周期" @click="move(1)" />
        <q-space /><q-btn flat color="primary" label="今天" @click="goToday" />
      </header>
      <div class="note">今天按 {{ zone }} 确定，播出日期沿用来源标注</div>
      <q-linear-progress v-if="loading" indeterminate aria-label="正在读取日程" />
      <div ref="strip" :class="mode === 'month' ? 'month' : 'strip'" aria-label="选择日期">
        <template v-if="mode === 'month'"><span v-for="name in weekdays" :key="name">周{{ name }}</span></template>
        <button v-for="day in days" :key="key(day)" type="button" :aria-pressed="key(day) === active"
          :aria-label="key(day) + '，' + eventsOf(day).length + ' 项'" :aria-current="key(day) === key(today) ? 'date' : undefined"
          :class="{ outside: mode === 'month' && !key(day).startsWith(month) }" @click="selectDay(day)">
          <small v-if="mode !== 'month'">{{ weekdays[(day.getDay() + 6) % 7] }}</small>
          <b>{{ day.getDate() }}</b>
          <span v-for="event in eventsOf(day).slice(0, 2)" :key="event.title" class="preview">{{ event.title }}</span>
          <small v-if="eventsOf(day).length" class="amount">{{ eventsOf(day).length }} 项</small>
        </button>
      </div>
    </div>
    <p v-if="loading" class="note" role="status">正在读取订阅日程…</p>
    <template v-else>
      <section v-for="day in agenda" :id="'agenda-' + key(day)" :key="key(day)" class="agenda">
        <h2>{{ key(day) }} · 星期{{ weekdays[(day.getDay() + 6) % 7] }}</h2>
        <p v-if="!eventsOf(day).length" class="note">{{ loadError ? '当天暂无可显示的日程' : '当天没有订阅日程' }}</p>
        <RouterLink v-for="(event, i) in eventsOf(day)" :key="i" class="event"
          :to="{ name: 'media_detail', query: { id: event.id, type: event.type } }">
          <q-img v-if="event.poster" :src="proxyDoubanImage(event.poster)" loading="lazy" alt="" class="poster" />
          <q-icon v-else class="poster" name="movie" />
          <div>{{ event.title }}<small>{{ event.type === 'MOV' ? '电影' : '剧集' }} {{ event.year }} <span v-if="Number(event.vote_average) > 0">★ {{ event.vote_average }}</span></small></div>
          <q-icon name="chevron_right" />
        </RouterLink>
      </section>
    </template>
  </div>
</template>

<style scoped>
.calendar { container-type: inline-size; color: var(--text-primary); }
.panel, .event { border: 1px solid var(--border-subtle); background: var(--surface); }
.panel { border-radius: 12px; overflow: hidden; }
header, .event { display: flex; align-items: center; gap: 8px; padding: 10px 12px; }
.note, small, .outside { color: var(--text-secondary); font-size: .8125rem; }
.note { padding: 0 16px 12px; }
.month { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); }
.month > span { text-align: center; padding: 8px 0; background: var(--surface-muted); }
.strip { position: relative; display: flex; overflow-x: auto; scrollbar-width: thin; }
button:not(.q-btn) { display: flex; flex-direction: column; gap: 3px; align-items: center; border: 0; border-top: 1px solid var(--border-subtle); background: transparent; cursor: pointer; color: inherit; font: inherit; padding: 8px 4px; outline-offset: -3px; }
.month button { min-height: 88px; }
.month button.outside { color: var(--text-secondary); background: var(--surface-muted); }
.strip button { flex: 1 0 52px; min-height: 84px; }
button[aria-pressed=true]:not(.q-btn) { background: var(--primary-soft); box-shadow: inset 0 0 0 2px var(--q-primary); }
button[aria-current=date] b { color: var(--q-primary); text-decoration: underline; }
.preview { width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: .8125rem; }
.strip .preview { display: none; }
.month .amount { font-size: .6875rem; }
.agenda { scroll-margin-top: calc(var(--app-header-height) + 12px); }
h2 { margin: 20px 0 8px; font-size: 1rem; font-weight: 600; line-height: 1.5; }
.event { text-decoration: none; color: inherit; gap: 14px; border-radius: 10px; margin-bottom: 6px; overflow-wrap: anywhere; }
.event small { display: block; margin-top: 4px; }
.event > .q-icon:last-child { margin-left: auto; }
.poster { flex: 0 0 40px; height: 60px; border-radius: 5px; background: var(--surface-muted); }
@container (max-width: 40rem) {
  .month .preview { display: none; }
  .month button { min-height: 56px; }
  header { gap: 2px; padding-inline: 4px; }
  header strong { font-size: .875rem; }
  .calendar :deep(.q-btn) { min-height: 44px; }
}
</style>
