<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router'
import PageHeader from '@/components/PageHeader.vue'
import HelpTip from '@/components/HelpTip.vue'
import CacheManagement from '@/components/CacheManagement.vue'
import StorageMetrics from '@/components/StorageMetrics.vue'
import DatabaseManagement from '@/components/DatabaseManagement.vue'
import RecognitionSettingsPanel from '@/components/recognition/RecognitionSettingsPanel.vue'
import { useConfigForm } from '@/composables/useConfigForm'
import { useModalStore } from '@/stores/modal'
import { doAction } from '@/api'
import { sessionInfo } from '@/api/auth'
import { getSystemConfig } from '@/api/config'

type Option = { value: string; label: string }
type SettingField = {
  key: string
  label: string
  kind?: 'input' | 'select' | 'toggle'
  type?: 'text' | 'password' | 'number'
  min?: number
  step?: number | 'any'
  placeholder?: string
  help?: string
  options?: Option[]
}
const { config, loading, saving, load, save } = useConfigForm()
const modal = useModalStore()
const route = useRoute()
const router = useRouter()

const RMT_MODES: Option[] = [
  { value: 'copy', label: '复制' },
  { value: 'link', label: '硬链接' },
  { value: 'softlink', label: '软链接' },
  { value: 'move', label: '移动' },
  { value: 'rclonecopy', label: 'Rclone复制' },
  { value: 'rclone', label: 'Rclone移动' },
  { value: 'rustfscopy', label: 'rustfs复制' },
  { value: 'rustfs', label: 'rustfs移动' }
]

const groups = [
  { id: 'system', title: '系统', icon: 'settings', description: '管理 Web 登录、网络访问和日志输出。' },
  { id: 'media', title: '媒体', icon: 'video_library', description: '配置 TMDB 匹配、文件转移和重命名规则。' },
  { id: 'service', title: '服务', icon: 'schedule', description: '设置定时任务、下载监控和远程搜索行为。' },
  { id: 'security', title: '安全', icon: 'shield', description: '管理 API 密钥和允许发送 Webhook 的来源。' },
  { id: 'ai', title: '媒体识别', icon: 'image_search', description: '管理识别服务和匹配策略。' },
  { id: 'cache', title: '缓存', icon: 'memory', description: '查看 Valkey 用量，设置有效期和清理缓存。' },
  { id: 'database', title: '数据库', icon: 'storage', description: '查看 MongoDB 状态、集合统计，管理备份与恢复。' },
  { id: 'laboratory', title: '实验室', icon: 'science', description: '试用豆瓣名称联想和 TMDB 代理服务。' }
]
const compact = ref(true)
const selected = computed(() => groups.find(group => group.id === route.query.tab))
const current = computed(() => selected.value ?? groups[0]!)
const storageGroup = computed(() => ['cache', 'database'].includes(current.value.id))
const metricsVisible = computed(() => storageGroup.value && route.query.view === 'metrics')
const admin = ref<boolean>()
const accessError = ref(false)
async function getAccess() {
  accessError.value = false
  try {
    const result = await sessionInfo()
    if (result.code !== 0) throw new Error()
    admin.value = result.admin === true
  } catch {
    accessError.value = true
  }
}
watch(storageGroup, active => {
  if (active && admin.value === undefined) void getAccess()
}, { immediate: true })

function switchView(view: string) {
  void router.replace({ query: { ...route.query, view: view === 'metrics' ? view : undefined },
    state: { fromBasicIndex: Boolean(window.history.state?.fromBasicIndex) } })
}
const cacheOpened = ref(false)
watch([() => current.value.id, metricsVisible], ([id, metrics], previous) => {
  if (id !== previous?.[0]) cacheOpened.value = false
  if (id === 'cache' && !metrics) cacheOpened.value = true
}, { immediate: true })
const cacheManagement = ref<InstanceType<typeof CacheManagement>>()
const databaseManagement = ref<InstanceType<typeof DatabaseManagement>>()
const recognitionSettings = ref<InstanceType<typeof RecognitionSettingsPanel>>()
const form = reactive<Record<string, unknown>>({})
const saved = reactive<Record<string, unknown>>({})

