<script setup lang="ts">
import { computed, ref } from 'vue'
import { clock, metric, type MetricPoint } from '@/api/storageMetrics'

const props = defineProps<{
  title: string
  emptyLabel?: string
  points: MetricPoint[]
  lines: { key: string; label: string }[]
  unit: string
  span: number
  end: number
}>()
const colors = ['var(--q-primary)', '#10a58e']
const cursor = ref<number>()
const index = computed(() => {
  if (cursor.value == null) return props.points.length - 1
  let nearest = 0
  props.points.forEach((p, i) => {
    if (Math.abs(p.at - cursor.value!) < Math.abs(props.points[nearest].at - cursor.value!)) nearest = i
  })
  return nearest
})
const selected = computed(() => props.points[index.value])
const maximum = computed(() => Math.max(0, ...props.points.flatMap(p => props.lines.map(line => p[line.key] ?? 0))))
const ceiling = computed(() => maximum.value * 1.12 || 1)
function x(at: number) {
  return Math.min(100, Math.max(0, 100 * (1 - (props.end - at) / props.span)))
}
function y(value: number) {
  return 96 - 92 * value / ceiling.value
}
const paths = computed(() => props.lines.map(({ key }) => {
  let d = ''
  const dots: { x: number; y: number }[] = []
  props.points.forEach((point, i) => {
    const value = point[key]
    if (value == null) return
    const before = props.points[i - 1]
    const after = props.points[i + 1]
    const start = before?.[key] == null || before.segment !== point.segment
    const end = after?.[key] == null || after.segment !== point.segment
    d += (start ? 'M' : 'L') + x(point.at) + ' ' + y(value)
    if (start && end) dots.push({ x: x(point.at), y: y(value) })
  })
  return { d, dots }
}))
function pointAt(event: PointerEvent) {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  cursor.value = props.end - props.span * (1 - (event.clientX - rect.left) / rect.width)
}
function leave(event: PointerEvent) {
  if (event.pointerType === 'mouse') cursor.value = undefined
}
function step(offset: number) {
  cursor.value = props.points[Math.max(0, Math.min(index.value + offset, props.points.length - 1))]?.at
}
</script>

<template>
  <article class="trend">
    <h3>{{ title }}</h3>
    <div class="readout" aria-live="polite">
      <span v-for="(line, i) in lines" :key="line.key">
        <i :style="{ background: colors[i] }" />{{ line.label }} <b>{{ metric(selected?.[line.key], unit) }}</b>
      </span>
      <time>{{ clock(selected?.at) }}</time>
    </div>
    <div class="plot" tabindex="0" role="group" :aria-label="title + '，使用左右方向键查看采样值'"
      @pointermove="pointAt" @pointerdown="pointAt" @pointerleave="leave"
      @keydown.left.prevent="step(-1)" @keydown.right.prevent="step(1)" @blur="cursor = undefined">
      <template v-for="n in [0, 0.5, 1]" :key="n">
        <div class="grid" :style="{ top: y(ceiling * n) + '%' }"><span>{{ metric(ceiling * n, unit) }}</span></div>
      </template>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <path v-for="(line, i) in paths" :key="i" :d="line.d" :stroke="colors[i]" fill="none"
          stroke-width="2.3" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
      <template v-for="(line, i) in paths" :key="i">
        <i v-for="dot in line.dots" :key="dot.x" class="dot" :style="{ background: colors[i], left: dot.x + '%', top: dot.y + '%' }" />
        <i v-if="selected && selected[lines[i].key] != null" class="dot active"
          :style="{ background: colors[i], left: x(selected.at) + '%', top: y(selected[lines[i].key]!) + '%' }" />
      </template>
      <div v-if="selected && cursor != null" class="cursor" :style="{ left: x(selected.at) + '%' }" />
      <div v-if="!paths.some(line => line.d)" class="blank">{{ emptyLabel || '暂无有效样本' }}</div>
    </div>
    <div class="axis"><span v-for="n in [1, .5, 0]" :key="n">{{ clock(end - span * n).slice(0, 5) }}</span></div>
  </article>
</template>

<style scoped>
.trend { min-width: 0; font-variant-numeric: tabular-nums; }
h3 { margin: 0; font-size: 16px; font-weight: 600; line-height: 1.5; }
.readout, .axis { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 16px; color: var(--text-secondary); font-size: 12px; }
.readout { margin: 12px 0 20px; }
.readout i, .dot { display: inline-block; border-radius: 50%; width: 8px; height: 8px; margin-right: 6px; }
time { margin-left: auto; }
.plot { position: relative; height: 174px; touch-action: pan-y; cursor: crosshair; }
.plot:focus-visible { outline: 2px solid var(--q-primary); outline-offset: 6px; }
.plot, .axis { margin: 0 6px 0 82px; }
.axis { justify-content: space-between; gap: 0; margin-top: 8px; }
svg, .blank { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
.grid { position: absolute; width: 100%; border-top: 1px dashed var(--border-subtle); }
.grid span { position: absolute; right: calc(100% + 8px); white-space: nowrap; transform: translateY(-50%); font-size: 11px; color: var(--text-secondary); }
.dot { position: absolute; transform: translate(-50%, -50%); width: 5px; height: 5px; }
.active { width: 9px; height: 9px; outline: 2px solid var(--surface); }
.cursor { position: absolute; inset-block: 0; border-left: 1px dashed var(--text-secondary); }
.blank { display: grid; place-items: center; color: var(--text-secondary); background: var(--surface); }
</style>
