<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import DiscoveryCatalog from '@/components/DiscoveryCatalog.vue'

const route = useRoute()
const router = useRouter()
const config = computed(() => ({
  title: String(route.query.name || route.query.title || '人物作品'),
  subtitle: 'TMDB · 参演作品',
  type: route.query.type === 'TV' ? 'TV' : 'MOV',
  subtype: 'person',
  personid: String(route.query.id || route.query.tmdbid || '')
}))
function choose(type: string) {
  void router.replace({ query: { ...route.query, type } })
}
</script>

<template>
  <DiscoveryCatalog v-if="config.personid" :type-config="config" :show-tabs="false">
    <template #controls>
      <q-btn flat icon="arrow_back" label="返回" @click="router.back()" />
      <q-btn-toggle :model-value="config.type" unelevated toggle-color="primary" :options="[{ label: '参演电影', value: 'MOV' }, { label: '参演剧集', value: 'TV' }]" @update:model-value="choose" />
    </template>
  </DiscoveryCatalog>
  <q-banner v-else>未指定人物 ID</q-banner>
</template>
