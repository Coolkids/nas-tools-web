<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PageHeader from '@/components/PageHeader.vue'
import MediaCard from '@/components/MediaCard.vue'
import PersonCard from '@/components/PersonCard.vue'
import AddRssMediaDialog from '@/components/AddRssMediaDialog.vue'
import { updateDiscoverySubscription } from '@/composables/useDiscovery'
import ScrollToTop from '@/components/ScrollToTop.vue'
import { mediaDetail, mediaRecommendations, mediaPerson, proxyDoubanImage, type MediaDetail, type RecommendItem, type PersonItem } from '@/api/discovery'
import { useModalStore } from '@/stores/modal'

const route = useRoute()
const router = useRouter()
const modal = useModalStore()
const media = ref<MediaDetail | null>(null)
const recommendations = ref<RecommendItem[]>([])
const persons = ref<PersonItem[]>([])
const loading = ref(false)
const loadingRec = ref(false)
const loadingPerson = ref(false)
const errMsg = ref('')
const recError = ref('')
const personError = ref('')
const rssDialogVisible = ref(false)
let generation = 0

const mediaType = computed(() => ['TV', '电视剧', '动漫'].includes(String(route.query.type).toUpperCase()) ? 'TV' : 'MOV')
const seasonNumber = ref<number>()
const season = computed(() => media.value?.seasons?.find(item => item.number === seasonNumber.value))
const subscription = computed(() => season.value ? season.value.rssid : media.value?.rssid)
const imageFailed = ref(false)

async function loadRelated(kind: 'people' | 'recommendations') {
  const token = generation
  if (!media.value) return
  const id = media.value.tmdbid
  const busy = kind === 'people' ? loadingPerson : loadingRec
  const failure = kind === 'people' ? personError : recError
  busy.value = true
  failure.value = ''
  try {
    if (kind === 'people') {
      const result = await mediaPerson(mediaType.value, id)
      if (token !== generation) return
      if (result.code !== 0) throw new Error()
      persons.value = result.data || []
    } else {
      const result = await mediaRecommendations(mediaType.value, id)
      if (token !== generation) return
      if (result.code !== 0) throw new Error()
      recommendations.value = result.data || []
    }
  } catch {
    if (token === generation) failure.value = kind === 'people' ? '演员信息暂不可用' : '推荐内容暂不可用'
  } finally {
    if (token === generation) busy.value = false
  }
}

async function loadAll(preferredSeason?: number) {
  const currentGeneration = ++generation
  const id = (route.query.id as string) || ''
  if (!id) { errMsg.value = '未指定媒体 ID'; return }
  loading.value = true
  imageFailed.value = false
  loadingPerson.value = false
  loadingRec.value = false
  errMsg.value = ''
  recError.value = ''
  personError.value = ''
  media.value = null
  recommendations.value = []
  persons.value = []
  try {
    const response = await mediaDetail(mediaType.value, id)
    if (currentGeneration !== generation) return
    if (response.code !== 0 || !response.data) { errMsg.value = response.msg || '未查询到媒体信息'; return }
    media.value = response.data
    const seasons = response.data.seasons ?? []
    seasonNumber.value = seasons.find(item => item.number === preferredSeason)?.number ?? seasons.find(item => item.rssid)?.number ?? seasons[0]?.number
    if (!response.data.tmdbid) return
    if (response.data.actors) persons.value = response.data.actors
    else void loadRelated('people')
    void loadRelated('recommendations')
  } catch (error) {
    if (currentGeneration === generation) errMsg.value = error instanceof Error ? error.message : '加载失败'
  } finally {
    if (currentGeneration === generation) loading.value = false
  }
}

function onRssSuccess() {
  rssDialogVisible.value = false
  modal.success('订阅已保存')
  updateDiscoverySubscription(String(route.query.id), mediaType.value, '1')
  void loadAll(seasonNumber.value)
}

onMounted(loadAll)
watch(() => [route.query.type, route.query.id], () => void loadAll())
onBeforeUnmount(() => { generation += 1 })
</script>

