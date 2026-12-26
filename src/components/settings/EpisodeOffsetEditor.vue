<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { doAction } from '@/api'

interface Preview {
  expression: string
  processed_title: string
  changes: Array<{ before: string; after: string }>
}

const props = defineProps<{ replaceFirst: boolean }>()
const front = defineModel<string>('front', { required: true })
const back = defineModel<string>('back', { required: true })
const offset = defineModel<string>('offset', { required: true })
const replaced = defineModel<string>('replaced', { required: true })
const replacement = defineModel<string>('replacement', { required: true })
const title = ref('')
const result = ref<Preview | null>(null)
const message = ref('')
const pending = ref(false)

const examples = [
  { name: '凡人修仙传', suffix: '第125集.1080p', front: '第', back: '集', offset: '-100', output: '25' },
  { name: '三体', suffix: 'S01E12.1080p', front: 'S01E', back: '\\.', offset: 'EP+1', output: '13' },
  { name: '动画名', suffix: '[36].1080p', front: '\\[', back: '\\]', offset: '-12', output: '24' },
  { name: '动画名', suffix: 'EP15.WEB-DL', front: 'EP', back: '\\.WEB', offset: '2*EP-1', output: '29' }
]
function fill(example: (typeof examples)[number]) {
  front.value = example.front
  back.value = example.back
  offset.value = example.offset
  if (props.replaceFirst) {
    replaced.value = '原片名'
    replacement.value = example.name
  }
  title.value = (props.replaceFirst ? '原片名' : example.name) + '.' + example.suffix
}

const draft = computed(() => ({
  title: title.value,
  type: props.replaceFirst ? 3 : 4,
  new_front: front.value,
  new_back: back.value,
  new_offset: offset.value,
  new_replaced: props.replaceFirst ? replaced.value : '',
  new_replace: props.replaceFirst ? replacement.value : ''
}))

watch(draft, (data, _, onCleanup) => {
  result.value = null
  pending.value = false
  message.value = ''
  if (!data.title.trim()) return
  if (data.type === 3 && (!data.new_replaced || !data.new_replace)) {
    message.value = '请先填写被替换词和替换词'
    return
  }
  if (!data.new_front || !data.new_back || !data.new_offset.trim()) {
    message.value = '填写前后定位词和偏移集数后自动预览'
    return
  }

  // 等待输入停顿，避免旧请求覆盖最新草稿。
  let current = true
  const timer = window.setTimeout(async () => {
    pending.value = true
    try {
      const response = await doAction<{ code: number; data?: Preview; msg?: string }>('preview_episode_offset', data)
      if (!current) return
      if (response.code === 0 && response.data) result.value = response.data
      else message.value = response.msg || '预览失败，请检查输入'
    } catch {
      if (current) message.value = '预览请求失败，请检查网络后重试'
    } finally {
      if (current) pending.value = false
    }
  }, 400)
  onCleanup(() => {
    current = false
    window.clearTimeout(timer)
  })
})
</script>

<template>
  <section class="offset-editor" aria-label="集偏移设置">
    <div class="guide">
      <div class="sample" aria-label="示例，前定位词为第，集数为125，后定位词为集">
        凡人修仙传.<b>第</b><strong>125</strong><b>集</b>.1080p
      </div>
      <p>前定位词是「第」，后定位词是「集」，中间的 125 就是原集数。</p>
      <p v-if="replaceFirst">被替换词按正则匹配。替换成功后，再从新名称中定位集数。</p>
      <p>定位词不必紧贴集数，也不应包含集数本身。范围内的数字都可能参与偏移，请避开年份、季数和分辨率。</p>
    </div>
    <div class="pair">
      <q-input
        v-model="front"
        outlined
        dense
        label="前定位词 *"
        placeholder="例如 第"
        hint="集数左侧的文字或正则，标记起点"
      />
      <q-input
        v-model="back"
        outlined
        dense
        label="后定位词 *"
        placeholder="例如 集"
        hint="集数右侧的文字或正则，标记终点"
      />
    </div>
    <p class="note">
      定位词按正则表达式匹配。要匹配符号 . [ ]，请分别写成 <code>\.</code>、<code>\[</code>、<code>\]</code>。
    </p>
    <q-input
      v-model="offset"
      outlined
      dense
      label="偏移集数 *"
      placeholder="例如 -10 或 EP+1"
      hint="EP 代表原集数。-10 等同于 EP-10，结果须为非负整数。"
    />
    <div class="examples">
      <h3>填入示例</h3>
      <p class="note">将替换{{ replaceFirst ? '被替换词、替换词、' : '' }}定位词、偏移集数和测试名称。</p>
      <div class="buttons">
        <q-btn
          v-for="example in examples"
          :key="example.suffix"
          type="button"
          no-caps
          flat
          color="primary"
          :label="example.suffix + ' → ' + example.output"
          @click="fill(example)"
        />
      </div>
    </div>
    <div class="preview">
      <h3>实时预览</h3>
      <p class="note">仅试算当前草稿，不保存，也不应用其他规则。</p>
      <q-input
        v-model="title"
        type="textarea"
        autogrow
        dense
        outlined
        :maxlength="1024"
        label="测试资源名称"
        placeholder="输入文件名或选择上方示例"
      />
      <div role="status" aria-live="polite" :aria-busy="pending">
        <p v-if="pending">正在试算…</p>
        <p v-else-if="message">{{ message }}</p>
        <template v-else-if="result">
          <p>识别集数 · {{ result.expression }}</p>
          <div class="numbers">
            <span v-for="(change, i) in result.changes" :key="i"
              >{{ change.before }} → <b>{{ change.after }}</b></span
            >
          </div>
          <p v-if="result.changes.length > 1">匹配到多组数字，请核对定位范围。</p>
          <p>预览结果</p>
          <output>{{ result.processed_title }}</output>
        </template>
      </div>
    </div>
  </section>
</template>

<style scoped>
.offset-editor {
  display: grid;
  gap: 16px;
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
  container-type: inline-size;
}
.guide,
.preview {
  background: var(--surface-muted);
  border-radius: 8px;
  padding: 14px;
  overflow-wrap: anywhere;
}
.sample {
  font-size: 1rem;
}
.sample b,
.numbers b {
  color: var(--q-primary);
}
.sample strong {
  color: #af5000;
  background: #fff0da;
  padding: 2px 4px;
  margin: 0 3px;
}
p {
  margin: 6px 0 0;
  color: var(--text-secondary);
  line-height: 1.55;
}
.note {
  font-size: 0.8125rem;
  margin: 0;
}
.pair,
.buttons {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}
.buttons {
  gap: 4px;
  margin-top: 6px;
}
.buttons .q-btn {
  min-height: 44px;
  padding-inline: 6px;
  background: var(--surface-muted);
}
h3 {
  font-size: 1rem;
  font-weight: 600;
  line-height: 1.5;
  margin: 0 0 4px;
}
.preview .note {
  margin-bottom: 12px;
}
.numbers {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 16px;
  font-variant-numeric: tabular-nums;
}
output {
  white-space: pre-wrap;
  font-weight: 600;
}
@container (max-width:460px) {
  .pair,
  .buttons {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
