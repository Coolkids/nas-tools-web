<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { TouchSwipe as vTouchSwipe, useQuasar } from 'quasar'
import { useRoute } from 'vue-router'
import type { RecommendItem } from '@/api/discovery'
import MediaCard from '@/components/MediaCard.vue'
import ExploreSearchBar from '@/components/ExploreSearchBar.vue'
import ScrollToTop from '@/components/ScrollToTop.vue'
import { useDiscovery, type FilterField, type TypeConfig } from '@/composables/useDiscovery'

const props = withDefaults(defineProps<{
  typeConfig: TypeConfig
  filters?: Record<string, FilterField>
  showTabs?: boolean
}>(), { filters: () => ({}), showTabs: true })

const route = useRoute()
const $q = useQuasar()
const isPhone = computed(() => $q.screen.lt.sm)
const tabs = [
  { label: '精选', name: 'recommend' },
  { label: '豆瓣电影', name: 'douban_movie' },
  { label: '豆瓣剧集', name: 'douban_tv' },
  { label: 'TMDB电影', name: 'tmdb_movie' },
  { label: 'TMDB剧集', name: 'tmdb_tv' },
  { label: '榜单', name: 'ranking' },
  { label: 'Bangumi', name: 'bangumi' }
]
const activeTab = computed(() => String(route.name || ''))
const filterEntries = computed(() => Object.entries(props.filters || {}))
const keyword = ref('')
const downloaded = computed(() => props.typeConfig.type === 'DOWNLOADED')
const cfgRef = computed(() => downloaded.value
  ? { ...props.typeConfig, keyword: keyword.value.trim() }
  : props.typeConfig)
const { items, loading, noMore, loadError, filterParams, setFilter, loadPage, proxyDoubanImage, reset, init, destroy } = useDiscovery(cfgRef)

const trending = computed(() => activeTab.value === 'recommend' && cfgRef.value.type === 'TRENDING')
const compactOverride = ref<boolean>()
const compact = computed(() => compactOverride.value ?? (downloaded.value && isPhone.value))
const showSearch = ref(false)
const kind = ref('全部')
const collapsed = ref(false)
const slide = ref(0)
const failed = ref(new Set<string>())
const slides = computed(() => items.value.slice(0, 10).filter(item => item.backdrop && !failed.value.has(item.backdrop)).slice(0, 3))
const hero = computed(() => slides.value[slide.value] || slides.value[0])

function move(step: number) {
  const count = slides.value.length
  if (count) slide.value = (slide.value + count + step) % count
}

function swipe({ direction }: { direction?: string }) {
  move(direction === 'left' ? 1 : -1)
}

function skipArtwork() {
  if (hero.value?.backdrop) failed.value.add(hero.value.backdrop)
  if (slide.value >= slides.value.length) slide.value = 0
}

function category(item: RecommendItem) {
  if (trending.value && item.animated) return '动漫'
  return item.media_type === '电视剧' ? '剧集' : item.media_type
}

function subscribe(item: RecommendItem, value: string) {
  for (const entry of items.value) {
    if (entry.id === item.id && entry.type === item.type) entry.fav = value
  }
}

function dayTitle(day: string) {
  const today = new Date()
  const yesterday = new Date()
  yesterday.setDate(today.getDate() - 1)
  const date = new Date(day + 'T00:00:00')
  if (date.toDateString() === today.toDateString()) return '今天'
  if (date.toDateString() === yesterday.toDateString()) return '昨天'
  return day || '日期未知'
}

const groups = computed(() => {
  const days = new Map<string, RecommendItem[]>()
  for (const item of items.value) {
    if (trending.value && kind.value !== '全部' && category(item) !== kind.value) continue
    const day = downloaded.value ? item.date?.slice(0, 10) || '' : ''
    if (!days.has(day)) days.set(day, [])
    days.get(day)!.push(item)
  }
  return Array.from(days, ([day, entries]) => ({ day, entries, label: dayTitle(day) }))
})