<template>
  <div class="detail-page">
    <PageHeader title="媒体详情">
      <template #actions><q-btn flat icon="arrow_back" label="返回" @click="router.back()" /></template>
    </PageHeader>

    <q-banner v-if="errMsg" rounded class="detail-alert" inline-actions><template #avatar><q-icon name="error_outline" color="negative" /></template>{{ errMsg }}<template #action><q-btn flat color="negative" label="重试" @click="loadAll()" /></template></q-banner>
    <div v-else-if="loading && !media" class="loading-state"><q-spinner-orbit color="primary" size="42px" /><span>正在加载媒体信息…</span></div>

    <template v-else-if="media">
      <section class="hero">
        <q-img v-if="media.image && !imageFailed" :src="proxyDoubanImage(media.image)" alt="" class="hero-poster" @error="imageFailed = true" />
        <div v-else class="hero-poster poster-placeholder"><q-icon name="movie" size="42px" /></div>
        <div class="hero-info">
          <h2>{{ media.title }}</h2>
          <div class="meta-row">
            <span>{{ mediaType === 'TV' ? '剧集' : '电影' }}</span>
            <span v-if="media.year">{{ media.year }}</span>
            <strong v-if="Number(media.vote) > 0">★ {{ media.vote }}</strong>
            <span v-if="media.fav === '2'">已下载</span>
            <span v-if="media.runtime">{{ media.runtime }}</span>
            <span v-if="media.genres">{{ media.genres }}</span>
            <span v-if="media.tmdbid">TMDB {{ media.tmdbid }}</span>
            <span v-else>豆瓣 {{ media.douban_id }} · 暂未匹配到 TMDB</span>
          </div>
        </div>
        <div class="hero-controls">
          <div v-if="season" class="season">
            <q-select v-model="seasonNumber" outlined dense label="订阅季" emit-value map-options
              :options="media.seasons?.map(s => ({ value: s.number, label: '第 ' + s.number + ' 季' + (s.rssid ? ' · 已订阅' : '') }))" />
            <span>{{ season.episodes ? '第 1–' + season.episodes + ' 集' : '集数待定' }}</span>
          </div>
          <div class="hero-actions">
            <q-btn color="primary" unelevated :icon="subscription ? 'edit' : 'bookmark_add'" :label="subscription ? '编辑订阅' : '添加订阅'" @click="rssDialogVisible = true" />
            <q-btn outline color="primary" icon="search" label="搜索资源" :to="{ path: '/search', query: { q: media.title, tmdbid: media.tmdbid ? String(media.tmdbid) : undefined, media_type: mediaType } }" />
          </div>
        </div>
      </section>

      <div class="info-grid q-mt-lg">
        <q-card flat bordered class="info-card"><q-card-section><h2 class="section-title">简介</h2><p class="overview">{{ media.overview || '暂无简介' }}</p><div v-if="media.crews?.length" class="crew-list"><div v-for="(crew, index) in media.crews" :key="index" class="crew-item"><strong>{{ Object.keys(crew)[0] }}</strong><span>{{ Object.values(crew)[0] }}</span></div></div></q-card-section></q-card>
        <q-card v-if="media.fact?.length" flat bordered class="info-card"><q-card-section><h2 class="section-title">发布信息</h2><div class="fact-list"><div v-for="(fact, index) in media.fact" :key="index" class="fact-row"><span>{{ Object.keys(fact)[0] }}</span><strong>{{ Object.values(fact)[0] }}</strong></div></div></q-card-section></q-card>
      </div>

      <section v-if="media.tmdbid" class="content-section"><div class="section-heading"><h2 class="section-title">演员阵容</h2><span v-if="persons.length" class="section-count">{{ persons.length }} 人</span></div><div v-if="loadingPerson" class="section-state"><q-spinner-dots color="primary" size="28px" /><span>加载中…</span></div><div v-else-if="personError" class="section-state"><q-icon name="error_outline" color="negative" size="28px" /><span>{{ personError }}</span><q-btn flat label="重试" @click="loadRelated('people')" /></div><div v-else-if="!persons.length" class="section-state"><q-icon name="group" color="grey-5" size="32px" /><span>暂无演员信息</span></div><div v-else class="person-grid"><PersonCard v-for="person in persons" :key="person.credit_id || person.id" :person-id="person.id" :image="person.image" :name="person.name" :role="person.role" /></div></section>
      <section v-if="media.tmdbid" class="content-section"><div class="section-heading"><h2 class="section-title">推荐影片</h2><span v-if="recommendations.length" class="section-count">{{ recommendations.length }} 部</span></div><div v-if="loadingRec" class="section-state"><q-spinner-dots color="primary" size="28px" /><span>加载中…</span></div><div v-else-if="recError" class="section-state"><q-icon name="error_outline" color="negative" size="28px" /><span>{{ recError }}</span><q-btn flat label="重试" @click="loadRelated('recommendations')" /></div><div v-else-if="!recommendations.length" class="section-state"><q-icon name="movie_filter" color="grey-5" size="32px" /><span>暂无推荐</span></div><div v-else class="media-grid"><MediaCard v-for="(item, index) in recommendations" :key="`${item.id}-${index}`" :tmdb-id="item.id" :title="item.title" :image="proxyDoubanImage(item.image)" :fav="item.fav" :vote="item.vote" :year="item.year" :overview="item.overview" :date="item.date" :media-type="item.type" :res-type="item.media_type" show-sub="1" @fav-change="item.fav = $event" /></div></section>
    </template>

    <AddRssMediaDialog v-model="rssDialogVisible" :type="mediaType" :rssid="subscription || undefined"
      :lock-season="!!season" :initial-season="season ? String(season.number).padStart(2, '0') : undefined"
      :initial-name="media?.title" :initial-year="media?.year" :initial-keyword="media?.title"
      @success="onRssSuccess" @error="modal.error($event)" />
    <ScrollToTop />
  </div>
