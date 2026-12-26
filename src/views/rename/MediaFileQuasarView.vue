<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import TransferTaskPanel from '@/components/TransferTaskPanel.vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { doAction } from '@/api'
import PageHeader from '@/components/PageHeader.vue'
import NameTestResult from '@/components/NameTestResult.vue'
import PosterPreview from '@/components/PosterPreview.vue'
import { useModalStore } from '@/stores/modal'
import { nameTest, type NameTestData, type NameTestError } from '@/api/system'
import { getConfig } from '@/api/config'
import { mediaDetail } from '@/api/discovery'
import { createTransferTask, type TransferTask } from '@/api/transferTasks'

interface FileItem {
  path: string
  name: string
  ext: string
  size: string
  type?: string
  has_subdirectories?: boolean | null
}

interface DirectoryNode {
  path: string
  label: string
  lazy: boolean
}

interface SubPathResult {
  code: number
  msg?: string
  message?: string
  count?: number
  data?: FileItem[]
}

interface DownloadDirItem {
  type: string
  category: string
  save_path: string
  container_path: string
  label: string
}

const modal = useModalStore()
const route = useRoute()
const router = useRouter()
let initialDirectory = '/'
let directoryHistoryId = 0
let sourceLocationRequest = 0
const loading = ref(false)
const currentDir = ref('/')
const pathInput = ref('/')
const files = ref<FileItem[]>([])
const pathVisible = ref(false)
const pathSuggestions = ref<FileItem[]>([])
const activeSuggestion = ref(-1)
let suggestionTimer: ReturnType<typeof setTimeout> | undefined
let suggestionRequest = 0
const directoryLoaded = ref(false)
const pendingDirectory = ref('')
const directoryError = ref<{ path: string; message: string; code?: number } | null>(null)
const directoryOffsets = new Map<string, number>()

function getParentDir(p: string): string {
  const idx = p.lastIndexOf('/')
  if (idx <= 0) return '/'
  return p.slice(0, idx)
}

const defaultTransferMode = ref('copy')

onMounted(async () => {
  window.addEventListener('transfer-source', locateTransferSource)
  window.addEventListener('transfer-finished', refreshTransferredDirectory)
  let dirs: DownloadDirItem[] | undefined
  try {
    const res = await getConfig()
    if (res.code === 0) {
      const config = res.config as Record<string, unknown>
      const mode = (config?.pt as Record<string, unknown> | undefined)?.rmt_mode
      if (typeof mode === 'string' && transferModes.some(option => option.value === mode)) defaultTransferMode.value = mode
      dirs = config?.downloaddir as DownloadDirItem[] | undefined
    }
  } catch {
    // 配置不可用时保留默认转移方式
  }
  const state = window.history.state
  if (state?.transferDir) {
    await focusTransferSource(state.transferDir, state.transferSource, false)
    return
  }
  if (typeof state?.fileDirectory === 'string' && route.query.folder) {
    await loadAvailableDirectory(state.fileDirectory)
    return
  }
  const queryPath = route.query.path as string
  if (queryPath) {
    await loadAvailableDirectory(queryPath)
    return
  }
  if (dirs?.[0]?.save_path) {
    await loadAvailableDirectory(getParentDir(dirs[0].save_path))
    return
  }
  load(currentDir.value)
})

onBeforeUnmount(() => {
  closePathSuggestions()
  window.removeEventListener('transfer-source', locateTransferSource)
  window.removeEventListener('transfer-finished', refreshTransferredDirectory)
})

async function refreshTransferredDirectory(event: Event) {
  const task = (event as CustomEvent<TransferTask>).detail
  const current = loading.value ? pendingDirectory.value : currentDir.value
  const directory = current.replace(/[/\\]+$/, '') || '/'
  const inSource = directory === task.source || directory.startsWith(task.source + '/')
  if (!inSource && directory !== task.return_dir) return

  // 来源目录已被清理时，直接打开上级目录并替换失效的历史记录
  const target = inSource && task.state === 'succeeded' && task.return_dir !== task.source
    ? task.return_dir : current
  await loadAvailableDirectory(target, current)
}

// 页面初始化期间任务也可能结束，此时完成事件早于首次目录请求
async function loadAvailableDirectory(target: string, current = target) {
  while (!await load(target)) {
    if (directoryError.value?.path !== target || directoryError.value.code !== 404 || target === '/') return
    target = getParentDir(target.replace(/[/\\]+$/, ''))
  }
  if (target === current) return
  if (initialDirectory === current) initialDirectory = target
  await router.replace({
    name: 'mediafile',
    query: { ...route.query, path: route.query.path ? target : undefined, folder: `${Date.now().toString(36)}-${++directoryHistoryId}` },
    state: { fileDirectory: target, transferDir: null, transferSource: null }
  })
}

function locateTransferSource(event: Event) {
  const task = (event as CustomEvent<{ return_dir: string; source: string; focus_path?: string }>).detail
  void focusTransferSource(task.return_dir, task.focus_path || task.source)
}

async function focusTransferSource(directory: string, source: string, recordHistory = true) {
  const locationRequest = ++sourceLocationRequest
  let candidate = directory
  let loaded = await navigateDirectory(candidate, recordHistory)
  while (!loaded && locationRequest === sourceLocationRequest &&
    directoryError.value?.path === candidate && directoryError.value?.code === 404 && candidate !== '/') {
    const parent = getParentDir(candidate.replace(/[\\/]+$/, ''))
    if (parent === candidate) break
    candidate = parent
    loaded = await navigateDirectory(candidate, recordHistory)
  }
  if (!loaded || locationRequest !== sourceLocationRequest) return
  if (candidate !== directory) modal.info('来源目录已移动，已打开可访问的上级目录')
  await nextTick()
  const rows = Array.from(document.querySelectorAll<HTMLElement>('[data-file-path]'))
  const row = rows.find(candidate => candidate.dataset.filePath === source && candidate.getClientRects().length)
  if (row) {
    row.querySelector<HTMLButtonElement>('.file-name-button')?.focus({ preventScroll: true })
    row.scrollIntoView({ block: 'nearest' })
  } else if (candidate === directory && source !== directory) {
    modal.info('该文件已不在此目录，已打开任务的来源目录')
  }
}

let directoryRequestId = 0

async function load(dir = currentDir.value): Promise<boolean> {
  const target = dir.trim() ? dir : '/'
  closePathSuggestions()
  const requestId = ++directoryRequestId
  const previous = currentDir.value
  loading.value = true
  pendingDirectory.value = target
  directoryError.value = null
  try {
    const res = await doAction<SubPathResult>('get_sub_path', { dir: target, filter: 'ONLYDIR|MEDIAFILE|SUBFILE', strict_directory: true, include_child_directories: true })
    if (requestId !== directoryRequestId) return false
    if (res.code !== 0) {
      directoryError.value = { path: target, message: res.msg || res.message || '获取文件列表失败', code: res.code }
      return false
    }
    if (previous === target) {
      const remaining = new Set((res.data ?? []).map(file => file.path))
      files.value.filter(file => !remaining.has(file.path)).forEach(file => clearRecognition(file.path))
    } else {
      directoryOffsets.set(previous, window.scrollY)
    }
    files.value = res.data ?? []
    currentDir.value = target
    pathInput.value = target
    if (!directoryLoaded.value) initialDirectory = target
    directoryLoaded.value = true
    if (previous !== target) {
      await nextTick()
      if (requestId === directoryRequestId) window.scrollTo(0, directoryOffsets.get(target) ?? 0)
    }
    return requestId === directoryRequestId
  } catch (error) {
    if (requestId === directoryRequestId) {
      directoryError.value = { path: target, message: error instanceof Error ? error.message : '获取文件列表失败' }
    }
    return false
  } finally {
    if (requestId === directoryRequestId) loading.value = false
  }
}

const breadcrumbs = computed(() => {
  const path = currentDir.value.replace(/\\/g, '/')
  const drive = /^[A-Za-z]:/.exec(path)?.[0]
  const parts = (drive ? path.slice(drive.length) : path).split('/').filter(Boolean)
  const crumbs = [{ name: '根目录', path: '/' }]
  let accumulated = drive ?? ''
  if (drive) crumbs.push({ name: drive, path: drive + '/' })
  for (const part of parts) {
    accumulated += '/' + part
    crumbs.push({ name: part, path: accumulated })
  }
  return crumbs
})

