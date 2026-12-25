<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import type { QTableColumn } from 'quasar'
import { doAction } from '@/api'
import PageHeader from '@/components/PageHeader.vue'
import { useModalStore } from '@/stores/modal'
import { getUserRssTasks, getUserRssTaskDetail, updateUserRssTask, deleteUserRssTask, runUserRss, listRssArticles, rssArticlesDownload, rssArticlesCheck, rssArticleTest, listRssHistory, getRssParserList, getIndexers, type IndexerItem, type UserRssTask, type UserRssArticle, type UserRssHistory, type UpdateUserRssTaskParams, type RssParser } from '@/api/rss'

const router = useRouter()
const modal = useModalStore()
const loading = ref(false)
const loadError = ref('')
const list = ref<UserRssTask[]>([])
const parsers = ref<RssParser[]>([])
const searchSites = ref<Array<IndexerItem & { id: string }>>([])
const ruleGroups = ref<Array<{ id: number | string; name: string }>>([])
const downloadSettings = ref<Array<{ id: number | string; name: string }>>([])
const expandedIds = ref<Set<number>>(new Set())
const keyword = ref('')
const filtered = computed(() => list.value.filter(task => task.name.toLowerCase().includes((keyword.value || '').trim().toLowerCase())))
const count = computed(() => filtered.value.length)
const running = ref(new Set<number>())
const parserOptions = computed(() => parsers.value.map((parser) => ({ label: parser.name, value: parser.id })))
const ruleOptions = computed(() => ruleGroups.value.map((rule) => ({ label: rule.name, value: rule.id })))
const downloadOptions = computed(() => [{ label: '默认', value: '' }, ...downloadSettings.value.map((setting) => ({ label: setting.name, value: setting.id }))])
const restypeOptions = ['BLURAY', 'REMUX', 'DOLBY', 'WEB', 'HDTV', 'UHD', 'HDR', '3D']
const pixOptions = ['8k', '4k', '1080p', '720p']

async function load() { if (loading.value) return; loading.value = true; loadError.value = ''; try { const response = await getUserRssTasks(); if (response.code === 0) { const detail = response.detail; list.value = Array.isArray(detail) ? detail : detail ? [detail] : [] } else loadError.value = '获取订阅任务失败' } catch (error) { loadError.value = error instanceof Error ? error.message : '获取订阅任务失败' } finally { loading.value = false } }
function toggleDetail(id: number) { const next = new Set(expandedIds.value); next.has(id) ? next.delete(id) : next.add(id); expandedIds.value = next }
async function onRun(row: UserRssTask) {
  if (running.value.has(row.id)) return
  running.value.add(row.id)
  try {
    const response = await runUserRss(row.id)
    if (response.code === 0) {
      modal.success('已执行订阅检查，结果请查看运行记录')
      await load()
    } else modal.error(response.msg || '运行失败')
  } catch (error) {
    modal.error(error instanceof Error ? error.message : '运行失败')
  } finally {
    running.value.delete(row.id)
  }
}
async function onDelete(row: UserRssTask) { if (!await modal.confirm(`确认删除订阅任务「${row.name}」？`, '删除任务')) return; try { const response = await deleteUserRssTask(row.id); if (response.code === 0) { modal.success('删除成功'); await load() } else modal.error(response.msg || '删除失败') } catch (error) { modal.error(error instanceof Error ? error.message : '删除失败') } }
function addressOnly(address?: string) { return address ? address.split('?')[0] : '' }

const dialogVisible = ref(false)
const dialogTitle = ref('新增订阅')
const submitting = ref(false)
const searchSitesSelected = ref<string[]>([])
const allSearchSelected = computed(() => searchSites.value.length > 0 && searchSitesSelected.value.length === searchSites.value.length)
function toggleSearchSites() { searchSitesSelected.value = allSearchSelected.value ? [] : searchSites.value.map((site) => site.name) }
const form = reactive({ id: '' as string | number, name: '', state: 'N', interval: '' as string | number, address: '', parser: '' as string | number, uses: 'D' as 'D' | 'R', include: '', exclude: '', rule: '' as string | number, save_path: '', download_setting: '' as string | number, recognization: 'Y', restype: '', pix: '', team: '', over_edition: '0' })