watch(cfgRef, () => {
  kind.value = '全部'
  slide.value = 0
  failed.value.clear()
})

async function onPullRefresh(done: () => void) {
  try {
    failed.value.clear()
    slide.value = 0
    await reset()
  } finally {
    done()
  }
}

onMounted(init)
onBeforeUnmount(destroy)
</script>

<template>
  <q-pull-to-refresh :disable="!isPhone" @refresh="onPullRefresh">
    <div class="catalog-page">
      <header class="catalog-header">
        <h1>{{ typeConfig.title }}</h1>
        <q-tabs v-if="showTabs" :model-value="activeTab" align="left" no-caps narrow-indicator
          active-color="primary" indicator-color="primary" class="catalog-tabs">
          <q-route-tab v-for="tab in tabs" :key="tab.name" :name="tab.name" :to="{ name: tab.name }" :label="tab.label" />
        </q-tabs>
        <div class="header-actions">
          <q-btn flat rounded icon="search" no-caps :aria-expanded="showSearch" aria-label="搜索"
            :label="isPhone ? undefined : downloaded ? '搜索下载记录' : '搜索媒体或资源'"
            @click="showSearch = !showSearch; keyword = ''" />
          <q-btn v-if="!trending" flat round :icon="compact ? 'grid_view' : 'format_list_bulleted'"
            :aria-label="compact ? '海报视图' : '列表视图'" @click="compactOverride = !compact" />
        </div>
      </header>
      <p v-if="typeConfig.subtitle && !trending">{{ typeConfig.subtitle }}</p>
      <template v-if="showSearch">
        <q-input v-if="downloaded" v-model="keyword" debounce="300" autofocus dense outlined class="q-mb-md" label="搜索片名、资源名或站点" />
        <ExploreSearchBar v-else />
      </template>
      <template v-if="trending && items.length">
        <div v-if="hero && !collapsed" v-touch-swipe.horizontal="swipe">
          <MediaCard :key="hero.backdrop" featured :title="hero.title"
            :tmdb-id="hero.id" :media-type="hero.type" :res-type="category(hero)" :image="hero.backdrop"
            :year="hero.year" :vote="hero.vote" :overview="hero.overview" :fav="hero.fav" show-sub="1"
            @fav-change="subscribe(hero, $event)" @image-error="skipArtwork">
            <div class="collapse"><q-btn round flat icon="expand_less" aria-label="收起精选" @click="collapsed = true" /></div>
            <div v-if="slides.length > 1" class="pager">
              <button type="button" aria-label="切换下一部精选" @click="move(1)">
                <i v-for="(_, i) in slides" :key="i" :class="{ current: i === slide }" />
              </button>
              <q-btn v-if="!isPhone" round flat icon="chevron_left" aria-label="上一部" @click="move(-1)" />
              <q-btn v-if="!isPhone" round flat icon="chevron_right" aria-label="下一部" @click="move(1)" />
            </div>
          </MediaCard>
        </div>
        <div class="trend-tools">
          <h2><q-icon name="trending_up" color="primary" /> 本周趋势 <small>TMDB</small></h2>
          <q-btn v-if="collapsed && hero" round flat icon="panorama" aria-label="展开精选" @click="collapsed = false" />
          <div class="types">
            <q-btn v-for="option in ['全部','电影','剧集','动漫']" :key="option" flat :label="option"
              :aria-pressed="kind === option" @click="kind = option" />
            <q-btn v-if="!isPhone || compact" flat icon="grid_view" aria-label="海报视图" :aria-pressed="!compact" @click="compactOverride = false" />
            <q-btn v-if="!isPhone || !compact" flat icon="format_list_bulleted" aria-label="列表视图" :aria-pressed="compact" @click="compactOverride = true" />
          </div>
        </div>
      </template>
      <div v-if="filterEntries.length || $slots.controls" class="controls">
        <slot name="controls" />
        <q-select v-for="[key, field] in filterEntries" :key="key" dense outlined emit-value map-options
          :model-value="filterParams[key] ?? ''" :options="field.options" :label="field.name"
          @update:model-value="setFilter(key, $event)" />
        <q-btn v-if="Object.values(filterParams).some(Boolean)" flat color="primary" label="重置筛选" @click="filterParams = {}; reset()" />
      </div>

      <div v-if="loading && !items.length" class="loading-state"><q-spinner-orbit color="primary" size="42px" /><span>正在加载媒体…</span></div>
      <div v-else-if="!loading && !items.length && loadError" class="empty-state"><q-icon name="error_outline" size="48px" color="negative" /><span>{{ loadError }}</span><q-btn outline color="primary" label="重试" @click="loadPage" /></div>
      <div v-else-if="!loading && !items.length" class="empty-state"><q-icon name="movie_filter" size="48px" color="grey-5" /><span>{{ downloaded ? keyword.trim() ? '没有匹配的下载记录' : '暂无下载记录' : '暂无可展示的媒体' }}</span></div>
      <template v-else>
        <p v-if="!groups.length" class="text-center">{{ noMore ? '没有匹配的媒体' : '已加载内容中暂无匹配项，可继续加载' }}</p>
        <section v-for="group in groups" :key="group.day" class="media-section">
          <h2 v-if="downloaded" class="day">{{ group.label }} <small v-if="group.label !== group.day">{{ group.day }}</small></h2>
          <div class="media-grid" :class="{ compact }">
            <MediaCard v-for="(item, index) in group.entries" :key="item.history_id ?? `${item.type}-${item.id}-${index}`"
              :compact="compact" :tmdb-id="item.id" :title="item.title" :image="proxyDoubanImage(item.image)"
              :fav="item.fav" :vote="item.vote" :year="item.year" :overview="item.overview"
              :resource="downloaded ? item.resource || item.overview || '资源名未知' : undefined"
              :date="downloaded ? item.date?.slice(11,19) || '时间未知' : item.date" :media-type="item.type" :res-type="category(item)"
              show-sub="1" :site="downloaded ? item.site || '站点未知' : item.site" :weekday="item.weekday" @fav-change="subscribe(item, $event)" />
          </div>
        </section>
      </template>

      <div v-if="loadError && items.length" class="load-tip load-error"><q-icon name="error_outline" size="18px" color="negative" /><span>{{ loadError }}</span><q-btn flat dense color="primary" label="重试" @click="loadPage" /></div>
      <div v-else-if="loading && items.length" class="load-tip"><q-spinner-dots color="primary" size="24px" /><span>加载更多…</span></div>
      <div v-else-if="noMore && items.length" class="load-tip"><q-icon name="done" size="18px" /><span>已经到底了</span></div>
      <div v-else-if="items.length" class="load-tip"><q-btn outline color="primary" label="加载更多" @click="loadPage" /></div>
      <ScrollToTop />
    </div>
  </q-pull-to-refresh>
