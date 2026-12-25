<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import DiscoveryCatalog from '@/components/DiscoveryCatalog.vue'
import type { TypeConfig } from '@/composables/useDiscovery'

const route = useRoute()
const config = computed<TypeConfig>(() => {
  const query = route.query
  return {
    type: String(query.type || 'TRENDING'),
    title: String(query.title || '推荐'),
    subtitle: query.subtitle as string || (query.type ? undefined : 'TMDB 本周趋势'),
    subtype: query.subtype as string,
    week: query.week as string,
    tmdbid: query.tmdbid as string,
    personid: query.personid as string,
    keyword: query.keyword as string,
    source: query.source as string
  }
})
</script>

<template><DiscoveryCatalog :type-config="config" /></template>
