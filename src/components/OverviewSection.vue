<script setup lang="ts">
defineProps<{
  title: string
  state: 'loading' | 'ready' | 'failed' | 'unconfigured'
  empty?: string
}>()
defineEmits<{ retry: [] }>()
</script>

<template>
  <section :aria-label="title" :aria-busy="state === 'loading'">
    <header v-if="state !== 'ready' || !$slots.metrics">
      <h2>{{ title }}</h2>
      <slot name="action" />
    </header>
    <q-skeleton v-if="state === 'loading'" type="rect" height="48px" />
    <div v-else-if="state === 'unconfigured'" class="notice">
      尚未配置媒体服务器
      <q-btn flat color="primary" to="/mediaserver" label="前往配置" />
    </div>
    <div v-else-if="state === 'failed'" class="notice" role="status">
      {{ title === '媒体库' ? '媒体服务器连接失败' : title + '加载失败' }}
      <q-btn flat color="primary" icon="refresh" label="重试" @click="$emit('retry')" />
    </div>
    <div v-else-if="empty" class="notice">{{ empty }}</div>
    <slot v-else name="metrics"><slot /></slot>
  </section>
</template>

<style scoped>
section { min-inline-size: 0; background: var(--surface); border: 1px solid var(--border-subtle); border-radius: 12px; padding: clamp(14px, 2vw, 22px); }
header, .notice { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
header { min-height: 32px; margin-bottom: 12px; }
h2 { margin: 0; font-size: 1.0625rem; line-height: 1.4; font-weight: 600; }
.notice { min-height: 48px; color: var(--text-secondary); }
</style>
