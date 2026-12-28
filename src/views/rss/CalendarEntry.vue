<script setup lang="ts">
import { proxyDoubanImage } from '@/api/discovery'

defineProps<{
  item: {
    id: number | string
    type: string
    title: string
    name: string
    episode: string
    tone: number
    poster?: string
    year?: string
    vote_average?: string | number
  }
}>()
</script>

<template>
  <RouterLink class="rss-entry" :data-tone="item.tone" :title="item.title"
    :to="{ name: 'media_detail', query: { id: item.id, type: item.type } }">
    <q-img v-if="item.poster" class="rss-cover" :src="proxyDoubanImage(item.poster)" loading="lazy" :ratio="2/3">
      <template #error><q-icon name="movie" /></template>
    </q-img>
    <span v-else class="rss-cover"><q-icon name="movie" /></span>
    <span class="rss-entry-meta">
      <span class="rss-entry-title">{{ item.name }}</span>
      <span class="rss-episode">{{ item.episode || (item.type === 'MOV' ? '电影上映' : '剧集播出') }}</span>
      <span class="rss-entry-sub">{{ item.type === 'MOV' ? '电影' : '剧集' }} {{ item.year }}
        <span v-if="Number(item.vote_average) > 0">★ {{ item.vote_average }}</span>
      </span>
    </span>
    <q-icon class="rss-chevron" name="chevron_right" size="18px" />
  </RouterLink>
</template>