</template>

<style scoped>
.detail-page { max-width: 1600px; margin: 0 auto; }
.detail-alert { color: var(--text-primary); background: color-mix(in srgb, var(--q-negative) 10%, var(--surface)); }
.loading-state, .section-state { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; min-height: 240px; color: var(--text-secondary); font-size: 13px; }
.hero { display: grid; grid-template-columns: clamp(9rem, 16vw, 13rem) minmax(0, 1fr); gap: 16px 28px; color: var(--text-primary); }
.hero-poster { grid-row: span 2; align-self: center; aspect-ratio: 2 / 3; border-radius: 12px; background: var(--surface-muted); }
.poster-placeholder { display: grid; place-items: center; color: var(--text-secondary); }
.hero-info { align-self: end; overflow-wrap: anywhere; }
.hero-info h2 { margin: 0 0 12px; font-size: clamp(1.25rem, 3vw, 2rem); line-height: 1.3; font-weight: 600; }
.meta-row, .hero-actions, .season { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; }
.meta-row, .season { color: var(--text-secondary); font-size: .875rem; }
.meta-row strong { color: var(--text-primary); }
.season { margin-bottom: 16px; }
.season .q-select { width: 12rem; }
.hero-actions .q-btn { min-height: 44px; }
.info-grid:not(:has(> :nth-child(2))) { grid-template-columns: 1fr; }
.info-grid { display: grid; grid-template-columns: minmax(0, 2fr) minmax(280px, 1fr); gap: 16px; }
.info-card { background: var(--surface); border-color: var(--border-subtle); }
.section-title { margin: 0; padding-left: 10px; border-left: 3px solid var(--q-primary); color: var(--text-primary); font-size: 17px; font-weight: 650; }
.overview { margin: 16px 0 0; color: var(--text-primary); line-height: 1.75; white-space: pre-line; }
.crew-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 12px; margin-top: 20px; }
.crew-item { display: flex; flex-direction: column; gap: 3px; color: var(--text-secondary); font-size: 13px; }
.crew-item strong { color: var(--text-primary); }
.fact-list { margin-top: 16px; }
.fact-row { display: flex; justify-content: space-between; gap: 14px; padding: 9px 0; border-bottom: 1px solid var(--border-subtle); color: var(--text-secondary); font-size: 13px; }
.fact-row:last-child { border-bottom: 0; }
.fact-row strong { color: var(--text-primary); text-align: right; word-break: break-word; }
.content-section { margin-top: 28px; }
.section-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
.section-count { color: var(--text-secondary); font-size: 12px; }
.person-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 12px; }
.media-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 16px; }
@media (max-width: 1023px) { .info-grid { grid-template-columns: 1fr; } }
@media (max-width: 599px) {
  .hero { grid-template-columns: 28% minmax(0, 1fr); gap: 16px; }
  .hero-poster { grid-row: auto; align-self: start; }
  .hero-info { align-self: center; }
  .hero-controls { grid-column: 1 / -1; }
  .hero-actions .q-btn { flex: 1; padding-inline: 4px; }
  .hero-actions { gap: 8px; }
  .info-grid { gap: 10px; }
  .person-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .media-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
}
</style>
