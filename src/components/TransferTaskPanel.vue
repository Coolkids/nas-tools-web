<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import { Notify } from 'quasar'
import { useRouter } from 'vue-router'
import { transferStreamUrl, type TransferTask } from '@/api/transferTasks'

const router = useRouter()
const tasks = ref<TransferTask[]>([])
const expanded = ref(false)
const disconnected = ref(false)
const trigger = ref<HTMLButtonElement>()
const hidden = ref(new Set<string>())
const visible = computed(() => tasks.value.filter(task => tracked.value.has(task.task_id) && !hidden.value.has(task.task_id)))
const isActive = (task: TransferTask) => task.state === 'queued' || task.state === 'running'
const needsAttention = (task: TransferTask) => !isActive(task) && task.state !== 'succeeded'
const active = computed(() => visible.value.filter(isActive).length)
const completed = computed(() => visible.value.filter(task => task.state === 'succeeded'))

const failed = computed(() => visible.value.filter(needsAttention).length)
const filters = computed(() => [
  { id: 'all', label: '全部', count: visible.value.length },
  { id: 'active', label: '进行中', count: active.value },
  { id: 'done', label: '已完成', count: completed.value.length },
  { id: 'issues', label: '异常', count: failed.value }
] as const)
const filter = ref<'all' | 'active' | 'done' | 'issues'>('all')
const selectedFilter = computed(() => filters.value.find(item => item.id === filter.value))
const filteredTasks = computed(() => {
  switch (filter.value) {
    case 'active': return visible.value.filter(isActive)
    case 'done': return completed.value
    case 'issues': return visible.value.filter(needsAttention)
    default: return visible.value
  }
})

function taskName(task: TransferTask) {
  return task.source.split(/[\\/]/).filter(Boolean).pop() || task.source
}

function clearCompleted() {
  completed.value.forEach(task => hidden.value.add(task.task_id))
  if (visible.value.length) void nextTick(() => trigger.value?.focus())
}

const labels = {
  queued: '已排队', running: '整理中', succeeded: '已完成', partial: '部分完成',
  failed: '失败', interrupted: '已中断'
}
let connection: EventSource | undefined
const tracked = ref(new Set<string>())
const pending = ref(new Set<string>())
const busy = computed(() => pending.value.size > 0 || active.value > 0)

function track(taskId: string) {
  tracked.value.add(taskId)
  const task = tasks.value.find(item => item.task_id === taskId)
  if (!task) pending.value.add(taskId)
  else finishTask(task)
}

defineExpose({ track, busy })
const notified = new Set<string>()

function remind(task: TransferTask) {
  const attention = needsAttention(task)
  Notify.create({
    type: attention ? 'negative' : 'positive',
    message: `整理${labels[task.state]}：${taskName(task)}`,
    caption: attention ? task.message ?? undefined : undefined,
    html: false,
    position: window.matchMedia('(max-width: 599px)').matches ? 'bottom' : 'top-right',
    timeout: attention ? 10000 : 3600,
    classes: 'app-feedback-notify',
    group: false,
    actions: attention ? [{ label: '返回目录', color: 'white', handler: () => void returnToSource(task) }] : []
  })
}

function finishTask(task: TransferTask) {
  if (isActive(task) || notified.has(task.task_id)) return
  notified.add(task.task_id)
  remind(task)
  if (task.state === 'succeeded' || task.state === 'partial') {
    window.dispatchEvent(new CustomEvent('transfer-finished', { detail: task }))
  }
}

