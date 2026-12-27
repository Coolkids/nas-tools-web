import { ref, watch, type Ref } from 'vue'
import { onBeforeRouteLeave, useRoute } from 'vue-router'
import { getRecommend, proxyDoubanImage, type DownloadCursor, type RecommendItem } from '@/api/discovery'
import { getPageScrollClientHeight, getPageScrollHeight, getPageScrollTarget, getPageScrollTop, type PageScrollTarget } from '@/utils/pageScroll'

export const DISCOVERY_MAX_PAGE = 20

export interface TypeConfig {
  type: string
  subtype?: string
  title: string
  subtitle?: string
  week?: string
  tmdbid?: string
  personid?: string
  keyword?: string
  source?: string
}

export interface FilterField {
  name: string
  options: Array<{ label: string; value: string }>
}

// 仅在当前页面会话内保留最近浏览的列表，返回时无需逐页重放请求。
interface Snapshot {
  items: RecommendItem[]
  page: number
  noMore: boolean
  filters: Record<string, string>
}
const recent = new Map<string, Snapshot>()

export function updateDiscoverySubscription(id: string | number, type: string, fav: string) {
  for (const snapshot of recent.values()) {
    for (const item of snapshot.items) {
      if (String(item.id) === String(id) && item.type === type) item.fav = fav
    }
  }
}

export function useDiscovery(typeCfg: Ref<TypeConfig>) {
  const route = useRoute()
  const position = window.history.state?.position ?? 0
  const items = ref<RecommendItem[]>([])
  const page = ref(1)
  const loading = ref(false)
  const noMore = ref(false)
  const loadError = ref('')
  const filterParams = ref<Record<string, string>>({})
  let scrollTarget: PageScrollTarget | null = null
  let generation = 0
  let cursor: DownloadCursor = null

  onBeforeRouteLeave(to => {
    if (typeCfg.value.type === 'DOWNLOADED') return
    if (!items.value.length || !['media_detail', 'search'].includes(String(to.name))) return
    recent.set(position + route.fullPath, {
      items: items.value, page: page.value, noMore: noMore.value, filters: filterParams.value
    })
    if (recent.size > 6) recent.delete(Array.from(recent.keys())[0])
  })

  async function loadPage() {
    if (loading.value || noMore.value) return
    const token = generation
    const { type, subtype, week, tmdbid, personid, keyword, source } = typeCfg.value
    loading.value = true
    loadError.value = ''
    try {
      const response = await getRecommend({
        ...(type === 'DOWNLOADED' ? { cursor } : {}),
        type, subtype, week, tmdbid, personid, keyword, source, page: page.value, params: filterParams.value
      })
      if (token !== generation) return
      if (response.code !== 0) throw new Error(response.msg || '暂时无法加载该来源')
      const batch = response.Items || []
      items.value.push(...batch)
      if (type === 'DOWNLOADED') {
        cursor = response.next_cursor ?? null
        noMore.value = !cursor
      } else {
        noMore.value = !batch.length || page.value >= DISCOVERY_MAX_PAGE
      }
      page.value++
    } catch (error) {
      if (token === generation) loadError.value = error instanceof Error ? error.message : '加载失败'
    } finally {
      if (token === generation) loading.value = false
    }
  }

  function reset() {
    generation++
    items.value = []
    cursor = null
    page.value = 1
    loading.value = false
    noMore.value = false
    return loadPage()
  }

  function setFilter(key: string, value: string) {
    if ((filterParams.value[key] ?? '') === value) return
    filterParams.value = { ...filterParams.value, [key]: value }
    void reset()
  }

  function onScroll() {
    if (!scrollTarget || loading.value || noMore.value || loadError.value) return
    const remaining = getPageScrollHeight(scrollTarget) - getPageScrollClientHeight(scrollTarget) - getPageScrollTop(scrollTarget)
    if (remaining < 300) void loadPage()
  }

  function init() {
    const key = position + route.fullPath
    const saved = recent.get(key)
    if (saved) {
      recent.delete(key)
      items.value = saved.items
      page.value = saved.page
      noMore.value = saved.noMore
      filterParams.value = saved.filters
    } else void reset()
    scrollTarget = getPageScrollTarget()
    scrollTarget.addEventListener('scroll', onScroll, { passive: true })
  }

  function destroy() {
    generation++
    scrollTarget?.removeEventListener('scroll', onScroll)
    scrollTarget = null
  }

  watch(typeCfg, () => {
    filterParams.value = {}
    void reset()
  })

  return { items, loading, noMore, filterParams, loadError, loadPage, reset, setFilter, init, destroy, proxyDoubanImage }
}