const SCRAPER_NFO = [
  { group: '电影', items: [
    { key: 'scraper_nfo.movie.basic', label: '基础信息' }, { key: 'scraper_nfo.movie.credits', label: '演职人员' },
    { key: 'scraper_nfo.movie.credits_chinese', label: '演职人员中文' }
  ] },
  { group: '电视剧', items: [
    { key: 'scraper_nfo.tv.basic', label: '基础信息' }, { key: 'scraper_nfo.tv.credits', label: '演职人员' },
    { key: 'scraper_nfo.tv.credits_chinese', label: '演职人员中文' }, { key: 'scraper_nfo.tv.season_basic', label: '季-基础信息' },
    { key: 'scraper_nfo.tv.episode_basic', label: '集-基础信息' }, { key: 'scraper_nfo.tv.episode_credits', label: '集-演职人员' }
  ] }
]
const SCRAPER_PIC = [
  { group: '电影图片', items: [
    { key: 'scraper_pic.movie.poster', label: 'poster' }, { key: 'scraper_pic.movie.backdrop', label: 'fanart' },
    { key: 'scraper_pic.movie.background', label: 'background' }, { key: 'scraper_pic.movie.logo', label: 'logo' },
    { key: 'scraper_pic.movie.disc', label: 'disc' }, { key: 'scraper_pic.movie.banner', label: 'banner' }, { key: 'scraper_pic.movie.thumb', label: 'thumb' }
  ] },
  { group: '电视剧图片', items: [
    { key: 'scraper_pic.tv.poster', label: 'poster' }, { key: 'scraper_pic.tv.backdrop', label: 'fanart' },
    { key: 'scraper_pic.tv.background', label: 'show' }, { key: 'scraper_pic.tv.logo', label: 'logo' },
    { key: 'scraper_pic.tv.clearart', label: 'clearart' }, { key: 'scraper_pic.tv.banner', label: 'banner' }, { key: 'scraper_pic.tv.thumb', label: 'thumb' }
  ] },
  { group: '电视剧-季图片', items: [
    { key: 'scraper_pic.tv.season_poster', label: 'poster' }, { key: 'scraper_pic.tv.season_banner', label: 'banner' }, { key: 'scraper_pic.tv.season_thumb', label: 'thumb' }
  ] },
  { group: '电视剧-集图片', items: [{ key: 'scraper_pic.tv.episode_thumb', label: 'thumb' }] }
]
const SCRAPER_KEYS = [...SCRAPER_NFO, ...SCRAPER_PIC].flatMap((s) => s.items.map((i) => i.key))
const SELECT_OPTIONS = {
  logtype: [{ value: 'console', label: '控制台' }, { value: 'file', label: '文件' }, { value: 'server', label: '日志中心' }],
  loglevel: [{ value: 'info', label: 'INFO' }, { value: 'debug', label: 'DEBUG' }, { value: 'error', label: 'ERROR' }],
  wallpaper: [{ value: 'themoviedb', label: '电影海报' }, { value: 'bing', label: 'Bing每日壁纸' }],
  tmdbDomain: [{ value: 'api.themoviedb.org', label: 'api.themoviedb.org' }, { value: 'api.tmdb.org', label: 'api.tmdb.org' }],
  matchMode: [{ value: 'normal', label: '正常模式' }, { value: 'strict', label: '严格模式' }],
  downloadOrder: [{ value: '', label: '默认' }, { value: 'site', label: '站点优先' }, { value: 'seeder', label: '做种数优先' }]
}

