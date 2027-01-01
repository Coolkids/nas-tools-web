<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { type QTableColumn, useQuasar } from 'quasar'
import { useRoute, useRouter } from 'vue-router'
import PageHeader from '@/components/PageHeader.vue'
import StorageStatusCard from '@/components/StorageStatusCard.vue'
import {
  cancelDatabaseJob, checkDatabaseBackup, checkDatabaseBackupDownload, databaseBackupDownloadUrl,
  getDatabaseInfo, getDatabaseJob, retryDatabaseRestart,
  startDatabaseBackup, startDatabaseRestore,
  startDatabaseStatisticsRefresh,
  uploadDatabaseBackup,
  type DatabaseInfo, type DatabaseJob
} from '@/api/database'
import { useModalStore } from '@/stores/modal'

const props = defineProps<{ taskId?: string }>()
const modal = useModalStore()
const $q = useQuasar()
const route = useRoute()
const router = useRouter()
const info = ref<DatabaseInfo | null>(null)
const loading = ref(false)
const initialLoading = ref(true)
const error = ref('')
const task = ref<DatabaseJob | null>(null)
const pollingJobId = ref('')
const mounted = ref(true)
const now = ref(Date.now())
const statisticsStarting = ref(false)
const creatingBackup = ref(false)
const uploading = ref(false)
const uploadProgress = ref(0)
const backupFile = ref<File | null>(null)
const restoreCheck = ref<DatabaseJob | null>(null)
const restoreSourceSummary = ref<Record<string, unknown> | null>(null)
const search = ref('')
const fileDropActive = ref(false)
let elapsedTimer = 0

const terminalStatuses = new Set(['SUCCEEDED', 'FAILED', 'CANCELLED', 'INTERRUPTED', 'READY'])
const active = computed(() => info.value?.active)
const domains = computed(() => Object.entries(info.value?.logical_domains || {}).map(([name, tables]) => ({
  name,
  label: name === 'main' ? '业务数据' : name === 'media' ? '媒体索引' : name,
  rows: Object.entries(tables || {}).map(([table, count]) => ({ table, count }))
})))
const filteredDomains = computed(() => domains.value.map((domain) => ({
  ...domain,
  rows: domain.rows.filter((row) => !search.value || row.table.toLowerCase().includes(search.value.toLowerCase()))
})))
const totalRows = computed(() => {
  const counts = domains.value.flatMap((domain) => domain.rows.map((row) => row.count))
  if (!counts.length || counts.some((count) => typeof count !== 'number')) return null
  return counts.reduce<number>((sum, count) => sum + Number(count), 0)
})
const latestBackup = computed(() => info.value?.latest_backup || null)
const lastRestore = computed(() => info.value?.latest_restore)
const lastBackupResult = computed(() => latestBackup.value?.result || null)
const taskProgress = computed(() => {
  if (!task.value) return null
  const direct = Number((task.value as DatabaseJob & { progress?: number }).progress)
  if (Number.isFinite(direct) && direct >= 0 && direct <= 1) return direct
  const events = task.value.events || []
  const latest = events[events.length - 1]
  return typeof latest?.progress === 'number' ? latest.progress : null
})
const elapsed = computed(() => {
  const created = Number(task.value?.created_at || task.value?.updated_at || 0)
  return created ? Math.max(0, Math.floor(now.value / 1000 - created)) : 0
})
const taskMessage = computed(() => {
  const events = task.value?.events || []
  return events[events.length - 1]?.message || task.value?.message || task.value?.stage || ''
})
const conflictBusy = computed(() => Boolean(task.value && !terminalStatuses.has(task.value.status)))
const tableColumns: QTableColumn<{ table: string; count: number | null }>[] = [
  { name: 'table', label: '集合名称', field: 'table', align: 'left', sortable: true },
  { name: 'count', label: '记录数', field: 'count', align: 'right', sortable: true, format: (value) => value === null ? '暂不可用' : Number(value).toLocaleString() }
]

function bytes(value?: number | null) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return '暂不可用'
  if (!value) return '0 B'
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB']
  const index = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1)
  return `${(value / 1024 ** index).toFixed(index ? 2 : 0)} ${units[index]}`
}

