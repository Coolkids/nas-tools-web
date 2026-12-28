<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useQuasar } from 'quasar'
import { doAction } from '@/api'
import { getMovieRssList, getTvRssList, type RssMediaItem } from '@/api/rss'
import CalendarEntry from './CalendarEntry.vue'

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
const mode = ref<'month' | 'week' | 'schedule'>($q.screen.lt.sm ? 'week' : 'month')
const modes = [{ label: '月历', value: 'month', icon: 'calendar_month' }, { label: '周历', value: 'week', icon: 'view_week' }, { label: '日程', value: 'schedule', icon: 'format_list_bulleted' }] as const
const loading = ref(false)
const loadError = ref('')
const current = ref(new Date())
const events = ref<CalendarEvent[]>([])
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
  const offset = (first.getDay() + 6) % 7
  const count = new Date(year, m + 1, 0).getDate()
  const length = mode.value === 'week' ? 7 : Math.ceil((offset + count) / 7) * 7
  return Array.from({ length }, (_, i) => new Date(year, m, first.getDate() - offset + i))
})

// 只拆分接口追加的季集后缀，保留原始标题用于完整展示。
function present(event: CalendarEvent) {
  const match = event.type === 'TV' && event.title.match(/\s+((?:第\d+季)?第(\d+)集)$/)
  return {
    ...event,
    name: match ? event.title.slice(0, match.index) : event.title,
    episode: match ? match[1].replace('季第', '季 · 第') : '',
    code: match ? 'E' + match[2].padStart(2, '0') : '',
    tone: Math.abs(Number(event.id) || 0) % 6
  }
}
const byDay = computed(() => {
  const grouped = new Map<string, ReturnType<typeof present>[]>()
  for (const event of events.value) {
    const group = grouped.get(event.start) || []
    group.push(present(event))
    grouped.set(event.start, group)
  }
  return grouped
})
function label(day: Date) { return (day.getMonth() + 1) + '月' + day.getDate() + '日' }
function weekday(day: Date) { return weekdays[(day.getDay() + 6) % 7] }
const cells = computed(() => days.value.map(day => {
  const date = key(day)
  return { day, date, items: byDay.value.get(date) || [], outside: !date.startsWith(month.value) }
}))
const total = computed(() => cells.value.reduce((n, cell) =>
  n + (mode.value !== 'week' && cell.outside ? 0 : cell.items.length), 0))
const period = computed(() => mode.value === 'week'
  ? label(days.value[0]) + ' – ' + label(days.value[6])
  : current.value.getFullYear() + '年 ' + (current.value.getMonth() + 1) + '月')

// 仅在一到两列整月没有更新时收窄空列。
const tracks = computed(() => {
  const busy = weekdays.map((_, i) => cells.value.some((c, j) => j % 7 === i && c.items.length))
  const narrow = busy.filter(Boolean).length >= 5
  return busy.map(has => narrow && !has ? 'minmax(52px,.48fr)' : 'minmax(0,1fr)').join(' ')
})
const previewLimit = 6
const pageSize = 10
const page = ref(0)
const selected = computed(() => byDay.value.get(active.value) || [])
const visible = computed(() => selected.value.slice(page.value * pageSize, (page.value + 1) * pageSize))
const pages = computed(() => Math.ceil(selected.value.length / pageSize))
const upcoming = computed(() => cells.value.find(c => c.date > active.value && c.items.length))
const agendaDays = computed(() => cells.value.filter(c => !c.outside && (c.date === active.value || c.items.length)))
const start = computed(() => agendaDays.value.findIndex(c => c.date === active.value))
const agenda = computed(() => agendaDays.value.slice(start.value, start.value + 4))
const empty = computed(() => loading.value ? '正在读取日程…' : loadError.value ? '暂无可显示的日程' : '暂无更新')

function move(step: number, daily = false) {
  const date = new Date(current.value)
  if (daily || mode.value === 'week') date.setDate(date.getDate() + step * (daily ? 1 : 7))
  else date.setMonth(date.getMonth() + step, 1)
  current.value = date
}
function goToday() {
  today.value = new Date()
  current.value = today.value
}
watch([active, mode, byDay], () => { page.value = 0 })
onMounted(load)
onBeforeUnmount(() => { disposed = true })
</script>

