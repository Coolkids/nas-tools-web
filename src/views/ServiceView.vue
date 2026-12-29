<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import type { QTableColumn } from 'quasar'

import NameTestResult from '@/components/NameTestResult.vue'
import RecognitionSettingsPanel from '@/components/recognition/RecognitionSettingsPanel.vue'
import RecognitionCleanupActions from '@/components/recognition/RecognitionCleanupActions.vue'
import { getRecognitionStatistics } from '@/api/recognition'
import { useModalStore } from '@/stores/modal'
import { getConfig, updateConfig, type AppConfig } from '@/api/config'
import {
  runScheduler,
  getSchedulerJobs,
  truncateBlacklist,
  truncateRsshistory,
  clearSearchHistory,
  nameTest,
  netTest,
  type NameTestData,
  type NameTestError,
  type NetTestResult,
  type SchedulerJob
} from '@/api/system'

type CleanupEditorId = 'recognition-cleanup' | 'transfer-history-cleanup' | 'subscription-history-cleanup' | 'download-history-cleanup'
type ScheduleEditorId = 'search' | 'database-statistics' | CleanupEditorId

interface ServiceItem {
  id: string
  name: string
  type: 'scheduler' | 'manual'
  interval: string
  retention?: string
  state: boolean
  editable?: ScheduleEditorId
}

const modal = useModalStore()
const route = useRoute()
const loading = ref(false)
const loadError = ref('')
const configuredServices = ref<ServiceItem[]>([])
const schedulerJobs = ref<SchedulerJob[]>([])
const schedulerTimezone = ref('')
const scheduleError = ref('')
const schedulesLoading = ref(false)
const canManageRecognition = ref(false)
const services = computed(() => configuredServices.value.map(service => {
  if (service.id !== 'autoremovetorrents') return service
  const jobs = schedulerJobs.value.filter(job => job.namespace === 'torrent_remover')
  return jobs.length ? { ...service, state: jobs.some(job => job.next_run_time !== null),
    interval: `${jobs.length} 个删种任务` } : service
}).concat(canManageRecognition.value ? [{ id: 'recognition_record_manual_cleanup', name: '手动清理媒体识别记录',
  type: 'manual' as const, interval: '按已保存规则执行，也可清理全部记录', state: false }] : []))
let scheduleRefreshTimer: ReturnType<typeof setInterval> | undefined
const actionBusy = ref('')
const recognitionSchedule = ref<InstanceType<typeof RecognitionSettingsPanel>>()
function recognitionScheduleSaved() {
  modal.success('识别清理设置已保存')
  scheduleDialog.value = false
  void load()
}

async function closeSchedule() {
  if (recognitionSchedule.value && !await recognitionSchedule.value.confirmLeave()) return
  scheduleDialog.value = false
}
const configSnapshot = ref<AppConfig>({})
const scheduleDialog = ref(false)
const scheduleSaving = ref(false)
const statisticsInterval = ref(12)
const statisticsIntervalUnit = ref<'hour' | 'day'>('hour')
const searchMode = ref<'interval' | 'cron'>('interval')
const searchCron = ref('')
const scheduleForm = ref({
  id: '' as ScheduleEditorId | '',
  name: '',
  enabled: true,
  intervalHours: 24,
  retentionValue: 30,
  retentionUnit: 'day' as 'day' | 'month',
  maxRecords: 200
})

const group = ref<ServiceItem['type']>('scheduler')
const manual = computed(() => group.value === 'manual')
const scheduled = computed(() => services.value.filter(item => item.type === 'scheduler'))
const enabledCount = computed(() => scheduled.value.filter(item => item.state).length)
const sort = ref<'ascending' | 'descending' | 'none'>('none')
const rows = computed(() => {
  const list = services.value.map(item => ({
    item,
    next: nextExecutionLabel(item),
    settings: isCleanupEditor(item.editable) ? '清理设置' : '周期设置'
  }))
  if (sort.value === 'none') return list
  const direction = sort.value === 'ascending' ? 1 : -1
  return list.sort((a, b) => direction * a.item.name.localeCompare(b.item.name, 'zh-CN'))
})

function toggleSort() {
  sort.value = sort.value === 'none' ? 'ascending' : sort.value === 'ascending' ? 'descending' : 'none'
}

const icons: Record<string, string> = {
  subscribe_search_all: 'rss_feed', database_statistics: 'storage', recognition_record_cleanup: 'theaters',
  transfer_history_cleanup: 'history', subscription_history_cleanup: 'bookmark_border',
  download_history_cleanup: 'file_download', pttransfer: 'swap_horiz', autoremovetorrents: 'delete_outline',
  sync: 'folder_open', douban: 'favorite_border', blacklist: 'swap_horiz', rsshistory: 'rss_feed',
  search_history_cleanup: 'search', recognition_record_manual_cleanup: 'theaters'
}

function asDigit(value: unknown): number | null {
  const stringValue = String(value ?? '').trim()
  if (!/^\d+$/.test(stringValue)) return null
  return Number(stringValue)
}