type Section = { title: string; fields: SettingField[] }
const sections: Record<string, Section[]> = {
  system: [
    { title: '管理账号', fields: [
      { key: 'app.login_user', label: '管理员用户名', placeholder: 'admin' },
      { key: 'app.login_password', label: '管理员密码', type: 'password', placeholder: '请输入密码' }
    ] },
    { title: 'Web 访问', fields: [
      { key: 'app.web_port', label: 'Web 服务端口', placeholder: '3000' },
      { key: 'app.domain', label: '外网访问地址', placeholder: 'http://IP:PORT' },
      { key: 'app.wallpaper', label: '登录页壁纸来源', kind: 'select', options: SELECT_OPTIONS.wallpaper, help: '登录界面壁纸来源。' },
      { key: 'app.proxies', label: '代理服务器', placeholder: '127.0.0.1:7890', help: '支持 Http、socks5、socks5h 协议。' }
    ] },
    { title: 'HTTPS 证书', fields: [
      { key: 'app.ssl_cert', label: 'HTTPS 证书文件路径', placeholder: 'pem格式证书' },
      { key: 'app.ssl_key', label: 'HTTPS 密钥文件路径' }
    ] },
    { title: '日志输出', fields: [
      { key: 'app.logtype', label: '日志输出类型', kind: 'select', options: SELECT_OPTIONS.logtype, help: '选择日志输出位置。' },
      { key: 'app.loglevel', label: '日志级别', kind: 'select', options: SELECT_OPTIONS.loglevel, help: '一般使用 INFO，排查问题时可使用 DEBUG。' },
      { key: 'app.logpath', label: '日志文件路径', placeholder: '/config/logs', help: '日志输出类型为文件时需要配置。' },
      { key: 'app.logserver', label: '日志中心地址', placeholder: '127.0.0.1:514', help: '日志中心地址和端口。' }
    ] },
    { title: '请求标识', fields: [
      { key: 'app.user_agent', label: 'User-Agent', placeholder: 'Mozilla/5.0 ...' }
    ] },
  ],
  media: [
    { title: 'TMDB 匹配', fields: [
      { key: 'app.rmt_tmdbkey', label: 'TMDB API Key', placeholder: '支持多个 key，用 ; 分隔', help: '需要在 themoviedb.org 申请 API Key。' },
      { key: 'app.tmdb_domain', label: 'TMDB域名', kind: 'select', options: SELECT_OPTIONS.tmdbDomain },
      { key: 'app.rmt_match_mode', label: 'TMDB匹配模式', kind: 'select', options: SELECT_OPTIONS.matchMode }
    ] },
    { title: '下载与转移', fields: [
      { key: 'pt.download_order', label: '下载优先规则', kind: 'select', options: SELECT_OPTIONS.downloadOrder },
      { key: 'pt.rmt_mode', label: '默认文件转移方式', kind: 'select', options: RMT_MODES },
      { key: 'media.category', label: '二级分类策略', placeholder: 'default-category' },
      { key: 'media.min_filesize', label: '转移最小文件大小(MB)', placeholder: '200' }
    ] },
    { title: '媒体库更新', fields: [
      { key: 'media.filesize_cover', label: '高质量文件覆盖', kind: 'toggle', help: '更高质量的同名文件会覆盖媒体库文件。' },
      { key: 'media.refresh_mediaserver', label: '实时刷新媒体库', kind: 'toggle', help: '转移完成后刷新 Emby、Jellyfin 或 Plex。' },
      { key: 'media.nfo_poster', label: '刮削元数据及图片', kind: 'toggle', help: '自动生成 nfo 描述文件及图片。' }
    ] },
    { title: '文件筛选', fields: [
      { key: 'media.attachment_patterns', label: '转移附带文件', placeholder: '例如 (?i)\\.pdf$;^说明.*\\.txt$' },
      { key: 'media.ignored_paths', label: '文件路径转移忽略词', placeholder: '正则表达式，;分隔' },
      { key: 'media.ignored_files', label: '文件名转移忽略词', placeholder: '正则表达式，;分隔' }
    ] },
    { title: '重命名规则', fields: [
      { key: 'media.movie_name_format', label: '电影重命名格式', placeholder: '{title} ({year})/{title}-{part} ({year}) - {videoFormat}' },
      { key: 'media.tv_name_format', label: '电视剧重命名格式', placeholder: '{title} ({year})/Season {season}/{title}-{part} - {season_episode}' }
    ] },
  ],
  service: [
    { title: '定时任务', fields: [
      { key: 'pt.search_rss_interval', label: '订阅搜索周期（小时或 Cron）', placeholder: '例如 6 或 0 8 * * 1-5' },
      { key: 'media.mediasync_interval', label: '媒体库同步周期(小时)', placeholder: '留空关闭媒体库同步' }
    ] },
    { title: '下载监控', fields: [
      { key: 'pt.pt_monitor', label: '下载软件监控', kind: 'toggle' },
      { key: 'pt.pt_monitor_only', label: '只管理NAStool下载', kind: 'toggle' }
    ] },
    { title: '远程搜索', fields: [
      { key: 'pt.search_auto', label: '远程搜索自动择优下载', kind: 'toggle' },
      { key: 'pt.search_no_result_rss', label: '远程下载不完整自动订阅', kind: 'toggle' }
    ] },
  ],
  security: [
    { title: '接口访问', fields: [
      { key: 'security.api_key', label: 'API密钥' }
    ] },
    { title: '媒体服务器', fields: [
      { key: 'security.media_server_webhook_allow_ip.ipv4', label: '媒体服务器Webhook源IPv4', placeholder: '允许的IPv4 CIDR' },
      { key: 'security.media_server_webhook_allow_ip.ipv6', label: '媒体服务器Webhook源IPv6', placeholder: '允许的IPv6 CIDR' }
    ] },
    { title: 'Telegram', fields: [
      { key: 'security.telegram_webhook_allow_ip.ipv4', label: 'Telegram源IPv4', placeholder: '允许的IPv4 CIDR' },
      { key: 'security.telegram_webhook_allow_ip.ipv6', label: 'Telegram源IPv6', placeholder: '允许的IPv6 CIDR' }
    ] },
    { title: 'Synology Chat', fields: [
      { key: 'security.synology_webhook_allow_ip.ipv4', label: 'Synology Chat源IPv4', placeholder: '允许的IPv4 CIDR' },
      { key: 'security.synology_webhook_allow_ip.ipv6', label: 'Synology Chat源IPv6', placeholder: '允许的IPv6 CIDR' }
    ] },
  ],
  laboratory: [
    { title: '实验功能', fields: [
      { key: 'laboratory.use_douban_titles', label: '使用豆瓣名称联想', kind: 'toggle' },
      { key: 'laboratory.tmdb_proxy', label: '使用TMDB代理服务', kind: 'toggle' }
    ] },
  ],
}