</template>

<style scoped>
.catalog-page { container: catalog / inline-size; max-width: 1600px; margin: 0 auto; }
.catalog-page :deep(.explore-search-bar) { display: grid; grid-template-columns: minmax(0, 1fr) auto; }
.catalog-page :deep(.explore-search-bar .q-btn) { min-height: 44px; }

.controls { display: flex; gap: 12px; flex-wrap: wrap; align-items: center; margin-bottom: 20px; }
.controls :deep(.q-select) { width: min(100%, 14rem); }
@media (max-width: 599px) {
  .controls :deep(.q-select) { flex: 1 1 8rem; }
  .controls :deep(.q-btn) { min-height: 44px; }
}
.catalog-tabs :deep(.q-tab) { min-height: 44px; padding-inline: 12px; }
.loading-state, .empty-state, .load-tip { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; color: var(--text-secondary); font-size: 13px; }
.loading-state { min-height: 360px; }
.empty-state { min-height: 280px; }
.load-tip { flex-direction: row; padding: 28px 0 8px; }
:deep(.filter-option--active) { color: var(--q-primary); background: var(--primary-soft); }
.catalog-header, .header-actions, .trend-tools, .types, h2, .pager { display: flex; align-items: center; }
.catalog-header { gap: 18px; margin-bottom: 20px; }
.catalog-tabs { flex: 1; min-width: 0; color: var(--text-secondary); }
.catalog-tabs :deep(.q-tab__indicator) { height: 3px; border-radius: 3px; }
.header-actions { margin-inline-start: auto; color: var(--text-secondary); flex: none; }
.header-actions .q-btn:first-child { border: 1px solid var(--border-subtle); background: var(--surface); }
h1, h2 { font-weight: 700; margin: 0; letter-spacing: normal; line-height: 1.35; }
h1 { font-size: clamp(24px, 2.3cqi, 32px); overflow-wrap: anywhere; }
h2 { font-size: 21px; gap: 8px; }
h2 small { color: var(--text-secondary); font-size: 13px; font-weight: 400; }
.trend-tools { min-height: 72px; flex-wrap: wrap; }
.trend-tools small { background: var(--surface-muted); padding: 2px 6px; font-size: 11px; font-weight: 600; border-radius: 5px; }
.trend-tools .q-icon { font-size: 26px; }
.types { margin-inline-start: auto; gap: 4px; color: var(--text-secondary); }
.types .q-btn { padding: 5px 12px; border-radius: 8px; }
.types .q-btn[aria-pressed=true] { color: var(--q-primary); background: var(--primary-soft); font-weight: 700; }
.types .q-btn:nth-child(5) { margin-left: 10px; }
.collapse, .pager { position: absolute; right: 20px; }
.collapse { top: 16px; }
.pager { bottom: 16px; gap: 8px; }
.collapse .q-btn, .pager .q-btn { background: #12172355; border: 1px solid #ffffff55; }
.pager button { display: flex; gap: 5px; align-items: center; justify-content: center; background: transparent; border: none; height: 44px; cursor: pointer; }
.pager i { width: 6px; height: 6px; background: #ffffff80; border-radius: 4px; }
.pager .current { width: 20px; background: white; }
.day { margin: 0 0 14px; font-size: 18px; }
.day::after { content: ''; flex: 1; height: 1px; background: var(--border-subtle); }
.media-section + .media-section { margin-top: 26px; }
.media-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(176px, 1fr)); gap: clamp(13px,1.5cqi,22px); }
.media-grid.compact { grid-template-columns: repeat(auto-fill, minmax(min(100%, 350px), 1fr)); }
@container catalog (width < 950px) {
  .catalog-header { flex-wrap: wrap; gap: 4px; margin-bottom: 14px; }
  .catalog-tabs { order: 1; flex: 0 0 100%; }
  .catalog-tabs :deep(.q-tab) { padding-inline: 9px; }
  .media-grid:not(.compact) { grid-template-columns: repeat(auto-fill,minmax(145px,1fr)); }
}
@container catalog (width < 600px) {
  .media-grid:not(.compact) { grid-template-columns: repeat(2,minmax(0,1fr)); }
  .header-actions .q-btn:first-child { border: none; background: transparent; }
  .trend-tools { min-height: 58px; }
  .trend-tools h2 { font-size: 17px; gap: 4px; }
  .trend-tools small { display: none; }
  .trend-tools .q-icon { font-size: 20px; }
  .types { gap: 0; }
  .types .q-btn { padding: 0; min-width: 44px; min-height: 44px; font-size: 13px; }
  .types .q-btn:nth-child(5) { margin: 0; }
  .types { flex-wrap: wrap; }
  .collapse, .pager { right: 8px; }
  .collapse { top: 8px; }
  .pager { bottom: 14px; }
}
@container catalog (width < 320px) {
  .trend-tools h2 .q-icon { display: none; }
  .trend-tools h2 { font-size: 16px; }
}
</style>