function resetForm() { Object.assign(form, { id: '', name: '', state: 'N', interval: '', address: '', parser: parsers.value[0]?.id ?? '', uses: 'D', include: '', exclude: '', rule: '', save_path: '', download_setting: '', recognization: 'Y', restype: '', pix: '', team: '', over_edition: '0' }); searchSitesSelected.value = searchSites.value.map((site) => site.name) }
function openAdd() { resetForm(); dialogTitle.value = '新增订阅'; dialogVisible.value = true }
async function openEdit(row: UserRssTask) { try { const response = await getUserRssTaskDetail(row.id); if (response.code !== 0) { modal.error('获取任务详情失败'); return }; const detail = response.detail as UserRssTask; resetForm(); Object.assign(form, { id: detail.id, name: detail.name, state: detail.state || 'N', interval: detail.interval ?? '', address: detail.address || '', parser: detail.parser ?? '', uses: (detail.uses as 'D' | 'R') || 'D', include: detail.include || '', exclude: detail.exclude || '', rule: detail.filter ?? '', save_path: detail.save_path || '', download_setting: detail.download_setting ?? '', recognization: detail.recognization || 'Y', over_edition: String(detail.over_edition ?? '0') }); const filterArgs = detail.filter_args || {}; form.restype = filterArgs.restype || ''; form.pix = filterArgs.pix || ''; form.team = filterArgs.team || ''; const sites = detail.sites || { search_sites: [] }; searchSitesSelected.value = sites.search_sites?.length ? sites.search_sites.map(String) : searchSites.value.map((site) => site.name); dialogTitle.value = '编辑订阅'; dialogVisible.value = true } catch (error) { modal.error(error instanceof Error ? error.message : '获取任务详情失败') } }
async function submit() { if (!form.name.trim()) { modal.warning('请输入名称'); return }; if (!form.interval || isNaN(Number(form.interval))) { modal.warning('请输入有效的刷新间隔'); return }; if (!form.address.trim()) { modal.warning('请输入 RSS 地址'); return }; if (!form.parser) { modal.warning('请选择解析器'); return }; const params: UpdateUserRssTaskParams = { id: form.id || undefined, name: form.name.trim(), address: form.address.trim(), parser: form.parser, interval: form.interval, uses: form.uses, state: form.state, include: form.include, exclude: form.exclude, rule: form.rule, save_path: form.save_path, download_setting: form.download_setting }; if (form.uses === 'D') params.recognization = form.recognization; else { params.over_edition = form.over_edition; params.sites = { search_sites: allSearchSelected.value ? [] : searchSitesSelected.value }; params.restype = form.restype; params.pix = form.pix; params.team = form.team }; submitting.value = true; try { const response = await updateUserRssTask(params); if (response.code === 0) { modal.success(form.id ? '保存成功' : '新增成功'); dialogVisible.value = false; await load() } else modal.error(response.msg || '保存失败') } catch (error) { modal.error(error instanceof Error ? error.message : '保存失败') } finally { submitting.value = false } }