const keysFor = (tab: string) => sections[tab]?.flatMap(section => section.fields.map(field => field.key)) ?? []
const SYSTEM_KEYS = keysFor('system')
const MEDIA_KEYS = keysFor('media')
const SERVICE_KEYS = keysFor('service')
const SECURITY_KEYS = keysFor('security')
const LAB_KEYS = keysFor('laboratory')
const activeSections = computed(() => (sections[current.value.id] ?? []).map(section => ({
  ...section,
  fields: section.fields.filter(field => {
    if (field.key === 'app.logpath') return form['app.logtype'] === 'file'
    if (field.key === 'app.logserver') return form['app.logtype'] === 'server'
    return true
  })
})))
const keys = computed(() => keysFor(current.value.id))
const dirty = computed(() => keys.value.some(key => form[key] !== saved[key]))
const editing = computed(() => !!selected.value || !compact.value || dirty.value)
const ready = computed(() => Object.keys(config.value).length > 0)

function resetGroup() {
  keys.value.forEach(key => { form[key] = saved[key] })
}

async function canLeave(switching: boolean) {
  if (saving.value || scriptSaving.value) return false
  if (dirty.value && !await modal.confirm('离开将放弃本组尚未保存的修改。', '放弃修改？')) return false
  if (switching && recognitionSettings.value && !await recognitionSettings.value.confirmLeave()) return false
  const panel = cacheManagement.value ?? databaseManagement.value
  return panel ? panel.confirmLeave() : true
}

onBeforeRouteLeave(() => canLeave(false))
onBeforeRouteUpdate(to => {
  if (to.query.tab !== route.query.tab) return canLeave(true)
})
watch(() => route.query.tab, () => {
  Object.assign(form, saved)
  window.scrollTo(0, 0)
})

function navigate(tab?: string) {
  const query = { ...route.query, tab, task: undefined, view: undefined }
  if (!tab && window.history.state?.fromBasicIndex) router.back()
  else if (compact.value && tab) void router.push({ query, state: { fromBasicIndex: true } })
  else void router.replace({ query, state: { fromBasicIndex: false } })
}

function beforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault()
  event.returnValue = true
}
watch(dirty, changed => {
  if (changed) window.addEventListener('beforeunload', beforeUnload)
  else window.removeEventListener('beforeunload', beforeUnload)
})
onUnmounted(() => window.removeEventListener('beforeunload', beforeUnload))

const SETTING_DESCRIPTIONS: Record<string, string> = {
  'app.web_port': 'WEB 界面监听的端口，修改后需要重新启动服务。',
  'app.login_user': '登录 WEB 管理界面时使用的用户名。',
  'app.login_password': '登录 WEB 管理界面时使用的密码。',
  'app.ssl_cert': '启用 HTTPS 时填写证书文件的绝对路径。',
  'app.ssl_key': '启用 HTTPS 时填写私钥文件的绝对路径。',
  'app.domain': '对外访问地址，用于生成回调或媒体链接。',
  'app.user_agent': '访问外部站点时使用的请求标识，通常保持默认即可。',
  'app.tmdb_domain': '选择访问 TMDB API 的域名，网络受限时可切换。',
  'app.rmt_match_mode': '控制媒体名称匹配的宽松程度，严格模式可减少误匹配。',
  'media.category': '按媒体类型或来源生成二级分类目录，留空使用默认策略。',
  'pt.rmt_mode': '未单独指定转移方式时，媒体文件默认采用的方式。',
  'media.min_filesize': '小于该大小的文件不会自动转移，单位为 MB。',
  'media.attachment_patterns': '仅在文件管理中手动转移目录并指定 TMDB ID 时生效。用英文分号 ; 分隔多个正则表达式，按文件名匹配子目录在内的非媒体文件。忽略最小文件大小，统一放入媒体根目录，重名时自动编号。留空关闭。',
  'media.ignored_paths': '路径中匹配这些规则的文件不会参与转移，多个规则用分号分隔。',
  'media.ignored_files': '文件名匹配这些规则的文件不会参与转移，多个规则用分号分隔。',
  'pt.download_order': '同一媒体有多个候选资源时，用于决定优先下载的规则。',
  'media.movie_name_format': '电影整理后的目录和文件名格式，可使用标题、年份、制作组等变量。',
  'media.tv_name_format': '电视剧整理后的目录和文件名格式，可使用季集等变量。',
  'pt.search_rss_interval': '填间隔小时数（6–8760）或五字段数字 Cron（分 时 日 月 星期）。例如 0 8 * * 1-5 表示周一至周五 08:00。留空或填 0 关闭。',
  'media.mediasync_interval': '同步媒体服务器媒体库的间隔，单位为小时；留空表示关闭。',
  'pt.pt_monitor': '定时读取下载软件任务，并处理已完成的下载。',
  'pt.pt_monitor_only': '开启后只管理由 NAStool 创建或管理的下载任务。',
  'pt.search_auto': '远程搜索返回多个资源时，自动选择符合规则的最佳资源。',
  'pt.search_no_result_rss': '远程搜索不完整时，自动创建 RSS 订阅等待后续资源。',
  'security.media_server_webhook_allow_ip.ipv4': '允许访问媒体服务器 Webhook 的 IPv4 网段，支持 CIDR。',
  'security.media_server_webhook_allow_ip.ipv6': '允许访问媒体服务器 Webhook 的 IPv6 网段，支持 CIDR。',
  'security.telegram_webhook_allow_ip.ipv4': '允许访问 Telegram Webhook 的 IPv4 网段，支持 CIDR。',
  'security.telegram_webhook_allow_ip.ipv6': '允许访问 Telegram Webhook 的 IPv6 网段，支持 CIDR。',
  'security.synology_webhook_allow_ip.ipv4': '允许访问 Synology Chat Webhook 的 IPv4 网段，支持 CIDR。',
  'security.synology_webhook_allow_ip.ipv6': '允许访问 Synology Chat Webhook 的 IPv6 网段，支持 CIDR。',
  'security.api_key': '外部 API 调用使用的密钥，请妥善保管并避免分享。',
  'laboratory.use_douban_titles': '使用豆瓣标题作为额外名称，提高中文名称匹配率。',
  'laboratory.tmdb_proxy': '通过配置的代理访问 TMDB，适用于直连不稳定的网络。'
}