onMounted(() => {
  connection = new EventSource(transferStreamUrl, { withCredentials: true })
  connection.onopen = () => { disconnected.value = false }
  connection.onerror = () => { disconnected.value = true }
  connection.addEventListener('snapshot', (event: MessageEvent<string>) => {
    const snapshot = JSON.parse(event.data) as TransferTask[]
    tasks.value = snapshot
    snapshot.forEach(task => {
      pending.value.delete(task.task_id)
      if (isActive(task)) tracked.value.add(task.task_id)
      if (tracked.value.has(task.task_id)) finishTask(task)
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
  if (router.currentRoute.value.name === 'mediafile') {
    window.dispatchEvent(new CustomEvent('transfer-source', { detail: task }))
    return
  }
  await router.push({
    name: 'mediafile',
    state: { transferDir: task.return_dir, transferSource: task.focus_path || task.source }
  })
}
</script>

<template>
  <aside v-if="visible.length" class="transfer-panel" aria-label="整理任务" @keydown.esc.stop="collapse">
    <button ref="trigger" type="button" class="transfer-toggle" :aria-expanded="expanded"
      aria-controls="transfer-task-list" @click="expanded = !expanded">
      <span class="transfer-heading">
        <q-icon name="swap_horiz" class="transfer-heading-icon" aria-hidden="true" />
        <span>整理任务</span>
        <span v-if="active || failed" class="transfer-summary">
          <span v-if="active">{{ active }} 进行中</span>
          <span v-if="failed">{{ failed }} 异常</span>
        </span>
      </span>
      <q-icon :name="expanded ? 'expand_more' : 'expand_less'" size="22px" aria-hidden="true" />
    </button>

    <div v-show="expanded" id="transfer-task-list" class="transfer-body">
      <div class="transfer-filters" role="group" aria-label="按状态筛选">
        <button v-for="item in filters" :key="item.id" type="button" class="transfer-filter"
          :aria-pressed="filter === item.id" @click="filter = item.id">
          <span>{{ item.label }}</span>
          <span class="transfer-count">{{ item.count }}</span>
        </button>
      </div>
      <section class="transfer-content" aria-labelledby="transfer-list-title">
        <header class="transfer-list-header">
          <h2 id="transfer-list-title">{{ selectedFilter?.label }}任务</h2>
          <q-btn v-if="completed.length" flat no-caps class="transfer-action"
            label="移除全部已完成" @click="clearCompleted" />
        </header>
        <p v-if="disconnected" class="transfer-notice" role="status">连接中断，正在尝试恢复</p>
        <div class="transfer-scroll">
          <p v-if="!filteredTasks.length" class="transfer-empty">此分类暂无任务</p>
          <ul v-else class="transfer-list">
            <li v-for="task in filteredTasks" :key="task.task_id" class="transfer-row">
              <q-icon :name="needsAttention(task) ? 'error_outline' : task.state === 'succeeded' ? 'check_circle_outline' : 'description'"
                class="transfer-row-icon" :class="{ 'is-error': needsAttention(task) }" size="20px" aria-hidden="true" />
              <div class="transfer-row-body">
                <button v-if="needsAttention(task)" type="button" class="transfer-source"
                  :aria-label="`返回目录：${task.source}`" @click="returnToSource(task)">
                  {{ taskName(task) }}
                </button>
                <strong v-else class="transfer-name">{{ taskName(task) }}</strong>
                <div class="transfer-meta">
                  <span :class="{ 'is-error': needsAttention(task) }">{{ labels[task.state] }}</span>
                  <span v-if="task.state === 'running' && task.progress !== null">{{ Math.round(task.progress) }}%</span>
                </div>
                <p v-if="task.source !== taskName(task)" class="transfer-path">{{ task.source }}</p>
                <progress v-if="task.state === 'running'" max="100" :value="task.progress ?? undefined"
                  :aria-label="`整理进度 ${task.source}`" />
                <p v-if="task.message && task.state !== 'succeeded'" class="transfer-message">{{ task.message }}</p>
              </div>
              <div v-if="!isActive(task)" class="transfer-row-actions">
                <q-btn v-if="needsAttention(task)" flat round icon="folder_open" class="transfer-action"
                  aria-label="返回目录" title="返回目录" @click="returnToSource(task)" />
                <q-btn flat round icon="close" class="transfer-action"
                  aria-label="移除记录" title="移除记录" @click="hidden.add(task.task_id)" />
              </div>
            </li>
          </ul>
        </div>
      </section>
    </div>
  </aside>
</template>

<style scoped>
.transfer-panel {
  position: fixed;
  inset-inline-end: 1.5rem;
  inset-block-end: calc(1.5rem + var(--safe-bottom));
  z-index: 1000;
  inline-size: min(41rem, calc(100% - 3rem));
  color: var(--text-primary);
  background: var(--surface-raised);
  border: 1px solid var(--border-subtle);
  border-radius: 1rem;
  box-shadow: 0 8px 28px rgb(18 32 55 / 18%);
  container-type: inline-size;
}
.transfer-panel:has(.transfer-toggle[aria-expanded="false"]) {
  inline-size: min(19rem, calc(100% - 3rem));
  max-inline-size: calc(100% - 3rem);
}
.transfer-toggle, .transfer-filter, .transfer-source {
  color: inherit;
  background: none;
  border: 0;
  font: inherit;
  cursor: pointer;
}
.transfer-toggle, .transfer-heading, .transfer-summary, .transfer-list-header {
  display: flex;
  align-items: center;
  gap: 0.65rem;
}
.transfer-toggle {
  inline-size: 100%;
  min-block-size: 52px;
  padding: 0.5rem 1rem;
  justify-content: space-between;
  text-align: start;
  font-weight: 650;
}
.transfer-heading { flex-wrap: wrap; }
.transfer-heading-icon { color: var(--q-primary); font-size: 1.25rem; }
.transfer-summary {
  flex-wrap: wrap;
  font-size: 0.8125rem;
  font-weight: 400;
  color: var(--text-secondary);
}
.transfer-body {
  display: grid;
  grid-template-columns: 8.25rem minmax(0, 1fr);
  border-block-start: 1px solid var(--border-subtle);
}
.transfer-filters {
  padding: 0.75rem 0.625rem;
  border-inline-end: 1px solid var(--border-subtle);
}
.transfer-filter {
  display: flex;
  inline-size: 100%;
  min-block-size: 44px;
  align-items: center;
  justify-content: space-between;
  gap: 0.35rem;
  padding: 0.4rem 0.65rem;
  border-radius: 0.55rem;
  text-align: start;
}
.transfer-filter:hover { background: var(--surface-muted); }
.transfer-filter[aria-pressed="true"] { background: var(--primary-soft); color: var(--q-primary); font-weight: 650; }
.transfer-count { font-variant-numeric: tabular-nums; font-size: 0.8125rem; }
.transfer-list-header {
  justify-content: space-between;
  flex-wrap: wrap;
  min-block-size: 48px;
  padding-inline: 1rem;
  border-block-end: 1px solid var(--border-subtle);
}
.transfer-list-header h2 { margin: 0; font-size: 0.9375rem; line-height: 1.4; font-weight: 650; }
.transfer-scroll { max-block-size: min(17rem, 45vh); max-block-size: min(17rem, 45dvh); overflow: auto; }
.transfer-list { padding: 0; margin: 0; list-style: none; }
.transfer-row {
  display: grid;
  grid-template-columns: 2rem minmax(0, 1fr) auto;
  align-items: start;
  gap: 0.625rem;
  padding: 0.75rem 1rem;
  border-block-end: 1px solid var(--border-subtle);
  overflow-wrap: anywhere;
}
.transfer-row:last-child { border-block-end: 0; }
.transfer-row-icon {
  display: grid;
  place-items: center;
  inline-size: 2rem;
  block-size: 2rem;
  border-radius: 0.55rem;
  background: var(--surface-muted);
  color: var(--q-primary);
}
.transfer-row-actions { display: flex; align-items: center; }
.transfer-name, .transfer-source { font-size: 0.9375rem; font-weight: 650; }
.transfer-source {
  min-block-size: 44px;
  max-inline-size: 100%;
  padding: 0;
  text-align: start;
  text-decoration: underline;
  color: var(--q-primary);
}
.transfer-meta, .transfer-path, .transfer-message { color: var(--text-secondary); font-size: 0.8125rem; }
.transfer-meta { display: flex; gap: 0.65rem; flex-wrap: wrap; }
.transfer-path, .transfer-message { margin: 0.25rem 0 0; }
.is-error { color: #b52336; }
:global(.body--dark) .is-error { color: #ff9fa8; }
.transfer-action { color: var(--q-primary); min-block-size: 44px; }
.transfer-row-actions .transfer-action { min-inline-size: 44px; }
.transfer-row progress { margin-block-start: 0.375rem; inline-size: 100%; accent-color: var(--q-primary); }
.transfer-empty, .transfer-notice { margin: 0; padding: 0.75rem 1rem; color: var(--text-secondary); font-size: 0.875rem; }
@container (max-width: 32rem) {
  .transfer-body { grid-template-columns: minmax(0, 1fr); }
  .transfer-filters {
    display: flex;
    flex-wrap: wrap;
    gap: 0.375rem;
    border-inline-end: 0;
    border-block-end: 1px solid var(--border-subtle);
    padding: 0.5rem 0.75rem;
  }
  .transfer-filter { inline-size: auto; }
  .transfer-row { grid-template-columns: 2rem minmax(0, 1fr); }
  .transfer-row-actions { grid-column: 2; justify-content: flex-end; }
}
@media (max-width: 599px) {
  .transfer-panel, .transfer-panel:has(.transfer-toggle[aria-expanded="false"]) {
    inset-inline: 0.75rem;
    inset-block-end: calc(56px + var(--safe-bottom) + 0.5rem);
    max-inline-size: none;
    inline-size: auto;
  }
}
</style>