const articlesDialogVisible = ref(false)
const articlesLoading = ref(false)
const articlesList = ref<UserRssArticle[]>([])
const articlesUses = ref('D')
const articlesTaskId = ref<string | number>('')
const articlesTitle = ref('订阅预览')
const selectedArticles = ref<UserRssArticle[]>([])
const articleColumns: QTableColumn<UserRssArticle>[] = [{ name: 'title', label: '标题', field: 'title', align: 'left' }, { name: 'state', label: '状态', field: 'finish_flag', align: 'left' }, { name: 'date', label: '发布时间', field: 'date', align: 'left' }, { name: 'actions', label: '操作', field: 'title', align: 'right' }]
const historyColumns: QTableColumn<UserRssHistory>[] = [{ name: 'title', label: '标题', field: 'title', align: 'left' }, { name: 'downloader', label: '下载器', field: 'downloader', align: 'left' }, { name: 'date', label: '下载时间', field: 'date', align: 'left' }]
function articleSelected(article: UserRssArticle) { return selectedArticles.value.some((item) => item.title === article.title && item.enclosure === article.enclosure) }
function toggleArticle(article: UserRssArticle) { selectedArticles.value = articleSelected(article) ? selectedArticles.value.filter((item) => item !== article) : [...selectedArticles.value, article] }
async function openArticles(row: UserRssTask) { articlesTitle.value = `订阅预览 - ${row.name}`; articlesTaskId.value = row.id; articlesDialogVisible.value = true; articlesLoading.value = true; articlesList.value = []; selectedArticles.value = []; try { const response = await listRssArticles(row.id); if (response.code === 0) { articlesList.value = response.data || []; articlesUses.value = response.uses || 'D' } else modal.warning(response.msg || '未获取到报文') } catch (error) { modal.error(error instanceof Error ? error.message : '获取报文失败') } finally { articlesLoading.value = false } }
function selectedArticlePayload() { return selectedArticles.value.map((article) => ({ title: article.title, enclosure: article.enclosure || '' })) }
async function batchDownload() { if (!selectedArticles.value.length) { modal.warning('请先选择文章'); return }; try { const response = await rssArticlesDownload(articlesTaskId.value, selectedArticlePayload()); response.code === 0 ? modal.success('添加下载成功') : modal.error('添加下载失败'); await openArticles({ id: articlesTaskId.value, name: '' } as UserRssTask) } catch (error) { modal.error(error instanceof Error ? error.message : '下载失败') } }
async function batchCheck(flag: 'set_finished' | 'set_unfinish') { if (!selectedArticles.value.length) { modal.warning('请先选择文章'); return }; try { const response = await rssArticlesCheck(flag, selectedArticlePayload()); if (response.code === 0) { modal.success('处理成功'); await openArticles({ id: articlesTaskId.value, name: '' } as UserRssTask) } else modal.error('处理失败') } catch (error) { modal.error(error instanceof Error ? error.message : '处理失败') } }
async function singleDownload(article: UserRssArticle) { try { const response = await rssArticlesDownload(articlesTaskId.value, [{ title: article.title, enclosure: article.enclosure || '' }]); response.code === 0 ? modal.success('添加下载成功') : modal.error('添加下载失败'); await openArticles({ id: articlesTaskId.value, name: '' } as UserRssTask) } catch (error) { modal.error(error instanceof Error ? error.message : '下载失败') } }
async function testArticle(article: UserRssArticle) { try { const response = await rssArticleTest(articlesTaskId.value, article.title); if (response.code === 0 && response.data) { const data = response.data; modal.info(`${(data.name as string) || (data.title as string) || '无法识别'} / ${data.match_flag ? '匹配' : '不匹配'} / ${data.exist_flag ? '本地已存在' : '本地不存在'}`) } else modal.warning('无法识别') } catch (error) { modal.error(error instanceof Error ? error.message : '测试失败') } }

const historyDialogVisible = ref(false)
const historyLoading = ref(false)
const historyList = ref<UserRssHistory[]>([])
const historyTitle = ref('订阅下载历史')
async function openHistory(row: UserRssTask) { historyTitle.value = `订阅下载历史 - ${row.name}`; historyDialogVisible.value = true; historyLoading.value = true; historyList.value = []; try { const response = await listRssHistory(row.id); if (response.code === 0) historyList.value = response.data || []; else modal.warning(response.msg || '无下载记录') } catch (error) { modal.error(error instanceof Error ? error.message : '获取历史失败') } finally { historyLoading.value = false } }
function goParser() { router.push('/rss_parser') }
async function loadOptions() { try { const [parserRes, ruleRes, settingRes, indexerRes] = await Promise.all([getRssParserList(), doAction<{ code: number; ruleGroups?: Array<{ id: number; name: string }> }>('get_filterrules', {}), doAction<{ code: number; data?: Array<{ id: number | string; name: string }> }>('get_download_setting', {}), getIndexers()]); if (parserRes.code === 0) parsers.value = parserRes.detail || []; if (ruleRes.code === 0) ruleGroups.value = ruleRes.ruleGroups || []; if (settingRes.code === 0) downloadSettings.value = settingRes.data || []; if (indexerRes.code === 0) searchSites.value = indexerRes.indexers.map((site, index) => ({ ...site, id: site.name || String(index) })) } catch { /* optional form options can be retried by reloading the page */ } }
onMounted(load)
onMounted(loadOptions)
</script>