function countLabel(value?: number | null) {
  return typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString() : '暂不可用'
}

function domainRowCount(rows: Array<{ count: number | null }>) {
  if (rows.some((row) => typeof row.count !== 'number')) return null
  return rows.reduce<number>((sum, row) => sum + Number(row.count), 0)
}

function formatDate(value?: unknown) {
  if (value === undefined || value === null || value === '') return '暂无'
  const timestamp = typeof value === 'number' ? value * 1000 : typeof value === 'string' ? Date.parse(value) : Number.NaN
  return Number.isFinite(timestamp) ? new Date(timestamp).toLocaleString() : String(value)
}

function formatServerVersion(value?: string | null) {
  if (!value) return ''
  const tuple = value.match(/^\(\s*(\d+(?:\s*,\s*\d+)*)\s*\)$/)
  return tuple ? `(${tuple[1].split(',').map((part) => part.trim()).join('.')})` : value
}

function elapsedLabel(seconds: number) {
  if (seconds < 60) return `${seconds} 秒`
  return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`
}

function canCancelTask(job: DatabaseJob) {
  const cancellable: Record<string, string[]> = {
    database_statistics: ['COUNTING'],
    database_backup: ['SNAPSHOTTING', 'EXPORTING'],
    database_backup_check: ['CHECKING_BACKUP', 'READY'],
  }
  return cancellable[job.kind]?.includes(job.status) || false
}

function humanError(cause: unknown, fallback: string) {
  if (cause && typeof cause === 'object' && 'response' in cause) {
    const data = (cause as { response?: { data?: { msg?: string } } }).response?.data
    if (data?.msg) return data.msg
  }
  return cause instanceof Error ? cause.message : fallback
}

async function refresh() {
  loading.value = true
  error.value = ''
  try {
    const result = await getDatabaseInfo()
    if (result.code !== 0 || !result.database) throw new Error(result.msg || '读取数据库状态失败')
    info.value = result.database
    const jobs = [result.database.current_job, ...Object.values(result.database.maintenance_jobs || {})].filter((job): job is DatabaseJob => job != null
        && !['SUCCEEDED', 'CANCELLED', 'READY'].includes(job.status)).sort((a, b) => Number(b.updated_at) - Number(a.updated_at))
    const current = jobs.find((job) => !terminalStatuses.has(job.status)) || jobs[0]
    if (current && (!task.value || task.value.job_id === current.job_id || (!terminalStatuses.has(current.status) && terminalStatuses.has(task.value.status)))) {
      setTask(current, route.query.tab === 'database')
      if (!terminalStatuses.has(current.status)) void watchJob(current.job_id)
    }
    if (task.value?.status === 'SUCCEEDED') clearTaskQuery(task.value.job_id)
  } catch (cause) {
    error.value = humanError(cause, '读取数据库状态失败')
  } finally {
    loading.value = false
    initialLoading.value = false
  }
}

async function refreshAndClearCompleted() {
  await refresh()
  if (task.value?.status === 'SUCCEEDED') {
    clearTaskQuery(task.value.job_id)
    task.value = null
  }
}

async function refreshExactStatistics() {
  if (statisticsStarting.value) return
  statisticsStarting.value = true
  try {
    const result = await startDatabaseStatisticsRefresh()
    if (result.code !== 0 || !result.job) throw new Error(result.msg || '无法启动精确统计')
    setTask(result.job)
    if (!terminalStatuses.has(result.job.status)) void watchJob(result.job.job_id)
  } catch (cause) {
    $q.notify({ type: 'negative', message: humanError(cause, '无法启动精确统计') })
  } finally {
    statisticsStarting.value = false
  }
}

function setTask(next: DatabaseJob, updateQuery = true) {
  task.value = next
  if (updateQuery && route.query.task !== next.job_id) {
    void router.replace({ query: { ...route.query, tab: 'database', task: next.job_id } })
  }
}

function clearTaskQuery(jobId: string) {
  if (route.query.task !== jobId) return
  const query = { ...route.query }
  delete query.task
  void router.replace({ query })
}

function wait(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

async function watchJob(jobId: string) {
  if (!jobId || pollingJobId.value === jobId) return
  pollingJobId.value = jobId
  let delay = 1600
  let disconnectedAt = 0
  try {
    while (mounted.value && pollingJobId.value === jobId) {
      try {
        const result = await getDatabaseJob(jobId)
        if (result.code !== 0 || !result.job) throw new Error(result.msg || '任务暂时不可读取')
        disconnectedAt = 0
        if (!mounted.value || pollingJobId.value !== jobId) break
        const current = result.job
        setTask(current, false)
        if (current.kind === 'database_backup_check') restoreCheck.value = current
        if (terminalStatuses.has(current.status) || current.status === 'READY' || current.status === 'RECOVERY_REQUIRED') {
          if (current.status === 'SUCCEEDED') clearTaskQuery(jobId)
          await refresh()
          break
        }
        delay = current.status === 'RESTART_PENDING' || current.status === 'VERIFYING_STARTUP'
          ? Math.min(15000, Math.round(delay * 1.35)) : 1600
      } catch {
        if (!disconnectedAt) disconnectedAt = Date.now()
        // 配置保存后的受控重启会短暂断开连接；采用退避轮询，并保留任务状态。
        delay = Math.min(15000, Math.round(delay * 1.5))
        if (Date.now() - disconnectedAt > 5 * 60 * 1000) {
          error.value = '任务状态暂时不可用。请重新登录后刷新数据库管理页。'
          break
        }
      }
      await wait(delay)
    }
  } finally {
    if (pollingJobId.value === jobId) pollingJobId.value = ''
  }
}

watch(() => [route.query.tab, route.query.task], ([tab, value]) => {
  if (tab !== 'database') return
  const id = String(value || '')
  if (id && id !== task.value?.job_id && id !== props.taskId) {
    void getDatabaseJob(id).then((result) => {
      if (result.code === 0 && result.job) {
        if (result.job.status === 'SUCCEEDED') {
          clearTaskQuery(id)
          return
        }
        setTask(result.job, false)
        if (!terminalStatuses.has(result.job.status) && result.job.status !== 'RECOVERY_REQUIRED') void watchJob(id)
      }
    }).catch(() => undefined)
  }
}, { immediate: true })

watch(() => props.taskId, (id) => {
  if (id && id !== task.value?.job_id) {
    void getDatabaseJob(id).then((result) => {
      if (result.code === 0 && result.job) {
        if (result.job.status === 'SUCCEEDED') {
          clearTaskQuery(id)
          return
        }
        setTask(result.job, false)
        if (!terminalStatuses.has(result.job.status) && result.job.status !== 'RECOVERY_REQUIRED') void watchJob(id)
      }
    }).catch(() => undefined)
  }
}, { immediate: true })

async function createBackup() {
  creatingBackup.value = true
  try {
    const result = await startDatabaseBackup()
    if (result.code !== 0 || !result.job_id || !result.job) throw new Error(result.msg || '无法启动完整备份')
    setTask(result.job)
    void watchJob(result.job_id)
  } catch (cause) {
    modal.error(humanError(cause, '无法启动完整备份'))
  } finally {
    creatingBackup.value = false
  }
}

function chooseFile(file: File | null) {
  if (uploading.value) return
  if (task.value?.kind === 'database_backup_check') {
    pollingJobId.value = ''
    if (task.value.status === 'READY' || !terminalStatuses.has(task.value.status)) {
      void cancelDatabaseJob(task.value.job_id)
    }
    task.value = null
    if (route.query.tab === 'database' && route.query.task) {
      const query = { ...route.query }
      delete query.task
      void router.replace({ query })
    }
  }
  backupFile.value = file
  restoreCheck.value = null
  error.value = ''
}

async function uploadAndCheck() {
  if (!backupFile.value) return
  uploading.value = true
  uploadProgress.value = 0
  error.value = ''
  try {
    const uploaded = await uploadDatabaseBackup(backupFile.value, (percent) => { uploadProgress.value = percent })
    if (uploaded.code !== 0 || !uploaded.upload_id) throw new Error(uploaded.msg || '备份上传失败')
    const checked = await checkDatabaseBackup(uploaded.upload_id)
    if (checked.code !== 0 || !checked.job_id || !checked.job) throw new Error(checked.msg || '无法检查备份文件')
    restoreCheck.value = checked.job
    setTask(checked.job)
    void watchJob(checked.job_id)
  } catch (cause) {
    error.value = humanError(cause, '备份上传或检查失败')
  } finally {
    uploading.value = false
  }
}

async function restore() {
  const checked = restoreCheck.value
  if (!checked || checked.status !== 'READY') return
  if (now.value >= Number(checked.updated_at) * 1000 + 600000) {
    modal.error('检查凭证已过期，请重新上传并检查备份。')
    return
  }
  const total = Number(checked.result?.total_rows || 0)
  if (!await modal.confirm(`当前活动数据库的内容将被备份文件替换（约 ${total.toLocaleString()} 条记录）。服务将重启，校验文件并备份当前数据后再切换。恢复后需重新登录。`, '确认替换当前数据库')) return
  try {
    restoreSourceSummary.value = checked.result || null
    const result = await startDatabaseRestore(checked.job_id)
    if (result.code !== 0 || !result.job_id || !result.job) throw new Error(result.msg || '无法启动数据库恢复')
    restoreCheck.value = null
    setTask(result.job)
    void watchJob(result.job_id)
  } catch (cause) {
    modal.error(humanError(cause, '无法启动数据库恢复'))
  }
}

async function cancelTask() {
  if (!task.value) return
  try {
    const result = await cancelDatabaseJob(task.value.job_id)
    if (result.code !== 0) modal.error(result.msg || '当前阶段不能取消')
    else void watchJob(task.value.job_id)
  } catch (cause) {
    modal.error(humanError(cause, '无法取消数据库任务'))
  }
}

async function retryRestart() {
  if (!task.value) return
  const result = await retryDatabaseRestart(task.value.job_id)
  if (result.code !== 0) modal.error(result.msg || '重启请求失败')
  else void watchJob(task.value.job_id)
}

async function downloadBackup(id?: string) {
  if (!id) return
  try {
    await checkDatabaseBackupDownload(id)
    const link = document.createElement('a')
    link.href = databaseBackupDownloadUrl(id)
    link.rel = 'noopener'
    document.body.appendChild(link)
    link.click()
    link.remove()
  } catch (cause) {
    modal.error(humanError(cause, '备份下载失败'))
  }
}

function downloadRestoreReport() {
  if (!lastRestore.value || lastRestore.value.kind !== 'database_restore') return
  const result = lastRestore.value.result || {}
  const report = {
    task_id: lastRestore.value.job_id,
    status: lastRestore.value.status,
    stage: lastRestore.value.stage,
    source_database_type: result.source_database_type || restoreSourceSummary.value?.source_database_type,
    schema_revision: result.schema_revision || restoreSourceSummary.value?.schema_revision,
    archive_sha256: result.archive_sha256 || restoreSourceSummary.value?.archive_sha256,
    restored_tables: result.tables || restoreSourceSummary.value?.tables,
    pre_restore_sha256: result.pre_restore_sha256,
    pre_restore_rows: result.pre_restore_rows,
    generated_at: new Date().toISOString()
  }
  const blobUrl = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = blobUrl
  link.download = `nastools-database-restore-${lastRestore.value.job_id.slice(0, 12)}.json`
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 0)
}

function onFileDrop(event: DragEvent) {
  fileDropActive.value = false
  const file = event.dataTransfer?.files?.[0]
  if (file) chooseFile(file)
}

async function confirmLeave() {
  if (uploading.value) return false
  return !backupFile.value || Boolean(restoreCheck.value) || await modal.confirm('放弃已选择的备份文件？', '离开数据库管理')
}

function downloadMigrationReport() {
  if (!info.value?.migration) return
  const url = URL.createObjectURL(new Blob([JSON.stringify(info.value.migration, null, 2)], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'nastools-migration.json'
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}

onMounted(() => {
  void refresh()
  const jobId = String(route.query.tab === 'database' ? route.query.task || '' : props.taskId || '')
  if (jobId && !pollingJobId.value) void watchJob(jobId)
  elapsedTimer = window.setInterval(() => { now.value = Date.now() }, 1000)
})

onUnmounted(() => { mounted.value = false; pollingJobId.value = ''; window.clearInterval(elapsedTimer) })
defineExpose({ refresh, confirmLeave })
</script>

<template>
  <section class="database-management">
    <PageHeader title="数据库管理" description="查看 MongoDB 运行状态、集合统计与备份恢复进度">
      <template #actions>
        <span v-if="loading && !initialLoading" class="refresh-status" role="status" aria-live="polite">更新中，保留上次统计</span>
        <q-btn flat color="primary" icon="refresh" label="刷新统计" :loading="loading" @click="refresh" />
      </template>
    </PageHeader>

    <div v-if="initialLoading" class="db-loading-skeleton" role="status" aria-live="polite" aria-label="正在加载数据库状态" aria-busy="true">
      <div class="db-metrics">
        <q-skeleton v-for="index in 4" :key="index" type="rect" height="104px" class="metric-card" />
      </div>
      <div class="db-content-grid">
        <q-skeleton type="rect" height="360px" class="db-section-card" />
        <q-skeleton type="rect" height="360px" class="db-section-card" />
      </div>
    </div>
    <template v-else>
    <q-banner v-if="error" role="alert" rounded class="db-error q-mb-md"><template #avatar><q-icon name="error_outline" /></template>{{ error }}<template #action><q-btn flat label="重试" @click="refresh" /></template></q-banner>

    <StorageStatusCard class="db-status-card q-mb-md"
      title="MongoDB"
      :subtitle="info?.connected ? '当前数据库连接正常' : info ? '当前数据库未连接' : '当前数据库状态暂不可用'"
      :status="info?.connected ? 'ok' : info ? 'error' : 'unknown'"
      :status-label="info?.connected ? '连接正常' : info ? '未连接' : '暂不可用'"
      icon="storage">
      <template #details>
        <div class="status-detail">当前使用 · 结构版本 {{ info?.schema_revision || '暂不可用' }}<span v-if="info?.server_version"> · 服务端 {{ formatServerVersion(info.server_version) }}</span></div>
        <div v-if="info?.error" class="text-negative text-caption q-mt-xs">{{ info.error }}</div>
        <div v-if="active" class="status-footer">
          {{ active.mode === 'internal' ? '容器内置' : '外部服务' }} · {{ active.name }}
          <span v-if="active.nodes.length"> · {{ active.nodes.join('、') }}</span>
          <span v-if="active.mode === 'internal'"> · 配置目录/db/mongodb</span>
        </div>
        <div class="text-caption">连接由 config.yaml 中的 mongodb 配置，变更后需重启服务。</div>
      </template>
    </StorageStatusCard>

    <div class="db-metrics q-mb-md">
      <q-card flat bordered class="metric-card"><div class="metric-label">应用记录数</div><div class="metric-value">{{ countLabel(totalRows) }}</div><div class="metric-foot">最近一次精确统计</div></q-card>
      <q-card flat bordered class="metric-card"><div class="metric-label">应用数据 / 索引</div><div class="metric-value metric-value-small">{{ bytes(info?.storage?.data_bytes) }} <span>/</span> {{ bytes(info?.storage?.index_bytes) }}</div><div class="metric-foot">逻辑数据量与索引占用</div></q-card>
      <q-card flat bordered class="metric-card"><div class="metric-label">整库物理占用</div><div class="metric-value">{{ bytes(info?.storage?.total_bytes) }}</div><div class="metric-foot">含索引和分配的存储空间</div></q-card>
      <q-card flat bordered class="metric-card"><div class="metric-label">最近完整备份</div><div class="metric-value metric-value-small">{{ lastBackupResult ? bytes(Number(lastBackupResult.size_bytes)) : '暂无' }}</div><div class="metric-foot">{{ formatDate(lastBackupResult?.created_at || latestBackup?.updated_at) }}</div></q-card>
    </div>

    <q-banner v-if="info?.migration" rounded class="db-success q-mb-md" inline-actions>
      已从 {{ info.migration.source }} 迁入 MongoDB，完成 {{ Object.keys(info.migration.tables).length }} 项数据校验。
      <template #action><q-btn flat label="下载迁移报告" @click="downloadMigrationReport" /></template>
    </q-banner>
    <q-banner v-if="task && !terminalStatuses.has(task.status)" rounded class="db-task-banner q-mb-md">
      <div class="task-heading"><q-icon name="sync" /><strong>{{ task.kind === 'database_restore' ? '数据库恢复' : task.kind === 'database_backup' ? '完整备份' : task.kind === 'database_statistics' ? '精确统计' : '备份检查' }}</strong><span>{{ task.stage }} · {{ elapsedLabel(elapsed) }}</span><q-space />
        <q-btn v-if="task.status === 'RESTART_PENDING'" flat dense label="重试重启" @click="retryRestart" />
        <q-btn v-else-if="canCancelTask(task)" flat dense label="取消任务" @click="cancelTask" />
      </div>
      <div class="task-message" role="status">{{ taskMessage || '正在处理' }}</div>
      <q-linear-progress aria-label="维护任务进度" v-if="taskProgress !== null" :value="taskProgress" color="primary" rounded class="q-mt-sm" />
      <div v-if="task.error" class="text-negative q-mt-sm">{{ task.error }}</div>
      <div v-if="task.status === 'RESTART_PENDING'" class="text-caption q-mt-sm">等待重启并恢复数据。恢复后请重新登录。</div>
    </q-banner>
    <q-banner v-else-if="task?.status === 'FAILED' || task?.status === 'INTERRUPTED'" role="alert" rounded class="db-error q-mb-md"><strong>任务失败：</strong>{{ task.error || taskMessage }}</q-banner>
    <q-banner v-else-if="task?.status === 'SUCCEEDED'" role="status" rounded class="db-success q-mb-md"><strong>任务已完成。</strong> {{ taskMessage }}</q-banner>

    <div class="db-content-grid">
      <q-card flat bordered class="db-section-card overview-card">
        <div class="section-heading statistics-heading"><div><div class="text-subtitle1">数据概览</div><div class="text-caption text-secondary"><template v-if="info?.table_count_mode === 'exact'">精确记录数 · {{ formatDate(info?.exact_statistics_at) }}</template><template v-else>记录数为首次统计后显示。</template> 权限不足或统计失败显示为暂不可用。 <span v-if="info?.table_count_reasons?._all">{{ info.table_count_reasons._all }}</span></div></div><div class="row items-center q-gutter-xs statistics-actions"><q-btn flat dense color="primary" icon="refresh" aria-label="刷新数据库状态" :loading="loading" @click="refreshAndClearCompleted" /><q-btn outline dense color="primary" label="精确统计" :loading="statisticsStarting || (task?.kind === 'database_statistics' && !terminalStatuses.has(task.status))" :disable="conflictBusy || statisticsStarting" @click="refreshExactStatistics" /><q-btn flat dense color="primary" icon="schedule" label="定时统计设置" :to="{ path: '/service', query: { task: 'database_statistics' } }" /></div></div>
        <q-input v-model="search" dense outlined clearable label="搜索集合名称" class="table-search"><template #prepend><q-icon name="search" /></template></q-input>
        <q-expansion-item v-for="domain in filteredDomains" :key="domain.name" default-opened expand-separator header-class="domain-header">
          <template #header><q-item-section><q-item-label>{{ domain.label }}</q-item-label><q-item-label caption>{{ domain.rows.length }} 个集合 · {{ countLabel(domainRowCount(domain.rows)) }} 条记录</q-item-label></q-item-section></template>
          <q-table v-if="$q.screen.gt.xs" flat dense :rows="domain.rows" :columns="tableColumns" row-key="table" :pagination="{ rowsPerPage: 0 }" hide-pagination />
          <q-list v-else separator class="mobile-table-list"><q-item v-for="row in domain.rows" :key="row.table"><q-item-section><q-item-label>{{ row.table }}</q-item-label><q-item-label caption>记录数：{{ countLabel(row.count) }}<template v-if="row.count !== null"> 条</template></q-item-label></q-item-section></q-item></q-list>
        </q-expansion-item>
        <div v-if="!domains.length" class="empty-note">暂无可展示的集合统计。</div>
      </q-card>

      <div class="maintenance-column">
        <q-card flat bordered class="db-section-card">
          <div class="section-heading"><div><div class="text-subtitle1">备份与恢复</div><div class="text-caption text-secondary">完整备份包含 MongoDB 业务集合，不包含缓存。</div></div></div>
          <div class="backup-summary">
            <q-icon name="inventory_2" size="22px" /><div class="backup-summary-copy"><strong>{{ lastBackupResult?.filename || '尚无完整备份' }}</strong><span>{{ lastBackupResult ? `${bytes(Number(lastBackupResult.size_bytes))} · ${formatDate(latestBackup?.updated_at)}` : '创建后可下载 ZIP 文件' }}</span></div>
            <q-btn v-if="latestBackup?.status === 'SUCCEEDED'" flat dense color="primary" icon="download" aria-label="下载最近完整备份" @click="downloadBackup(latestBackup.job_id)" />
          </div>
          <q-btn class="full-width q-mt-sm" outline color="primary" icon="archive" label="创建完整备份" :loading="creatingBackup" :disable="conflictBusy || loading" @click="createBackup" />
          <q-separator class="q-my-md" />
          <div v-if="lastRestore" class="q-mb-md">
            <div class="text-subtitle2">最近成功恢复 · {{ formatDate(lastRestore.updated_at) }}</div>
            <q-btn flat dense color="primary" label="下载恢复报告" @click="downloadRestoreReport" />
            <q-btn v-if="lastRestore.result?.pre_restore_sha256" flat dense color="primary"
                   label="下载恢复前备份" @click="downloadBackup(lastRestore.job_id)" />
          </div>
          <div class="text-subtitle2 q-mb-xs">上传并恢复</div>
          <div class="text-caption text-secondary q-mb-sm">仅接受新版 MongoDB ZIP 备份，校验通过后 10 分钟内可确认恢复。</div>
          <div class="file-drop" :class="{ active: fileDropActive }" @dragover.prevent="fileDropActive = true" @dragleave.prevent="fileDropActive = false" @drop.prevent="onFileDrop">
            <q-icon name="upload_file" size="26px" /><span>{{ backupFile?.name || '拖放 ZIP 文件到此处，或从设备选择' }}</span>
            <q-file :model-value="backupFile" accept=".zip,application/zip" dense borderless hide-bottom-space class="file-picker" label="选择备份文件" @update:model-value="chooseFile" />
          </div>
          <q-linear-progress aria-label="上传进度" v-if="uploading" :value="uploadProgress / 100" color="primary" rounded class="q-mt-sm" />
          <div v-if="uploading" class="text-caption text-secondary q-mt-xs">上传中 {{ uploadProgress }}%</div>
          <q-btn class="full-width q-mt-sm" outline color="primary" icon="fact_check" label="上传并检查备份" :loading="uploading" :disable="!backupFile || conflictBusy" @click="uploadAndCheck" />
          <div v-if="restoreCheck" class="restore-summary q-mt-md">
            <template v-if="restoreCheck.status === 'READY'">
              <div class="row items-center q-gutter-sm"><q-icon color="positive" name="verified" /><strong>备份检查通过</strong><q-space /><q-btn color="negative" outline label="确认恢复并重启" :disable="conflictBusy" @click="restore" /></div>
              <div class="text-caption text-secondary q-mt-sm">MongoDB · {{ countLabel(Number(restoreCheck.result?.total_rows)) }} 条记录 · 结构版本 {{ restoreCheck.result?.schema_revision || '未知' }} · {{ bytes(Number(restoreCheck.result?.size_bytes)) }}</div>
            </template>
            <div v-else-if="restoreCheck.status === 'FAILED'" class="text-negative">备份检查失败：{{ restoreCheck.error || '文件无效' }}</div>
            <div v-else class="text-secondary">备份检查中：{{ restoreCheck.stage }}</div>
          </div>
        </q-card>

      </div>
    </div>

    </template>
  </section>
</template>

<style scoped>
.database-management { color: var(--text-primary); }
.database-management :deep(.q-btn) { min-height: 44px; }
.refresh-status { color: var(--text-secondary); font-size: 12px; }
.db-loading-skeleton { display: grid; gap: 16px; }
.db-loading-skeleton .q-skeleton { background: var(--surface); }
.db-status-card { padding: 20px 22px 14px; }
.db-section-card, .metric-card { border-color: var(--border-subtle); border-radius: 16px; background: var(--surface); box-shadow: 0 3px 14px rgb(15 23 42 / 4%); }
.status-detail, .status-footer, .metric-foot { color: var(--text-secondary); font-size: 12px; overflow-wrap: anywhere; }
.status-footer { border-top: 1px solid var(--border-subtle); margin-top: 14px; padding-top: 11px; }
.db-metrics { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.metric-card { padding: 16px 18px; min-width: 0; }
.metric-label { color: var(--text-secondary); font-size: 13px; }
.metric-value { margin: 9px 0 5px; font-size: 26px; line-height: 32px; font-weight: 650; overflow-wrap: anywhere; }
.metric-value-small { font-size: 18px; line-height: 28px; }
.metric-value-small span { color: var(--text-secondary); font-size: 14px; }
.db-content-grid { display: grid; grid-template-columns: minmax(0, 1.8fr) minmax(300px, 1fr); align-items: start; gap: 16px; }
.maintenance-column { display: grid; gap: 16px; min-width: 0; }
.db-section-card { padding: 18px; min-width: 0; }
.section-heading { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 14px; }
.section-heading .text-caption { margin-top: 3px; }
.statistics-heading { flex-wrap: wrap; align-items: flex-start; }
.statistics-heading > :first-child { flex: 1 1 260px; }
.statistics-actions { flex-shrink: 0; }
.table-search { margin-bottom: 12px; }
.domain-header { font-weight: 600; }
.backup-summary { min-height: 58px; padding: 10px 12px; display: flex; align-items: center; gap: 12px; border: 1px solid var(--border-subtle); border-radius: 12px; background: color-mix(in srgb, var(--page-bg) 56%, var(--surface)); }
.backup-summary-copy { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 3px; overflow-wrap: anywhere; }
.backup-summary-copy span { color: var(--text-secondary); font-size: 12px; }
.file-drop { min-height: 102px; padding: 12px; border: 1px dashed var(--border-subtle); border-radius: 12px; display: flex; align-items: center; justify-content: center; flex-direction: column; gap: 5px; text-align: center; color: var(--text-secondary); transition: border-color .15s, background .15s; }
.file-drop.active { border-color: var(--q-primary); background: color-mix(in srgb, var(--q-primary) 7%, var(--surface)); }
.file-picker { max-width: 220px; min-height: 36px; }
.restore-summary { padding: 12px; background: color-mix(in srgb, var(--page-bg) 60%, var(--surface)); border-radius: 12px; overflow-wrap: anywhere; }
.db-task-banner { background: color-mix(in srgb, var(--q-info) 12%, var(--surface)); color: var(--text-primary); border: 1px solid color-mix(in srgb, var(--q-info) 30%, var(--border-subtle)); }
.task-heading { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.task-heading > span { color: var(--text-secondary); font-size: 12px; }
.task-message { margin-top: 7px; overflow-wrap: anywhere; }
.db-error { background: color-mix(in srgb, var(--q-negative) 12%, var(--surface)); color: var(--text-primary); }
.db-success { background: color-mix(in srgb, var(--q-positive) 12%, var(--surface)); color: var(--text-primary); }
.empty-note { padding: 18px; color: var(--text-secondary); text-align: center; }
.readonly-path { grid-column: 1 / -1; display: flex; align-items: flex-start; gap: 10px; padding: 14px; border: 1px solid var(--border-subtle); border-radius: 12px; color: var(--text-secondary); }
.readonly-path span { display: flex; flex-direction: column; gap: 4px; }.readonly-path small { overflow-wrap: anywhere; }
@media (max-width: 1023px) { .db-metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); }.db-content-grid { grid-template-columns: minmax(0, 1fr); }.maintenance-column { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 599px) {
  .db-status-card { padding: 16px; }.status-footer { line-height: 1.65; }.pending-target { margin-left: 0; }
  .db-metrics { gap: 8px; }.metric-card { padding: 12px; }.metric-value { font-size: 21px; }.metric-value-small { font-size: 15px; line-height: 23px; }
  .db-section-card { padding: 14px; }.maintenance-column { grid-template-columns: minmax(0, 1fr); }.space-stats { gap: 6px; }.space-stats > div { padding: 8px; }
  .task-heading > span { flex-basis: 100%; }.file-drop { min-height: 92px; }
}
</style>