function fieldHelp(field: SettingField) {
  return field.help || SETTING_DESCRIPTIONS[field.key] || ''
}

const scraperVisible = ref(false)
const scraperTab = ref('nfo')
const scriptVisible = ref(false)
const scriptTab = ref('css')
const scriptForm = ref({ css: '', javascript: '' })
const scriptLoading = ref(false)
const scriptSaving = ref(false)
const releaseGroupsVisible = ref(false)
const releaseGroups = ref('')

function getCfg(path: string): unknown {
  let cur: unknown = config.value
  for (const part of path.split('.')) {
    if (cur == null || typeof cur !== 'object') return undefined
    cur = (cur as Record<string, unknown>)[part]
  }
  return cur
}

function syncForm() {
  const str = (path: string, def = ''): string => {
    const value = getCfg(path)
    return value === undefined || value === null ? def : String(value)
  }
  const sw = (path: string): boolean => !!getCfg(path)
  SYSTEM_KEYS.forEach((key) => {
    if (key === 'app.proxies') {
      const proxies = getCfg('app.proxies') as { http?: string } | undefined
      let value = proxies?.http || ''
      if (value.startsWith('http://')) value = value.replace('http://', '')
      form[key] = value
    } else form[key] = str(key)
  })
  form['app.logtype'] = str('app.logtype', 'console')
  form['app.wallpaper'] = str('app.wallpaper', 'themoviedb')
  form['app.loglevel'] = str('app.loglevel', 'info')
  form['app.tmdb_domain'] = str('app.tmdb_domain', 'api.themoviedb.org')
  MEDIA_KEYS.forEach((key) => { if (typeof form[key] === 'undefined') form[key] = str(key) })
  form['pt.rmt_mode'] = str('pt.rmt_mode', 'copy')
  form['app.rmt_match_mode'] = str('app.rmt_match_mode', 'normal')
  form['media.filesize_cover'] = sw('media.filesize_cover')
  form['media.refresh_mediaserver'] = sw('media.refresh_mediaserver')
  form['media.nfo_poster'] = sw('media.nfo_poster')
  SERVICE_KEYS.forEach((key) => { form[key] = str(key) })
  form['pt.pt_monitor'] = sw('pt.pt_monitor')
  form['pt.pt_monitor_only'] = sw('pt.pt_monitor_only')
  form['pt.search_auto'] = sw('pt.search_auto')
  form['pt.search_no_result_rss'] = sw('pt.search_no_result_rss')
  SECURITY_KEYS.forEach((key) => { form[key] = str(key) })
  form['pt.download_order'] = str('pt.download_order', '')
  LAB_KEYS.forEach((key) => { form[key] = sw(key) })
  SCRAPER_KEYS.forEach((key) => { form[key] = sw(key) })
  releaseGroups.value = str('laboratory.release_groups')
}

function setValue(key: string, value: unknown) {
  form[key] = value
}

function setBoolean(key: string, value: boolean | null) {
  form[key] = Boolean(value)
}

async function loadData() {
  await load()
  if (!ready.value) return
  syncForm()
  Object.assign(saved, form)
}

async function saveGroup() {
  if (!dirty.value || saving.value || !ready.value) return
  const items = Object.fromEntries(keys.value.map(key => [key, form[key]]))
  if (await save(items)) Object.assign(saved, items)
}

