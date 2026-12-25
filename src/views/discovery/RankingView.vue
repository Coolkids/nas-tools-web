<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import DiscoveryCatalog from '@/components/DiscoveryCatalog.vue'

const route = useRoute()
const router = useRouter()
const bangumi = computed(() => route.name === 'bangumi')
const charts = [
  { type: 'MOV', label: '正在热映', value: 'dbom' },
  { type: 'MOV', label: 'TMDB 即将上映', value: 'upcoming' },
  { type: 'TRENDING', label: 'TMDB 本周趋势', value: 'tmdb' },
  { type: 'MOV', label: '豆瓣最新电影', value: 'dbnm' },
  { type: 'MOV', label: '豆瓣热门电影', value: 'dbhm' },
  { type: 'MOV', label: '豆瓣电影 TOP 250', value: 'dbtop' },
  { type: 'TV', label: '豆瓣热门电视剧', value: 'dbht' },
  { type: 'TV', label: '华语口碑剧集榜', value: 'dbct' },
  { type: 'TV', label: '全球口碑剧集榜', value: 'dbgt' }
]
const weekdays = Array.from('一二三四五六日', (day, index) => ({
  type: 'TV', label: '星期' + day, value: String(index + 1)
}))
const options = computed(() => bangumi.value ? weekdays : charts)
const selected = computed(() => options.value.find(option => option.value === (bangumi.value ? route.query.week : route.query.chart))
  ?? (bangumi.value ? weekdays[(new Date().getDay() + 6) % 7] : charts[0]))
const config = computed(() => ({
  title: bangumi.value ? 'Bangumi 每日放送' : '榜单',
  type: selected.value.type,
  subtype: bangumi.value ? 'bangumi' : selected.value.value,
  week: bangumi.value ? selected.value.value : undefined
}))
function change(value: string) {
  void router.replace({ query: bangumi.value ? { week: value } : { chart: value } })
}
</script>

<template>
  <DiscoveryCatalog :type-config="config">
    <template #controls>
      <q-select outlined dense :label="bangumi ? '放送日' : '选择榜单'" :model-value="selected.value"
        :options="options" map-options emit-value @update:model-value="change" />
    </template>
  </DiscoveryCatalog>
</template>