watch(() => route.query.folder, () => {
  if (route.name !== 'mediafile') return
  const target = route.query.folder && typeof window.history.state?.fileDirectory === 'string'
    ? window.history.state.fileDirectory : initialDirectory
  if (target !== currentDir.value || (loading.value && pendingDirectory.value !== target)) void load(target)
})

async function navigateDirectory(path: string, recordHistory = true): Promise<boolean> {
  const previous = currentDir.value
  if (!await load(path)) return false
  if (recordHistory && previous !== currentDir.value) {
    await router.push({
      name: 'mediafile',
      query: { ...route.query, folder: `${Date.now().toString(36)}-${++directoryHistoryId}` },
      state: { fileDirectory: currentDir.value }
    })
  }
  return true
}

function goPath(path: string) {
  void navigateDirectory(path)
}

function parentDir() {
  const parent = breadcrumbs.value[breadcrumbs.value.length - 2]
  if (parent) void navigateDirectory(parent.path)
}

const crumbList = ref<HTMLOListElement>()
const collapsedCount = ref(0)
const crumbItems = computed(() => {
  const [root, ...rest] = breadcrumbs.value
  return [root, { name: '…', path: '' }, ...rest]
})

function fitBreadcrumbs() {
  const list = crumbList.value
  if (!list) return
  const widths = Array.from(list.children, item => item.getBoundingClientRect().width)
  const available = list.getBoundingClientRect().width
  const [root, more, ...rest] = widths
  let width = root + rest.reduce((sum, value) => sum + value, 0)
  let count = 0
  if (width > available) {
    width += more
    while (width > available && count < rest.length - 1) width -= rest[count++]
  }
  collapsedCount.value = count
}

let crumbObserver: ResizeObserver | undefined
onMounted(() => {
  crumbObserver = new ResizeObserver(fitBreadcrumbs)
  if (crumbList.value) crumbObserver.observe(crumbList.value)
  document.fonts.addEventListener('loadingdone', fitBreadcrumbs)
})
onBeforeUnmount(() => {
  crumbObserver?.disconnect()
  document.fonts.removeEventListener('loadingdone', fitBreadcrumbs)
})
watch(crumbItems, fitBreadcrumbs, { flush: 'post' })

function openPath() {
  pathVisible.value = true
}

async function copyPath() {
  try {
    await navigator.clipboard.writeText(currentDir.value)
    modal.success('路径已复制')
  } catch {
    modal.info('无法访问剪贴板，可手动选中并复制完整路径')
  }
}

function isDir(f: FileItem): boolean {
  return !f.ext || f.type === 'dir'
}

const childDirectories = computed(() => files.value.filter(isDir))
const directoryFiles = computed(() => files.value.filter(file => !isDir(file)))


function directoryNode(entry: FileItem): DirectoryNode {
  return { path: entry.path, label: entry.name || entry.path, lazy: entry.has_subdirectories !== false }
}

const directoryNodes = computed(() => childDirectories.value.map(directoryNode))

async function loadDirectoryBranch({ node, done, fail }: {
  node: DirectoryNode
  done: (nodes: DirectoryNode[]) => void
  fail: () => void
}) {
  try {
    const result = await doAction<SubPathResult>('get_sub_path', {
      dir: node.path, filter: 'ONLYDIR', strict_directory: true, include_child_directories: true
    })
    if (result.code !== 0) throw new Error(result.msg || result.message || '读取子目录失败')
    done((result.data ?? []).filter(isDir).map(directoryNode))
  } catch (error) {
    fail()
    modal.error(error instanceof Error ? error.message : '读取子目录失败')
  }
}

function closePathSuggestions() {
  clearTimeout(suggestionTimer)
  suggestionRequest += 1
  activeSuggestion.value = -1
  pathSuggestions.value = []
}

