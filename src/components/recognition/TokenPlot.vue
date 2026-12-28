<script setup lang="ts">
import { computed, ref } from 'vue'
import { money, count } from './tokenBilling'
const props = defineProps<{
  title: string
  names: string[]
  colors: string[]
  rows: { label: string; values: number[]; missing?: boolean }[]
  currency?: boolean
  line?: boolean
}>()
const selected = ref('')
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)
const maximum = computed(() => Math.max(0, ...props.rows.map((r) => sum(r.values))))
const top = computed(() => maximum.value || 1)
const axisLabel = computed(() => {
  const value = maximum.value
  if (!value) return ''
  return props.currency && value < 0.01 ? '¥' + value.toExponential(2) : format(value)
})
const path = computed(() =>
  props.rows
    .map(
      (r, i) =>
        (i ? 'L' : 'M') + ((i + 0.5) * 100) / props.rows.length + ' ' + (100 - (sum(r.values) * 100) / top.value),
    )
    .join(' '),
)
function format(n: number) {
  return props.currency ? money(n) : count(n)
}
function describe(i: number) {
  const row = props.rows[i]
  return (
    row.label +
    '　' +
    (row.missing ? '未计价' : props.names.map((name, j) => name + ' ' + format(row.values[j])).join('　'))
  )
}
</script>
<template>
  <section>
    <header>
      <b>{{ title }}</b
      ><span v-for="(name, i) in names" :key="name"><i :style="{ background: colors[i] }" />{{ name }}</span>
    </header>
    <div v-if="rows.length" class="chart" :class="{ currency }">
      <span v-if="axisLabel" class="axis">{{ axisLabel }}</span>
      <span class="zero">0</span>
      <svg v-if="line" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <path :d="path + ' V100 H' + 50 / rows.length + ' Z'" fill="#5076ed22" />
        <path :d="path" fill="none" stroke="#5076ed" stroke-width="2" vector-effect="non-scaling-stroke" />
      </svg>
      <button
        v-for="(r, i) in rows"
        :key="r.label"
        type="button"
        :aria-label="describe(i)"
        @focus="selected = describe(i)"
        @mouseenter="selected = describe(i)"
        @click="selected = describe(i)"
      >
        <em v-if="line" :style="{ bottom: (r.values[0] * 100) / top + '%' }" />
        <template v-else
          ><i v-for="(n, j) in r.values" :key="j" :style="{ height: (n * 100) / top + '%', background: colors[j] }"
        /></template>
        <span v-if="i % Math.ceil(rows.length / 5) === 0">{{
          r.label.length === 7 ? r.label.slice(2) : r.label.slice(-5)
        }}</span>
      </button>
    </div>
    <p v-else>暂无用量记录</p>
    <div class="readout" aria-live="polite">{{ selected }}</div>
  </section>
</template>
<style scoped>
section {
  padding: 18px 18px 12px;
  min-width: 0;
  border-radius: 15px;
  background: var(--surface);
  border: 1px solid var(--border-subtle);
  font-size: 12px;
  color: var(--text-secondary);
}
header {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
b {
  font-size: 16px;
  color: var(--text-primary);
  margin-right: auto;
}
header i {
  display: inline-block;
  width: 9px;
  height: 9px;
  border-radius: 3px;
  margin-right: 4px;
}
.chart {
  position: relative;
  display: flex;
  height: 155px;
  margin: 32px 10px 28px 44px;
  background: repeating-linear-gradient(to top, var(--border-subtle) 0 1px, transparent 1px 25%);
  border-top: 1px solid var(--border-subtle);
}
.chart.currency {
  margin-left: 62px;
}
.axis,
.zero {
  position: absolute;
  right: calc(100% + 5px);
  font-size: 11px;
  top: -10px;
  white-space: nowrap;
}
.zero {
  top: auto;
  bottom: -7px;
}
svg {
  position: absolute;
  width: 100%;
  height: 100%;
  overflow: visible;
}
button {
  flex: 1;
  display: flex;
  align-items: center;
  flex-direction: column-reverse;
  position: relative;
  min-width: 0;
  background: none;
  padding: 0;
  border: 0;
  cursor: pointer;
  color: inherit;
}
button:hover,
button:focus-visible {
  background: var(--primary-soft);
}
button i {
  width: 60%;
  max-width: 34px;
}
button span {
  position: absolute;
  top: 104%;
  font-size: 11px;
  white-space: nowrap;
}
em {
  background: #5076ed;
  border-radius: 50%;
  width: 6px;
  height: 6px;
  position: absolute;
  transform: translateY(50%);
}
.readout {
  min-height: 18px;
}
</style>