function openScraper() {
  SCRAPER_KEYS.forEach(key => { form[key] = saved[key] })
  scraperVisible.value = true
}

async function saveScraper() {
  const ok = await save(SCRAPER_KEYS.reduce((acc, key) => {
    acc[key] = form[key]
    return acc
  }, {} as Record<string, unknown>))
  if (ok) {
    SCRAPER_KEYS.forEach(key => { saved[key] = form[key] })
    scraperVisible.value = false
  }
}

async function openScript() {
  scriptLoading.value = true
  scriptVisible.value = true
  try {
    const res = await getSystemConfig('CustomScript')
    if (res.code === 0 && res.value) {
      scriptForm.value.css = (res.value.css as string) || ''
      scriptForm.value.javascript = (res.value.javascript as string) || ''
    }
  } catch {
    modal.error('加载自定义脚本失败')
  } finally {
    scriptLoading.value = false
  }
}

async function saveScript() {
  scriptSaving.value = true
  try {
    const res = await doAction<{ code: number; msg?: string }>('save_user_script', { css: scriptForm.value.css, javascript: scriptForm.value.javascript })
    if (res.code === 0) {
      modal.success('保存成功')
      scriptVisible.value = false
    } else modal.error(res.msg || '保存失败')
  } finally {
    scriptSaving.value = false
  }
}

function openReleaseGroups() {
  releaseGroups.value = String(form['laboratory.release_groups'] ?? getCfg('laboratory.release_groups') ?? '')
  releaseGroupsVisible.value = true
}

async function saveReleaseGroups() {
  const value = releaseGroups.value.replace(/;$/g, '')
  const ok = await save({ 'laboratory.release_groups': value })
  if (ok) {
    form['laboratory.release_groups'] = value
    releaseGroupsVisible.value = false
  }
}

onMounted(loadData)
</script>

