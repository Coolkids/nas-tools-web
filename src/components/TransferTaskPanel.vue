<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { transferStreamUrl, type TransferTask } from '@/api/transferTasks'

const router = useRouter()
const tasks = ref<TransferTask[]>([])
const expanded = ref(false)
const disconnected = ref(false)
const trigger = ref<HTMLButtonElement>()
const hidden = ref(new Set<string>())
const visible = computed(() => tasks.value.filter(task => !hidden.value.has(task.task_id)))
const active = computed(() => visible.value.filter(task => ['queued', 'running'].includes(task.state)).length)
const failed = computed(() => visible.value.filter(task => ['failed', 'partial', 'interrupted'].includes(task.state)).length)
const labels = {
  queued: '已排队', running: '整理中', succeeded: '已完成', partial: '部分完成',
  failed: '失败', interrupted: '已中断'
}
let connection: EventSource | undefined

onMounted(() => {
  connection = new EventSource(transferStreamUrl, { withCredentials: true })
  connection.onopen = () => { disconnected.value = false }
  connection.onerror = () => { disconnected.value = true }
  connection.addEventListener('snapshot', (event: MessageEvent<string>) => {
    const snapshot = JSON.parse(event.data) as TransferTask[]
    const previous = new Map(tasks.value.map(task => [task.task_id, task.state]))
    tasks.value = snapshot
    snapshot.forEach(task => {
      if (task.state === 'succeeded' && previous.get(task.task_id) === 'running') {
        window.dispatchEvent(new CustomEvent('transfer-finished', { detail: task }))
      }
    })
  })
})
onUnmounted(() => connection?.close())

async function collapse() {
  expanded.value = false
  await nextTick()
  trigger.value?.focus()
}

async function returnToSource(task: TransferTask) {
  expanded.value = false
  await router.push({ path: '/mediafile', state: { transferDir: task.return_dir, transferSource: task.focus_path || task.source } })
  window.dispatchEvent(new CustomEvent('transfer-source', { detail: task }))
}
</script>

<template>
  <aside v-if="visible.length" class="transfer-panel" aria-label="整理任务" @keydown.esc.stop="collapse">
    <button ref="trigger" type="button" class="transfer-toggle" :aria-expanded="expanded"
      aria-controls="transfer-task-list" @click="expanded = !expanded">
      整理任务 · {{ active }} 进行中<span v-if="failed"> · {{ failed }} 待处理</span>
    </button>
    <section v-show="expanded" id="transfer-task-list" class="transfer-list" aria-label="任务列表">
      <p v-if="disconnected" role="status">连接中断，正在尝试恢复</p>
      <article v-for="task in visible" :key="task.task_id" class="transfer-row">
        <strong>{{ task.source }}</strong>
        <div>{{ labels[task.state] }}</div>
        <progress v-if="task.state === 'running'" max="100" :value="task.progress ?? undefined"
          :aria-label="`整理进度 ${task.source}`" />
        <p v-if="task.message">{{ task.message }}</p>
        <q-btn v-if="['failed', 'partial', 'interrupted'].includes(task.state)" flat no-caps
          label="返回目录" @click="returnToSource(task)" />
        <q-btn v-if="!['queued', 'running'].includes(task.state)" flat no-caps
          label="清除记录" @click="hidden.add(task.task_id)" />
      </article>
    </section>
  </aside>
</template>

<style scoped>
.transfer-panel {
  position: fixed;
  inset-inline-end: 1.5rem;
  inset-block-end: calc(1.5rem + var(--safe-bottom));
  z-index: 1000;
  inline-size: min(24rem, calc(100% - 3rem));
  background: var(--surface-raised);
  color: var(--text-primary);
  border: 1px solid var(--control-border);
  border-radius: 0.75rem;
}
.transfer-toggle {
  inline-size: 100%;
  min-block-size: 44px;
  color: inherit;
  background: transparent;
  border: 0;
  cursor: pointer;
  font: inherit;
}
.transfer-list {
  max-block-size: 60vh;
  max-block-size: 60dvh;
  overflow: auto;
  padding-inline: 1rem;
}
.transfer-row {
  padding-block: 0.75rem;
  border-block-start: 1px solid var(--border-subtle);
  overflow-wrap: anywhere;
}
.transfer-row progress { inline-size: 100%; accent-color: var(--q-primary); }
.transfer-row p { margin: 0; }
@media (max-width: 599px) {
  .transfer-panel {
    inset-inline: 0.75rem;
    inset-block-end: calc(56px + var(--safe-bottom) + 0.5rem);
    inline-size: auto;
  }
}
</style>