<template>
  <div class="page-shell user-rss">
    <PageHeader title="自定义订阅" description="管理自定义 RSS 订阅任务"><template #actions><q-btn color="primary" unelevated icon="add" label="新建订阅任务" @click="openAdd" /><q-btn outline icon="account_tree" label="RSS 解析器" @click="goParser" /><q-btn outline icon="refresh" label="刷新" :loading="loading" @click="load" /></template></PageHeader>
    <q-banner v-if="loadError" class="q-mb-md" rounded inline-actions dense><template #avatar><q-icon name="error_outline" color="negative" /></template>{{ loadError }}<template #action><q-btn flat color="primary" label="重试" @click="load" /></template></q-banner>
    <div class="row items-center q-mb-md"><q-input v-model="keyword" outlined dense clearable label="搜索任务名称" class="q-mr-md" />{{ count }} 个任务</div>
    <q-card v-if="!loading && !loadError && !count" flat bordered class="empty-card"><q-card-section class="column items-center q-pa-xl text-secondary"><q-icon name="rss_feed" size="44px" /><div class="q-mt-sm">{{ keyword ? '没有匹配的任务' : '当前没有自定义订阅内容' }}</div><q-btn class="q-mt-md" color="primary" unelevated label="新建订阅任务" @click="openAdd" /></q-card-section></q-card>
    <div v-else class="task-list"><q-card v-for="task in filtered" :key="task.id" flat bordered class="task-card"><q-card-section class="task-header"><div class="row items-center no-wrap min-width-0"><span class="text-caption q-mr-sm">{{ running.has(task.id) ? '执行中' : task.state === 'Y' ? '已启用' : '已停用' }}</span><div class="task-name ellipsis">{{ task.name }}</div><q-btn flat round dense color="primary" icon="bolt" :loading="running.has(task.id)" aria-label="立即运行" @click="onRun(task)" /></div><q-space /><div class="row items-center q-gutter-xs"><q-badge v-if="task.uses === 'D' && task.recognization === 'Y'" color="primary" label="TMDB" /><q-badge :color="task.uses === 'D' ? 'primary' : 'positive'" :label="task.uses_text || (task.uses === 'D' ? '下载' : '订阅')" /></div><div class="row q-gutter-xs q-ml-sm"><q-btn flat round dense icon="unfold_more" aria-label="展开详情" @click="toggleDetail(task.id)" /><q-btn flat round dense icon="visibility" aria-label="预览报文" @click="openArticles(task)" /><q-btn flat round dense icon="edit" aria-label="编辑" @click="openEdit(task)" /><q-btn flat round dense color="negative" icon="delete" aria-label="删除" @click="onDelete(task)" /></div></q-card-section><q-separator /><q-slide-transition><q-card-section v-show="expandedIds.has(task.id)" class="detail-grid"><div class="detail-item detail-wide"><div class="detail-label">地址</div><div class="detail-value small break">{{ addressOnly(task.address) }}</div></div><div class="detail-item"><div class="detail-label">解析器</div><div class="detail-value">{{ task.parser_name || task.parser }}</div></div><div class="detail-item"><div class="detail-label">刷新间隔</div><div class="detail-value">{{ task.interval }} 分钟</div></div><div class="detail-item"><div class="detail-label">动作</div><div class="detail-value"><q-badge :color="task.uses === 'D' ? 'primary' : 'positive'" :label="task.uses_text || task.uses" /></div></div><div v-if="task.uses === 'D'" class="detail-item"><div class="detail-label">包含 / 排除</div><div class="detail-value small">{{ task.include || '—' }} / {{ task.exclude || '—' }}</div></div><div v-if="task.uses === 'D'" class="detail-item"><div class="detail-label">过滤规则</div><div class="detail-value">{{ task.filter_name || '—' }}</div></div><div v-if="task.uses === 'D'" class="detail-item"><div class="detail-label">保存路径</div><div class="detail-value small">{{ task.save_path || '自动' }}</div></div><div class="detail-item"><div class="detail-label">状态</div><div class="detail-value"><q-badge :color="task.state === 'Y' ? 'positive' : 'negative'" :label="task.state === 'Y' ? '正在运行' : '已停用'" /></div></div><div class="detail-item"><div class="detail-label">已处理数量</div><div class="detail-value"><q-btn v-if="task.uses === 'D'" flat dense color="primary" :label="String(task.counter || 0)" @click="openHistory(task)" /><span v-else>{{ task.counter || 0 }}</span></div></div><div class="detail-item"><div class="detail-label">最后更新时间</div><div class="detail-value small">{{ task.update_time || '—' }}</div></div><div v-if="task.uses === 'D'" class="detail-item"><div class="detail-label">下载设置</div><div class="detail-value"><q-badge :color="task.download_setting ? 'warning' : 'grey-6'" :label="task.download_setting ? (downloadSettings.find((setting) => String(setting.id) === String(task.download_setting))?.name || '默认') : '默认'" /></div></div></q-card-section></q-slide-transition></q-card></div>

    <q-dialog v-model="dialogVisible" :maximized="$q.screen.lt.sm" :full-width="!$q.screen.lt.sm"><q-card class="editor-dialog"><q-card-section class="row items-center"><div class="text-h6">{{ dialogTitle }}</div><q-space /><q-btn flat round dense icon="close" aria-label="关闭" v-close-popup /></q-card-section><q-separator /><q-card-section class="editor-form"><div class="form-section"><div class="section-title">基础设置</div><div class="form-grid form-grid-three"><q-input v-model="form.name" outlined label="名称" placeholder="别名" :disable="submitting" /><q-select v-model="form.state" outlined label="状态" :options="[{ label: '正常', value: 'Y' }, { label: '停用', value: 'N' }]" emit-value map-options :disable="submitting" /><q-input v-model="form.interval" outlined type="number" label="刷新间隔（分钟）" placeholder="30" :disable="submitting" /></div><div class="form-grid form-grid-wide"><q-input v-model="form.address" outlined label="RSS 地址" placeholder="RSS 地址" :disable="submitting" /><q-select v-model="form.parser" outlined label="解析器" :options="parserOptions" emit-value map-options :disable="submitting" /></div><q-option-group v-model="form.uses" :options="[{ label: '下载', value: 'D' }, { label: '订阅', value: 'R' }]" type="radio" inline color="primary" :disable="submitting" /></div><div class="form-section"><div class="section-title">匹配规则</div><div class="form-grid"><q-input v-model="form.include" outlined label="包含" placeholder="关键字 / 正则" :disable="submitting" /><q-input v-model="form.exclude" outlined label="排除" placeholder="关键字 / 正则" :disable="submitting" /></div><template v-if="form.uses === 'D'"><div class="form-grid form-grid-three"><q-select v-model="form.rule" outlined clearable label="过滤规则" :options="ruleOptions" emit-value map-options :disable="submitting" /><q-select v-model="form.download_setting" outlined clearable label="下载设置" :options="downloadOptions" emit-value map-options :disable="submitting" /><q-input v-model="form.save_path" outlined label="保存路径" placeholder="留空自动选择" :disable="submitting" /></div><q-select v-model="form.recognization" outlined label="识别媒体" :options="[{ label: '是', value: 'Y' }, { label: '否', value: 'N' }]" emit-value map-options :disable="submitting" /></template><template v-else><div class="form-grid"><q-select v-model="form.restype" outlined clearable label="质量" :options="restypeOptions" :disable="submitting" /><q-select v-model="form.pix" outlined clearable label="分辨率" :options="pixOptions" :disable="submitting" /></div><div class="form-grid"><q-input v-model="form.team" outlined label="制作组" placeholder="支持正则" :disable="submitting" /><q-select v-model="form.rule" outlined clearable label="过滤规则" :options="[{ label: '默认规则', value: '' }, ...ruleOptions]" emit-value map-options :disable="submitting" /></div><div class="form-grid"><q-select v-model="form.download_setting" outlined clearable label="下载设置" :options="[{ label: '默认', value: '' }, ...downloadSettings.map((setting) => ({ label: setting.name, value: setting.id }))]" emit-value map-options :disable="submitting" /><q-input v-model="form.save_path" outlined label="保存路径" placeholder="留空使用默认" :disable="submitting" /></div><q-select v-model="form.over_edition" outlined label="洗版" :options="[{ label: '否', value: '0' }, { label: '是', value: '1' }]" emit-value map-options :disable="submitting" /></template></div><div v-if="form.uses === 'R'" class="form-section"><div class="section-title row items-center">索引器<q-space /><q-btn flat dense color="primary" :label="allSearchSelected ? '全不选' : '全选'" @click="toggleSearchSites" /></div><div v-if="searchSites.length" class="site-grid"><q-checkbox v-for="site in searchSites" :key="site.id" v-model="searchSitesSelected" :val="site.name" :label="site.name" :disable="submitting" /></div><div v-else class="text-caption text-secondary">暂无可用索引器</div></div></q-card-section><q-separator /><q-card-actions align="right" class="dialog-actions"><q-btn flat label="取消" :disable="submitting" v-close-popup /><q-btn color="primary" unelevated label="保存" :loading="submitting" @click="submit" /></q-card-actions></q-card></q-dialog>

    <q-dialog v-model="articlesDialogVisible" :maximized="$q.screen.lt.sm" :full-width="!$q.screen.lt.sm"><q-card class="articles-dialog"><q-card-section class="row items-center"><div class="text-h6 ellipsis">{{ articlesTitle }}</div><q-space /><q-btn flat round dense icon="close" aria-label="关闭" v-close-popup /></q-card-section><q-separator /><q-card-section><q-table v-if="!$q.screen.lt.sm" v-model:selected="selectedArticles" flat selection="multiple" :rows="articlesList" :columns="articleColumns" row-key="title" :loading="articlesLoading" hide-pagination :rows-per-page-options="[0]" no-data-label="暂无报文"><template #body-cell-title="slotProps"><q-td :props="slotProps"><a v-if="slotProps.row.link" :href="slotProps.row.link" target="_blank" rel="noreferrer" class="article-link">{{ slotProps.row.title }}</a><span v-else>{{ slotProps.row.title }}</span><q-badge v-if="slotProps.row.size" class="q-ml-sm" color="positive" :label="slotProps.row.size" /><q-btn flat dense color="primary" label="识别" @click="testArticle(slotProps.row)" /></q-td></template><template #body-cell-state="slotProps"><q-td :props="slotProps"><q-badge :color="slotProps.row.finish_flag ? 'primary' : 'warning'" :label="slotProps.row.finish_flag ? '已处理' : '未处理'" /></q-td></template><template #body-cell-actions="slotProps"><q-td :props="slotProps"><q-btn v-if="articlesUses === 'D'" flat dense icon="download" color="primary" label="下载" @click="singleDownload(slotProps.row)" /></q-td></template></q-table><div v-else class="article-mobile-list"><q-card v-for="article in articlesList" :key="article.title" flat bordered class="article-item"><q-card-section class="row no-wrap q-gutter-sm"><q-checkbox :model-value="articleSelected(article)" @update:model-value="toggleArticle(article)" /><div class="col min-width-0"><a v-if="article.link" :href="article.link" target="_blank" rel="noreferrer" class="article-link ellipsis-2-lines">{{ article.title }}</a><div v-else class="article-link ellipsis-2-lines">{{ article.title }}</div><div class="row items-center q-gutter-xs q-mt-xs"><q-badge :color="article.finish_flag ? 'primary' : 'warning'" :label="article.finish_flag ? '已处理' : '未处理'" /><span v-if="article.size" class="text-caption text-secondary">{{ article.size }}</span><span class="text-caption text-secondary">{{ article.date }}</span></div></div></q-card-section><q-card-actions align="right"><q-btn flat color="primary" label="识别" @click="testArticle(article)" /><q-btn v-if="articlesUses === 'D'" flat color="primary" icon="download" label="下载" @click="singleDownload(article)" /></q-card-actions></q-card><q-item v-if="!articlesLoading && !articlesList.length"><q-item-section class="text-center text-secondary q-py-xl">暂无报文</q-item-section></q-item></div></q-card-section><q-separator /><q-card-actions align="right" class="dialog-actions"><q-btn v-if="articlesUses === 'D'" outline icon="download" label="批量下载" @click="batchDownload" /><q-btn color="positive" flat label="标记已处理" @click="batchCheck('set_finished')" /><q-btn color="warning" flat label="标记未处理" @click="batchCheck('set_unfinish')" /><q-btn flat label="关闭" v-close-popup /></q-card-actions></q-card></q-dialog>
    <q-dialog v-model="historyDialogVisible" :maximized="$q.screen.lt.sm" :full-width="!$q.screen.lt.sm"><q-card class="history-dialog"><q-card-section class="row items-center"><div class="text-h6 ellipsis">{{ historyTitle }}</div><q-space /><q-btn flat round dense icon="close" aria-label="关闭" v-close-popup /></q-card-section><q-separator /><q-card-section><q-table flat :rows="historyList" :columns="historyColumns" row-key="date" :loading="historyLoading" hide-pagination :rows-per-page-options="[0]" no-data-label="暂无下载记录"><template #body-cell-downloader="slotProps"><q-td :props="slotProps"><q-badge v-if="slotProps.row.downloader" outline color="primary" :label="slotProps.row.downloader" /></q-td></template></q-table></q-card-section></q-card></q-dialog>
  </div>