function nextExecutionLabel(service: ServiceItem): string {
  if (service.type === 'manual') return '手动执行'
  if (service.id === 'sync') return '—'
  if (scheduleError.value) return '读取失败'
  if (schedulesLoading.value && !schedulerJobs.value.length) return '读取中…'
  const jobs = schedulerJobs.value.filter(job => service.id === 'autoremovetorrents'
    ? job.namespace === 'torrent_remover'
    : job.namespace === 'main' && job.id === service.id)
  if (!jobs.length) return service.state ? '未调度' : '未启用'
  const times = jobs.flatMap(job => job.next_run_time === null ? [] : [Date.parse(job.next_run_time)])
  if (!times.length) return '已暂停'
  const next = new Date(Math.min(...times))
  if (!Number.isFinite(next.getTime())) return '暂不可用'
  const timeZone = schedulerTimezone.value || undefined
  try {
    const date = new Intl.DateTimeFormat('zh-CN', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
    // 按调度时区的日历日期比较，避免夏令时切换影响明天的判断。
    const calendarDay = (value: Date) => {
      const parts = date.formatToParts(value)
      const part = (type: string) => Number(parts.find(entry => entry.type === type)?.value)
      return Date.UTC(part('year'), part('month') - 1, part('day'))
    }
    const days = (calendarDay(next) - calendarDay(new Date())) / 86400000
    const label = days === 0 ? '今天' : days === 1 ? '明天' : date.format(next)
    return label + ' ' + next.toLocaleTimeString('zh-CN', {
      timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit'
    })
  } catch {
    return next.toLocaleString('zh-CN')
  }
}

async function loadSchedules() {
  if (schedulesLoading.value) return
  schedulesLoading.value = true
  try {
    const response = await getSchedulerJobs()
    if (response.code !== 0 || !Array.isArray(response.jobs)) throw new Error(response.msg || '读取下一次执行时间失败')
    schedulerJobs.value = response.jobs
    schedulerTimezone.value = response.timezone || ''
    scheduleError.value = ''
  } catch (error) {
    schedulerJobs.value = []
    scheduleError.value = error instanceof Error ? error.message : '读取下一次执行时间失败'
  } finally {
    schedulesLoading.value = false
  }
}

function refreshVisibleSchedules() {
  if (!document.hidden) void loadSchedules()
}

const cleanupDefaultLimits: Record<CleanupEditorId, number> = {
  'recognition-cleanup': 200,
  'transfer-history-cleanup': 200,
  'subscription-history-cleanup': 100,
  'download-history-cleanup': 100
}

function readCleanup(cleanup: Record<string, unknown>, defaultMaxRecords = 200): {
  intervalHours: number
  retentionValue: number
  retentionUnit: 'day' | 'month'
  maxRecords: number
} {
  const legacyValue = asDigit(cleanup.retention_days)
  const retentionValue = asDigit(cleanup.retention_value) || legacyValue || 30
  const retentionUnit = cleanup.retention_unit === 'month' ? 'month' : 'day'
  return {
    intervalHours: asDigit(cleanup.interval_hours) || 24,
    retentionValue,
    retentionUnit,
    maxRecords: asDigit(cleanup.max_records) || defaultMaxRecords
  }
}

function retentionLabel(value: number, unit: 'day' | 'month') {
  return `${value} ${unit === 'month' ? '个月' : '天'}`
}

const historyCleanupKeys: Record<Exclude<CleanupEditorId, 'recognition-cleanup'>, string> = {
  'transfer-history-cleanup': 'transfer_history',
  'subscription-history-cleanup': 'subscription_history',
  'download-history-cleanup': 'download_history'
}

function isCleanupEditor(editor?: ScheduleEditorId | ''): editor is CleanupEditorId {
  return Boolean(editor && editor !== 'search' && editor !== 'database-statistics')
}

function readStatisticsSchedule(config: AppConfig) {
  const settings = (config.scheduler?.database_statistics || {}) as Record<string, unknown>
  return {
    enabled: settings.enabled === undefined ? true : Boolean(settings.enabled),
    value: asDigit(settings.interval_value) || 12,
    unit: settings.interval_unit === 'day' ? 'day' as const : 'hour' as const
  }
}

function cleanupForEditor(config: AppConfig, editor: CleanupEditorId) {
  if (editor === 'recognition-cleanup') {
    const recognition = (config.recognition || {}) as Record<string, unknown>
    const records = (recognition.records || {}) as Record<string, unknown>
    return (records.cleanup || {}) as Record<string, unknown>
  }
  const history = (config.history || {}) as Record<string, unknown>
  const cleanup = (history.cleanup || {}) as Record<string, unknown>
  return (cleanup[historyCleanupKeys[editor]] || {}) as Record<string, unknown>
}

function cleanupConfigPath(editor: CleanupEditorId) {
  if (editor === 'recognition-cleanup') return 'recognition.records.cleanup'
  return `history.cleanup.${historyCleanupKeys[editor]}`
}

function buildServices(config: AppConfig): ServiceItem[] {
  const pt = (config.pt || {}) as Record<string, unknown>
  const douban = (config.douban || {}) as Record<string, unknown>
  const recognition = (config.recognition || {}) as Record<string, unknown>
  const records = (recognition.records || {}) as Record<string, unknown>
  const cleanup = (records.cleanup || {}) as Record<string, unknown>
  const recognitionSchedule = readCleanup(cleanup)
  const list: ServiceItem[] = []
  const search = asDigit(pt.search_rss_interval)
  const cron = search === null ? String(pt.search_rss_interval ?? '').trim() : ''
  const searchEnabled = Boolean(cron || search)
  const searchInterval = cron ? `Cron ${cron}` : `每 ${Math.max(6, search || 0)} 小时`
  list.push({ id: 'subscribe_search_all', name: '订阅搜索', type: 'scheduler', editable: 'search', interval: searchEnabled ? searchInterval : '未启用', state: searchEnabled })
  const statistics = readStatisticsSchedule(config)
  list.push({ id: 'database_statistics', name: '数据库精确统计', type: 'scheduler', editable: 'database-statistics',
    interval: `每 ${statistics.value} ${statistics.unit === 'day' ? '天' : '小时'}`, state: statistics.enabled })
  const cleanupEnabled = Boolean(cleanup.enabled)
  list.push({ id: 'recognition_record_cleanup', name: '清理过期媒体识别记录', type: 'scheduler', editable: 'recognition-cleanup', interval: `每 ${recognitionSchedule.intervalHours} 小时`, retention: `保留 ${retentionLabel(recognitionSchedule.retentionValue, recognitionSchedule.retentionUnit)}，上限 ${recognitionSchedule.maxRecords} 条`, state: cleanupEnabled })
  const history = (config.history || {}) as Record<string, unknown>
  const historyCleanup = (history.cleanup || {}) as Record<string, unknown>
  const cleanupServices = [
    { key: 'transfer_history', editor: 'transfer-history-cleanup', id: 'transfer_history_cleanup', name: '清理过期转移历史' },
    { key: 'subscription_history', editor: 'subscription-history-cleanup', id: 'subscription_history_cleanup', name: '清理过期订阅历史' },
    { key: 'download_history', editor: 'download-history-cleanup', id: 'download_history_cleanup', name: '清理过期最近下载记录' }
  ] as const
  for (const item of cleanupServices) {
    const settings = (historyCleanup[item.key] || {}) as Record<string, unknown>
    const schedule = readCleanup(settings, cleanupDefaultLimits[item.editor])
    list.push({
      id: item.id,
      name: item.name,
      type: 'scheduler',
      editable: item.editor,
      interval: `每 ${schedule.intervalHours} 小时`, retention: `保留 ${retentionLabel(schedule.retentionValue, schedule.retentionUnit)}，上限 ${schedule.maxRecords} 条`,
      state: Boolean(settings.enabled)
    })
  }
  const monitor = !!pt.pt_monitor
  list.push({ id: 'pttransfer', name: '下载文件转移', type: 'scheduler', interval: monitor ? '每 5 分钟' : '未启用', state: monitor })
  list.push({ id: 'autoremovetorrents', name: '自动删种', type: 'scheduler', interval: '需配置删种任务', state: false })
  list.push({ id: 'sync', name: '目录同步', type: 'scheduler', interval: '实时监控', state: true })
  const doubanInterval = douban.interval
  list.push({ id: 'douban', name: '豆瓣想看', type: 'scheduler', interval: doubanInterval ? `每 ${doubanInterval} 小时` : '未启用', state: !!doubanInterval })
  list.push({ id: 'blacklist', name: '清理转移缓存', type: 'manual', interval: '清理后允许已转移的文件重新转移', state: false })
  list.push({ id: 'rsshistory', name: '清理RSS缓存', type: 'manual', interval: '清理后可能重新下载已订阅但未入库的资源', state: false })
  list.push({ id: 'search_history_cleanup', name: '手动清理资源搜索记录', type: 'manual',
    interval: '清理历史任务及结果，保留运行中或排队中的任务', state: false })
  return list
}

async function load() {
  if (loading.value) return
  loading.value = true
  loadError.value = ''
  try {
    const [configResult] = await Promise.allSettled([getConfig(), loadSchedules()])
    if (configResult.status === 'rejected') throw configResult.reason
    if (configResult.value.code !== 0) throw new Error('加载服务配置失败')
    configSnapshot.value = configResult.value.config || {}
    configuredServices.value = buildServices(configSnapshot.value)
  } catch (error) {
    loadError.value = error instanceof Error ? error.message : '加载服务配置失败'
  } finally {
    loading.value = false
  }
}

async function runService(service: ServiceItem) {
  if (actionBusy.value) return
  if (service.type === 'manual') {
    const message = service.id === 'blacklist'
      ? '清理文件整理缓存后，已转移过的文件允许重新转移（包括识别错误的文件），是否确认？'
      : service.id === 'rsshistory'
        ? '清理 RSS 缓存后，已订阅下载但未入库的资源可能会被重新下载，是否确认？'
        : service.id === 'search_history_cleanup'
          ? '将清理资源搜索历史任务及对应搜索结果，保留正在运行或排队中的任务。清理后查看历史结果需重新搜索，是否确认？'
          : ''
    if (!message) return
    if (!await modal.confirm(message)) return
    actionBusy.value = service.id
    try {
      const response = service.id === 'search_history_cleanup'
        ? await clearSearchHistory()
        : service.id === 'blacklist' ? await truncateBlacklist() : await truncateRsshistory()
      if (response.code === 0) modal.success(response.msg || (service.id === 'search_history_cleanup'
        ? '资源搜索记录清理完成'
        : service.id === 'blacklist' ? '文件缓存清理完成' : 'RSS 缓存清理完成'))
      else modal.error(response.msg || '清理失败')
    } catch (error) {
      modal.error(error instanceof Error ? error.message : '清理失败')
    } finally {
      actionBusy.value = ''
    }
    return
  }
  const cleanup = isCleanupEditor(service.editable)
    ? cleanupForEditor(configSnapshot.value, service.editable)
    : {}
  const defaultLimit = isCleanupEditor(service.editable)
    ? cleanupDefaultLimits[service.editable] : 200
  const schedule = readCleanup(cleanup, defaultLimit)
  const runMessage = service.id === 'recognition_record_cleanup'
    ? `将清理超过 ${retentionLabel(schedule.retentionValue, schedule.retentionUnit)} 的媒体识别记录及其解析明细，再按 ${schedule.maxRecords} 条上限保留最新记录；仍在运行的请求会跳过，可能暂时超过上限。是否继续？`
    : isCleanupEditor(service.editable)
      ? `将清理超过 ${retentionLabel(schedule.retentionValue, schedule.retentionUnit)} 的${service.name.replace('清理过期', '')}，再按 ${schedule.maxRecords} 条上限保留最新记录。是否继续？`
      : service.id === 'database_statistics'
        ? '将立即刷新数据库数据概览中所有应用表的精确记录数，手动执行不受 12 小时间隔限制，任务在后台执行。是否继续？'
        : `是否立即运行 ${service.name}？`
  if (!await modal.confirm(runMessage)) return
  actionBusy.value = service.id
  try {
    const response = await runScheduler(service.id)
    if (response.retmsg) modal.success(`${service.name}：${response.retmsg}`)
    else modal.success(`${service.name} 服务已启动，正在后台运行`)
  } catch (error) {
    modal.error(error instanceof Error ? error.message : '服务启动失败')
  } finally {
    actionBusy.value = ''
  }
}

function openScheduleEditor(service: ServiceItem) {
  if (!service.editable) return
  const config = configSnapshot.value
  const pt = (config.pt || {}) as Record<string, unknown>
  if (service.editable === 'database-statistics') {
    const schedule = readStatisticsSchedule(config)
    statisticsInterval.value = schedule.value
    statisticsIntervalUnit.value = schedule.unit
    scheduleForm.value = { ...scheduleForm.value, id: service.editable, name: service.name, enabled: schedule.enabled }
  } else if (service.editable === 'search') {
    const hours = asDigit(pt.search_rss_interval)
    const cron = hours === null ? String(pt.search_rss_interval ?? '').trim() : ''
    searchMode.value = cron ? 'cron' : 'interval'
    searchCron.value = cron || '0 8 * * *'
    scheduleForm.value = { id: service.editable, name: service.name,
      enabled: Boolean(cron || hours),
      intervalHours: Math.max(6, hours || 6), retentionValue: 30, retentionUnit: 'day', maxRecords: 200 }
  } else {
    const cleanup = cleanupForEditor(config, service.editable)
    const schedule = readCleanup(cleanup, cleanupDefaultLimits[service.editable])
    scheduleForm.value = { id: service.editable, name: service.name,
      enabled: Boolean(cleanup.enabled), ...schedule }
  }
  scheduleDialog.value = true
}

async function saveSchedule() {
  if (scheduleSaving.value) return
  const form = scheduleForm.value
  if (form.id === 'recognition-cleanup') return // versioned panel owns this policy
  const items: Record<string, unknown> = {}
  if (form.id === 'search') {
    if (!form.enabled) {
      items['pt.search_rss_interval'] = 0
    } else if (searchMode.value === 'cron') {
      const cron = searchCron.value.trim()
      if (cron.split(/\s+/).length !== 5) {
        modal.warning('请按分、时、日、月、星期填写五项 Cron 表达式')
        return
      }
      items['pt.search_rss_interval'] = cron
    } else {
      const hours = Number(form.intervalHours)
      if (!Number.isInteger(hours) || hours < 6 || hours > 8760) {
        modal.warning('订阅搜索周期须为 6 小时至 365 天')
        return
      }
      items['pt.search_rss_interval'] = hours
    }
  } else if (form.id === 'database-statistics') {
    const value = Number(statisticsInterval.value)
    const hours = value * (statisticsIntervalUnit.value === 'day' ? 24 : 1)
    if (!Number.isSafeInteger(value) || value < 1 || !Number.isSafeInteger(hours) || hours < 12) {
      modal.warning('统计间隔须为正整数，且不能低于 12 小时')
      return
    }
    items['scheduler.database_statistics.enabled'] = form.enabled
    items['scheduler.database_statistics.interval_value'] = value
    items['scheduler.database_statistics.interval_unit'] = statisticsIntervalUnit.value
  } else if (isCleanupEditor(form.id)) {
    const hours = Number(form.intervalHours)
    if (!Number.isInteger(hours) || hours < 1 || hours > 8760) {
      modal.warning('执行周期须为 1 至 8760 小时')
      return
    }
    const retention = Number(form.retentionValue)
    const maximum = form.retentionUnit === 'month' ? 1200 : 36500
    if (!Number.isInteger(retention) || retention < 1 || retention > maximum) {
      modal.warning(form.retentionUnit === 'month' ? '保留时间须为 1 至 1200 个月' : '保留时间须为 1 至 36500 天')
      return
    }
    const maxRecords = Number(form.maxRecords)
    if (!Number.isSafeInteger(maxRecords) || maxRecords < 1) {
      modal.warning('记录上限须为大于 0 的整数')
      return
    }
    const path = cleanupConfigPath(form.id)
    items[`${path}.enabled`] = form.enabled
    items[`${path}.interval_hours`] = hours
    items[`${path}.retention_value`] = retention
    items[`${path}.retention_unit`] = form.retentionUnit
    items[`${path}.max_records`] = maxRecords
  } else return

  scheduleSaving.value = true
  try {
    const response = await updateConfig(items)
    if (response.code === 0) {
      modal.success('服务设置已保存，定时任务已重载')
      scheduleDialog.value = false
      await load()
    } else modal.error(response.msg || '保存服务周期失败')
  } catch (error) {
    modal.error(error instanceof Error ? error.message : '保存服务周期失败')
  } finally {
    scheduleSaving.value = false
  }
}

const nameTestVisible = ref(false)
const nameTestInput = ref('')
const nameTestSubmitted = ref('')
const nameTestLoading = ref(false)
const nameTestResult = ref<NameTestData | NameTestError | null>(null)
let nameTestRequest = 0

function openNameTest() {
  nameTestInput.value = ''
  nameTestSubmitted.value = ''
  nameTestResult.value = null
  nameTestVisible.value = true
}

async function doNameTest() {
  const name = nameTestInput.value?.trim()
  if (!name) { modal.warning('请输入资源名称'); return }
  nameTestVisible.value = true
  if (nameTestLoading.value && nameTestSubmitted.value === name) return
  nameTestLoading.value = true
  nameTestSubmitted.value = name
  nameTestResult.value = null
  const requestId = ++nameTestRequest
  try {
    const response = await nameTest(name)
    if (requestId !== nameTestRequest) return
    if (response.code === 0 && response.data) nameTestResult.value = response.data
    else nameTestResult.value = { name: response.msg || '识别请求失败，服务未返回具体原因' }
  } catch (error) {
    if (requestId !== nameTestRequest) return
    nameTestResult.value = { name: error instanceof Error ? error.message : '识别失败' }
  } finally {
    if (requestId === nameTestRequest) nameTestLoading.value = false
  }
}

const netTestVisible = ref(false)
const netTestLoading = ref(false)
const netTestError = ref('')
const netTestResults = ref<NetTestResult[]>([])
const netColumns: QTableColumn<NetTestResult>[] = [
  { name: 'target', label: '测试对象', field: 'target', align: 'left' },
  { name: 'result', label: '连通性', field: 'res', align: 'left' },
  { name: 'time', label: '耗时', field: 'time', align: 'left' }
]

async function openNetTest() {
  netTestVisible.value = true
  if (netTestLoading.value) return
  netTestLoading.value = true
  netTestError.value = ''
  netTestResults.value = []
  try {
    const result = await netTest()
    if (!Array.isArray(result.results)) throw new Error('网络检测未返回有效结果')
    netTestResults.value = result.results
  } catch (error) {
    netTestError.value = error instanceof Error ? error.message : String(error)
  } finally {
    netTestLoading.value = false
  }
}

onMounted(async () => {
  scheduleRefreshTimer = setInterval(refreshVisibleSchedules, 30_000)
  document.addEventListener('visibilitychange', refreshVisibleSchedules)
  await load()
  void getRecognitionStatistics().then(value => { canManageRecognition.value = value.can_manage }).catch(() => {})
  const requestedService = services.value.find(service => service.id === route.query.task)
  if (requestedService) openScheduleEditor(requestedService)
  if (route.query.tool === 'name-test') openNameTest()
})

onUnmounted(() => {
  clearInterval(scheduleRefreshTimer)
  document.removeEventListener('visibilitychange', refreshVisibleSchedules)
})
</script>

<template>
  <div class="page-shell service">
    <header class="service-header">
      <h1>服务与工具</h1>
      <div class="header-tools">
        <q-btn unelevated icon="monitor_heart" aria-label="网络连通性测试" @click="openNetTest">
          网络<span class="wide">连通性</span>测试
        </q-btn>
        <q-btn unelevated icon="refresh" aria-label="刷新" :loading="loading" @click="load">
          <span class="wide">刷新</span>
        </q-btn>
      </div>
      <p>共 {{ services.length }} 项服务　·　{{ enabledCount }} 项定时任务已启用</p>
    </header>

    <q-banner v-if="loadError" class="q-mb-md" rounded inline-actions dense>
      <template #avatar><q-icon name="error_outline" color="negative" /></template>
      {{ loadError }}
      <template #action><q-btn flat color="primary" label="重试" @click="load" /></template>
    </q-banner>
    <q-banner v-if="scheduleError" class="q-mb-md" rounded inline-actions dense>
      {{ scheduleError }}
      <template #action><q-btn flat color="primary" label="重试执行时间" :loading="schedulesLoading" @click="loadSchedules" /></template>
    </q-banner>

    <section class="recognition">
      <h2>
        <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="var(--q-primary)" stroke-width="2" stroke-linecap="round">
          <path d="M3 8V4h5m8 0h5v4m0 8v4h-5m-8 0H3v-4M8 10V8h8v2m-4-2v8m-2 0h4" />
        </svg>
        名称识别测试
      </h2>
      <form class="quick-test" @submit.prevent="doNameTest">
        <q-input v-model="nameTestInput" borderless dense clearable aria-label="资源名称"
          placeholder="输入或粘贴种子名、文件名" enterkeyhint="search" autocomplete="off">
          <template #prepend><q-icon name="search" size="21px" /></template>
        </q-input>
        <q-btn unelevated color="primary" type="submit" :loading="nameTestLoading && nameTestVisible">
          开始识别<q-icon class="wide" name="keyboard_return" size="18px" />
        </q-btn>
      </form>
    </section>

    <section class="tasks" aria-label="服务列表">
      <div class="groups" role="group" aria-label="服务类型">
        <button type="button" :aria-pressed="!manual" @click="group = 'scheduler'">
          定时任务 <span>{{ scheduled.length }}</span>
        </button>
        <button type="button" :aria-pressed="manual" @click="group = 'manual'">
          手动操作 <span>{{ services.length - scheduled.length }}</span>
        </button>
      </div>
      <span v-if="!manual" class="timezone">
        <q-icon name="language" size="16px" /> {{ schedulerTimezone || '浏览器本地' }}　|　每 30 秒更新
      </span>
      <q-linear-progress v-if="loading" indeterminate />
      <table :class="{ manual }">
        <thead>
          <tr>
            <th scope="col" :aria-sort="sort">
              <button type="button" @click="toggleSort">
                {{ manual ? '操作名称' : '任务名称' }}
                <q-icon v-if="sort !== 'none'" :name="sort === 'ascending' ? 'arrow_upward' : 'arrow_downward'" />
              </button>
            </th>
            <th v-if="!manual" scope="col">状态</th>
            <th scope="col">{{ manual ? '清理范围' : '执行策略' }}</th>
            <th v-if="!manual" scope="col">下次执行</th>
            <th scope="col">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="{ item, next, settings } in rows" v-show="item.type === group" :key="item.id">
            <th scope="row">
              <div class="task-name"><q-icon :name="icons[item.id]" :class="item.id" />{{ item.name }}</div>
            </th>
            <td v-if="item.type === 'scheduler'" class="status">
              <span :class="{ enabled: item.state }">{{ item.state ? '已启用' : '未启用' }}</span>
            </td>
            <td class="policy">{{ item.interval }}<span v-if="item.retention"> · {{ item.retention }}</span></td>
            <td v-if="item.type === 'scheduler'" class="next"
              :class="{ unscheduled: next === '—' || next === '未启用' }">
              <span class="mobile-label">下次执行 </span>
              <span v-if="item.id === 'autoremovetorrents' && item.state">最早 </span>{{ next }}
            </td>
            <td class="actions">
              <RecognitionCleanupActions v-if="item.id === 'recognition_record_manual_cleanup'" compact @completed="load" />
              <div v-else class="task-buttons">
                <q-btn v-if="item.editable" flat dense icon="tune" :aria-label="item.name + settings"
                  @click="openScheduleEditor(item)"><span>{{ settings }}</span></q-btn>
                <q-btn flat dense class="run" :icon="manual ? 'delete_outline' : 'play_arrow'"
                  :label="manual ? '清理' : '运行'" :loading="actionBusy === item.id" @click="runService(item)" />
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </section>

    <q-dialog v-model="scheduleDialog" :maximized="$q.screen.lt.sm" persistent>
      <q-card class="tool-dialog schedule-dialog">
        <q-card-section class="row items-center"><div class="text-h6">{{ scheduleForm.name }}设置</div><q-space /><q-btn flat round dense icon="close" aria-label="关闭" @click="closeSchedule" /></q-card-section>
        <q-separator />
        <q-card-section v-if="scheduleForm.id === 'recognition-cleanup'"><RecognitionSettingsPanel ref="recognitionSchedule" cleanup-only @saved="recognitionScheduleSaved" /></q-card-section>
        <q-card-section v-else class="q-gutter-y-md">
          <q-toggle v-model="scheduleForm.enabled" color="primary" label="启用定时任务" />
          <template v-if="scheduleForm.id === 'search'">
            <q-select v-model="searchMode" outlined emit-value map-options label="调度方式" :disable="!scheduleForm.enabled"
              :options="[{ label: '时间间隔', value: 'interval' }, { label: 'Cron 表达式', value: 'cron' }]" />
            <q-input v-if="searchMode === 'cron'" v-model="searchCron" outlined label="Cron 表达式（分 时 日 月 星期）"
              :disable="!scheduleForm.enabled" autocomplete="off" spellcheck="false"
              hint="例如 0 8 * * 1-5 表示周一至周五 08:00，星期日用 0 或 7" />
            <q-input v-else v-model.number="scheduleForm.intervalHours" outlined type="number" min="6" max="8760" label="运行间隔（小时）" :disable="!scheduleForm.enabled" hint="最短 6 小时，最长 365 天" />
          </template>
          <template v-else-if="scheduleForm.id === 'database-statistics'">
            <div class="text-body2 text-secondary">定时刷新数据库数据概览中的精确记录数，默认每 12 小时执行。12 小时下限仅适用于定时任务；手动刷新可随时执行，关闭定时任务后仍可使用。</div>
            <div class="row q-col-gutter-x-md">
              <div class="col-7"><q-input v-model.number="statisticsInterval" outlined type="number" :min="statisticsIntervalUnit === 'hour' ? 12 : 1" step="1" label="执行间隔" hint="须为正整数，最短 12 小时" /></div>
              <div class="col-5"><q-select v-model="statisticsIntervalUnit" outlined emit-value map-options label="间隔单位" :options="[{ label: '小时', value: 'hour' }, { label: '天', value: 'day' }]" /></div>
            </div>
          </template>
          <template v-else-if="scheduleForm.id">
            <div class="text-body2 text-secondary">每次执行会清理过期记录，再按记录上限保留最新记录；关闭任务后仍可手动运行清理。</div>
            <q-input v-model.number="scheduleForm.intervalHours" outlined type="number" min="1" max="8760" label="执行周期（小时）" :disable="!scheduleForm.enabled" hint="范围 1 至 8760 小时" />
            <div class="row q-col-gutter-md">
              <div class="col-7"><q-input v-model.number="scheduleForm.retentionValue" outlined type="number" min="1" :max="scheduleForm.retentionUnit === 'month' ? 1200 : 36500" label="数据保存时间" /></div>
              <div class="col-5"><q-select v-model="scheduleForm.retentionUnit" outlined emit-value map-options label="数据保存单位" :options="[{ label: '天', value: 'day' }, { label: '月', value: 'month' }]" /></div>
            </div>
            <q-input v-model.number="scheduleForm.maxRecords" outlined type="number" min="1" step="1" label="记录上限（条）" hint="每次清理优先保留最新记录，须为大于 0 的整数" />
          </template>
        </q-card-section>
        <q-separator />
        <q-card-actions v-if="scheduleForm.id !== 'recognition-cleanup'" align="right" class="dialog-actions"><q-btn flat label="取消" :disable="scheduleSaving" @click="scheduleDialog = false" /><q-btn color="primary" unelevated label="保存并重载定时任务" :loading="scheduleSaving" @click="saveSchedule" /></q-card-actions>
      </q-card>
    </q-dialog>

    <q-dialog v-model="nameTestVisible" :maximized="$q.screen.lt.sm" :full-width="!$q.screen.lt.sm">
      <q-card class="tool-dialog name-test-dialog">
        <q-card-section class="row items-center"><div class="text-h6">名称识别测试</div><q-space /><q-btn flat round dense icon="close" aria-label="关闭" v-close-popup /></q-card-section><q-separator />
        <q-card-section class="name-test-dialog-body">
          <form class="dialog-test" @submit.prevent="doNameTest">
            <q-input v-model="nameTestInput" outlined clearable autofocus label="资源名称"
              placeholder="输入种子名或文件名" enterkeyhint="search" autocomplete="off">
              <template #prepend><q-icon name="search" /></template>
            </q-input>
            <q-btn unelevated color="primary" type="submit" label="识别" :loading="nameTestLoading" />
          </form>
          <NameTestResult v-if="nameTestResult" :result="nameTestResult" :input="nameTestSubmitted" />
          <div v-else-if="!nameTestLoading" class="name-test-empty"><q-icon name="manage_search" size="42px" color="grey-5" /><div>输入种子名或文件名，查看识别结果</div></div>
        </q-card-section>
        <q-separator /><q-card-actions align="right" class="dialog-actions"><q-btn flat label="关闭" v-close-popup /></q-card-actions>
      </q-card>
    </q-dialog>

    <q-dialog v-model="netTestVisible" :maximized="$q.screen.lt.sm" :full-width="!$q.screen.lt.sm">
      <q-card class="tool-dialog network-dialog"><q-card-section class="row items-center"><div class="text-h6">网络连通性测试</div><q-space /><q-btn flat round dense icon="close" aria-label="关闭" v-close-popup /></q-card-section><q-separator />
        <q-card-section>
          <q-banner v-if="netTestError" class="q-mb-md text-negative" rounded>{{ netTestError }}</q-banner>
          <q-table flat :rows="netTestResults" :columns="netColumns" row-key="target" :loading="netTestLoading" hide-pagination :rows-per-page-options="[0]" :no-data-label="netTestLoading ? '正在检测…' : '暂无检测结果'" class="network-table">
            <template #body-cell-result="slotProps">
              <q-td :props="slotProps" style="white-space: normal; min-width: 220px">
                <q-badge :color="slotProps.row.res ? 'positive' : 'negative'" :label="slotProps.row.res ? '可连通' : '失败'" />
                <div v-if="slotProps.row.reason || !slotProps.row.res" :class="['text-caption q-mt-xs', slotProps.row.res ? 'text-grey-7' : 'text-negative']">{{ slotProps.row.reason || '未知错误' }}</div>
              </q-td>
            </template>
            <template #body-cell-time="slotProps"><q-td :props="slotProps"><span :class="slotProps.row.res ? 'text-positive' : 'text-negative'">{{ slotProps.row.time || '—' }}</span></q-td></template>
          </q-table>
          <div class="network-mobile-list">
            <div v-if="netTestLoading" class="row justify-center items-center q-pa-md q-gutter-sm"><q-spinner-dots color="primary" /><span>正在检测…</span></div>
            <q-item v-for="row in netTestResults" :key="row.target">
              <q-item-section><q-item-label>{{ row.target }}</q-item-label><q-item-label caption>{{ row.time }}</q-item-label></q-item-section>
              <q-item-section side class="items-end">
                <q-badge :color="row.res ? 'positive' : 'negative'" :label="row.res ? '可连通' : '失败'" />
                <q-item-label v-if="row.reason || !row.res" caption :class="row.res ? 'text-grey-7 text-right' : 'text-negative text-right'" style="max-width: 60vw; white-space: normal">{{ row.reason || '未知错误' }}</q-item-label>
              </q-item-section>
            </q-item>
          </div>
        </q-card-section><q-separator /><q-card-actions align="right" class="dialog-actions"><q-btn flat label="关闭" v-close-popup /></q-card-actions>
      </q-card>
    </q-dialog>
  </div>
</template>

<style scoped>
:global(.app-page-container:has(.app-main > .service)) { background: light-dark(#f5f7fb, #141922); }
.service {
  max-width: 1600px;
  margin: 0 auto;
  container: services / inline-size;
  --muted: light-dark(#647289, #afbdd2);
  --rule: light-dark(#e7ebf2, #343f50);
  --edge: light-dark(#cfddf6, #455b80);
  --soft: light-dark(#f8f9fc, #222c3b);
  font-variant-numeric: tabular-nums;
}
.service-header { display: grid; grid-template-columns: 1fr auto; align-items: center; margin-bottom: 20px; }
.service-header h1 { margin: 0; font-size: clamp(24px, 2.3cqi, 32px); font-weight: 700; line-height: 1.3; }
.service-header p { grid-area: 2 / 1; margin: 5px 0 0; font-size: 13px; color: var(--muted); }
.header-tools, .task-buttons { display: flex; align-items: center; gap: 10px; justify-content: flex-end; }
.header-tools { grid-area: 1 / 2 / 3 / 3; }
.header-tools .q-btn { border-radius: 10px; border: 1px solid var(--rule); background: var(--surface); min-height: 40px; }
.header-tools :deep(.q-icon), .task-buttons :deep(.q-icon) { font-size: 18px; margin-right: 6px; }
.recognition, .tasks { border-radius: 16px; box-shadow: 0 3px 10px #28426a0a; }
.recognition {
  padding: 20px 26px 23px;
  background: linear-gradient(110deg, light-dark(#f0f5ff,#202e48), light-dark(#ddecff,#203b5e) 78%, light-dark(#e6e6ff,#2a325c));
  border: 1px solid var(--edge);
  position: relative;
}
.recognition::before {
  content: ""; position: absolute; inset: 0; pointer-events: none;
  background: radial-gradient(#6388dc40 1px, transparent 1.2px) 0 0 / 14px 14px;
  mask-image: linear-gradient(90deg, transparent 45%, black);
}
.recognition h2 { margin: 0 0 13px; display: flex; gap: 10px; align-items: center; font-size: 20px; font-weight: 700; line-height: 1.45; }
.quick-test, .dialog-test { display: grid; grid-template-columns: minmax(0,1fr) auto; gap: 10px; }
.quick-test { position: relative; padding: 5px 5px 5px 16px; }
.quick-test, .tasks { border: 1px solid var(--rule); background: var(--surface); }
.quick-test { border-color: var(--edge); border-radius: 13px; box-shadow: 0 3px 9px #2f5bba0c; }
.quick-test:focus-within { outline: 2px solid var(--q-primary); }
.quick-test :deep(input), .dialog-test :deep(input) { font-size: 16px; }
.quick-test :deep(input::placeholder) { color: var(--muted); opacity: 1; font-size: 15px; }
.quick-test .q-btn { padding: 0 22px; min-height: 42px; font-size: 15px; font-weight: 600; border-radius: 9px; }
.quick-test .wide { margin-left: 10px; }
.dialog-test { margin-bottom: 16px; }
.dialog-test .q-field, .quick-test .q-field { min-width: 0; }
@media (pointer: coarse) {
  .header-tools .q-btn, .task-buttons .q-btn { min-height: 44px; min-width: 44px; }
}
.dialog-test .q-btn { border-radius: 8px; min-width: 68px; }
.tasks { display: grid; grid-template-columns: minmax(0,1fr) auto; align-items: center; margin-top: 20px; overflow: hidden; }
.groups { display: flex; gap: 30px; padding-left: 26px; }
.groups button, thead button { border: none; background: transparent; font: inherit; color: inherit; padding: 0; cursor: pointer; min-height: 28px; }
.groups button { display: flex; align-items: center; gap: 8px; color: var(--muted); min-height: 62px; font-size: 16px; }
.groups button[aria-pressed=true] { color: var(--q-primary); box-shadow: inset 0 -3px currentColor; font-weight: 600; }
.groups span, .status span { display: inline-flex; align-items: center; gap: 6px; border-radius: 7px; font-size: 12px; line-height: 20px; padding: 1px 8px; background: var(--soft); color: var(--muted); }
.groups [aria-pressed=true] span, .run { background: var(--primary-soft); color: var(--q-primary); }
.timezone { padding-right: 26px; font-size: 13px; color: var(--muted); }
.tasks table, .tasks .q-linear-progress { grid-column: 1/-1; }
.tasks table { min-width: 0; width: 100%; border-collapse: collapse; text-align: left; }
th, td { border-top: 1px solid var(--rule); padding: 6px 10px; height: 49px; }
th { font-weight: 500; }
thead th { height: 41px; font-size: 13px; color: var(--muted); background: var(--soft); }
th:first-child { padding-left: 26px; width: 24%; }
th:last-child, .actions { text-align: right; padding-right: 26px; }
.task-name { display: flex; gap: 11px; align-items: center; }
.task-name .q-icon { flex: none; font-size: 18px; padding: 7px; box-sizing: content-box; border-radius: 9px; color: var(--q-primary); background: color-mix(in srgb, currentColor 10%, transparent); }
.task-name [class*="_cleanup"] { color: light-dark(#7953cc,#beabff); }
.task-name .database_statistics, .task-name .douban { color: light-dark(#078e89,#58d3ca); }
.task-name .autoremovetorrents { color: var(--muted); }
.task-name .sync { color: light-dark(#ce771a,#fbb257); }
.status { width: 12%; }
.status span { white-space: nowrap; }
.status span::before { content: ""; width: 6px; height: 6px; background: currentColor; border-radius: 50%; }
.status .enabled { color: light-dark(#078054,#63deb3); background: light-dark(#e9f8f1,#183c32); }
.policy span, .mobile-label { font-size: 13px; color: var(--muted); }
.next { width: 17%; }
.mobile-label { display: none; }
.task-buttons .q-btn { flex: none; white-space: nowrap; min-height: 32px; font-size: 13px; border-radius: 8px; }
.task-buttons .run { padding-inline: 11px; }
.manual .run { color: light-dark(#bb324f,#ff92a4); background: light-dark(#fff0f3,#482633); }
@container services (width < 1080px) {
  .policy span { display: block; }
  th:first-child { width: 28%; padding-left: 16px; }
  th:last-child, .actions { padding-right: 16px; }
  th, td { padding-inline: 6px; font-size: 13px; }
  .task-buttons span { display: none; }
  .task-buttons :deep(.q-icon) { margin: 0; }
  .task-buttons .q-btn:first-child:not(.run) { width: 40px; }
  .groups { padding-left: 16px; }
  .timezone { padding-right: 16px; }
}
@container services (width < 720px) {
  .service-header { margin-bottom: 15px; }
  .service-header h1 { font-size: 23px; }
  .service-header p { grid-column: 1/-1; font-size: 12px; }
  .header-tools { grid-row: 1; gap: 6px; }
  .header-tools .q-btn { min-height: 44px; min-width: 44px; padding: 0 8px; font-size: 13px; }
  .header-tools .q-btn:last-child :deep(.q-icon) { margin: 0; }
  .header-tools .wide, .quick-test .wide { display: none; }
  .recognition { padding: 16px; }
  .recognition h2 { font-size: 18px; }
  .quick-test { grid-template-columns: minmax(0,1fr); background: none; border: 0; box-shadow: none; padding: 0; }
  .quick-test:focus-within { outline: none; }
  .quick-test .q-field { border: 1px solid var(--edge); border-radius: 10px; background: var(--surface); padding: 3px 12px; }
  .quick-test .q-field:focus-within { outline: 2px solid var(--q-primary); }
  .quick-test .q-btn { min-height: 46px; }
  .tasks { display: flex; flex-direction: column; align-items: stretch; margin-top: 16px; }
  .timezone { order: 1; text-align: center; padding: 14px 0; border-top: 1px solid var(--rule); font-size: 12px; }
  .groups { gap: 22px; }
  .groups button { min-height: 55px; font-size: 15px; }
  .tasks table, tbody { display: block; }
  thead { display: none; }
  tr { display: grid; grid-template-columns: minmax(0,1fr) auto; gap: 5px; align-items: center; padding: 14px 15px 10px; border-top: 1px solid var(--rule); }
  .tasks tr > * { display: block; width: auto; height: auto; padding: 0; border: 0; }
  .task-name { font-weight: 600; font-size: 15px; gap: 8px; }
  .task-name .q-icon { padding: 6px; font-size: 16px; }
  .status { justify-self: end; }
  .manual th, .policy, .manual .actions { grid-column: 1/-1; }
  .policy, .next { color: var(--muted); font-size: 12.5px; }
  .policy span, .mobile-label { display: inline; font-size: inherit; }
  .next.unscheduled { display: none; }
  tr:has(.unscheduled) .policy { grid-column: 1; }
  .task-buttons { gap: 4px; }
  .task-buttons .q-btn, .actions :deep(.cleanup-actions .q-btn) { min-height: 44px; min-width: 44px; }
}
@container services (width < 350px) {
  .header-tools .q-btn:first-child :deep(.q-icon) { display: none; }
  .groups { gap: 14px; padding-left: 10px; }
  .groups button { font-size: 14px; gap: 4px; }
  .task-name { font-size: 13px; }
  .mobile-label { display: none; }
}

.tool-dialog { width: min(680px, calc(100vw - 32px)); max-width: none; border-radius: 16px; }
.name-test-dialog { width: min(920px, calc(100vw - 32px)); }
.network-dialog { width: min(760px, calc(100vw - 32px)); }
.name-test-dialog-body { max-height: 75vh; overflow-y: auto; }
.name-test-empty { display: grid; justify-items: center; gap: 8px; padding: 48px 16px; color: var(--text-secondary); text-align: center; }
.dialog-actions { gap: 8px; }
.network-mobile-list { display: none; }
@media (max-width: 599px) {
  .name-test-dialog { display: flex; flex-direction: column; }
  .dialog-test { gap: 8px; }
  .tool-dialog { width: 100%; min-height: 100dvh; border-radius: 0; }
  .name-test-dialog-body { max-height: none; flex: 1; overflow-y: auto; }
  .dialog-actions { position: sticky; bottom: 0; padding: 10px 16px calc(10px + var(--safe-bottom)); background: var(--surface); }
  .dialog-actions :deep(.q-btn) { min-height: 44px; }
  .network-table { display: none; }
  .network-mobile-list { display: block; }
}
</style>