<template>
  <div id="rss-planner">
    <header class="rss-bar">
      <h1><q-icon name="event" color="primary" />订阅日历</h1>
      <div class="rss-period">
        <h2 id="rss-period-label">{{ period }}</h2>
        <div class="rss-arrows">
          <button aria-label="上一周期" @click="move(-1)"><q-icon name="chevron_left" /></button>
          <button aria-label="下一周期" @click="move(1)"><q-icon name="chevron_right" /></button>
        </div>
        <button id="rss-today" :title="'今天按 ' + zone + ' 确定，播出日期沿用来源标注'" @click="goToday">今天</button>
        <span id="rss-count">{{ total }} 项更新</span>
      </div>
      <div class="rss-views">
        <div class="rss-switch" role="group" aria-label="日历视图">
          <button v-for="m in modes" :key="m.value" :aria-pressed="mode === m.value" @click="mode = m.value">
            <span><q-icon :name="m.icon" size="16px" /></span>{{ m.label }}
          </button>
        </div>
        <button id="rss-refresh" aria-label="刷新订阅日历" :disabled="loading" @click="load">
          <q-spinner v-if="loading" /><q-icon v-else name="refresh" size="20px" />
        </button>
      </div>
    </header>
    <q-banner v-if="loadError" rounded inline-actions class="q-mb-md">
      {{ loadError }}<template #action><q-btn flat color="primary" label="重试" @click="load" /></template>
    </q-banner>
    <q-linear-progress v-if="loading" indeterminate aria-label="正在读取日程" />
    <section v-if="mode === 'week'" class="rss-week" aria-label="本周更新">
      <div v-for="cell in cells" :key="cell.date" class="rss-lane">
        <button class="rss-paper rss-lane-head" :aria-pressed="active === cell.date"
          :aria-current="key(today) === cell.date ? 'date' : undefined" @click="current = cell.day">
          <b>{{ cell.day.getDate() }}</b>周{{ weekday(cell.day) }}<small>{{ cell.items.length }} 项</small>
        </button>
        <div class="rss-lane-items">
          <CalendarEntry v-for="(item,i) in cell.items" :key="i" :item="item" />
          <div v-if="!cell.items.length" class="rss-empty">{{ empty }}</div>
        </div>
      </div>
    </section>
    <div v-else :class="mode === 'month' ? 'rss-columns' : 'rss-agenda'">
      <section class="rss-paper" :class="mode === 'month' ? 'rss-month' : 'rss-mini'"
        :style="{ '--tracks': tracks }" aria-label="选择日期">
        <span v-for="name in weekdays" :key="name" class="rss-dow">周{{ name }}</span>
        <button v-for="cell in cells" :key="cell.date" :class="{ 'rss-day': mode === 'month', elsewhere: cell.outside }"
          :aria-label="cell.date + '，' + cell.items.length + ' 项'" :aria-pressed="active === cell.date"
          :aria-current="key(today) === cell.date ? 'date' : undefined" @click="current = cell.day">
          <template v-if="mode === 'month'">
            <span class="rss-date">
              <span class="rss-num">{{ cell.day.getDate() }}</span>
              <span v-if="key(today) === cell.date" class="rss-now">今天</span>
              <span v-if="cell.items.length" class="rss-tally" :class="{ more: cell.items.length > previewLimit }">
                <span class="rss-extra">还有 {{ cell.items.length - previewLimit }} 项</span>
                <span class="rss-total">{{ cell.items.length }} 项</span>
              </span>
            </span>
            <span class="rss-chips">
              <span v-for="(item,i) in cell.items.slice(0,previewLimit)" :key="i" class="rss-chip" :title="item.title" :data-tone="item.tone">
                <span class="rss-name">{{ item.name }}</span><strong>{{ item.code }}</strong>
              </span>
            </span>
          </template>
          <template v-else>{{ cell.day.getDate() }}<small>{{ cell.items.length ? cell.items.length + '项' : '' }}</small></template>
        </button>
      </section>
      <aside v-if="mode === 'month'" class="rss-detail rss-paper" :class="{ 'rss-packed': selected.length > 6 }"
        :style="{ '--rows': visible.length || 1 }">
        <div class="rss-detail-head">
          <div aria-live="polite">
            <h2>{{ label(current) }} <span>星期{{ weekday(current) }}</span></h2>
            <p>共 <b>{{ selected.length }}</b> 项更新</p>
          </div>
          <div class="rss-arrows">
            <button aria-label="前一天" @click="move(-1,true)"><q-icon name="chevron_left" /></button>
            <button aria-label="后一天" @click="move(1,true)"><q-icon name="chevron_right" /></button>
          </div>
        </div>
        <ul v-if="selected.length" :class="{ 'rss-short': visible.length < 5 }">
          <li v-for="(item,i) in visible" :key="i"><CalendarEntry :item="item" /></li>
        </ul>
        <div v-else class="rss-notice">{{ empty }}</div>
        <div v-if="pages > 1" class="rss-pager">
          <button :disabled="page === 0" @click="page--">上一页</button>
          <span>{{ page + 1 }} / {{ pages }}</span>
          <button :disabled="page + 1 >= pages" @click="page++">下一页</button>
        </div>
        <template v-if="selected.length < 5 && upcoming">
          <div class="rss-follow">下次更新<button @click="upcoming && (current = upcoming.day)">{{ label(upcoming.day) }} · {{ upcoming.items.length }} 项 ›</button></div>
          <ul><li v-for="(item,i) in upcoming.items.slice(0,5-selected.length)" :key="i"><CalendarEntry :item="item" /></li></ul>
        </template>
      </aside>
      <div v-else class="rss-paper rss-feed">
        <section v-for="cell in agenda" :key="cell.date" class="rss-block">
          <h2>{{ label(cell.day) }} <span>星期{{ weekday(cell.day) }}</span><small>{{ cell.items.length }} 项更新</small></h2>
          <div v-if="cell.items.length" class="rss-block-list">
            <CalendarEntry v-for="(item,i) in cell.items" :key="i" :item="item" />
          </div>
          <div v-else class="rss-notice">{{ empty }}</div>
        </section>
        <div class="rss-pager">
          <button :disabled="start <= 0" @click="current = agendaDays[Math.max(0,start-4)].day">‹ 更早</button>
          <button :disabled="start + 4 >= agendaDays.length" @click="current = agendaDays[start+4].day">更晚 ›</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style>
