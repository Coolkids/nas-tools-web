<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useModalStore } from '@/stores/modal'
import AddRssMediaDialog from './AddRssMediaDialog.vue'

const props = defineProps<{
  tmdbId?: string | number
  title?: string
  image?: string
  fav?: string
  vote?: string | number
  year?: string
  overview?: string
  resource?: string
  date?: string
  mediaType?: string
  resType?: string
  showSub?: string
  site?: string
  weekday?: string
  compact?: boolean
  featured?: boolean
}>()

const emit = defineEmits<{
  (e: 'image-error'): void
  (e: 'fav-change', fav: string): void
}>()
const router = useRouter()
const modal = useModalStore()
const rssDialogVisible = ref(false)
const imageFailed = ref(false)

watch(() => props.image, () => { imageFailed.value = false })

const detail = computed(() => ({
  path: '/media_detail', query: { type: props.mediaType, id: String(props.tmdbId) }
}))
const metadata = computed(() => [props.year, props.weekday || props.resType].filter(Boolean).join(' · '))

function subscribe() {
  if (props.fav === '1' || props.mediaType === 'TV') {
    void router.push(detail.value)
  } else rssDialogVisible.value = true
}

function onRssSuccess() {
  modal.success('已添加订阅')
  emit('fav-change', '1')
  rssDialogVisible.value = false
}

function formatVote(value: string | number | undefined) {
  if (value === undefined || value === null) return ''
  const text = String(value).replace(/[\[\]]/g, '').trim()
  return !text || text === '0' || text === '0.0' ? '' : text
}

const voteText = computed(() => formatVote(props.vote))
</script>

<template>
  <article class="media-card" :class="{ compact, featured }">
    <div class="card-body">
      <component :is="tmdbId && mediaType ? 'router-link' : 'div'" :to="detail" class="cover" :title="title">
        <div class="poster">
          <q-img v-if="image && !imageFailed" :src="image" alt="" :position="featured ? '72% center' : 'center'" :loading="featured ? 'eager' : 'lazy'" fit="cover"
            @error="imageFailed = true; $emit('image-error')" />
          <q-icon v-else name="movie" size="36px" aria-hidden="true" />
          <span v-if="!featured && voteText" class="rating"><q-icon name="star" />{{ voteText }}</span>
          <span v-if="!featured && fav === '2'" class="status"><q-icon name="check" /> 已下载</span>
          <span v-if="!featured && !resource && overview" class="preview">{{ overview }}</span>
        </div>
        <div class="info">
          <div v-if="featured" class="eyebrow">今日精选</div>
          <strong>{{ title || '未命名媒体' }}</strong>
          <div class="meta">
            <span v-if="featured && voteText" class="rating"><q-icon name="star" />{{ voteText }}</span>
            {{ metadata }}
          </div>
          <p v-if="featured && overview">{{ overview }}</p>
        </div>
      </component>
      <template v-if="showSub === '1' && tmdbId && title && mediaType">
        <q-btn flat no-caps class="search" icon="search" :label="featured ? '搜索资源' : undefined" :aria-label="'搜索资源 ' + title"
          :to="{ path: '/search', query: { q: title, tmdbid: String(tmdbId), media_type: mediaType } }">
          <q-tooltip>搜索资源</q-tooltip>
        </q-btn>
        <q-btn flat class="bookmark" :class="{ subscribed: fav === '1' }" :icon="fav === '1' ? 'bookmark' : 'bookmark_border'"
          :label="fav === '1' ? '已订阅' : featured ? '订阅' : undefined"
          :aria-label="(fav === '1' ? '查看订阅 ' : '添加订阅 ') + title" @click="subscribe">
          <q-tooltip>{{ fav === '1' ? '查看订阅' : mediaType === 'TV' ? '选择订阅季' : '添加订阅' }}</q-tooltip>
        </q-btn>
      </template>
    </div>
    <div v-if="resource" class="resource">{{ resource }}</div>
    <footer v-if="date || site">
      <span v-if="site"><q-icon name="language" />{{ site }}</span>
      <span v-if="date" :title="date"><q-icon name="schedule" />{{ date }}</span>
    </footer>
    <slot />
  </article>
  <AddRssMediaDialog v-model="rssDialogVisible" type="MOV" :initial-name="title" :initial-year="year" :initial-keyword="title" @success="onRssSuccess" @error="modal.error($event)" />
</template>

