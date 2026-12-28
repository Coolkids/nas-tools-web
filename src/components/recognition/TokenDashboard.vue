<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { getRecognitionStatistics, type RecognitionStatistics, type LLMUsage } from '@/api/recognition'
import { count, money, day, dateFilters, estimate, items, labels, periods } from './tokenBilling'
import TokenPlot from './TokenPlot.vue'

const props = defineProps<{ prices: Record<string, string | null>; errors: Record<string, string> }>()
const editing = defineModel<boolean>('editing')
const emit = defineEmits<{ price: [key: string, value: string | null] }>()
const example = ['500000', '300000', '200000']
const trial = ref([...example])
const fees = computed(() => periods.map((p) => estimate(props.prices, p, trial.value)))
function show(v: bigint | null) {
  return v == null ? '—' : money(Number(v) / 1e7)
}
const diff = computed(() => {
  const [a, b] = fees.value
  return a === null || b === null ? null : a - b
})
const query = useRoute().query
const initialDate = (value: unknown, fallback: string) =>
  typeof value === 'string' && (!value || /^\d{4}-\d{2}-\d{2}$/.test(value)) ? value : fallback
const from = ref(initialDate(query.from, day(-13))),
  to = ref(initialDate(query.to, day())),
  source = ref('')
function clearDates() { from.value = ""; to.value = "" }
const result = ref<RecognitionStatistics>(),
  error = ref(''),
  refresh = ref(0)