<template>
  <div class="basic-view page-shell">
    <q-resize-observer @resize="compact = $event.width < 800" />
    <PageHeader v-if="!compact || !editing" title="基础设置" />
    <div class="settings-layout" :class="{ compact }">
      <nav v-if="!compact || !editing" aria-label="基础设置分组">
        <button v-for="group in groups" :key="group.id" type="button"
          :aria-current="editing && current.id === group.id ? 'page' : undefined"
          @click="current.id !== group.id || !editing ? navigate(group.id) : undefined">
          <q-icon :name="group.icon" size="20px" />
          <span>{{ group.title }}<small v-if="compact">{{ group.description }}</small></span>
          <q-icon v-if="compact" name="chevron_right" size="20px" />
        </button>
      </nav>
      <section v-if="editing" :key="current.id" class="editor">
        <q-btn v-if="compact" flat no-caps icon="arrow_back" label="基础设置" @click="navigate()" />
        <header v-if="current.id !== 'database' && !metricsVisible">
          <h2>{{ current.title }}</h2>
          <p>{{ current.description }}</p>
        </header>
        <template v-if="storageGroup">
          <q-banner v-if="accessError" role="alert">无法确认存储管理权限
            <q-btn flat color="primary" label="重试" @click="getAccess" />
          </q-banner>
          <q-linear-progress v-else-if="admin === undefined" indeterminate />
          <q-banner v-else-if="!admin" role="alert">仅管理员可以访问存储管理和性能指标。</q-banner>
          <template v-else>
            <q-tabs :model-value="metricsVisible ? 'metrics' : 'manage'" align="left" active-color="primary"
              indicator-color="primary" class="q-mb-md" @update:model-value="switchView">
              <q-tab name="manage" :label="current.title + '管理'" />
              <q-tab name="metrics" label="性能指标" />
            </q-tabs>
            <StorageMetrics v-if="metricsVisible" :service="current.id === 'cache' ? 'valkey' : 'mongodb'" />
            <div v-show="!metricsVisible">
              <DatabaseManagement v-if="current.id === 'database'" ref="databaseManagement" :inactive="metricsVisible"
                :task-id="typeof route.query.task === 'string' ? route.query.task : undefined" />
              <template v-else-if="cacheOpened">
                <CacheManagement ref="cacheManagement" :inactive="metricsVisible" />
                <RecognitionSettingsPanel ref="recognitionSettings" cache-only class="q-mt-xl" @saved="cacheManagement?.refresh()" />
              </template>
            </div>
          </template>
        </template>
        <RecognitionSettingsPanel v-else-if="current.id === 'ai'" ref="recognitionSettings" />
        <q-linear-progress v-else-if="loading" indeterminate />
        <div v-else-if="!ready" role="alert">无法加载配置 <q-btn flat color="primary" label="重试" @click="loadData" /></div>
        <form v-else @submit.prevent="saveGroup">
          <div v-for="section in activeSections" :key="section.title" class="block-section">
            <fieldset>
              <legend>{{ section.title }}</legend>
              <div class="setting-grid">
                <div v-for="field in section.fields" :key="field.key" class="setting-field"
                  :class="{ wide: field.key.endsWith('_name_format') || field.key === 'media.attachment_patterns' }">
                  <div v-if="field.kind === 'toggle'" class="setting-toggle-row">
                    <q-toggle :model-value="Boolean(form[field.key])" color="primary" :label="field.label" class="toggle-field" @update:model-value="setBoolean(field.key, $event)">
                      <HelpTip v-if="fieldHelp(field)" :text="fieldHelp(field)" />
                    </q-toggle>
                  </div>
                  <q-select v-else-if="field.kind === 'select'" :model-value="String(form[field.key] ?? '')" outlined dense emit-value map-options :label="field.label" :options="field.options" @update:model-value="setValue(field.key, $event)">
                    <template #append><HelpTip v-if="fieldHelp(field)" :text="fieldHelp(field)" /></template>
                  </q-select>
                  <q-input v-else :model-value="String(form[field.key] ?? '')" outlined dense :label="field.label" :type="field.type || 'text'" :placeholder="field.placeholder" @update:model-value="setValue(field.key, field.type === 'number' ? Number($event) : $event)">
                    <template #append><HelpTip v-if="fieldHelp(field)" :text="fieldHelp(field)" /></template>
                  </q-input>
                  <small v-if="field.key.endsWith('_name_format') || field.key === 'media.attachment_patterns'">示例 {{ field.placeholder }}</small>
                </div>
              </div>
            </fieldset>
          </div>
          <div v-if="current.id === 'system' || current.id === 'media'" class="extras">
            <q-btn v-if="current.id === 'system'" type="button" flat no-caps color="primary" label="自定义 CSS / JavaScript" @click="openScript" />
            <template v-else>
              <q-btn type="button" flat color="primary" label="刮削设置" @click="openScraper" />
              <q-btn type="button" flat color="primary" label="自定义制作组 / 字幕组" @click="openReleaseGroups" />
            </template>
          </div>
          <div class="basic-save">
            <span role="status">{{ dirty ? '未保存' : '' }}</span>
            <q-btn type="button" flat label="撤销" :disable="!dirty || saving" @click="resetGroup" />
            <q-btn type="submit" color="primary" unelevated :label="'保存' + current.title + '设置'" :disable="!dirty" :loading="saving" />
          </div>
        </form>
      </section>
    </div>

    <q-dialog v-model="scraperVisible" :maximized="$q.screen.lt.sm" persistent>
      <q-card class="dialog-card scraper-dialog">
        <q-card-section class="row items-center no-wrap"><div class="text-h6">刮削设置</div><q-space /><q-btn flat round dense icon="close" @click="scraperVisible = false" /></q-card-section>
        <q-separator />
        <q-tabs v-model="scraperTab" active-color="primary" indicator-color="primary" align="left"><q-tab name="nfo" label="元数据" /><q-tab name="pic" label="图片" /></q-tabs>
        <q-tab-panels v-model="scraperTab" animated><q-tab-panel name="nfo"><div v-for="section in SCRAPER_NFO" :key="section.group" class="scraper-section"><div class="scraper-title">{{ section.group }}</div><q-checkbox v-for="item in section.items" :key="item.key" :model-value="Boolean(form[item.key])" :label="item.label" @update:model-value="setBoolean(item.key, $event)" /></div></q-tab-panel><q-tab-panel name="pic"><div v-for="section in SCRAPER_PIC" :key="section.group" class="scraper-section"><div class="scraper-title">{{ section.group }}</div><q-checkbox v-for="item in section.items" :key="item.key" :model-value="Boolean(form[item.key])" :label="item.label" @update:model-value="setBoolean(item.key, $event)" /></div></q-tab-panel></q-tab-panels>
        <q-separator /><q-card-actions align="right"><q-btn flat label="取消" @click="scraperVisible = false" /><q-btn color="primary" label="保存" @click="saveScraper" /></q-card-actions>
      </q-card>
    </q-dialog>

    <q-dialog v-model="scriptVisible" :maximized="$q.screen.lt.sm" persistent>
      <q-card class="dialog-card script-dialog">
        <q-card-section class="row items-center no-wrap"><div class="text-h6">自定义 CSS/JavaScript</div><q-space /><q-btn flat round dense icon="close" @click="scriptVisible = false" /></q-card-section>
        <q-separator /><q-tabs v-model="scriptTab" active-color="primary" indicator-color="primary" align="left"><q-tab name="css" label="CSS" /><q-tab name="js" label="JavaScript" /></q-tabs>
        <q-tab-panels v-model="scriptTab" animated><q-tab-panel name="css"><q-input v-model="scriptForm.css" type="textarea" outlined autogrow :loading="scriptLoading" placeholder="/* 自定义CSS */" /></q-tab-panel><q-tab-panel name="js"><q-input v-model="scriptForm.javascript" type="textarea" outlined autogrow :loading="scriptLoading" placeholder="// 自定义JavaScript" /></q-tab-panel></q-tab-panels>
        <q-separator /><q-card-actions align="right"><q-btn flat label="取消" @click="scriptVisible = false" /><q-btn color="primary" label="保存" :loading="scriptSaving" @click="saveScript" /></q-card-actions>
      </q-card>
    </q-dialog>

    <q-dialog v-model="releaseGroupsVisible" :maximized="$q.screen.lt.sm">
      <q-card class="dialog-card release-dialog">
        <q-card-section class="row items-center no-wrap"><div class="text-h6">自定义制作组/字幕组 <HelpTip text="多个制作组/字幕组请用 ; 分隔，支持正则表达式。" /></div><q-space /><q-btn flat round dense icon="close" @click="releaseGroupsVisible = false" /></q-card-section>
        <q-card-section><q-input v-model="releaseGroups" type="textarea" outlined autogrow :rows="6" placeholder="多个制作组/字幕组用;分隔，支持正则表达式" /></q-card-section>
        <q-card-actions align="right"><q-btn flat label="取消" @click="releaseGroupsVisible = false" /><q-btn color="primary" label="保存" @click="saveReleaseGroups" /></q-card-actions>
      </q-card>
    </q-dialog>
  </div>