function suggestPath(value: string | number | null) {
  pathInput.value = typeof value === 'string' ? value : ''
  closePathSuggestions()
  const path = pathInput.value.replace(/\\/g, '/')
  const lastSlash = path.lastIndexOf('/')
  if (lastSlash < 0 || (!path.startsWith('/') && !/^[A-Za-z]:\//.test(path))) return

  const folder = path.slice(0, lastSlash + 1)
  const prefix = path.slice(lastSlash + 1).toLocaleLowerCase()
  const filter = (entries: FileItem[]) =>
    entries.filter(entry => entry.name.toLocaleLowerCase().startsWith(prefix)).slice(0, 10)

  if (folder.replace(/\/+$/, '') === currentDir.value.replace(/\/+$/, '')) {
    pathSuggestions.value = filter(childDirectories.value)
    return
  }

  const requestId = suggestionRequest
  suggestionTimer = setTimeout(async () => {
    try {
      const res = await doAction<SubPathResult>('get_sub_path', {
        dir: folder, filter: 'ONLYDIR', strict_directory: true
      })
      if (requestId === suggestionRequest && res.code === 0) {
        pathSuggestions.value = filter((res.data ?? []).filter(isDir))
      }
    } catch {
      // 联想失败时仍可直接输入并前往。
    }
  }, 250)
}

function movePathSuggestion(event: KeyboardEvent) {
  if (event.isComposing || !pathSuggestions.value.length) return
  event.preventDefault()
  const last = pathSuggestions.value.length - 1
  if (event.key === 'ArrowDown') activeSuggestion.value = activeSuggestion.value >= last ? 0 : activeSuggestion.value + 1
  else activeSuggestion.value = activeSuggestion.value <= 0 ? last : activeSuggestion.value - 1
  void nextTick(() => {
    const option = document.getElementById(`directory-path-option-${activeSuggestion.value}`)
    const list = option?.parentElement
    if (!option || !list) return
    const row = option.getBoundingClientRect()
    const popup = list.getBoundingClientRect()
    if (row.top < popup.top) list.scrollTop += row.top - popup.top
    else if (row.bottom > popup.bottom) list.scrollTop += row.bottom - popup.bottom
  })
}

function choosePathSuggestion(entry: FileItem) {
  closePathSuggestions()
  pathInput.value = entry.path
  void navigateDirectory(entry.path)
}

function submitPath(event: Event) {
  event.preventDefault()
  const entry = pathSuggestions.value[activeSuggestion.value]
  if (entry) choosePathSuggestion(entry)
  else if (pathInput.value.trim()) void navigateDirectory(pathInput.value)
}

const fileDetailsVisible = ref(false)
const selectedFile = ref<FileItem | null>(null)

function openFileDetails(file: FileItem) {
  selectedFile.value = file
  fileDetailsVisible.value = true
}

function detailNameTest() {
  if (!selectedFile.value) return
  fileDetailsVisible.value = false
  doNameTest(selectedFile.value)
}

function detailTransfer() {
  if (!selectedFile.value) return
  fileDetailsVisible.value = false
  openTransfer(selectedFile.value)
}

function detailRename() {
  if (!selectedFile.value) return
  fileDetailsVisible.value = false
  openRename(selectedFile.value)
}

const renameVisible = ref(false)
const renameTarget = ref('')
const renameNewName = ref('')
const renameOriginal = ref('')
const renameLoading = ref(false)
const renameError = ref('')

function openRename(f: FileItem) {
  renameTarget.value = f.path
  renameNewName.value = f.name
  renameOriginal.value = f.name
  renameError.value = ''
  renameVisible.value = true
}

async function doRename() {
  if (renameLoading.value) return
  renameError.value = ''
  if (!renameNewName.value.trim() || /[\\/]/.test(renameNewName.value) || ['.', '..'].includes(renameNewName.value)) {
    renameError.value = '请输入文件名，不能包含目录分隔符'
    return
  }
  renameLoading.value = true
  try {
    const res = await doAction<{ code: number; msg?: string }>('rename_file', {
      path: renameTarget.value,
      name: renameNewName.value
    })
    if (res.code !== 0) throw new Error(res.msg || '重命名失败')
    clearRecognition(renameTarget.value)
    renameVisible.value = false
    modal.success('重命名成功')
    void load()
  } catch (error) {
    renameError.value = error instanceof Error ? error.message : '重命名失败'
  } finally {
    renameLoading.value = false
  }
}

async function deleteFile(f: FileItem) {
  const ok = await modal.confirm('将永久删除 ' + f.path + '。其他文件和目录将保留。', '删除文件', '删除文件')
  if (!ok) return
  const res = await doAction<{ code: number; msg?: string }>('delete_files', { files: [f.path] })
  if (res.code === 0) {
    modal.success('删除成功')
    clearRecognition(f.path)
    if (!await load() && directoryError.value?.code === 404) {
      await navigateDirectory(getParentDir(currentDir.value))
    }
  } else {
    modal.error(res.msg || '删除失败')
  }
}

const subtitleLoading = reactive<Record<string, boolean>>({})

async function downloadSubtitle(f: FileItem) {
  if (subtitleLoading[f.path]) return
  subtitleLoading[f.path] = true
  try {
    const res = await doAction<{ code: number; msg?: string }>('download_subtitle', { path: f.path, name: f.name })
    if (res.code !== 0) throw new Error(res.msg || '下载字幕失败')
    modal.success(res.msg || '字幕已下载')
    if (getParentDir(f.path) === currentDir.value) void load()
  } catch (error) {
    modal.error(error instanceof Error ? error.message : '下载字幕失败')
  } finally {
    delete subtitleLoading[f.path]
  }
}

const nameTestLoading = ref<Record<string, boolean>>({})
const nameTestResults = reactive<Record<string, NameTestData | NameTestError>>({})
const nameTestRequests = reactive<Record<string, number>>({})

function clearRecognition(path: string) {
  nameTestRequests[path] = (nameTestRequests[path] ?? 0) + 1
  delete nameTestResults[path]
  delete nameTestLoading.value[path]
}

async function doNameTest(f: FileItem) {
  if (nameTestLoading.value[f.path]) return
  const key = f.path
  nameTestLoading.value[key] = true
  const requestId = (nameTestRequests[key] || 0) + 1
  nameTestRequests[key] = requestId
  try {
    const res = await nameTest(f.name)
    if (requestId !== nameTestRequests[key]) return
    nameTestResults[key] = res.code === 0 && res.data ? res.data : { name: res.msg || '识别请求失败，服务未返回具体原因' }
  } catch (error) {
    if (requestId !== nameTestRequests[key]) return
    nameTestResults[key] = { name: error instanceof Error ? error.message : '识别请求失败' }
  } finally {
    if (requestId === nameTestRequests[key]) nameTestLoading.value[key] = false
  }
}

const nameResultVisible = ref(false)
const selectedNameResult = ref<FileItem | null>(null)
const selectedNameTestResult = computed(() => selectedNameResult.value ? nameTestResults[selectedNameResult.value.path] : null)

function openNameResult(file: FileItem) {
  if (!nameTestResults[file.path] || !('title' in nameTestResults[file.path])) return
  selectedNameResult.value = file
  nameResultVisible.value = true
}

function retestSelectedNameResult() {
  if (!selectedNameResult.value) return
  nameResultVisible.value = false
  doNameTest(selectedNameResult.value)
}

const transferVisible = ref(false)
const transferPath = ref('')
const transferOutPath = ref('')
const transferSyncmod = ref('copy')
const transferType = ref('MOV')
const transferTmdb = ref('')
const transferSeason = ref('')
const transferMinFilesize = ref('')
const transferEpFormat = ref('')
const transferEpDetails = ref('')
const transferEpOffset = ref('')
const transferLoading = ref(false)
const taskPanel = ref<InstanceType<typeof TransferTaskPanel>>()
const transferBusy = computed(() => transferLoading.value || taskPanel.value?.busy)

onBeforeRouteLeave(() => {
  if (!transferBusy.value) return
  modal.warning('整理任务尚未结束，请等待任务完成后再离开文件管理')
  return false
})

function warnBeforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault()
  event.returnValue = true
}

watch(transferBusy, (busy, _, onCleanup) => {
  if (!busy) return
  window.addEventListener('beforeunload', warnBeforeUnload)
  onCleanup(() => window.removeEventListener('beforeunload', warnBeforeUnload))
}, { flush: 'sync' })

const transferError = ref('')
const tmdbEditing = ref(false)
const tmdbLookupStatus = ref<'idle' | 'loading' | 'missing' | 'failed'>('idle')
const transferMedia = ref<{ id: string; type: string; title: string; year?: string } | null>(null)
const tmdbLookupType = computed(() => transferType.value === 'MOV' ? 'MOV' : 'TV')
const displayedTmdb = computed(() => {
  const id = transferTmdb.value
  const media = transferMedia.value
  if (tmdbEditing.value || !media || media.id !== id.trim() || media.type !== tmdbLookupType.value) return id
  return `${id.trim()} · ${media.title}${media.year ? `（${media.year}）` : ''}`
})
const tmdbLookupHint = computed(() => {
  if (tmdbLookupStatus.value === 'missing') return '当前媒体类型下未找到此 TMDB ID'
  if (tmdbLookupStatus.value === 'failed') return '无法读取 TMDB 资料，可重新输入或使用查询选择'
  if (tmdbEditing.value && transferMedia.value) {
    const { title, year } = transferMedia.value
    return year ? `${title}（${year}）` : title
  }
  return ''
})

watch([transferVisible, transferTmdb, tmdbLookupType], ([visible, rawId, type], _, onCleanup) => {
  tmdbLookupStatus.value = 'idle'
  if (!visible) {
    tmdbEditing.value = false
    return
  }
  const id = rawId.trim()
  if (transferMedia.value?.id === id && transferMedia.value.type === type) return
  transferMedia.value = null
  if (!/^[1-9]\d{0,18}$/.test(id)) return

  tmdbLookupStatus.value = 'loading'
  let current = true
  const timer = setTimeout(async () => {
    try {
      const result = await mediaDetail(type, id)
      if (!current) return
      if (result.code === 0 && result.data?.title) {
        transferMedia.value = { id, type, title: result.data.title, year: result.data.year }
        tmdbLookupStatus.value = 'idle'
      } else {
        tmdbLookupStatus.value = 'missing'
      }
    } catch {
      if (current) tmdbLookupStatus.value = 'failed'
    }
  }, 350)
  onCleanup(() => {
    current = false
    clearTimeout(timer)
  })
})

function updateTransferTmdb(value: string | number | null) {
  transferTmdb.value = value == null ? '' : String(value)
}

const transferModes = [
  { label: '硬链接', value: 'link' },
  { label: '软链接', value: 'softlink' },
  { label: '复制', value: 'copy' },
  { label: '移动', value: 'move' },
  { label: 'Rclone复制', value: 'rclonecopy' },
  { label: 'Rclone移动', value: 'rclone' },
  { label: 'rustfs复制', value: 'rustfscopy' },
  { label: 'rustfs移动', value: 'rustfs' }
]
const transferTypeOptions = [
  { label: '电影', value: 'MOV', icon: '/static/img/movie.png' },
  { label: '电视剧', value: 'TV', icon: '/static/img/live_tv.png' },
  { label: '动漫', value: 'ANIME', icon: '/static/img/animation.png' }
]
const seasonOptions = Array.from({ length: 51 }, (_, i) => ({ label: '第' + i + '季', value: String(i) }))

function selectTransferType(value: string) {
  transferType.value = value
  if (value === 'MOV') {
    transferSeason.value = ''
    transferEpFormat.value = ''
    transferEpDetails.value = ''
    transferEpOffset.value = ''
  }
}

let transferRequestId = ''
let transferRequestParams = ''

function resetTransfer(path: string) {
  transferPath.value = path
  transferOutPath.value = ''
  transferSyncmod.value = defaultTransferMode.value
  transferType.value = 'MOV'
  transferTmdb.value = ''
  transferMedia.value = null
  tmdbEditing.value = false
  transferSeason.value = ''
  transferMinFilesize.value = ''
  transferEpFormat.value = ''
  transferEpDetails.value = ''
  transferEpOffset.value = ''
  transferError.value = ''
  transferVisible.value = true
}

function openTransfer(f: FileItem) {
  resetTransfer(f.path)
}

function openTransferAll() {
  resetTransfer(currentDir.value)
}

async function doTransfer() {
  if (transferLoading.value) return
  transferError.value = ''
  if (!transferPath.value.trim()) transferError.value = '请输入来源路径'
  else if (transferTmdb.value.trim() && !/^[1-9]\d{0,18}$/.test(transferTmdb.value.trim())) transferError.value = 'TMDB ID 必须为正整数'
  else if (transferMinFilesize.value && !/^\d+$/.test(transferMinFilesize.value.trim())) transferError.value = '最小文件大小必须为非负整数，单位为 MB'
  else if (transferEpDetails.value && !/^\d{1,5}([,-]\d{1,5})?$/.test(transferEpDetails.value)) transferError.value = '起始集或终止集格式错误'
  else if (transferEpOffset.value && !/^-?\d{1,5}$/.test(transferEpOffset.value)) transferError.value = '集数偏移必须为整数'
  else if ((transferEpDetails.value || transferEpOffset.value) && !transferEpFormat.value.includes('{ep}')) transferError.value = '设置集数范围或偏移时，定位格式必须包含 {ep}'
  if (transferError.value) return

  const params: Record<string, string> = {
    inpath: transferPath.value,
    syncmod: transferSyncmod.value,
    type: transferType.value
  }
  if (transferOutPath.value) params.outpath = transferOutPath.value
  if (transferTmdb.value.trim()) params.tmdb = transferTmdb.value.trim()
  if (transferSeason.value) params.season = transferSeason.value
  if (transferMinFilesize.value) params.min_filesize = transferMinFilesize.value
  if (transferEpFormat.value) params.episode_format = transferEpFormat.value
  if (transferEpDetails.value) params.episode_details = transferEpDetails.value
  if (transferEpOffset.value) params.episode_offset = transferEpOffset.value
  const payload = JSON.stringify(params)
  if (!transferRequestId || transferRequestParams !== payload) {
    transferRequestId = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`
    transferRequestParams = payload
  }
  transferLoading.value = true
  try {
    const taskId = await createTransferTask(params, transferRequestId)
    taskPanel.value?.track(taskId)
    transferRequestId = ''
    transferVisible.value = false
    modal.success('整理任务已受理')
  } catch (error) {
    transferError.value = error instanceof Error ? error.message : '提交整理失败'
  } finally {
    transferLoading.value = false
  }
}

interface HardlinkFile {
  file: string
  filename: string
  filepath: string
}

const hardlinkVisible = ref(false)
const hardlinkLoading = ref(false)
const hardlinkDir = ref('')
const hardlinkResults = ref<Record<string, HardlinkFile[]>>({})
const hardlinkSearchDirVisible = ref(false)
const hardlinkPendingFiles = ref<string[]>([])

function openHardlink(f: FileItem) {
  hardlinkPendingFiles.value = [f.path]
  hardlinkDir.value = currentDir.value === '/' ? '/' + f.path.split('/')[1] : currentDir.value
  hardlinkSearchDirVisible.value = true
}

function openHardlinkAll() {
  const filePaths = files.value.filter((f) => !isDir(f)).map((f) => f.path)
  if (filePaths.length === 0) return modal.warning('当前目录下没有文件')
  hardlinkPendingFiles.value = filePaths
  hardlinkDir.value = currentDir.value === '/' ? '/' : currentDir.value
  hardlinkSearchDirVisible.value = true
}

async function doHardlinkSearch() {
  if (!hardlinkDir.value) return modal.warning('请填写查找目录')
  hardlinkSearchDirVisible.value = false
  hardlinkLoading.value = true
  hardlinkVisible.value = true
  try {
    const res = await doAction<{ code: number; data: Record<string, HardlinkFile[]> }>('find_hardlinks', {
      files: hardlinkPendingFiles.value,
      dir: hardlinkDir.value
    })
    if (res.code !== 0) throw new Error('查询硬链接失败')
    if (res.data && Object.keys(res.data).length > 0) {
      hardlinkResults.value = res.data
      hardlinkSelected.value = new Set()
    } else {
      hardlinkResults.value = {}
      modal.success('查询成功，但未找到硬链接文件')
      hardlinkVisible.value = false
    }
  } catch (error) {
    modal.error(error instanceof Error ? error.message : '查询硬链接失败')
    hardlinkVisible.value = false
    hardlinkSearchDirVisible.value = true
  } finally {
    hardlinkLoading.value = false
  }
}

interface TmdbSearchItem {
  tmdb_id: string | number
  title: string
  year: string
  type: string
  image: string
  overview: string
  link: string
}

const tmdbSearchVisible = ref(false)
const tmdbSearchKeyword = ref('')
const tmdbSearchResults = ref<TmdbSearchItem[]>([])
const tmdbSearchSelected = ref('')
const tmdbSearchStatus = ref<'idle' | 'loading' | 'ready' | 'failed'>('idle')
let tmdbSearchRequest = 0

function tmdbSearchKey(item: TmdbSearchItem) {
  return `${item.type}:${item.tmdb_id}`
}

function searchTmdb() {
  tmdbSearchKeyword.value = ''
  tmdbSearchResults.value = []
  tmdbSearchSelected.value = ''
  tmdbSearchStatus.value = 'idle'
  transferVisible.value = false
  tmdbSearchVisible.value = true
}

async function doTmdbSearch() {
  const keyword = tmdbSearchKeyword.value.trim()
  if (!keyword) return
  const requestId = ++tmdbSearchRequest
  tmdbSearchStatus.value = 'loading'
  tmdbSearchSelected.value = ''
  try {
    const res = await doAction<{ code: number; result: TmdbSearchItem[] }>('search_media_infos', {
      keyword, searchtype: 'tmdb', literal_title: true
    })
    if (requestId !== tmdbSearchRequest) return
    if (res.code !== 0) throw new Error('TMDB 查询失败')
    tmdbSearchResults.value = res.result ?? []
    tmdbSearchStatus.value = 'ready'
  } catch {
    if (requestId === tmdbSearchRequest) tmdbSearchStatus.value = 'failed'
  }
}

function confirmTmdbSearch() {
  const selected = tmdbSearchResults.value.find(item => tmdbSearchKey(item) === tmdbSearchSelected.value)
  if (selected) {
    transferTmdb.value = String(selected.tmdb_id)
    transferType.value = selected.type === '电影' ? 'MOV' : selected.type === '动漫' ? 'ANIME' : 'TV'
    transferMedia.value = { id: transferTmdb.value, type: tmdbLookupType.value, title: selected.title, year: selected.year }
    tmdbEditing.value = false
    if (transferType.value === 'MOV') {
      transferSeason.value = ''
      transferEpFormat.value = ''
      transferEpDetails.value = ''
      transferEpOffset.value = ''
    }
  }
  tmdbSearchVisible.value = false
  transferVisible.value = true
}

function cancelTmdbSearch() {
  tmdbSearchRequest += 1
  tmdbSearchVisible.value = false
  transferVisible.value = true
}

function onTmdbPosterError(e: Event) {
  (e.target as HTMLImageElement).src = '/no-image.png'
}

const hardlinkSelected = ref<Set<string>>(new Set())

function toggleHardlinkSelect(file: string) {
  const next = new Set(hardlinkSelected.value)
  if (next.has(file)) next.delete(file)
  else next.add(file)
  hardlinkSelected.value = next
}

const allHardlinkFiles = computed(() => Object.values(hardlinkResults.value).flat().map((h) => h.file))
const allHardlinkSelected = computed(() => allHardlinkFiles.value.length > 0 && allHardlinkFiles.value.every((f) => hardlinkSelected.value.has(f)))

function selectAllHardlinks() {
  hardlinkSelected.value = new Set(allHardlinkFiles.value)
}

function unselectAllHardlinks() {
  hardlinkSelected.value = new Set()
}

function invertHardlinkSelect() {
  const next = new Set<string>()
  for (const file of allHardlinkFiles.value) {
    if (!hardlinkSelected.value.has(file)) next.add(file)
  }
  hardlinkSelected.value = next
}

async function deleteSelectedHardlinks() {
  const selected = Array.from(hardlinkSelected.value)
  if (selected.length === 0) return modal.warning('没有硬链接文件被选中')
  const ok = await modal.confirm(`仅删除以下 ${selected.length} 个链接，保留其他文件和目录。
${selected.join('、 ')}`, '删除硬链接', '删除所选链接')
  if (!ok) return
  const res = await doAction<{ code: number; msg?: string; results?: Array<{ path: string; ok: boolean }> }>('delete_files', { files: selected })
  if (res.code === 0) {
    modal.success('删除成功')
    hardlinkVisible.value = false
  } else {
    if (res.results) {
      const removed = new Set(res.results.filter(item => item.ok).map(item => item.path))
      for (const [key, links] of Object.entries(hardlinkResults.value)) {
        hardlinkResults.value[key] = links.filter(link => !removed.has(link.file))
      }
      hardlinkSelected.value = new Set(selected.filter(path => !removed.has(path)))
    }
    modal.error(res.msg || '删除失败')
  }
}
</script>

<template>
  <div class="mediafile page-shell">
    <Teleport to="body"><TransferTaskPanel ref="taskPanel" /></Teleport>
    <PageHeader title="文件管理" />

    <section class="path-card" aria-label="当前目录">
      <q-btn flat round icon="arrow_upward" aria-label="上一级" :disable="currentDir === '/'" @click="parentDir" />
      <nav class="path-crumbs" aria-label="目录层级">
        <ol ref="crumbList">
          <li v-for="(crumb, index) in crumbItems" :key="crumb.path"
            :class="{ 'crumb-hidden': index === 1 ? !collapsedCount : index > 1 && index <= collapsedCount + 1 }">
            <q-icon v-if="index" name="chevron_right" aria-hidden="true" />
            <q-btn v-if="crumb.path === ''" flat dense label="…" aria-label="查看中间目录" @click="openPath" />
            <span v-else-if="crumb.path === currentDir" aria-current="location">{{ crumb.name }}</span>
            <q-btn v-else flat dense no-caps :label="crumb.name" @click="goPath(crumb.path)" />
          </li>
        </ol>
      </nav>
      <q-btn flat round icon="content_copy" aria-label="复制当前路径" @click="copyPath" />
      <form class="direct-path-entry" @submit="submitPath">
        <div class="path-combobox">
          <q-input :model-value="pathInput" outlined dense label="目录路径" autocomplete="off"
            autocapitalize="off" spellcheck="false" role="combobox" aria-autocomplete="list"
            :aria-expanded="Boolean(pathSuggestions.length)"
            :aria-controls="pathSuggestions.length ? 'directory-path-options' : undefined"
            :aria-activedescendant="activeSuggestion >= 0 ? `directory-path-option-${activeSuggestion}` : undefined"
            @update:model-value="suggestPath" @blur="closePathSuggestions"
            @keydown.down="movePathSuggestion" @keydown.up="movePathSuggestion"
            @keydown.esc.stop="closePathSuggestions" />
          <ul v-if="pathSuggestions.length" id="directory-path-options" class="path-suggestions"
            role="listbox" aria-label="目录联想">
            <li v-for="(entry, index) in pathSuggestions" :id="`directory-path-option-${index}`" :key="entry.path"
              role="option" :aria-selected="index === activeSuggestion"
              @pointerdown.prevent @click="choosePathSuggestion(entry)">
              <q-icon name="folder" aria-hidden="true" />
              <span>{{ entry.name }}</span>
            </li>
          </ul>
        </div>
        <q-btn unelevated color="primary" type="submit" label="前往" :disable="!pathInput.trim()" />
        <q-btn flat type="button" icon="refresh" label="刷新" :loading="loading && pendingDirectory === currentDir" @click="load()" />
      </form>
    </section>

    <q-banner v-if="directoryError" class="directory-error" aria-live="polite" inline-actions>
      {{ directoryError.message }} · {{ directoryError.path }}
      <template #action><q-btn flat label="重试" @click="navigateDirectory(directoryError.path)" /></template>
    </q-banner>
    <div class="directory-progress" role="status">
      <template v-if="loading">正在读取 {{ pendingDirectory }}</template>
    </div>

    <div class="file-browser">
      <section class="dir-panel" aria-labelledby="file-directory-title" :aria-busy="loading">
        <header class="browser-heading">
          <q-icon name="folder" class="folder-icon" size="22px" aria-hidden="true" />
          <h2 id="file-directory-title">目录</h2>
          <q-btn flat color="primary" icon="arrow_upward" label="上级" class="directory-up"
            :disable="currentDir === '/'" @click="parentDir" />
        </header>
        <div v-if="loading && !directoryLoaded" class="directory-skeleton" aria-hidden="true">
          <q-skeleton v-for="row in 3" :key="row" type="rect" height="44px" />
        </div>
        <p v-else-if="directoryLoaded && !childDirectories.length" class="directory-empty">没有子目录</p>
        <div v-else class="directory-list">
          <q-tree :key="currentDir" :nodes="directoryNodes" node-key="path" no-connectors no-transition
            @lazy-load="loadDirectoryBranch">
            <template #default-header="{ node }">
              <button type="button" class="directory-link" @click.stop="navigateDirectory(node.path)">
                <q-icon name="folder" class="folder-icon" size="22px" aria-hidden="true" />
                <span>{{ node.label }}</span>
                <q-tooltip class="file-path-tooltip">{{ node.label }}</q-tooltip>
              </button>
            </template>
          </q-tree>
        </div>
      </section>

      <section class="file-panel" aria-labelledby="file-list-title" :aria-busy="loading">
        <header class="browser-heading">
          <h2 id="file-list-title">文件</h2>
          <span v-if="directoryLoaded" class="muted">{{ directoryFiles.length }} 项</span>
          <div class="file-heading-actions" role="group" aria-label="当前目录操作">
            <q-btn flat icon="link" label="查硬链接" aria-label="查询当前目录硬链接" :disable="!directoryLoaded" @click="openHardlinkAll" />
            <q-btn unelevated color="primary" icon="upload" label="转移当前目录" :disable="!directoryLoaded" @click="openTransferAll" />
          </div>
        </header>
        <div v-if="loading && !directoryLoaded" class="directory-skeleton" aria-hidden="true">
          <q-skeleton v-for="row in 4" :key="row" type="rect" height="44px" />
        </div>
        <div v-else-if="directoryLoaded && !directoryFiles.length" class="empty-state">此目录没有可显示的媒体或字幕文件</div>
        <ul v-else class="file-list">
          <li v-for="row in directoryFiles" :key="row.path" class="file-card" :data-file-path="row.path" tabindex="-1">
            <div class="file-top">
              <button class="file-name-button" type="button" @click="openFileDetails(row)">
                <q-icon name="description" size="22px" aria-hidden="true" />
                <span>
                  {{ row.name }}
                  <q-tooltip class="file-path-tooltip">查看文件详情：{{ row.path }}</q-tooltip>
                </span>
              </button>
              <span v-if="row.size" class="file-size">{{ row.size }}</span>
              <span v-if="subtitleLoading[row.path]" class="muted" role="status">正在下载字幕…</span>
              <div class="file-ops">
                <q-btn flat color="primary" icon="handyman" label="识别" :loading="nameTestLoading[row.path]" @click="doNameTest(row)" />
                <q-btn flat color="primary" icon="upload" label="转移" class="wide-file-action" @click="openTransfer(row)" />
                <q-btn flat color="primary" icon="subtitles" label="字幕" class="wide-file-action"
                  :loading="subtitleLoading[row.path]" @click="downloadSubtitle(row)" />
                <q-btn flat color="primary" icon="link" label="硬链接" class="wide-file-action" @click="openHardlink(row)" />
                <q-btn flat color="primary" icon="edit" label="重命名" class="wide-file-action" @click="openRename(row)" />
                <q-btn flat round icon="more_horiz" :aria-label="`更多操作：${row.name}`">
                  <q-menu>
                    <q-list class="file-menu" aria-label="文件操作">
                      <q-item-label header>{{ row.name }}</q-item-label>
                      <q-item clickable v-close-popup @click="openTransfer(row)"><q-item-section>转移</q-item-section></q-item>
                      <q-item clickable v-close-popup :disable="subtitleLoading[row.path]" @click="downloadSubtitle(row)">
                        <q-item-section>{{ subtitleLoading[row.path] ? '正在下载字幕…' : '下载字幕' }}</q-item-section>
                      </q-item>
                      <q-item clickable v-close-popup @click="openHardlink(row)"><q-item-section>查询硬链接</q-item-section></q-item>
                      <q-item clickable v-close-popup @click="openRename(row)"><q-item-section>重命名</q-item-section></q-item>
                      <q-separator />
                      <q-item clickable v-close-popup class="text-negative" @click="deleteFile(row)"><q-item-section>删除文件</q-item-section></q-item>
                    </q-list>
                  </q-menu>
                </q-btn>
              </div>
            </div>
            <div v-if="nameTestLoading[row.path]" class="recognition-loading" role="status">
              <q-spinner-dots color="primary" size="20px" />
              <span>{{ nameTestResults[row.path] ? '上次结果 · 正在重新识别' : '正在识别…' }}</span>
            </div>
            <NameTestResult v-if="nameTestResults[row.path]" :result="nameTestResults[row.path]" :input="row.name"
              :source="row.path" compact @open-details="openNameResult(row)" />
          </li>
        </ul>
      </section>
    </div>

    <q-dialog v-model="pathVisible" :maximized="$q.screen.lt.sm">
      <q-card class="dialog-card">
        <q-card-section class="dialog-title">
          <h2 class="dialog-heading">目录路径</h2>
          <q-btn v-close-popup flat round icon="close" aria-label="关闭路径面板" />
        </q-card-section>
        <q-card-section class="dialog-body">
          <nav aria-label="完整目录层级">
            <ol class="path-levels">
              <li v-for="crumb in breadcrumbs" :key="crumb.path">
                <span v-if="crumb.path === currentDir" aria-current="location">{{ crumb.name }}</span>
                <q-btn v-else flat no-caps :label="crumb.name" @click="async () => { if (await navigateDirectory(crumb.path)) pathVisible = false }" />
              </li>
            </ol>
          </nav>
          <p class="full-directory-path">{{ currentDir }}</p>
          <q-btn flat icon="content_copy" label="复制完整路径" @click="copyPath" />
        </q-card-section>
      </q-card>
    </q-dialog>

    <q-dialog v-model="nameResultVisible" :maximized="$q.screen.lt.sm" :full-width="!$q.screen.lt.sm">
      <q-card class="name-result-dialog result-dialog-card">
        <q-card-section class="dialog-title"><div class="text-h6">名称识别结果</div><q-space /><q-btn flat round dense icon="close" aria-label="关闭" v-close-popup /></q-card-section>
        <q-separator />
        <q-card-section class="name-result-dialog-body">
          <NameTestResult v-if="selectedNameResult && selectedNameTestResult" :result="selectedNameTestResult" :input="selectedNameResult.name" :source="selectedNameResult.path" />
        </q-card-section>
        <q-separator />
        <q-card-actions align="right"><q-btn flat label="关闭" v-close-popup /><q-btn color="primary" unelevated icon="refresh" label="重新识别" @click="retestSelectedNameResult" /></q-card-actions>
      </q-card>
    </q-dialog>

    <q-dialog v-model="fileDetailsVisible" :maximized="$q.screen.lt.sm" :full-width="!$q.screen.lt.sm">
      <q-card class="file-detail-dialog">
        <q-card-section class="dialog-title"><div class="text-h6">文件详情</div><q-space /><q-btn flat round dense icon="close" aria-label="关闭" v-close-popup /></q-card-section>
        <q-separator />
        <q-card-section v-if="selectedFile" class="file-detail-body">
          <div class="detail-heading"><q-icon name="description" color="primary" size="28px" /><div class="detail-name" :title="selectedFile.name">{{ selectedFile.name }}</div></div>
          <div class="detail-grid"><div><span class="field-label">完整路径</span><span class="detail-value" :title="selectedFile.path">{{ selectedFile.path }}</span></div><div><span class="field-label">大小</span><span class="detail-value">{{ selectedFile.size || '未返回' }}</span></div><div><span class="field-label">类型</span><span class="detail-value">{{ selectedFile.ext || selectedFile.type || '未返回' }}</span></div></div>
          <NameTestResult v-if="nameTestResults[selectedFile.path]" :result="nameTestResults[selectedFile.path]" :input="selectedFile.name" :source="selectedFile.path" compact @open-details="openNameResult(selectedFile)" />
          <div v-else class="detail-recognition-hint"><q-icon name="info_outline" /><span>可在此查看文件信息，或直接开始名称识别。</span></div>
        </q-card-section>
        <q-separator />
        <q-card-actions align="right"><q-btn flat label="关闭" v-close-popup /><q-btn flat color="primary" icon="handyman" label="识别" @click="detailNameTest" /><q-btn flat color="primary" icon="edit" label="重命名" @click="detailRename" /><q-btn color="primary" unelevated icon="upload" label="转移" @click="detailTransfer" /></q-card-actions>
      </q-card>
    </q-dialog>

    <q-dialog v-model="transferVisible" :maximized="$q.screen.lt.sm" :persistent="transferLoading">
      <q-card class="dialog-card wide-dialog transfer-dialog">
        <q-card-section class="dialog-title">
          <h2 class="dialog-heading">自定义识别转移</h2>
          <q-btn flat round icon="close" aria-label="关闭整理表单" :disable="transferLoading" v-close-popup />
        </q-card-section>
        <q-separator />
        <q-form @submit.prevent="doTransfer">
          <q-card-section class="dialog-body">
            <div v-if="transferError" class="directory-error" role="alert">{{ transferError }}</div>
            <q-input v-model="transferPath" outlined dense label="来源路径" required class="q-mb-md" />
            <q-input v-model="transferOutPath" outlined dense label="目标目录" placeholder="留空则转移至媒体库" class="q-mb-md" />
            <q-select v-model="transferSyncmod" outlined dense label="转移方式" :options="transferModes" emit-value map-options class="q-mb-md" />
            <div class="transfer-type-selector q-mb-md">
              <span class="transfer-type-label">类型</span>
              <div class="transfer-type-buttons">
                <q-btn
                  v-for="option in transferTypeOptions"
                  :key="option.value"
                  outline
                  no-caps
                  :color="transferType === option.value ? 'primary' : 'grey-4'"
                  :text-color="transferType === option.value ? 'primary' : 'grey-8'"
                  :class="{ 'is-selected': transferType === option.value }"
                  :aria-pressed="transferType === option.value"
                  class="transfer-type-button"
                  @click="selectTransferType(option.value)"
                >
                  <img :src="option.icon" alt="" class="transfer-type-icon" />
                  <span>{{ option.label }}</span>
                </q-btn>
              </div>
            </div>
            <q-input :model-value="displayedTmdb" outlined dense label="TMDB ID" placeholder="留空自动识别"
              :title="displayedTmdb" :loading="tmdbLookupStatus === 'loading'" :hint="tmdbLookupHint" class="q-mb-md"
              @focus="tmdbEditing = true" @blur="tmdbEditing = false" @update:model-value="updateTransferTmdb">
              <template #append><q-btn flat dense color="primary" label="查询" type="button" @click="searchTmdb" /></template>
            </q-input>
            <q-select v-if="transferType !== 'MOV'" v-model="transferSeason" outlined dense label="季" :options="seasonOptions" emit-value map-options />
            <q-banner dense rounded class="q-mb-md" role="status">
              手动整理可能替换媒体库中已有的同名影片。
              <span v-if="['move', 'rclone', 'rustfs'].includes(transferSyncmod)">成功移动后源文件不再保留。</span>
              <span v-if="transferTmdb.trim()">转移目录时，符合附带规则的文件也会按所选方式转移，重名自动编号。</span>
            </q-banner>
            <q-expansion-item icon="tune" label="高级选项" class="transfer-advanced">
              <div class="advanced-fields">
                <q-input v-model="transferMinFilesize" outlined label="最小文件大小（MB）" hint="留空使用默认值，填 0 则不按大小筛选" />
                <template v-if="transferType !== 'MOV'">
                  <q-input v-model="transferEpFormat" outlined label="集数定位格式" hint="例如 S{season}E{ep}，其中 {ep} 表示集号" />
                  <div class="form-row">
                    <q-input v-model="transferEpDetails" outlined label="起始集与终止集" hint="如 1、1,2 或 1-2" />
                    <q-input v-model="transferEpOffset" outlined label="集数偏移" hint="如识别为第 11 集、实际为第 1 集，填 -10" />
                  </div>
                </template>
              </div>
            </q-expansion-item>
          </q-card-section>
          <q-separator />
          <q-card-actions align="right" class="transfer-footer">
            <q-btn flat label="取消" :disable="transferLoading" v-close-popup />
            <q-btn color="primary" label="转移" type="submit" :loading="transferLoading" />
          </q-card-actions>
        </q-form>
      </q-card>
    </q-dialog>

    <q-dialog v-model="tmdbSearchVisible" :maximized="$q.screen.lt.sm" persistent>
      <q-card class="dialog-card tmdb-dialog">
        <q-card-section class="dialog-title"><h2 class="dialog-heading">选择 TMDB 媒体</h2><q-btn flat round icon="arrow_back" aria-label="返回整理表单" @click="cancelTmdbSearch" /></q-card-section>
        <q-separator />
        <q-card-section>
          <q-form class="search-row" @submit.prevent="doTmdbSearch">
            <q-input v-model="tmdbSearchKeyword" outlined dense class="col" label="媒体名称" />
            <q-btn color="primary" icon="search" label="搜索" type="submit" :loading="tmdbSearchStatus === 'loading'" />
          </q-form>
          <p v-if="tmdbSearchStatus === 'failed'" class="directory-error" role="alert">TMDB 查询失败，请重试。</p>
          <q-list v-if="tmdbSearchStatus === 'ready' && tmdbSearchResults.length" bordered separator class="tmdb-list q-mt-md">
            <q-item v-for="item in tmdbSearchResults" :key="tmdbSearchKey(item)" clickable :active="tmdbSearchSelected === tmdbSearchKey(item)" active-class="tmdb-selected" @click="tmdbSearchSelected = tmdbSearchKey(item)">
              <q-item-section side><q-radio v-model="tmdbSearchSelected" :val="tmdbSearchKey(item)" /></q-item-section>
              <q-item-section avatar><PosterPreview :src="item.image || '/no-image.png'" ratio="0.72" width="50px" @error="onTmdbPosterError" /></q-item-section>
              <q-item-section><q-item-label class="text-weight-medium">{{ item.title }} ({{ item.year }}) · {{ item.type }}</q-item-label><q-item-label caption lines="3">{{ item.overview || '暂无简介' }}</q-item-label></q-item-section>
            </q-item>
          </q-list>
          <div v-else-if="tmdbSearchStatus === 'ready'" class="empty-state compact"><q-icon name="search_off" size="40px" color="grey-5" /><div>未找到相关信息</div></div>
        </q-card-section>
        <q-separator />
        <q-card-actions align="right"><q-btn flat label="取消" @click="cancelTmdbSearch" /><q-btn color="primary" label="确定" :disable="!tmdbSearchSelected" @click="confirmTmdbSearch" /></q-card-actions>
      </q-card>
    </q-dialog>

    <q-dialog v-model="hardlinkSearchDirVisible">
      <q-card class="dialog-card small-dialog">
        <q-card-section class="dialog-title"><div class="text-h6">硬链接查询</div><q-btn v-close-popup flat round dense icon="close" aria-label="关闭" /></q-card-section>
        <q-card-section><q-input v-model="hardlinkDir" outlined autofocus label="查找目录" placeholder="选择路径" @keyup.enter="doHardlinkSearch" /></q-card-section>
        <q-card-actions align="right"><q-btn flat label="取消" v-close-popup /><q-btn color="primary" label="确定" @click="doHardlinkSearch" /></q-card-actions>
      </q-card>
    </q-dialog>

    <q-dialog v-model="hardlinkVisible" :maximized="$q.screen.lt.sm" persistent>
      <q-card class="dialog-card hardlink-dialog">
        <q-card-section class="dialog-title"><div class="text-h6">硬链接文件</div><q-btn v-close-popup flat round dense icon="close" aria-label="关闭" /></q-card-section>
        <q-separator />
        <q-card-section class="hardlink-body">
          <q-inner-loading :showing="hardlinkLoading"><q-spinner color="primary" size="40px" /></q-inner-loading>
          <div v-if="!hardlinkLoading && !allHardlinkFiles.length" class="empty-state compact">暂无数据</div>
          <div v-for="(links, file) in hardlinkResults" :key="file" class="hl-group">
            <div class="hl-file-title">{{ file }}</div>
            <q-list separator>
              <q-item v-for="h in links" :key="h.file" dense>
                <q-item-section side><q-checkbox :aria-label="`选择 ${h.filepath}`" :model-value="hardlinkSelected.has(h.file)" @update:model-value="toggleHardlinkSelect(h.file)" /></q-item-section>
                <q-item-section><q-item-label><q-icon name="link" class="q-mr-xs" />{{ h.filename }}</q-item-label><q-item-label caption>{{ h.filepath }}</q-item-label></q-item-section>
              </q-item>
            </q-list>
          </div>
        </q-card-section>
        <q-separator />
        <q-card-actions class="hardlink-actions">
          <div class="row items-center q-gutter-sm"><q-btn flat dense color="primary" :label="allHardlinkSelected ? '全不选' : '全选'" @click="allHardlinkSelected ? unselectAllHardlinks() : selectAllHardlinks()" /><q-btn flat dense color="primary" label="反选" @click="invertHardlinkSelect" /><span class="text-caption text-grey-7">已选 {{ hardlinkSelected.size }} / {{ allHardlinkFiles.length }} 项</span></div>
          <q-btn color="negative" label="批量删除" icon="delete" :disable="hardlinkSelected.size === 0" @click="deleteSelectedHardlinks" />
        </q-card-actions>
      </q-card>
    </q-dialog>

    <q-dialog v-model="renameVisible" :persistent="renameLoading">
      <q-card class="dialog-card small-dialog">
        <q-card-section class="dialog-title"><h2 class="dialog-heading">重命名文件</h2></q-card-section>
        <q-form @submit.prevent="doRename">
          <q-card-section>
            <p class="full-directory-path">原名称　{{ renameOriginal }}</p>
            <q-input v-model="renameNewName" outlined label="新的文件名"
              :error="Boolean(renameError)" :error-message="renameError" />
          </q-card-section>
          <q-card-actions align="right">
            <q-btn flat label="取消" :disable="renameLoading" v-close-popup />
            <q-btn color="primary" label="保存" type="submit" :loading="renameLoading" />
          </q-card-actions>
        </q-form>
      </q-card>
    </q-dialog>
  </div>
</template>

<style scoped>
.mediafile { max-inline-size: 100rem; min-inline-size: 0; margin-inline: auto; container-type: inline-size; }
.path-card, .dir-panel, .file-panel {
  border: 1px solid var(--border-subtle);
  border-radius: 0.75rem;
  background: var(--surface);
}
.path-card { display: flex; align-items: center; flex-wrap: wrap; padding: 0.375rem 0.5rem; gap: 0.375rem; }
.path-card :deep(.q-btn), .file-ops :deep(.q-btn), .direct-path-entry :deep(.q-btn), .transfer-footer :deep(.q-btn) { min-block-size: 44px; }
.path-crumbs { flex: 1; min-inline-size: 0; }
.path-crumbs ol, .path-levels { display: flex; align-items: center; flex-wrap: wrap; list-style: none; margin: 0; padding: 0; }
.path-crumbs li { display: flex; align-items: center; gap: 0.25rem; min-inline-size: 0; max-inline-size: 100%; }
.path-crumbs ol { position: relative; overflow: clip; overflow-clip-margin: 4px; }
.path-crumbs li.crumb-hidden { position: absolute; inset: 0 auto auto 0; visibility: hidden; }
.path-crumbs li:not(:last-child) { inline-size: max-content; max-inline-size: none; }
.path-crumbs span, .path-levels span { padding: 0.5rem; font-weight: 600; overflow-wrap: anywhere; }
.path-crumbs :deep(.q-btn), .path-levels :deep(.q-btn) { max-inline-size: 100%; overflow-wrap: anywhere; }
.path-levels { gap: 0.25rem; }
.direct-path-entry { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: center; gap: 0.5rem; flex: 1 1 100%; min-inline-size: 0; padding: 0.25rem; }
.path-combobox { position: relative; min-inline-size: 0; }
.path-suggestions {
  position: absolute; inset-inline: 0; inset-block-start: calc(100% + 0.25rem); z-index: 10;
  max-block-size: min(16rem, 40dvh); overflow: auto; list-style: none;
  margin: 0; padding: 0.25rem; background: var(--surface-raised); color: var(--text-primary);
  border: 1px solid var(--control-border); border-radius: 0.5rem;
}
.path-suggestions li {
  display: flex; align-items: center; gap: 0.5rem; min-block-size: 44px; padding: 0.375rem 0.625rem;
  overflow-wrap: anywhere; cursor: pointer; border-radius: 0.375rem;
}
.path-suggestions .q-icon { flex-shrink: 0; color: var(--q-primary); }
.path-suggestions li[aria-selected="true"] { background: var(--primary-soft); }
.full-directory-path { padding: 0.75rem; background: var(--surface-muted); border-radius: 0.5rem; overflow-wrap: anywhere; }
.directory-progress { color: var(--text-secondary); font-size: 0.875rem; overflow-wrap: anywhere; padding-block: 0.5rem; }
.directory-error { padding: 0.75rem; margin-block: 0.5rem; border-radius: 0.5rem; background: var(--surface-muted); color: var(--text-primary); border-inline-start: 3px solid var(--q-negative); overflow-wrap: anywhere; }
.file-browser { display: grid; grid-template-columns: minmax(0, 1fr); gap: 1.25rem; align-items: start; }
.dir-panel, .file-panel { min-inline-size: 0; }
.browser-heading {
  display: flex; align-items: center; flex-wrap: wrap; gap: 0.5rem; min-block-size: calc(44px + 1rem + 1px); box-sizing: border-box;
  padding: 0.5rem 1rem; border-block-end: 1px solid var(--border-subtle);
}
.file-heading-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 0.375rem; margin-inline-start: auto; }
.file-heading-actions :deep(.q-btn) { min-block-size: 44px; }
.browser-heading h2, .dialog-heading { font-size: 1.125rem; line-height: 1.4; margin: 0; }
.directory-list { list-style: none; margin: 0; padding: 0; max-block-size: 14rem; overflow: auto; }
.directory-link {
  display: flex; align-items: center; gap: 0.375rem; min-block-size: 32px; inline-size: 100%;
  padding: 0.125rem 0.375rem; border: 0; background: transparent; text-align: start;
  font: inherit; color: var(--text-primary); cursor: pointer;
}
@media (pointer: coarse) {
  .directory-link { min-block-size: 44px; }
}
.directory-link span { flex: 1; min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.directory-up { margin-inline-start: auto; min-block-size: 44px; }
.folder-icon, .directory-link .folder-icon { color: #825a18; }
:global(.body--dark) .folder-icon { color: #e5ba6b; }
.directory-list :deep(.q-tree) { padding: 0.5rem; }
.directory-list :deep(.q-tree__node) { padding-block-end: 0; }
.directory-list :deep(.q-tree__node-header) { margin-block-start: 0; padding-block: 0; }
.directory-list :deep(.q-tree__node-header-content) { min-inline-size: 0; }
:global(.file-path-tooltip) { max-inline-size: min(48rem, 85vw); overflow-wrap: anywhere; }
.directory-link .q-icon { flex-shrink: 0; }
.directory-empty { padding: 0.75rem 1rem; margin: 0; color: var(--text-secondary); }
.directory-skeleton { display: grid; gap: 0.5rem; padding: 1rem; }
.file-list { margin: 0; padding: 0; list-style: none; }
.file-card { padding: 0.625rem 0.875rem; border-block-end: 1px solid var(--border-subtle); scroll-margin-block: calc(var(--app-header-height) + 1rem); }
.file-card:last-child { border-block-end: 0; }
.file-top { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 0.25rem 0.75rem; }
.file-name-button {
  display: flex; align-items: center; gap: 0.625rem; min-block-size: 44px; min-inline-size: 0;
  border: 0; padding: 0.25rem 0; background: transparent; color: var(--text-primary);
  text-align: start; font: inherit; cursor: pointer;
}
.file-name-button span {
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;
  overflow: hidden; overflow-wrap: anywhere;
}
.file-name-button .q-icon { flex-shrink: 0; color: var(--q-primary); }
.file-size { color: var(--text-secondary); font-variant-numeric: tabular-nums; font-size: 0.875rem; }
.file-ops { display: flex; flex-wrap: wrap; align-items: center; gap: 0.125rem; grid-column: 1 / -1; justify-content: flex-start; }
.file-ops :deep(.wide-file-action) { display: none; }
.file-menu { min-inline-size: 11rem; max-inline-size: min(20rem, 85vw); overflow-wrap: anywhere; }
.muted { color: var(--text-secondary); font-size: 0.875rem; }
.dialog-title, .hardlink-actions, .search-row, .form-row { display: flex; align-items: center; }
.dialog-title { justify-content: space-between; gap: 0.5rem; }
@container (min-width: 62rem) {
  .file-browser { grid-template-columns: minmax(15rem, 16rem) minmax(0, 1fr); }
  .directory-list { max-block-size: 68dvh; }
  .dir-panel { position: sticky; inset-block-start: calc(var(--app-header-height) + 1rem); }
  .file-ops :deep(.wide-file-action) { display: inline-flex; }
}
.recognition-loading { display: flex; align-items: center; gap: 8px; margin-top: 8px; padding-left: 30px; color: var(--text-secondary); font-size: 12px; }
.empty-state { min-height: 180px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; color: var(--text-secondary); }
.empty-state.compact { min-height: 120px; }
.dialog-card { width: min(92vw, 560px); max-width: 100%; }
.wide-dialog { width: min(92vw, 52rem); }
.small-dialog { width: min(92vw, 480px); }
.tmdb-dialog { width: min(92vw, 600px); }
.hardlink-dialog { width: min(92vw, 760px); }
.name-result-dialog { width: min(900px, calc(100vw - 32px)); max-width: none; border-radius: 16px; }
.file-detail-dialog { width: min(720px, calc(100vw - 32px)); max-width: none; border-radius: 16px; }
.dialog-title { padding: 16px 20px; }
.dialog-body { max-height: 70vh; max-height: 70dvh; overflow-y: auto; }
.name-result-dialog-body { max-height: 75vh; overflow-y: auto; }
.file-detail-body { max-height: 75vh; overflow-y: auto; }
.detail-heading { display: flex; align-items: flex-start; gap: 10px; min-width: 0; }
.detail-name { min-width: 0; overflow-wrap: anywhere; color: var(--text-primary); font-size: 18px; font-weight: 650; line-height: 1.4; }
.detail-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-top: 18px; }
.detail-grid > div { display: grid; gap: 4px; min-width: 0; padding: 10px; border-radius: 8px; background: var(--surface-muted); }
.detail-grid > div:first-child { grid-column: 1 / -1; }
.detail-value { overflow-wrap: anywhere; color: var(--text-primary); font-size: 13px; }
.field-label { color: var(--text-secondary); font-size: 12px; }
.detail-recognition-hint { display: flex; align-items: center; gap: 6px; margin-top: 16px; color: var(--text-secondary); font-size: 13px; }
.transfer-type-selector { display: flex; align-items: center; gap: 14px; }
.transfer-type-label { flex-shrink: 0; color: var(--text-secondary); font-size: 16px; }
.transfer-type-buttons { display: flex; flex: 1; gap: 12px; min-width: 0; }
.transfer-type-button { flex: 1; min-width: 0; min-height: 48px; border-radius: 7px; }
.transfer-type-button.is-selected { background: color-mix(in srgb, var(--q-primary) 12%, transparent) !important; font-weight: 600; }
.transfer-type-button.is-selected::before { border-width: 2px; }
.transfer-type-button :deep(.q-btn__content) { gap: 7px; }
.transfer-type-icon { display: block; width: 24px; height: 24px; flex: 0 0 24px; object-fit: contain; }
.transfer-advanced { margin-block-start: 1rem; border: 1px solid var(--border-subtle); border-radius: 0.5rem; }
.advanced-fields { display: grid; gap: 0.75rem; padding: 0.875rem; }
.transfer-footer { padding-block-end: max(0.5rem, var(--safe-bottom)); }
.form-row { gap: 12px; align-items: flex-start; }
.form-row > * { flex: 1; min-width: 0; }
.search-row { gap: 8px; }
.tmdb-list { max-height: min(410px, 60dvh); overflow-y: auto; }
.tmdb-selected { background: var(--primary-soft); }
.hardlink-body { max-height: 60vh; overflow-y: auto; position: relative; }
.hl-group { margin-bottom: 16px; }
.hl-file-title { padding: 7px 10px; border-radius: 5px; background: var(--surface-muted); font-weight: 600; }
.hardlink-actions { justify-content: space-between; gap: 12px; flex-wrap: wrap; }
@media (max-width: 599px) {
  .wide-dialog { width: 100%; max-width: none; height: 100vh; height: 100dvh; max-height: none; border-radius: 0; }
  .wide-dialog :deep(.q-form) { display: flex; flex: 1; flex-direction: column; min-height: 0; }
  .wide-dialog .dialog-body { flex: 1; max-height: none; overflow-y: auto; }
  .transfer-type-selector { display: block; }
  .transfer-type-label { display: block; margin-bottom: 8px; }
  .transfer-type-buttons { width: 100%; gap: 8px; }
  .recognition-loading { padding-left: 0; }
  .form-row { flex-direction: column; gap: 8px; }
  .form-row > * { width: 100%; }
  .hardlink-actions { align-items: flex-start; }
  .hardlink-dialog, .tmdb-dialog { width: 100%; max-width: none; min-height: 100dvh; }
}
@media (max-width: 599px) {
  .name-result-dialog { width: 100%; min-height: 100dvh; border-radius: 0; }
  .name-result-dialog-body { max-height: none; flex: 1; overflow-y: auto; padding: 12px; }
  .file-detail-dialog { width: 100%; min-height: 100dvh; border-radius: 0; }
  .file-detail-body { max-height: none; flex: 1; overflow-y: auto; }
  .detail-grid { grid-template-columns: 1fr; }
}
</style>