#rss-planner {
  --thin:light-dark(#e4e8ef,#353b48);
  --soft:light-dark(#f8f9fc,#232834);--quiet:light-dark(#f0f3f8,#2e3442);--ink:light-dark(#192237,#f3f6ff);
  --body:light-dark(#344057,#d8e0ef);--dim:light-dark(#647088,#a6b2c9);--ghost:light-dark(#929eb0,#8f99ac);
  --blue-ink:light-dark(#3864e8,#517af3);--brand:light-dark(#305adb,#9abaff);--selected:light-dark(#eff4ff,#252f49);
  --blue-line:light-dark(#5280f7,#87a8ff);--rule:light-dark(#dce2eb,#363e50);--shadow:0 2px 5px #17234b04,0 4px 12px #17234b03;
  container:rss / inline-size;
  --fill:var(--primary-soft);
  --text:var(--q-primary);
  --stripe:var(--q-primary);
  font-variant-numeric:tabular-nums;color:var(--ink);text-align:start;
}
@supports not (color: light-dark(black, white)) {
  #rss-planner {
    --thin:var(--border-subtle); --soft:var(--surface-muted); --quiet:var(--surface-muted);
    --ink:var(--text-primary); --body:var(--text-primary); --dim:var(--text-secondary); --ghost:var(--text-secondary);
    --blue-ink:#3864e8; --brand:var(--q-primary); --selected:var(--primary-soft);
    --blue-line:var(--q-primary); --rule:var(--border-subtle);
  }
}
#rss-planner * {box-sizing:border-box}
#rss-planner :is(h1,h2,h3,p,button,ul,li,small,dialog) {margin:0;padding:0;letter-spacing:normal}
#rss-planner :is(h1,h2,h3) {color:var(--ink);line-height:1.25}
#rss-planner button {font:inherit;text-align:inherit;appearance:none;background:transparent;color:inherit;border:none;min-inline-size:0;display:flex;align-items:center;justify-content:center;gap:6px;line-height:1.35}
#rss-planner span.rss-cover { display:grid; place-items:center; color:var(--dim) }
#rss-planner .rss-packed .rss-pager { padding-block:5px }
#rss-planner .rss-packed .rss-pager span { color:var(--dim); font-size:13px }
#rss-planner .rss-mini button { outline-offset:-2px }
#rss-planner [hidden] {display:none!important}
#rss-planner .rss-bar {display:flex;flex-wrap:wrap;align-items:center;gap:clamp(17px,1.6cqi,30px);padding-bottom:20px}
#rss-planner h1 {display:flex;gap:12px;align-items:center;font-size:clamp(22px,1.62cqi,30px);font-weight:700;white-space:nowrap;letter-spacing:-.7px}
#rss-planner .rss-period,#rss-planner .rss-views,#rss-planner .rss-arrows,#rss-planner .rss-switch {display:flex;align-items:center;gap:12px}
#rss-planner .rss-period:before {content:"";height:25px;width:1px;background:var(--rule);margin-right:clamp(4px,.8cqi,18px)}
#rss-planner #rss-period-label {font-size:clamp(17px,1.19cqi,22px);font-weight:700;white-space:nowrap}
#rss-planner .rss-arrows {gap:2px}
#rss-planner .rss-arrows button {width:31px;height:34px;color:var(--body);border-radius:8px}
#rss-planner .rss-arrows button:hover {background:var(--quiet);color:var(--brand)}
#rss-planner :is(#rss-today,#rss-refresh) {border-radius:9px;background:var(--surface);border:1px solid var(--rule);color:var(--body);height:36px;box-shadow:0 1px 2px #142b5806;font-weight:500}
#rss-planner #rss-today {padding-inline:15px}
#rss-planner #rss-refresh {width:38px;height:38px}
#rss-planner :is(#rss-today,#rss-refresh):hover {color:var(--brand);border-color:var(--blue-line)}
#rss-planner #rss-count {font-size:13px;color:var(--dim);margin-left:6px;white-space:nowrap}
#rss-planner .rss-views {margin-inline-start:auto}
#rss-planner .rss-switch {gap:2px;padding:4px;border-radius:11px;background:light-dark(#e9edf4,#2d3240)}
#rss-planner .rss-switch button {padding-inline:clamp(12px,1.05cqi,19px);height:32px;border-radius:8px;font-weight:500;color:var(--dim);gap:7px;white-space:nowrap}
#rss-planner .rss-switch button:hover {color:var(--ink)}
#rss-planner .rss-switch button[aria-pressed="true"] {background:var(--surface);color:var(--brand);box-shadow:0 1px 4px #142b581a,0 1px 1px #142b580a}
#rss-planner .rss-columns {display:grid;grid-template-columns:minmax(0,1fr) clamp(247px,21.6cqi,416px);gap:clamp(12px,1.2cqi,22px);align-items:start}
#rss-planner .rss-paper {background:var(--surface);box-shadow:var(--shadow);border-radius:16px;border:1px solid var(--thin);min-width:0}
#rss-planner .rss-month {align-self:stretch;display:grid;grid-template-columns:repeat(7,minmax(0,1fr));grid-template-rows:40px;grid-auto-rows:minmax(68px,auto);overflow:clip}
#rss-planner .rss-dow {background:var(--soft);font-size:13.5px;font-weight:500;color:var(--dim);display:grid;place-content:center}
#rss-planner .rss-dow:nth-child(n+6) {color:var(--brand)}
#rss-planner .rss-day {display:flex;flex-direction:column;align-items:stretch;justify-content:start;gap:0;text-align:left;position:relative;padding:0 clamp(6px,.51cqi,12px) 6px;min-block-size:68px;border-top:1px solid var(--thin)}
#rss-planner .rss-day:not(:nth-child(7n+1)) {border-inline-start:1px solid var(--thin)}
#rss-planner .rss-day:not([aria-pressed="true"]):hover {background:var(--soft)}
#rss-planner .rss-day.elsewhere {background:var(--soft);color:var(--ghost)}
#rss-planner .elsewhere .rss-chips {opacity:.57}
#rss-planner .rss-day[aria-pressed="true"] {background:var(--selected)}
#rss-planner .rss-day[aria-pressed="true"]:after {content:"";position:absolute;inset:-1px;border-radius:9px;box-shadow:inset 0 0 0 2px var(--blue-line);pointer-events:none}
#rss-planner .rss-day.quiet-day:not([aria-pressed="true"]) {background:color-mix(in srgb,var(--soft) 64%,var(--surface))}
@container rss (min-width:836px) {
  #rss-planner .rss-month {grid-template-columns:var(--tracks)}
}
#rss-planner .rss-date {display:flex;align-items:center;min-height:32px;padding-inline:3px;gap:6px}
#rss-planner .rss-num {font-size:15px;font-weight:700;line-height:1.3}
#rss-planner .rss-day[aria-pressed="true"] .rss-num {color:var(--brand)}
#rss-planner .rss-day[aria-current="date"] .rss-num {width:24px;height:24px;margin-inline-start:-4px;border-radius:50%;color:white;background:var(--blue-ink);display:grid;place-items:center;font-size:14px}
#rss-planner .rss-now {font-size:12px;font-weight:600;color:var(--brand)}
#rss-planner .rss-chips {display:grid;grid-template-columns:minmax(0,1fr);gap:2px}
#rss-planner .rss-chip {display:flex;align-items:center;padding-inline:7px;gap:4px;border-radius:4px;color:var(--text);background:var(--fill);height:20px;font-size:13px;font-weight:500;line-height:1.4;min-width:0;box-shadow:inset 2.5px 0 var(--stripe)}
#rss-planner .rss-chip strong {font-size:11.5px;font-weight:700;margin-inline-start:auto;flex:none}
#rss-planner .rss-chip .rss-name {min-inline-size:0;white-space:nowrap;text-overflow:ellipsis;overflow:clip}
#rss-planner .rss-tally {display:none;margin-inline-start:auto;color:var(--dim);font-size:12px}
#rss-planner .rss-tally.more {display:inline-block;font-weight:600;color:var(--brand)}
#rss-planner .rss-tally .rss-total {display:none}
#rss-planner [data-tone="0"] {--fill:light-dark(#eaf1ff,#283c60);--stripe:#6596f9;--text:light-dark(#2b57a5,#b6d4ff)}
#rss-planner [data-tone="1"] {--fill:light-dark(#f0edff,#3a3059);--stripe:#9c82ee;--text:light-dark(#6343ab,#d8caff)}
#rss-planner [data-tone="2"] {--fill:light-dark(#e1f6f0,#183d39);--stripe:#39baa1;--text:light-dark(#107362,#82ead2)}
#rss-planner [data-tone="3"] {--fill:light-dark(#fff1e4,#4e3628);--stripe:#f4a04d;--text:light-dark(#a65817,#ffd2a4)}
#rss-planner [data-tone="4"] {--fill:light-dark(#ffeef3,#502d3d);--stripe:#f18bad;--text:light-dark(#ac4269,#ffbed5)}
#rss-planner [data-tone="5"] {--fill:light-dark(#e5f4fd,#213848);--stripe:#55b4e2;--text:light-dark(#186890,#abdcf8)}
#rss-planner .rss-cover {display:block;flex:none;border-radius:8px;aspect-ratio:2/3;background-color:var(--quiet)}
#rss-planner .rss-detail {align-self:stretch;display:flex;flex-direction:column;padding-inline:clamp(14px,1.25cqi,28px)}
#rss-planner .rss-detail-head {display:flex;gap:8px;align-items:center;padding-block:19px 17px;border-bottom:1px solid var(--thin)}
#rss-planner .rss-detail-head .rss-arrows {margin-inline-start:auto}
#rss-planner .rss-detail-head h2 {font-size:clamp(18px,1.35cqi,24px);font-weight:700}
#rss-planner .rss-detail-head h2 span {margin-inline-start:9px;font-size:14px;font-weight:400;color:var(--dim)}
#rss-planner .rss-detail-head p {color:var(--dim);font-size:13px;margin-block-start:6px}
#rss-planner .rss-detail-head p b {margin-inline:2px;color:var(--brand)}
#rss-planner .rss-detail ul {display:grid;list-style:none;flex:1;grid-template-rows:repeat(6,1fr)}
#rss-planner .rss-detail li {display:grid;min-width:0}
#rss-planner .rss-detail li + li {border-top:1px solid var(--thin)}
#rss-planner .rss-entry {gap:clamp(10px,.95cqi,17px);width:100%;justify-content:flex-start;padding-block:10px;text-align:start}
#rss-planner .rss-entry:hover .rss-entry-title {color:var(--brand)}
#rss-planner .rss-entry .rss-cover {width:clamp(43px,3.5cqi,64px)}
#rss-planner .rss-entry-meta {display:flex;align-items:flex-start;flex-direction:column;gap:6px;min-width:0}
#rss-planner .rss-entry-title {font-size:clamp(14px,1cqi,18px);font-weight:600;line-height:1.5;overflow-wrap:anywhere}
#rss-planner .rss-entry-sub {font-size:13px;color:var(--dim);display:flex;flex-wrap:wrap;align-items:center;gap:5px 10px}
#rss-planner .rss-episode {font-weight:500;color:var(--brand);font-size:13px}
#rss-planner .rss-entry>.rss-chevron {margin-inline-start:auto;color:var(--ghost)}
#rss-planner .rss-entry:hover>.rss-chevron {color:var(--brand)}
#rss-planner .rss-detail .rss-entry .rss-cover {width:clamp(43px,3.38cqi,64px)}
#rss-planner .rss-notice {display:grid;place-items:center;gap:10px;font-size:14px;color:var(--dim);padding:32px 14px;text-align:center}
#rss-planner .rss-follow {display:flex;align-items:center;justify-content:space-between;gap:8px;color:var(--dim);font-size:13px;padding-block:12px;border-top:1px solid var(--thin)}
#rss-planner .rss-follow button {color:var(--brand);min-height:32px}
#rss-planner .rss-follow~ul {flex:0;grid-template-rows:auto}
#rss-planner .rss-detail ul.rss-short {flex:0;grid-template-rows:auto}
#rss-planner .rss-detail.rss-packed ul {grid-template-rows:repeat(var(--rows),1fr)}
#rss-planner .rss-detail.rss-packed .rss-entry .rss-cover {width:35px;border-radius:6px}
#rss-planner .rss-packed .rss-entry {padding-block:5px;gap:12px}
#rss-planner .rss-packed .rss-entry-title {font-size:clamp(13px,.93cqi,16px)}
#rss-planner .rss-packed .rss-entry-meta {gap:5px}
#rss-planner .rss-packed .rss-entry-sub {display:none}
#rss-planner .rss-week {display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:clamp(8px,.75cqi,16px)}
#rss-planner .rss-lane {display:flex;flex-direction:column;gap:10px;min-width:0}
#rss-planner .rss-lane-head {padding:12px;display:flex;align-items:center;justify-content:flex-start;gap:9px;min-height:62px;width:100%;font-weight:500;border-radius:12px;color:var(--body)}
#rss-planner .rss-lane-head b {line-height:1;font-size:23px;font-weight:700}
#rss-planner .rss-lane-head small {font-size:13px;margin-inline-start:auto;color:var(--dim)}
#rss-planner .rss-lane-head[aria-pressed="true"] {background:var(--blue-ink);color:white}
#rss-planner .rss-lane-head[aria-pressed="true"] small {color:white}
#rss-planner .rss-lane-head[aria-current="date"]:not([aria-pressed="true"]) b {color:var(--brand)}
#rss-planner .rss-lane-head:hover {border-color:var(--blue-line)}
#rss-planner .rss-lane .rss-entry {border:1px solid var(--thin);background:var(--surface);box-shadow:var(--shadow);border-radius:12px;padding:9px;gap:11px;flex-wrap:wrap;align-content:center}
#rss-planner .rss-lane .rss-entry:hover {border-color:var(--blue-line)}
#rss-planner .rss-lane .rss-entry-meta {flex:1 1 85px;gap:7px}
#rss-planner .rss-lane .rss-entry-title {font-size:14px;line-height:1.45;text-wrap:balance}
#rss-planner .rss-lane .rss-episode {background:var(--fill);color:var(--text);padding:2px 6px;border-radius:4px;font-size:12px;font-weight:600}
#rss-planner .rss-lane .rss-empty {text-align:center;padding:32px 0;color:var(--dim);font-size:13px}
#rss-planner .rss-agenda {display:grid;grid-template-columns:clamp(285px,21.6cqi,420px) minmax(0,1fr);align-items:start;gap:clamp(14px,1.4cqi,24px)}
#rss-planner .rss-mini {padding:18px;display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:6px 2px;position:sticky;top:calc(var(--app-header-height) + 12px)}
#rss-planner .rss-mini .rss-dow {background:none;font-size:13px;min-height:35px}
#rss-planner .rss-mini button {display:flex;flex-direction:column;gap:4px;min-height:50px;border-radius:9px;font-weight:600;font-size:15px}
#rss-planner .rss-mini button small {font-size:11px;color:var(--dim);font-weight:400;min-height:15px}
#rss-planner .rss-mini button:hover {background:var(--soft)}
#rss-planner .rss-mini button[aria-current="date"] {color:var(--brand)}
#rss-planner .rss-mini button[aria-pressed="true"] {background:var(--blue-ink);color:white}
#rss-planner .rss-mini button[aria-pressed="true"] small {color:white}
#rss-planner .rss-mini .elsewhere {color:var(--ghost)}
#rss-planner .rss-feed {padding:0 clamp(16px,1.45cqi,28px)}
#rss-planner .rss-block {padding-block:16px}
#rss-planner .rss-block + .rss-block {border-top:1px solid var(--thin)}
#rss-planner .rss-block h2 {display:flex;align-items:center;font-size:18px;gap:10px;flex-wrap:wrap;margin-bottom:17px;font-weight:700}
#rss-planner .rss-block h2 span {font-weight:500;font-size:14px;color:var(--dim)}
#rss-planner .rss-block h2 small {font-size:13px;color:var(--dim);font-weight:400;margin-left:auto}
#rss-planner .rss-block-list {display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,245px),1fr));gap:16px 24px}
#rss-planner .rss-block .rss-entry {padding:0;gap:13px}
#rss-planner .rss-block .rss-entry-title {font-size:15px;line-height:1.4;text-wrap:pretty}
#rss-planner .rss-block .rss-cover {width:47px}
#rss-planner .rss-block .rss-entry>.rss-chevron {display:none}
#rss-planner .rss-lane-items {display:grid;gap:10px}
@container rss (max-width:1300px) {
  #rss-planner .rss-columns {grid-template-columns:minmax(0,1fr) clamp(216px,23cqi,280px)}
  #rss-planner .rss-detail {padding-inline:13px}
  #rss-planner .rss-detail-head h2 span {font-size:13px;margin-inline-start:6px}
  #rss-planner .rss-detail-head .rss-arrows {gap:0}
  #rss-planner .rss-detail-head .rss-arrows button {width:25px}
  #rss-planner .rss-day {padding-inline:5px}
  #rss-planner .rss-chip {padding-inline:6px 4px;gap:3px;font-size:12.5px}
  #rss-planner .rss-lane .rss-entry {padding:7px;gap:7px}
  #rss-planner .rss-lane .rss-entry-meta {flex-basis:61px}
  #rss-planner .rss-lane .rss-entry-title {font-size:13px}
  #rss-planner .rss-lane-head {gap:6px;padding:8px;font-size:13px}
  #rss-planner .rss-lane .rss-entry .rss-cover {width:36px}
  #rss-planner .rss-lane .rss-entry {min-height:92px}
  #rss-planner .rss-lane .rss-episode {padding:1px 3px}
}
@container rss (max-width:1120px) {
  #rss-planner .rss-chip {font-size:12px;height:19px}
  #rss-planner .rss-chip strong {font-size:11px}
  #rss-planner .rss-bar {gap:12px}
  #rss-planner h1 {gap:7px;font-size:21px}
  #rss-planner h1 .q-icon {width:28px;height:28px}
  #rss-planner .rss-views,#rss-planner .rss-period {gap:8px}
  #rss-planner .rss-switch button {padding-inline:10px}
  #rss-planner .rss-detail .rss-entry>.rss-chevron {display:none}
  #rss-planner .rss-detail .rss-entry {gap:10px}
  #rss-planner .rss-detail .rss-entry .rss-cover {width:47px}
  #rss-planner .rss-detail-head h2 span {margin:0 0 0 6px;font-size:12px}
  #rss-planner .rss-detail-head {padding-block:14px}
  #rss-planner .rss-entry-meta {gap:4px}
  #rss-planner .rss-month {grid-template-rows:36px}
  #rss-planner .rss-date {min-height:29px}
  #rss-planner .rss-day {padding:0 4px 6px}
  #rss-planner .rss-agenda {grid-template-columns:245px minmax(0,1fr)}
  #rss-planner .rss-mini {padding:10px;gap:3px 0}
  #rss-planner .rss-block-list {grid-template-columns:repeat(auto-fill,minmax(min(100%,190px),1fr))}
}
@container rss (max-width:940px) {
  #rss-planner #rss-count {display:none}
  #rss-planner .rss-lane .rss-entry {justify-content:center;flex-wrap:wrap;padding-block:9px}
  #rss-planner .rss-lane .rss-entry-meta {align-items:center;text-align:center;flex-basis:100%}
  #rss-planner .rss-lane .rss-entry .rss-cover {width:62px}
  #rss-planner .rss-lane-head small {display:none}
  #rss-planner .rss-agenda {grid-template-columns:223px minmax(0,1fr)}
}
@container rss (max-width:835px) {
  #rss-planner .rss-chips {display:none}
  #rss-planner .rss-tally .rss-total {display:inline}
  #rss-planner .rss-tally .rss-extra {display:none}
  #rss-planner .rss-detail.rss-packed .rss-entry .rss-cover {width:29px}
  #rss-planner .rss-detail.rss-packed .rss-entry {padding-block:4px;gap:8px}
  #rss-planner .rss-detail.rss-packed .rss-entry-meta {gap:2px}
  #rss-planner .rss-switch span,#rss-planner .rss-period:before {display:none}
  #rss-planner .rss-switch button {padding-inline:9px;font-size:13px}
  #rss-planner .rss-month {grid-auto-rows:minmax(77px,auto)}
  #rss-planner .rss-date {flex-direction:column;justify-content:center;gap:3px}
  #rss-planner .rss-day {padding:6px 2px 7px;gap:5px;min-block-size:77px;align-items:center}
  #rss-planner .rss-tally {display:inline-block;margin:0;font-size:11px}
  #rss-planner .rss-day[aria-current="date"] .rss-num {margin:0}
  #rss-planner .rss-detail ul {grid-template-rows:auto;flex:0}
  #rss-planner .rss-entry-sub {font-size:12px}
  #rss-planner .rss-detail .rss-entry .rss-cover {width:38px}
  #rss-planner .rss-detail .rss-entry {padding-block:8px}
  #rss-planner .rss-detail-head h2 {font-size:17px}
  #rss-planner .rss-detail .rss-entry-title {font-size:13px}
  #rss-planner .rss-detail .rss-episode {font-size:12px}
  #rss-planner .rss-week {grid-template-columns:repeat(7,minmax(0,1fr));gap:6px}
  #rss-planner .rss-lane {display:contents}
  #rss-planner .rss-lane-head {grid-row:1;min-height:80px;gap:4px;flex-direction:column;padding:6px 0}
  #rss-planner .rss-lane-head small {margin:0;display:block;font-size:11px}
  #rss-planner .rss-lane .rss-entry {flex-wrap:nowrap;justify-content:flex-start;padding:10px 14px;gap:14px}
  #rss-planner .rss-lane .rss-entry-meta {align-items:flex-start;text-align:start}
  #rss-planner .rss-lane-items {grid-column:1/-1;grid-template-columns:repeat(auto-fill,minmax(min(235px,100%),1fr));margin-top:8px}
  #rss-planner .rss-lane-head[aria-pressed="false"]+.rss-lane-items {display:none}
  #rss-planner .rss-lane .rss-entry-title {font-size:15px}
  #rss-planner .rss-lane .rss-entry .rss-cover {width:50px}
  #rss-planner .rss-lane .rss-empty {grid-column:1/-1}
  #rss-planner .rss-entry-meta {gap:2px}
}
@container rss (max-width:675px) {
  #rss-planner .rss-bar {display:grid;grid-template-columns:minmax(0,1fr) auto;gap:13px 4px;padding-block:0 16px}
  #rss-planner .rss-period {grid-row:2;grid-column:1/-1}
  #rss-planner #rss-count {display:inline-block;margin-left:auto;font-size:12px}
  #rss-planner .rss-views {gap:5px}
  #rss-planner .rss-views #rss-refresh {height:36px;width:33px}
  #rss-planner .rss-switch {padding:3px}
  #rss-planner h1 {font-size:19px;letter-spacing:-.3px}
  #rss-planner h1 .q-icon {height:24px;width:24px}
  #rss-planner .rss-switch button {padding-inline:7px;height:30px}
  #rss-planner .rss-columns,#rss-planner .rss-agenda {grid-template-columns:minmax(0,1fr);gap:12px}
  #rss-planner .rss-paper {border-radius:13px}
  #rss-planner .rss-month {grid-auto-rows:minmax(46px,auto);grid-template-rows:30px}
  #rss-planner .rss-dow {font-size:12px}
  #rss-planner .rss-day {min-height:47px;gap:2px;padding-block:4px}
  #rss-planner .rss-date {padding:0;min-height:39px;justify-content:start;gap:0}
  #rss-planner .rss-num {font-size:14px;line-height:22px}
  #rss-planner .rss-tally {font-size:11px}
  #rss-planner .rss-day[aria-current="date"] .rss-num {width:22px;height:22px;font-size:13px}
  #rss-planner .rss-chips {display:none}
  #rss-planner .rss-detail-head h2 span {display:inline;margin-left:8px}
  #rss-planner .rss-detail-head p {display:inline;margin-left:9px;font-size:12px}
  #rss-planner .rss-detail-head h2 {display:inline}
  #rss-planner .rss-detail-head {padding-block:8px}
  #rss-planner .rss-detail .rss-entry-title {font-size:15px}
  #rss-planner .rss-detail .rss-entry .rss-cover {width:33px;border-radius:5px}
  #rss-planner .rss-detail .rss-entry {gap:12px;padding-block:5px}
  #rss-planner .rss-detail .rss-entry>.rss-chevron {display:block}
  #rss-planner .rss-entry-meta {gap:4px}
  #rss-planner .rss-detail .rss-entry-meta {display:block}
  #rss-planner .rss-detail .rss-entry-title {display:block;margin-bottom:5px}
  #rss-planner .rss-detail .rss-entry-sub {display:inline-block;margin-left:10px}
  #rss-planner .rss-detail .rss-episode {display:inline-block;font-size:13px}
  #rss-planner .rss-mini {position:static;padding-block:4px 10px;gap:1px 3px}
  #rss-planner .rss-mini button {min-height:44px;gap:1px}
  #rss-planner .rss-block h2 {font-size:16px}
  #rss-planner .rss-block-list {gap:14px}
}
@container rss (max-width:440px) {
  #rss-planner #rss-count {display:none}
  #rss-planner .rss-period {gap:3px}
  #rss-planner #rss-today {margin-inline-start:auto;padding-inline:12px;font-size:13px}
  #rss-planner .rss-lane-head b {font-size:17px}
  #rss-planner .rss-week {gap:4px}
  #rss-planner .rss-lane-head {font-size:12px;border-radius:9px}
}
@container rss (max-width:380px) {
  #rss-planner h1 .q-icon,#rss-planner .rss-detail-head h2 span {display:none}
  #rss-planner #rss-period-label {font-size:15px}
}
@media(pointer:coarse) {
  #rss-planner :is(.rss-arrows,.rss-views,.rss-mini,.rss-period) button {min-height:44px}
}
#rss-planner button { cursor:pointer; outline-offset:-2px }
#rss-planner .rss-arrows { font-size:20px }
#rss-planner .rss-entry { display:flex; align-items:center; text-decoration:none; min-width:0 }
#rss-planner .rss-lane .rss-chevron, #rss-planner .rss-lane .rss-entry-sub { display:none }
#rss-planner .rss-lane .rss-entry-title, #rss-planner .rss-packed .rss-entry-title {
  display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; line-clamp:2; overflow:clip;
}
#rss-planner .rss-detail.rss-packed ul.rss-short {grid-template-rows:auto}
</style>