<style scoped>
.media-card {
  --radius: 14px;
  position: relative; min-width: 0; isolation: isolate; display: flex; flex-direction: column;
  color: var(--text-primary); background: var(--surface); border-radius: var(--radius);
  box-shadow: 0 0 0 1px rgb(100 115 145 / 12%), 0 4px 14px rgb(23 35 60 / 5%);
}
.card-body { display: flex; position: relative; flex: 1; min-width: 0; border-radius: inherit; }
.featured .card-body { display: contents; }
.cover { display: flex; flex-direction: column; flex: 1; min-width: 0; color: inherit; text-decoration: none; border-radius: inherit; }
.poster {
  position: relative; display: grid; place-items: center; aspect-ratio: 2 / 3; overflow: clip;
  border-radius: var(--radius) var(--radius) 0 0; background: var(--surface-muted); color: var(--text-secondary);
}
.poster .q-img { position: absolute; inset: 0; height: 100%; }
.poster::after { content: ''; position: absolute; inset: 0; background: linear-gradient(transparent 73%, #060b18bf); }
.rating { display: inline-flex; align-items: center; gap: 4px; font-weight: 700; color: white; font-size: 15px; }
.poster .rating { position: absolute; bottom: 9px; left: 10px; z-index: 1; }
.rating .q-icon { color: #ffca4b; font-size: 17px; }
.status { position: absolute; top: 10px; left: 8px; background: #0b342ee6; color: white; border-radius: 16px; padding: 4px 7px; font-size: 11px; }
.status .q-icon { color: #89ffd0; }
.preview { display: none; position: absolute; bottom: 0; width: 100%; background: #0c162ad9; color: white; font-size: 13px; padding: 12px; max-height: 55%; overflow: hidden; overflow-wrap: anywhere; z-index: 2; }
@media (hover: hover) { .media-card:not(.compact) .cover:hover .preview { display: block; } }
.media-card:not(.compact) .cover:focus-visible .preview { display: block; }
.info { padding: 11px 46px 11px 12px; margin-block: auto; }
strong { display: block; font-size: 15px; line-height: 1.4; overflow-wrap: anywhere; text-wrap: pretty; }
.meta, footer { display: flex; align-items: center; gap: 8px; color: var(--text-secondary); font-size: 13px; }
.meta { margin-top: 4px; }
.resource { padding: 0 12px 11px; color: var(--text-secondary); font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; user-select: text; }
.compact .resource { margin-inline-start: 85px; padding: 4px 14px 9px; }
.compact:has(.resource) footer { min-height: 48px; padding-block: 5px 12px; }
footer { padding: 10px; border-top: 1px solid var(--border-subtle); justify-content: space-between; flex-wrap: wrap; font-size: 12px; }
footer span { display: inline-flex; align-items: center; gap: 4px; overflow-wrap: anywhere; }
footer .q-icon { font-size: 14px; }
.media-card .q-btn { padding: 0; min-height: 44px; min-width: 44px; border-radius: 24px; font-size: 12px; }
.media-card :deep(.q-btn .q-icon) { font-size: 19px; }
.media-card :deep(.q-btn .on-left) { margin-right: 4px; }
.media-card:not(.featured) .q-btn { position: absolute; right: 4px; }
.search { bottom: 11px; color: var(--text-secondary); }

.bookmark { top: 2px; color: white; }
.media-card:not(.featured) .q-btn::before { inset: 6px; border-radius: 24px; background: var(--surface-muted); }
.media-card:not(.featured) .bookmark::before { background: #101a2b99; backdrop-filter: blur(10px); border: 1px solid #ffffff44; }
.media-card:not(.featured) .subscribed { padding-inline: 13px; font-size: 11px; }
.media-card:not(.featured) .subscribed::before { background: #365ade; inset-block: 8px; }
.compact { min-height: 128px; }
.compact .cover { padding-left: 85px; }
.compact .poster { position: absolute; inset: 0 auto 0 0; width: 85px; aspect-ratio: auto; border-radius: var(--radius) 0 0 var(--radius); }
.compact .info { margin: 0; padding: 15px 50px 6px 14px; }
.compact:has(.subscribed) .info { padding-right: 82px; }
.compact .bookmark { color: var(--text-secondary); top: 5px; }
.compact .bookmark.subscribed { color: var(--q-primary); }
.media-card.compact .bookmark::before { display: none; }
.compact footer { margin-left: 85px; padding: 6px 48px 17px 14px; justify-content: start; gap: 10px; border: 0; }
.compact .card-body { position: static; }
.media-card.compact .search { bottom: 5px; }
.featured {
  --radius: 20px; flex-direction: row; flex-wrap: wrap; align-content: center; gap: 18px 10px;
  color: white; background: #11192b; min-height: clamp(242px, 22cqi, 340px); padding: clamp(24px, 3cqi, 42px) 4%;
}
.featured .cover { touch-action: pan-y pinch-zoom; flex: 0 0 100%; min-width: 0; }
.featured .poster { position: absolute; inset: 0; z-index: -1; aspect-ratio: auto; border-radius: inherit; background: #11192b; }
.featured .poster::after { background: linear-gradient(90deg,#070b15e6,transparent 80%),linear-gradient(0deg,#06081070,transparent 60%); }
.featured .info { padding: 0; width: min(58%, 560px); }
.eyebrow { color: #ffdaa0; font-weight: 600; letter-spacing: 2px; font-size: 13px; }
.eyebrow::before { content: ''; display: inline-block; width: 20px; height: 2px; background: currentColor; vertical-align: middle; margin-right: 9px; }
.featured strong, .featured p { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }
.featured strong { font-size: clamp(32px, 3.6cqi, 54px); margin: 6px 0; line-height: 1.25; }
.featured .meta { color: white; gap: 14px; }
.featured p { margin: 10px 0 0; line-height: 1.6; font-size: 14px; }
.featured .q-btn { padding-inline: 17px; border-radius: 10px; font-size: 14px; font-weight: 600; inset: auto; }
.featured .search { background: white; color: #192030; }
.featured .bookmark { background: #ffffff24; border: 1px solid #ffffff50; backdrop-filter: blur(10px); }
@container catalog (width < 600px) {
  .featured { padding: 20px 16px; min-height: 198px; gap: 14px 8px; }
  .featured .info { width: 80%; }
  .featured strong { font-size: 27px; }
  .featured .q-btn { padding-inline: 10px; font-size: 13px; }
  .featured p { display: none; }
  .info { padding-left: 10px; }
  strong { font-size: 14px; }
  .meta { font-size: 12px; }
  .compact .info { padding-top: 17px; }
}
</style>