const usage = computed(() => result.value?.llm_usage)
const sources = [
  { label: '全部来源', value: '' },
  { label: '媒体识别', value: 'resolve' },
  { label: '仅解析', value: 'parse_only' },
  { label: '连接测试', value: 'probe' },
]
watch(
  [from, to, source, refresh],
  async (_, __, cleanup) => {
    const abort = new AbortController()
    cleanup(() => abort.abort())
    result.value = undefined
    const span = Date.parse(to.value) - Date.parse(from.value)
    if (span < 0 || [from.value, to.value].some((v) => v && !Number.isFinite(Date.parse(v)))) {
      error.value = '请选择有效日期范围'
      return
    }
    error.value = ''
    try {
      const response = await getRecognitionStatistics(
        { ...dateFilters(from.value, to.value), usage_source: source.value || undefined },
        abort.signal,
      )
      if (!abort.signal.aborted) result.value = response
    } catch (e) {
      if (!abort.signal.aborted) error.value = (e as Error).message
    }
  },
  { immediate: true },
)
const series = computed(() => {
  if (!result.value) return []
  if (!from.value || !to.value || Date.parse(to.value) - Date.parse(from.value) > 92 * 86400000)
    return result.value.usage_trend || []
  const map = new Map(result.value?.usage_trend?.map((row) => [row.label, row]))
  const hourly = from.value === to.value
  return Array.from(
    { length: hourly ? 24 : 1 + (Date.parse(to.value) - Date.parse(from.value)) / 86400000 },
    (_, i) => {
      const label = hourly
        ? from.value + ' ' + String(i).padStart(2, '0') + ':00'
        : new Date(Date.parse(from.value) + i * 86400000).toISOString().slice(0, 10)
      return (
        map.get(label) || {
          label,
          api_calls: 0,
          total_tokens: 0,
          prompt_tokens: 0,
          completion_tokens: 0,
          prompt_cache_hit_tokens: 0,
          prompt_cache_miss_tokens: 0,
          peak: '0.0000000',
          idle: '0.0000000',
          cost: '0.0000000',
        }
      )
    },
  )
})
function split(u: Partial<LLMUsage>) {
  const hit = u.prompt_cache_hit_tokens || 0,
    miss = u.prompt_cache_miss_tokens || 0
  return [hit, miss, u.completion_tokens || 0, Math.max(0, (u.prompt_tokens || 0) - hit - miss)]
}
const colors = ['#9ebfff', '#5076ed', '#22b49c', '#9ba7ba']
const names = ['命中输入', '未命中输入', '输出', '缓存未知']
const parts = computed(() => split(usage.value || {}))
const ring = computed(() => {
  let start = 0
  const total = parts.value.reduce((a, b) => a + b, 0)
  if (!total) return 'var(--border-subtle)'
  return (
    'conic-gradient(' +
    parts.value
      .map((n, i) => {
        const end = start + (n / total) * 100
        const seg = colors[i] + ' ' + start + '% ' + end + '%'
        start = end
        return seg
      })
      .join(',') +
    ')'
  )
})
function download() {
  const lines = series.value.map((r) =>
    [
      r.label,
      r.api_calls,
      r.prompt_tokens,
      r.completion_tokens,
      r.total_tokens,
      r.prompt_cache_hit_tokens,
      r.prompt_cache_miss_tokens,
      r.peak,
      r.idle,
      r.cost,
    ].join(','),
  )
  const a = document.createElement('a')
  a.href = URL.createObjectURL(
    new Blob(
      ['\uFEFF时间,请求次数,输入,输出,合计,缓存命中,缓存未命中,高峰费用,空闲费用,费用合计\n' + lines.join('\n')],
      { type: 'text/csv;charset=utf-8' },
    ),
  )
  a.download = 'Token-' + from.value + '-' + to.value + '.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
</script>
<template>
  <div class="dashboard">
    <template v-if="editing">
      <div class="tools">
        <q-btn flat round icon="arrow_back" aria-label="返回用量" @click="editing = false" />
        <h3>Token 价格设置</h3>
      </div>
      <div class="prices">
        <div class="stack">
          <section>
            <header>计费单价 <small>人民币元 / 百万 Token</small></header>
            <div class="matrix">
              <span>计费项</span><b class="peak">☀ 高峰价</b><b class="idle">☾ 空闲价</b>
              <template v-for="(kind, i) in items" :key="kind">
                <span>{{ labels[i] }}</span>
                <template v-for="(period, j) in periods" :key="period">
                  <q-input
                    outlined
                    dense
                    prefix="¥"
                    inputmode="decimal"
                    placeholder="未设"
                    :data-field="'recognition.pricing.' + period + '_' + kind"
                    :aria-label="labels[i] + (j ? '空闲价' : '高峰价')"
                    :model-value="prices[period + '_' + kind]"
                    hide-bottom-space
                    :error="!!errors['recognition.pricing.' + period + '_' + kind]"
                    :error-message="errors['recognition.pricing.' + period + '_' + kind]"
                    @update:model-value="emit('price', period + '_' + kind, $event ? String($event) : null)"
                  />
                </template>
              </template>
            </div>
            <small>留空表示未计价，免费请填 0。最多 7 位小数，保存后仅对新请求生效。</small>
          </section>
          <section>
            <header>峰谷时段 <small>北京时间 UTC+8</small></header>
            <div class="clock">
              <span v-for="h in [0, 9, 12, 14, 18, 24]" :key="h" :style="{ left: (h / 24) * 100 + '%' }">{{
                String(h).padStart(2, '0')
              }}</span>
            </div>
            <p><b class="peak">☀ 高峰　</b>周一至周五 09:00–12:00、14:00–18:00，中国法定节假日除外。</p>
            <p><b class="idle">☾ 空闲　</b>其余时段，包括周末及中国法定节假日全天。</p>
          </section>
        </div>
        <section>
          <header>费用试算 <q-btn flat dense color="primary" label="重置示例" @click="trial = [...example]" /></header>
          <q-input
            v-for="(label, i) in labels"
            :key="label"
            v-model="trial[i]"
            class="q-mt-md"
            outlined
            :label="label"
            inputmode="numeric"
            suffix="Token"
            maxlength="15"
          />
          <div aria-live="polite">
            <header v-for="(fee, i) in fees" :key="i" class="q-mt-lg">
              <span :class="periods[i]">{{ i ? '空闲费用' : '高峰费用' }}</span
              >{{ show(fee) }}
            </header>
            <header v-if="diff !== null" class="discount">
              空闲时段{{ diff < 0 ? '增加' : '节省' }} {{ show(diff < 0 ? -diff : diff) }}
            </header>
          </div>
          <small>按请求发起时间计价。推理 Token 包含在输出中，未报告缓存明细时按未命中估算。</small>
        </section>
      </div>
    </template>
    <template v-else>
      <div class="tools">
        <q-input dense outlined type="date" v-model="from" label="开始日期" /><q-input
          dense
          outlined
          type="date"
          v-model="to"
          label="结束日期"
        />
        <q-select dense outlined emit-value map-options v-model="source" :options="sources" />
        <q-btn
          flat
          dense
          label="全部时间"
          @click="clearDates"
        /><q-space /><q-btn flat icon="refresh" aria-label="刷新用量" @click="refresh++" />
        <q-btn outline icon="file_download" label="导出" :disable="!result" @click="download" />
        <q-btn unelevated color="primary" icon="tune" label="价格设置" @click="editing = true" />
      </div>
      <q-banner v-if="error" role="alert">{{ error }}</q-banner>
      <q-linear-progress v-else-if="!usage" indeterminate />
      <template v-else>
        <div class="metrics">
          <section>
            <header>预估费用 <q-icon name="account_balance_wallet" class="peak" /></header>
            <strong>{{ money(usage.cost) }}</strong
            ><small>高峰 {{ money(usage.peak) }}　空闲 {{ money(usage.idle) }}</small>
          </section>
          <section>
            <header>API 请求次数 <q-icon name="monitor_heart" color="primary" /></header>
            <strong>{{ count(usage.api_calls) }}</strong
            ><small
              >{{ series[0]?.label.length === 7 ? '有请求月份月均' : from === to ? '每小时平均' : '日均请求' }}
              {{ count(Math.round((usage.api_calls || 0) / Math.max(1, series.length))) }} 次</small
            >
          </section>
          <section>
            <header>Token 总量 <q-icon name="layers" color="teal" /></header>
            <strong>{{ count(usage.total_tokens) }}</strong
            ><small>输入 {{ count(usage.prompt_tokens) }}　输出 {{ count(usage.completion_tokens) }}</small>
          </section>
        </div>
        <p v-if="usage.unpriced || !usage.usage_complete || usage.cache_estimated" role="status">
          <span v-if="usage.unpriced">{{ usage.unpriced }} 次缺少单价、用量或日历信息，未计入费用。</span>
          <span v-if="!usage.usage_complete">仅合计已知用量。</span
          ><span v-if="usage.cache_estimated">部分输入缺少缓存明细，按未命中估算。</span>
        </p>
        <div class="prices">
          <TokenPlot
            title="费用趋势（元）"
            :names="['空闲', '高峰']"
            :colors="['#5076ed', '#f4af4b']"
            :rows="
              series.map((r) => ({ label: r.label, values: [Number(r.idle), Number(r.peak)], missing: r.cost == null }))
            "
            currency
          />
          <section>
            <header>Token 构成</header>
            <div class="mix">
              <div class="donut" :style="{ background: ring }">
                <div>
                  {{ usage.prompt_tokens && !parts[3] ? ((100 * parts[0]) / usage.prompt_tokens).toFixed(1) + '%' : '—'
                  }}<small>输入命中率</small>
                </div>
              </div>
              <div>
                <template v-for="(n, i) in parts" :key="i"
                  ><p v-if="i !== 3 || n">
                    <small><i :style="{ background: colors[i] }" />{{ names[i] }}</small
                    ><b>{{ count(n) }}</b>
                  </p></template
                >
              </div>
            </div>
          </section>
        </div>
        <div class="pair">
          <TokenPlot
            title="API 请求次数"
            :names="['请求次数']"
            :colors="['#5076ed']"
            :rows="series.map((r) => ({ label: r.label, values: [r.api_calls || 0] }))"
            line
          />
          <TokenPlot
            title="Token 用量"
            :names="names.slice(0, parts[3] ? 4 : 3)"
            :colors="colors"
            :rows="series.map((r) => ({ label: r.label, values: split(r) }))"
          />
        </div>
        <small
          >按北京时间统计，单日按小时展示，超过 93
          天按月展示。包含仅解析和连接测试。用量不受历史清理影响。旧记录未区分来源，仅在全部来源中显示。</small
        >
      </template>
    </template>
  </div>
</template>
<style scoped>
.dashboard,
.stack,
.prices,
.metrics,
.pair {
  display: grid;
  gap: 16px;
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
}
.dashboard {
  container-type: inline-size;
  font-size: 14px;
}
.tools,
header,
.mix {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.tools :deep(.q-field) {
  min-width: 130px;
}
header {
  justify-content: space-between;
  font-size: 16px;
  font-weight: 650;
}
h3,
p {
  margin: 0;
  font: inherit;
}
h3 {
  font-size: 20px;
  font-weight: 650;
}
section {
  padding: 20px;
  border: 1px solid var(--border-subtle);
  border-radius: 15px;
  background: var(--surface);
  min-width: 0;
}
.metrics header,
small {
  font-size: 13px;
  color: var(--text-secondary);
  font-weight: 400;
}
small,
strong {
  display: block;
}
strong {
  font-size: clamp(22px, 3cqi, 30px);
  margin: 6px 0;
  line-height: 1.3;
}
.metrics .q-icon {
  font-size: 21px;
}
.mix {
  justify-content: space-evenly;
  margin-top: 18px;
}
.mix p + p,
p + p {
  margin-top: 11px;
}
.donut {
  width: 47%;
  max-width: 152px;
  aspect-ratio: 1;
  border-radius: 50%;
  display: grid;
  place-items: center;
}
.donut div {
  width: 74%;
  aspect-ratio: 1;
  border-radius: 50%;
  display: grid;
  place-content: center;
  text-align: center;
  background: var(--surface);
  font-size: 19px;
  font-weight: 700;
}
i {
  display: inline-block;
  width: 9px;
  height: 9px;
  border-radius: 3px;
  margin-right: 6px;
}
.matrix {
  display: grid;
  grid-template-columns: 1.2fr 1fr 1fr;
  align-items: center;
  gap: 14px;
  margin: 20px 0;
}
.matrix > * {
  min-width: 0;
}
.peak {
  color: #bd770e;
}
.idle {
  color: var(--q-primary);
}
.clock {
  position: relative;
  background: linear-gradient(
    to right,
    #5076ed 37.5%,
    #f4af4b 37.5% 50%,
    #5076ed 50% 58.3333%,
    #f4af4b 58.3333% 75%,
    #5076ed 75%
  );
  height: 15px;
  margin: 24px 6px 40px;
  border-radius: 4px;
}
.clock span {
  position: absolute;
  top: 20px;
  transform: translateX(-50%);
  font-size: 12px;
}
.discount {
  background: var(--primary-soft);
  padding: 14px;
  border-radius: 10px;
  margin: 18px 0;
  color: var(--q-primary);
}
@container (min-width:730px) {
  .metrics {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .prices {
    grid-template-columns: minmax(0, 1.7fr) minmax(270px, 1fr);
  }
  .pair {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@container (max-width:729px) {
  section {
    padding: 14px;
  }
  .metrics {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }
  .metrics section:last-child {
    grid-column: 1/-1;
  }
  .matrix {
    gap: 9px 5px;
    font-size: 12px;
  }
  .tools :deep(.q-field) {
    flex: 1;
  }
  .tools {
    gap: 6px;
  }
  .tools .q-btn {
    padding: 6px 9px;
  }
  .metrics header,
  small {
    font-size: 12px;
  }
  .tools .q-space {
    display: none;
  }
}
</style>