</template>

<style scoped>
.user-rss { max-width: 1600px; margin: 0 auto; }
.task-list { display: grid; gap: 12px; }
.task-card { overflow: hidden; border-radius: 12px; }
.task-header { display: flex; align-items: center; gap: 8px; min-height: 64px; }
.state-dot { width: 10px; height: 10px; flex: 0 0 auto; border-radius: 50%; }
.state-dot.on { background: var(--q-positive); box-shadow: 0 0 0 4px color-mix(in srgb, var(--q-positive) 15%, transparent); }
.state-dot.off { background: var(--q-negative); }
.task-name { color: var(--text-primary); font-size: 16px; font-weight: 650; }
.detail-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 16px; }
.detail-wide { grid-column: 1 / -1; }
.detail-item { min-width: 0; }
.detail-label { margin-bottom: 4px; color: var(--text-secondary); font-size: 12px; }
.detail-value { color: var(--text-primary); font-size: 13px; word-break: break-word; }
.detail-value.small { color: var(--text-secondary); font-size: 12px; }
.break { word-break: break-all; }
.empty-card { border-radius: 12px; }
.editor-dialog, .articles-dialog, .history-dialog { width: min(820px, calc(100vw - 32px)); max-width: none; border-radius: 16px; }
.articles-dialog { width: min(980px, calc(100vw - 32px)); }
.history-dialog { width: min(800px, calc(100vw - 32px)); }
.editor-form { display: grid; gap: 22px; }
.form-section { display: grid; gap: 14px; }
.section-title { padding-bottom: 5px; border-bottom: 1px solid var(--border-subtle); color: var(--text-primary); font-size: 14px; font-weight: 650; }
.form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.form-grid-three { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.form-grid-wide { grid-template-columns: 2fr 1fr; }
.site-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px 16px; max-height: 260px; overflow-y: auto; }
.dialog-actions { gap: 8px; }
.article-link { color: var(--q-primary); text-decoration: none; word-break: break-all; }
.article-link:hover { text-decoration: underline; }
.article-mobile-list { display: grid; gap: 10px; }
.article-item { border-radius: 10px; }
.min-width-0 { min-width: 0; }
@media (max-width: 900px) { .form-grid-three { grid-template-columns: repeat(2, minmax(0, 1fr)); } .site-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 599px) { .task-header { flex-wrap: wrap; } .task-header > .q-space { display: none; } .task-header > .row:last-child { margin-left: auto; } .detail-grid { grid-template-columns: 1fr 1fr; gap: 12px; } .form-grid, .form-grid-three, .form-grid-wide, .site-grid { grid-template-columns: 1fr; } .editor-dialog, .articles-dialog, .history-dialog { width: 100%; min-height: 100dvh; border-radius: 0; } .dialog-actions { position: sticky; bottom: 0; flex-wrap: wrap; padding: 10px 16px calc(10px + var(--safe-bottom)); background: var(--surface); } .dialog-actions :deep(.q-btn) { min-height: 44px; } }
</style>