</template>

<style scoped>
.basic-view { min-width: 0; position: relative; }
.settings-layout { display: grid; grid-template-columns: 11rem minmax(0, 960px); align-items: start; gap: 24px; }
.compact { grid-template-columns: minmax(0, 1fr); }
nav { display: grid; gap: 4px; }
nav button { display: flex; align-items: center; gap: 12px; padding: 12px; min-height: 46px; text-align: start; background: transparent; border: none; border-radius: 8px; color: var(--text-primary); font: inherit; cursor: pointer; }
nav button:hover, nav button[aria-current] { background: color-mix(in srgb, var(--q-primary) 10%, transparent); color: var(--q-primary); }
nav button[aria-current] { font-weight: 600; }
nav span { flex: 1; }
.compact nav button { border-bottom: 1px solid var(--border-subtle); border-radius: 0; padding: 16px 0; }
.editor { min-width: 0; container-type: inline-size; }
header { margin-bottom: 20px; }
h2 { font-size: 1.25rem; line-height: 1.5; font-weight: 600; margin: 0; }
p, small, .basic-save span { color: var(--text-secondary); }
p { margin: 4px 0 0; }
small { display: block; margin-top: 5px; font-size: .8125rem; overflow-wrap: anywhere; }
form { background: var(--surface); border: 1px solid var(--border-subtle); border-radius: 12px; }
.block-section { padding: 20px; }
.block-section + .block-section, .basic-save, .extras { border-top: 1px solid var(--border-subtle); }
fieldset { margin: 0; padding: 0; border: 0; min-width: 0; }
legend { font-weight: 600; font-size: 1rem; padding: 0; }
.setting-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; margin-top: 16px; }
.setting-field { min-width: 0; scroll-margin-block: 90px; }
.wide, .setting-field:only-child { grid-column: 1 / -1; }
.toggle-field, .basic-save .q-btn { min-height: 44px; }
.extras, .basic-save { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 12px; }
.basic-save { position: sticky; bottom: 0; z-index: 2; background: var(--surface); border-radius: 0 0 12px 12px; }
.basic-save span { margin-inline-end: auto; }
@container (max-width: 560px) {
  .setting-grid { grid-template-columns: minmax(0, 1fr); }
  .block-section { padding: 16px 12px; }
}
.dialog-card { width: min(92vw, 800px); max-width: none; }
.scraper-dialog { width: min(92vw, 720px); }
.script-dialog { width: min(92vw, 800px); }
.release-dialog { width: min(92vw, 640px); }
.scraper-section { margin-bottom: 18px; }
.scraper-title { font-weight: 600; margin-bottom: 8px; padding-left: 8px; border-left: 3px solid var(--q-primary); }
.scraper-section :deep(.q-checkbox) { margin-right: 16px; min-width: 120px; }
@media (max-width: 599.98px) {
  :global(body:has(.basic-view .basic-save) .app-bottom-nav) { display: none; }
  form { margin-bottom: calc(76px + var(--safe-bottom)); }
  .basic-save { position: fixed; inset: auto 0 0; border-radius: 0; padding: 8px 12px calc(8px + var(--safe-bottom)); }
  .basic-save .q-btn { padding-inline: 10px; }
  .editor { container-type: normal; }
  .setting-grid { grid-template-columns: minmax(0, 1fr); }
  .block-section { padding: 16px 12px; }
  .dialog-card { width: 100%; min-height: 100dvh; }
}
</style>
