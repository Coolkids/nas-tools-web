<script setup lang="ts">
import { computed } from 'vue'
import { objectValue } from '@/utils/recognitionEvents'
import { count, money } from './tokenBilling'
const props = defineProps<{
  usage?: unknown
  compact?: boolean
  aggregate?: boolean
  manage?: boolean
  trend?: number[]
  dates?: { created_from: string; created_to: string }
}>()
const u = computed(() => objectValue(props.usage))
const share = computed(() => {
  const { prompt_tokens: input, total_tokens: total } = u.value
  if (typeof input !== "number" || typeof total !== "number" || !Number.isSafeInteger(input) || !Number.isSafeInteger(total) || total <= 0 || input < 0 || input > total) return null
  return 100 * input / total
})
const points = computed(() => {
  const data = props.trend || []
  const top = Math.max(1, ...data)
  return data.map((v, i) => (i * 100) / (data.length - 1) + ',' + (38 - (v / top) * 36)).join(' ')
})
</script>
<template>
  <span v-if="!Object.keys(u).length">Token：未记录</span>
  <span v-else-if="!aggregate && u.api_calls === 0" class="muted">未调用 API</span>
  <div v-else-if="compact" class="compact">
    <b>{{ u.total_tokens == null ? '用量未返回' : count(u.total_tokens) }}</b>
    <small v-if="u.prompt_tokens != null || u.completion_tokens != null"
      >输入 {{ count(u.prompt_tokens) }}　输出 {{ count(u.completion_tokens) }}</small
    >
    <small v-if="u.period">{{ u.period === 'peak' ? '高峰' : '空闲' }} · {{ money(u.cost) }}</small>
    <small v-if="u.usage_complete === false">用量不完整</small>
  </div>
  <div v-else aria-label="API Token 用量统计" class="usage" :class="{ aggregate }">
    <div class="key">
      <div>
        <small><q-icon name="layers" color="primary" size="18px" /> API Token {{ aggregate ? '总量' : '' }}</small>
        <strong>{{ u.total_tokens == null ? '用量未返回' : count(u.total_tokens) }}</strong>
      </div>
      <svg v-if="trend && trend.length > 1" viewBox="0 0 100 40" aria-hidden="true">
        <polygon :points="'0,40 ' + points + ' 100,40'" fill="#5076ed1a" />
        <polyline :points="points" stroke="#5076ed" fill="none" stroke-width="1.6" />
      </svg>
    </div>
    <div class="mix">
      <div v-if="share != null" class="bar"><div :style="{ width: share + '%' }" /></div>
      <div class="key">
        <span>输入 {{ count(u.prompt_tokens) }}</span
        ><span>输出 {{ count(u.completion_tokens) }}</span>
      </div>
    </div>
    <div>
      <small>API 请求</small><b>{{ count(u.api_calls) }} 次</b>
    </div>
    <div>
      <small>{{ u.period === 'peak' ? '高峰' : u.period === 'idle' ? '空闲' : '' }} 预估费用</small
      ><b>{{ money(u.cost) }}</b>
    </div>
    <q-btn
      v-if="aggregate && manage"
      flat
      dense
      color="primary"
      label="用量详情"
      icon-right="arrow_forward"
      :to="{
        path: '/basic',
        query: { tab: 'ai', section: 'usage', from: dates?.created_from || '', to: dates?.created_to || '' },
      }"
    />
    <small v-if="!aggregate" class="wide"
      >输入缓存命中 {{ count(u.prompt_cache_hit_tokens) }} · 未命中 {{ count(u.prompt_cache_miss_tokens) }} · 推理
      {{ count(u.reasoning_tokens) }}</small
    >
    <small v-if="u.usage_complete === false || u.unpriced || u.cache_estimated" class="wide">
      {{ u.usage_complete === false ? '仅展示已知用量。' : '' }}{{ u.unpriced ? count(u.unpriced) + ' 次未计价。' : ''
      }}{{ u.cache_estimated ? '未知缓存按未命中估算。' : '' }}
    </small>
  </div>
</template>
<style scoped>
.usage {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px 22px;
  font-size: 13px;
}
.aggregate {
  padding: 22px 24px;
  margin-bottom: 18px;
  border-radius: 15px;
  border: 1px solid var(--border-subtle);
  background: linear-gradient(115deg, var(--primary-soft), transparent 32%), var(--surface);
  gap: 16px 3vw;
}
.key {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
svg {
  width: 100px;
}
.mix {
  flex: 1;
  min-width: 190px;
}
.wide {
  width: 100%;
}
.bar {
  background: #22b49c;
  height: 7px;
  border-radius: 5px;
  overflow: hidden;
  margin-bottom: 10px;
}
.bar div {
  background: #5076ed;
  height: 100%;
  border-right: 2px solid var(--surface);
}
.mix span:before {
  content: '';
  display: inline-block;
  width: 8px;
  height: 8px;
  background: #5076ed;
  border-radius: 2px;
  margin-right: 6px;
}
.mix span + span:before {
  background: #22b49c;
}
small,
.muted {
  display: block;
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.7;
}
strong,
.usage b {
  font-weight: 650;
  font-size: 19px;
  display: block;
}
.aggregate strong {
  font-size: 28px;
}
.aggregate b {
  font-size: 22px;
}
.compact {
  font-size: 14px;
  line-height: 1.6;
}
@media (max-width: 850px) {
  .usage {
    padding: 14px;
    justify-content: space-between;
    gap: 12px;
  }
  .usage > .key,
  .mix {
    flex-basis: 100%;
  }
  .usage b {
    font-size: 15px;
  }
  .aggregate strong {
    font-size: 24px;
  }
}
</style>
