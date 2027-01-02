<script setup lang="ts">
import { useId } from 'vue'

const useCron = defineModel<boolean>('useCron', { required: true })
const cron = defineModel<string>('cron', { required: true })
defineProps<{ disable?: boolean; error?: string }>()
const hintId = useId()
</script>

<template>
  <div>
    <q-option-group v-model="useCron" type="radio" inline aria-label="调度方式" :disable="disable"
      :options="[{ label: '时间间隔', value: false }, { label: 'Cron 表达式', value: true }]" />
    <template v-if="useCron">
      <div :id="hintId" class="text-caption q-mb-sm">例如 0 8 * * 1-5 表示周一至周五 08:00，星期日用 0 或 7。</div>
      <q-input v-model="cron" outlined label="Cron 表达式（分 时 日 月 星期）" name="cron" required
        :aria-describedby="hintId" autocomplete="off" spellcheck="false" autocapitalize="none"
        :disable="disable" :error="Boolean(error)" :error-message="error" hide-bottom-space />
    </template>
  </div>
</template>
