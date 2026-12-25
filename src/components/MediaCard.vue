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
  date?: string
  mediaType?: string
  resType?: string
  showSub?: string
  site?: string
  weekday?: string
}>()

const emit = defineEmits<{ (e: 'fav-change', fav: string): void }>()
const router = useRouter()
const modal = useModalStore()
const rssDialogVisible = ref(false)
const imageFailed = ref(false)

watch(() => props.image, () => { imageFailed.value = false })

const detail = computed(() => ({
  path: '/media_detail', query: { type: props.mediaType, id: String(props.tmdbId) }
}))
const metadata = computed(() => [props.year, props.site].filter(Boolean).join(' · '))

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
  <article class="media-card">
    <component :is="tmdbId && mediaType ? 'router-link' : 'div'" :to="detail" class="cover" :title="title">
      <div class="poster">
        <q-img v-if="image && !imageFailed" :src="image" alt="" loading="lazy" fit="cover" @error="imageFailed = true" />
        <q-icon v-else name="movie" size="36px" aria-hidden="true" />
        <span v-if="voteText" class="rating"><q-icon name="star" /> {{ voteText }}</span>
        <span v-if="fav === '2'" class="status">已下载</span>
        <span v-else-if="fav === '1'" class="status">已订阅</span>
        <span v-if="weekday || resType" class="kind">{{ weekday || resType }}</span>
        <span v-if="overview" class="preview">{{ overview }}</span>
      </div>
      <strong>{{ title || '未命名媒体' }}</strong>
    </component>
    <div class="caption">
      <span :title="metadata">{{ metadata }}</span>
      <template v-if="showSub === '1' && tmdbId && title && mediaType">
        <q-btn flat round icon="search" :aria-label="'搜索资源 ' + title"
          :to="{ path: '/search', query: { q: title, tmdbid: String(tmdbId), media_type: mediaType } }">
          <q-tooltip>搜索资源</q-tooltip>
        </q-btn>
        <q-btn flat round :icon="fav === '1' ? 'bookmark' : 'bookmark_border'" :color="fav === '1' ? 'primary' : undefined"
          :aria-label="(fav === '1' ? '查看订阅 ' : '添加订阅 ') + title" @click="subscribe">
          <q-tooltip>{{ fav === '1' ? '查看订阅' : mediaType === 'TV' ? '选择订阅季' : '添加订阅' }}</q-tooltip>
        </q-btn>
      </template>
    </div>
    <small v-if="date">{{ date }}</small>
  </article>
  <AddRssMediaDialog v-model="rssDialogVisible" type="MOV" :initial-name="title" :initial-year="year" :initial-keyword="title" @success="onRssSuccess" @error="modal.error($event)" />
</template>

<style scoped>
.media-card { min-width: 0; color: var(--text-primary); }
.cover { display: block; color: inherit; text-decoration: none; border-radius: 10px; }
.poster { position: relative; display: grid; place-items: center; aspect-ratio: 2 / 3; overflow: hidden; border-radius: 10px; background: var(--surface-muted); color: var(--text-secondary); }
.poster .q-img { position: absolute; inset: 0; height: 100%; }
.rating, .status, .kind { position: absolute; top: 8px; background: rgb(12 22 42 / 82%); color: white; border-radius: 6px; padding: 3px 6px; font-size: .75rem; }
.rating { right: 8px; }
.rating .q-icon { color: #ffd478; }
.status { left: 8px; }
.kind { inset: auto auto 8px 8px; }
.preview { display: none; position: absolute; inset: auto 0 0; background: rgb(12 22 42 / 86%); color: white; font-size: .8125rem; padding: 10px; max-height: 55%; overflow: hidden; }
@media (hover: hover) { .cover:hover .preview { display: block; } }
.cover:focus-visible .preview { display: block; }
strong { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; margin-top: 10px; font-size: .9375rem; line-height: 1.4; min-height: 2.8em; font-weight: 600; }
.caption { display: flex; align-items: center; margin-inline-end: -4px; }
.caption, small { font-size: .8125rem; color: var(--text-secondary); }
.caption span { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.caption .q-btn { min-width: 36px; min-height: 40px; }
@media (pointer: coarse) { .caption .q-btn { min-width: 44px; min-height: 44px; } }
</style>
