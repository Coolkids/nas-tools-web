<script setup lang="ts">
import { computed } from 'vue'
import type { IndexerItem } from '@/api/rss'

const props = defineProps<{ sites: IndexerItem[]; fuzzy: boolean }>()
const selected = defineModel<string[]>({ required: true })
const names = computed(() => props.sites.map(site => site.name))
const all = computed(() => names.value.every(name => selected.value.includes(name)))

function toggle(name: string) {
  selected.value = selected.value.includes(name)
    ? selected.value.filter(site => site !== name)
    : [...selected.value, name]
}
</script>

<template>
  <q-banner v-if="fuzzy" dense rounded class="fuzzy-banner q-my-md">模糊匹配已启用，将跳过索引器选择。</q-banner>
  <section v-else class="picker" aria-label="索引器">
    <header>
      <strong>索引器</strong>
      <template v-if="names.length">
        <span>{{ selected.length }} / {{ names.length }}</span>
        <q-space />
        <q-btn flat dense color="primary" :label="all ? '全不选' : '全选'" @click="selected = all ? [] : [...names]" />
        <q-btn flat dense color="primary" label="反选" @click="selected = names.filter(name => !selected.includes(name))" />
      </template>
    </header>
    <div v-if="names.length" class="sites-box">
      <div class="site-list">
        <q-btn v-for="name in names" :key="name" flat no-caps class="site-button" :label="name"
          :class="{ 'is-selected': selected.includes(name) }" :aria-pressed="selected.includes(name)" @click="toggle(name)" />
      </div>
    </div>
    <span v-else>暂无可用索引器</span>
  </section>
</template>

<style scoped>
.picker { margin-block: 12px 16px; }
header { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
header span { color: var(--text-secondary); font-size: .8125rem; }
.sites-box { max-height: 180px; overflow-y: auto; padding: 12px; border: 1px solid var(--border-subtle); border-radius: 12px; background: var(--surface-raised); }
.site-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 8px; }
.site-button { width: 100%; min-height: 40px; padding: 6px 10px; border: 1px solid var(--border-subtle); border-radius: 8px; background: var(--surface); color: var(--text-primary); transition: border-color .2s ease, background-color .2s ease, color .2s ease; }
.site-button:hover, .site-button:focus-visible { border-color: var(--q-primary); }
.site-button.is-selected { border-color: var(--q-primary); background: var(--primary-soft); color: var(--q-primary); }
.site-button :deep(.q-btn__content) { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fuzzy-banner { border: 1px solid color-mix(in srgb, var(--q-primary), transparent 70%); background: var(--primary-soft); color: var(--text-primary); }
@media (max-width: 599px) {
  .sites-box { max-height: 240px; }
  .site-list { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .site-button, header .q-btn { min-height: 44px; }
}
</style>
