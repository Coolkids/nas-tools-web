<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { doAction } from '@/api'
import PageHeader from '@/components/PageHeader.vue'
import HelpTip from '@/components/HelpTip.vue'
import PosterPreview from '@/components/PosterPreview.vue'
import { useModalStore } from '@/stores/modal'

interface CustomWord {
  id: number
  replaced: string
  replace: string
  front: string
  back: string
  offset: string
  regex: number
  season: number
  type: number
  enabled: number
  help: string
}
interface WordGroup {
  id: number
  name: string
  type: number
  tmdbid: number | null
  seasons: number
  link?: string
  image?: string
  words: CustomWord[]
}
interface ImportGroup {
  id: number
  name: string
  link?: string
  words: CustomWord[]
}
interface RuleTestResult {
  original_title: string
  processed_title: string
  messages: string[]
  matched: { ignored: string[]; replaced: string[]; offset: string[] }
}
const modal = useModalStore()
const groups = ref<WordGroup[]>([])
const loading = ref(false)
const compact = ref(true)
const showRules = ref(false)
const activeId = ref(-1)
const active = computed(() => groups.value.find((group) => group.id === activeId.value))
const groupQuery = ref('')
const query = ref('')
const kind = ref(0)
const status = ref(-1)
const busy = ref(false)
const loadError = ref('')
const groupName = (group: WordGroup) => (group.id === -1 ? '通用规则' : group.name)
const groupList = computed(() =>
  groups.value
    .filter((group) => groupName(group).toLowerCase().includes(groupQuery.value.trim().toLowerCase()))
    .map((group) => {
      const enabled = group.words.filter((word) => word.enabled === 1).length
      return { group, enabled, state: enabled === 0 ? false : enabled === group.words.length ? true : null }
    })
)
const visible = computed(() => {
  const search = query.value.trim().toLowerCase()
  return (active.value?.words ?? []).filter(
    (word) =>
      (!kind.value || word.type === kind.value) &&
      (status.value === -1 || word.enabled === status.value) &&
      [word.replaced, word.replace, word.front, word.back, word.offset, word.help]
        .join(' ')
        .toLowerCase()
        .includes(search)
  )
})
function choose(id: number) {
  activeId.value = id
  showRules.value = true
  if (compact.value) window.scrollTo(0, 0)
}
function clearFilters() {
  query.value = ''
  kind.value = 0
  status.value = -1
}
watch(activeId, clearFilters)
const selectedIds = ref<Set<string>>(new Set())
const selectedCount = computed(() => selectedIds.value.size)
const selectedByGroup = computed(() => {
  const counts = new Map<number, number>()
  for (const key of selectedIds.value) {
    const id = Number(key.split('_')[0])
    counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return counts
})
const wordTypes = [
  { value: 1, label: '屏蔽' },
  { value: 2, label: '替换' },
  { value: 3, label: '替换 + 集偏移' },
  { value: 4, label: '集偏移' }
]

const editVisible = ref(false)
const editTitle = ref('新增识别词')
const editSaving = ref(false)
const form = reactive({
  id: '' as string | number,
  gid: '' as string | number,
  group_type: 1,
  new_replaced: '',
  new_replace: '',
  new_front: '',
  new_back: '',
  new_offset: '',
  new_help: '',
  season: -1,
  type: 1,
  enabled: 1,
  regex: 1
})
const groupVisible = ref(false)
const groupSaving = ref(false)
const groupForm = reactive({ gid: null as number | null, tmdb_id: '', tmdb_type: 'tv' })
const seasons = computed(() => [
  { value: -1, label: '全部季' },
  ...Array.from({ length: active.value?.seasons || 0 }, (_, i) => ({ value: i + 1, label: '第 ' + (i + 1) + ' 季' }))
])
const testTitle = ref('')
const testLoading = ref(false)
const testError = ref('')
const testResult = ref<RuleTestResult | null>(null)
const testMatches = computed(() => [
  { label: '命中屏蔽词', words: testResult.value?.matched.ignored || [] },
  { label: '命中替换词', words: testResult.value?.matched.replaced || [] },
  { label: '命中集偏移', words: testResult.value?.matched.offset || [] }
])
const testMatched = computed(() => testMatches.value.some((item) => item.words.length > 0))
const exportNoteVisible = ref(false)
const exportNote = ref('')
const exportIdsInfo = ref('')
const exportCodeVisible = ref(false)
const exportCode = ref('')
const importCodeVisible = ref(false)
const importCode = ref('')
const importAnalysing = ref(false)
const importAnalyseVisible = ref(false)
const importAnalyseNote = ref('')
const importAnalyseGroups = ref<ImportGroup[]>([])
const importAnalyseSelected = ref<Set<string>>(new Set())
const importSaving = ref(false)

function keyOf(group: WordGroup | ImportGroup, word: CustomWord) {
  return `${group.id}_${word.id}`
}
const visibleKeys = computed(() => (active.value ? visible.value.map((word) => keyOf(active.value!, word)) : []))
const checked = computed(() => {
  const count = visibleKeys.value.filter((key) => selectedIds.value.has(key)).length
  return !count ? false : count === visibleKeys.value.length ? true : null
})
function selectVisible() {
  const remove = checked.value === true
  for (const key of visibleKeys.value) {
    if (remove) selectedIds.value.delete(key)
    else selectedIds.value.add(key)
  }
}
function toggleSelect(key: string) {
  const next = new Set(selectedIds.value)
  next.has(key) ? next.delete(key) : next.add(key)
  selectedIds.value = next
}
function selectImportGroupAll(group: ImportGroup, checked: boolean) {
  const next = new Set(importAnalyseSelected.value)
  group.words.forEach((word) => (checked ? next.add(keyOf(group, word)) : next.delete(keyOf(group, word))))
  importAnalyseSelected.value = next
}
function toggleImportSelect(key: string) {
  const next = new Set(importAnalyseSelected.value)
  next.has(key) ? next.delete(key) : next.add(key)
  importAnalyseSelected.value = next
}
function seasonLabel(season: number) {
  return season === -1 ? '全部季' : season === -2 ? '' : `第${season}季`
}
async function load() {
  if (loading.value) return
  loading.value = true
  loadError.value = ''
  clearTest()
  try {
    const res = await doAction<{ code: number; msg?: string; result?: WordGroup[] }>('get_customwords', {})
    if (res.code !== 0) throw new Error(res.msg || '获取识别词失败')
    groups.value = (res.result || []).map((group) => ({
      ...group,
      id: Number(group.id),
      type: Number(group.type),
      tmdbid: group.tmdbid ? Number(group.tmdbid) : null,
      seasons: Number(group.seasons),
      words: group.words.map((word) => ({
        ...word,
        id: Number(word.id),
        type: Number(word.type),
        season: Number(word.season),
        enabled: Number(word.enabled),
        regex: Number(word.regex)
      }))
    }))
    if (!active.value) {
      activeId.value = groups.value[0]?.id ?? -1
      showRules.value = false
    }
    const validIds = new Set(groups.value.flatMap((group) => group.words.map((word) => keyOf(group, word))))
    selectedIds.value = new Set([...selectedIds.value].filter((id) => validIds.has(id)))
  } catch (error) {
    loadError.value = error instanceof Error ? error.message : '获取识别词失败'
  } finally {
    loading.value = false
  }
}
function resetWord(group: WordGroup) {
  Object.assign(form, {
    id: '',
    gid: group.id,
    group_type: group.type,
    new_replaced: '',
    new_replace: '',
    new_front: '',
    new_back: '',
    new_offset: '',
    new_help: '',
    season: -1,
    type: 1,
    enabled: 1,
    regex: 1
  })
  editTitle.value = '新增识别词'
  editVisible.value = true
}
async function openEdit(word: CustomWord, group: WordGroup) {
  if (busy.value) return
  busy.value = true
  try {
    const res = await doAction<{ code: number; msg?: string; data?: CustomWord }>('get_custom_word', { wid: word.id })
    if (activeId.value !== group.id || (compact.value && !showRules.value)) return
    const data = res.data
    if (res.code !== 0 || !data?.id) throw new Error(res.msg || '获取识别词详情失败')
    Object.assign(form, {
      id: word.id,
      gid: group.id,
      group_type: group.type,
      new_replaced: data.replaced ?? '',
      new_replace: data.replace ?? '',
      new_front: data.front ?? '',
      new_back: data.back ?? '',
      new_offset: data.offset ?? '',
      new_help: data.help ?? '',
      season: group.type === 1 ? -1 : Number(data.season ?? -1),
      type: Number(data.type),
      enabled: Number(data.enabled),
      regex: Number(data.regex)
    })
    editTitle.value = '编辑识别词'
    editVisible.value = true
  } catch (error) {
    modal.error(error instanceof Error ? error.message : '获取识别词详情失败')
  } finally {
    busy.value = false
  }
}
async function submitWord() {
  if (editSaving.value) return
  if (form.type === 1 && !form.new_replaced) return modal.warning('请填写被替换词')
  if ((form.type === 2 || form.type === 3) && (!form.new_replaced || !form.new_replace))
    return modal.warning('请填写被替换词和替换词')
  if ((form.type === 3 || form.type === 4) && (!form.new_front || !form.new_back || !form.new_offset))
    return modal.warning('请填写定位词和偏移集数')
  editSaving.value = true
  try {
    const payload: Record<string, string> = {}
    Object.entries(form).forEach(([key, value]) => {
      payload[key] = String(value ?? '')
    })
    const res = await doAction<{ code: number; msg?: string }>('add_or_edit_custom_word', payload)
    if (res.code === 0) {
      editVisible.value = false
      clearFilters()
      modal.success('保存成功')
      load()
    } else modal.error(res.msg || '保存失败')
  } finally {
    editSaving.value = false
  }
}
async function deleteWord(word: CustomWord) {
  const ok = await modal.confirm(`确认删除识别词「${word.replaced || word.front}」？`)
  if (!ok) return
  const res = await doAction<{ code: number; msg?: string }>('delete_custom_word', { id: word.id })
  if (res.code === 0) {
    modal.success('删除成功')
    load()
  } else modal.error(res.msg || '删除失败')
}
async function deleteGroup(group: WordGroup) {
  const ok = await modal.confirm('组内识别词将被同步删除，是否确认？')
  if (!ok) return
  const res = await doAction<{ code: number; msg?: string }>('delete_custom_word_group', { gid: group.id })
  if (res.code === 0) {
    modal.success('删除成功')
    load()
  } else modal.error(res.msg || '删除失败')
}
async function changeStatus(flag: 'enable' | 'disable', targets?: string[]) {
  if (busy.value || loading.value) return
  const ids = targets ?? [...selectedIds.value]
  if (!ids.length) return
  busy.value = true
  try {
    const res = await doAction<{ code: number; msg?: string }>('check_custom_words', { flag, ids_info: ids })
    if (res.code !== 0) throw new Error(res.msg || '操作失败')
    const updated = new Set(ids)
    for (const group of groups.value) {
      for (const word of group.words) {
        if (updated.has(keyOf(group, word))) word.enabled = flag === 'enable' ? 1 : 0
      }
    }
    if (!targets) ids.forEach((id) => selectedIds.value.delete(id))
    clearTest()
  } catch (error) {
    modal.error(error instanceof Error ? error.message : '操作失败')
  } finally {
    busy.value = false
  }
}
function openGroup(group?: WordGroup) {
  Object.assign(groupForm, {
    gid: group?.id ?? null,
    tmdb_id: group?.tmdbid ? String(group.tmdbid) : '',
    tmdb_type: group?.type === 1 ? 'movie' : 'tv'
  })
  groupVisible.value = true
}
async function submitGroup() {
  const tmdbId = groupForm.tmdb_id.trim()
  if (!/^\d+$/.test(tmdbId) || !Number.isSafeInteger(Number(tmdbId)) || Number(tmdbId) <= 0)
    return modal.warning('请填写有效的 TMDB ID')
  if (groupSaving.value) return
  const editing = groupForm.gid !== null
  groupSaving.value = true
  try {
    const res = await doAction<{ code: number; msg?: string }>(
      editing ? 'update_custom_word_group' : 'add_custom_word_group',
      { ...groupForm, tmdb_id: tmdbId }
    )
    if (res.code === 0) {
      groupVisible.value = false
      modal.success(editing ? '修改成功' : '新增成功')
      groupQuery.value = ''
      await load()
      const target = groups.value.find(
        (group) => group.tmdbid === Number(tmdbId) && group.type === (groupForm.tmdb_type === 'tv' ? 2 : 1)
      )
      if (target) choose(target.id)
    } else modal.error(res.msg || '保存失败')
  } catch (error) {
    modal.error(error instanceof Error ? error.message : '保存失败')
  } finally {
    groupSaving.value = false
  }
}
let testVersion = 0
function clearTest() {
  testVersion++
  testResult.value = null
  testError.value = ''
}
watch(testTitle, clearTest)
const output = computed(() => {
  const before = Array.from(testResult.value?.original_title ?? '')
  const after = Array.from(testResult.value?.processed_title ?? '')
  let start = 0
  let end = after.length
  while (start < end && before[start] === after[start]) start++
  while (
    end > start &&
    before.length - (after.length - end) > start &&
    after[end - 1] === before[before.length - (after.length - end) - 1]
  )
    end--
  return [after.slice(0, start).join(''), after.slice(start, end).join(''), after.slice(end).join('')]
})
async function testRules() {
  if (!testTitle.value.trim()) return modal.warning('请输入用于测试的资源名称')
  if (testLoading.value) return
  const version = ++testVersion
  testLoading.value = true
  testError.value = ''
  testResult.value = null
  try {
    const res = await doAction<{ code: number; msg?: string; data?: RuleTestResult }>('test_custom_words', {
      title: testTitle.value
    })
    if (version !== testVersion) return
    if (res.code === 0 && res.data) testResult.value = res.data
    else testError.value = res.msg || '规则测试失败'
  } catch (error) {
    if (version !== testVersion) return
    testError.value = error instanceof Error ? error.message : '规则测试失败'
  } finally {
    testLoading.value = false
  }
}
function openExport() {
  if (!selectedCount.value) return modal.warning('请先选择识别词')
  exportIdsInfo.value = Array.from(selectedIds.value).join('@')
  exportNote.value = ''
  exportNoteVisible.value = true
}
async function doExport() {
  if (!exportNote.value) return modal.warning('请填写分享备注')
  const res = await doAction<{ code: number; string?: string; msg?: string }>('export_custom_words', {
    note: exportNote.value,
    ids_info: exportIdsInfo.value
  })
  if (res.code === 0) {
    exportNoteVisible.value = false
    exportCode.value = res.string || ''
    exportCodeVisible.value = true
  } else modal.error(res.msg || '导出失败')
}
async function copyExport() {
  try {
    await navigator.clipboard.writeText(exportCode.value)
    modal.success('已复制到剪贴板')
  } catch {
    modal.error('复制失败')
  }
}
function openImport() {
  importCode.value = ''
  importCodeVisible.value = true
}
async function analyseImport() {
  if (!importCode.value) return modal.warning('请粘贴分享代码')
  importAnalysing.value = true
  try {
    const res = await doAction<{
      code: number
      note_string?: string
      groups?: Array<Record<string, unknown>>
      msg?: string
    }>('analyse_import_custom_words_code', { import_code: importCode.value })
    if (res.code === 0) {
      importAnalyseNote.value = res.note_string || ''
      importAnalyseGroups.value = (res.groups || []).map((group) => ({
        id: Number(group.id),
        name: String(group.name || ''),
        link: group.link as string | undefined,
        words: Array.isArray(group.words)
          ? (group.words as CustomWord[])
          : Object.values((group.words || {}) as Record<string, CustomWord>)
      }))
      importAnalyseSelected.value = new Set()
      importCodeVisible.value = false
      importAnalyseVisible.value = true
    } else modal.error(res.msg || '解析失败')
  } catch (error) {
    modal.error(error instanceof Error ? error.message : '解析失败')
  } finally {
    importAnalysing.value = false
  }
}
async function doImport() {
  if (!importAnalyseSelected.value.size) return modal.warning('请选择要导入的识别词')
  importSaving.value = true
  try {
    const res = await doAction<{ code: number; msg?: string }>('import_custom_words', {
      import_code: importCode.value,
      ids_info: Array.from(importAnalyseSelected.value)
    })
    if (res.code === 0) {
      importAnalyseVisible.value = false
      importAnalyseGroups.value = []
      importAnalyseSelected.value = new Set()
      modal.success('导入成功')
      load()
    } else modal.error(res.msg || '导入失败')
  } finally {
    importSaving.value = false
  }
}
onMounted(load)
</script>

<template>
  <div class="customwords">
    <q-resize-observer @resize="compact = $event.width < 900" />
    <PageHeader title="自定义识别词">
      <template #actions>
        <q-btn flat icon="refresh" label="刷新" :loading="loading" :disable="busy" @click="load" />
        <q-btn outline icon="upload" label="导入" :disable="loading || busy" @click="openImport" />
      </template>
    </PageHeader>
    <q-linear-progress v-if="loading" indeterminate />
    <div v-if="loadError" role="alert">{{ loadError }} <q-btn flat label="重试" @click="load" /></div>
    <div v-if="selectedCount" class="batch line">
      <span role="status">已选 {{ selectedByGroup.size }} 组 · {{ selectedCount }} 条</span>
      <q-btn flat label="启用" :disable="busy || loading" @click="changeStatus('enable')" />
      <q-btn flat label="停用" :disable="busy || loading" @click="changeStatus('disable')" />
      <q-btn flat icon="download" label="导出" @click="openExport" />
      <q-btn flat label="取消选择" @click="selectedIds.clear()" />
    </div>
    <div class="workspace" :class="{ compact }">
      <nav v-show="!compact || !showRules" aria-label="识别词组">
        <div class="line">
          <h2>识别词组</h2>
          <q-btn flat color="primary" icon="add" label="新增组" :disable="busy || loading" @click="openGroup()" />
        </div>
        <q-input v-model="groupQuery" dense outlined placeholder="搜索词组" aria-label="搜索词组">
          <template #prepend><q-icon name="search" /></template>
        </q-input>
        <div class="groups">
          <div
            v-for="{ group, enabled, state } in groupList"
            :key="group.id"
            class="group"
            :class="{ current: group.id === activeId && (!compact || showRules) }"
          >
            <PosterPreview v-if="group.image" :src="group.image" class="poster" :alt="group.name">
              <template #error><q-icon name="movie" size="22px" /></template>
            </PosterPreview>
            <q-icon v-else :name="group.id === -1 ? 'settings' : 'movie'" class="poster" size="22px" />
            <button type="button" :aria-current="group.id === activeId" @click="choose(group.id)">
              <span>{{ groupName(group) }}</span>
              <small>
                已启用 {{ enabled }}/{{ group.words.length }}
                <span v-if="selectedByGroup.has(group.id)"> · 已选 {{ selectedByGroup.get(group.id) }}</span>
              </small>
            </button>
            <q-toggle
              class="group-toggle"
              :model-value="state"
              :disable="!group.words.length || busy || loading"
              :aria-label="groupName(group) + '，已启用 ' + enabled + ' 条，' + (state ? '整组停用' : '整组启用')"
              :title="!group.words.length ? '暂无识别词' : state ? '整组停用' : '整组启用'"
              @update:model-value="changeStatus(state ? 'disable' : 'enable', group.words.map(word => keyOf(group, word)))"
            />
          </div>
          <p v-if="!groupList.length && !loading && !loadError">没有匹配的词组</p>
        </div>
      </nav>
      <section v-if="active && (!compact || showRules)" class="rules">
        <q-btn v-if="compact" flat icon="arrow_back" label="识别词组" @click="showRules = false" />
        <div class="line">
          <h2>
            {{ groupName(active) }}
            <a v-if="active.link" :href="active.link" target="_blank" rel="noreferrer" aria-label="在 TMDB 查看"
              ><q-icon name="open_in_new" size="18px"
            /></a>
          </h2>
          <template v-if="active.id !== -1">
            <small>{{ active.type === 1 ? '电影' : '剧集' }}</small>
            <q-btn flat round icon="more_horiz" aria-label="词组操作" :disable="busy || loading">
              <q-menu auto-close
                ><q-list>
                  <q-item clickable @click="openGroup(active!)"><q-item-section>修改 TMDB ID</q-item-section></q-item>
                  <q-item clickable class="text-negative" @click="deleteGroup(active!)"
                    ><q-item-section>删除组</q-item-section></q-item
                  >
                </q-list></q-menu
              >
            </q-btn>
          </template>
          <q-btn
            class="add"
            unelevated
            color="primary"
            icon="add"
            label="新增识别词"
            :disable="busy || loading"
            @click="resetWord(active!)"
          />
        </div>
        <div class="filters">
          <q-input v-model="query" outlined dense placeholder="搜索识别词或备注" aria-label="搜索识别词或备注">
            <template #prepend><q-icon name="search" /></template>
          </q-input>
          <q-select
            v-model="kind"
            outlined
            dense
            emit-value
            map-options
            aria-label="类型"
            :options="[{ value: 0, label: '全部类型' }, ...wordTypes]"
          />
          <q-select
            v-model="status"
            outlined
            dense
            emit-value
            map-options
            aria-label="状态"
            :options="[
              { value: -1, label: '全部状态' },
              { value: 1, label: '启用' },
              { value: 0, label: '停用' }
            ]"
          />
        </div>
        <table v-if="visible.length" aria-label="本组识别词">
          <thead>
            <tr>
              <th scope="col">
                <q-checkbox :model-value="checked" aria-label="全选当前筛选结果" @update:model-value="selectVisible" />
              </th>
              <th scope="col">类型</th>
              <th scope="col">规则内容</th>
              <th scope="col">适用季</th>
              <th scope="col">状态</th>
              <th scope="col">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="word in visible" :key="keyOf(active!, word)">
              <td>
                <q-checkbox
                  :model-value="selectedIds.has(keyOf(active!, word))"
                  :aria-label="'选择规则 ' + (word.replaced || word.front)"
                  @update:model-value="toggleSelect(keyOf(active!, word))"
                />
              </td>
              <td>
                {{ wordTypes.find((item) => item.value === word.type)?.label }} <small v-if="word.regex">正则</small>
              </td>
              <td>
                <div v-if="word.replaced">
                  {{ word.replaced }}<span v-if="word.type === 2 || word.type === 3"> → {{ word.replace }}</span>
                </div>
                <div v-if="word.type === 3 || word.type === 4">
                  {{ word.front }} … {{ word.back }}　{{ word.offset }}
                </div>
                <small v-if="word.help">{{ word.help }}</small>
              </td>
              <td>{{ seasonLabel(word.season) || '—' }}</td>
              <td>
                <q-toggle
                  :model-value="word.enabled === 1"
                  :aria-label="'启用规则 ' + (word.replaced || word.front)"
                  :disable="busy || loading"
                  @update:model-value="changeStatus($event ? 'enable' : 'disable', [keyOf(active!, word)])"
                />
              </td>
              <td>
                <q-btn
                  flat
                  round
                  icon="edit"
                  aria-label="编辑"
                  :disable="busy || loading"
                  @click="openEdit(word, active!)"
                />
                <q-btn flat round icon="more_horiz" aria-label="更多操作" :disable="busy || loading">
                  <q-menu auto-close
                    ><q-list
                      ><q-item clickable class="text-negative" @click="deleteWord(word)"
                        ><q-item-section>删除识别词</q-item-section></q-item
                      ></q-list
                    ></q-menu
                  >
                </q-btn>
              </td>
            </tr>
          </tbody>
        </table>
        <p v-else-if="active.words.length">
          没有匹配的识别词 <q-btn flat color="primary" label="清除筛选" @click="clearFilters" />
        </p>
        <p v-else>本组暂无识别词</p>
        <form class="tester" @submit.prevent="testRules">
          <div class="line">
            <q-icon name="science" size="22px" />
            <h3>规则测试</h3>
            <small>测试所有已保存并启用的规则</small>
          </div>
          <div class="line">
            <q-input
              v-model="testTitle"
              dense
              outlined
              autogrow
              type="textarea"
              placeholder="输入种子名或文件名"
              aria-label="资源名称"
              :disable="testLoading"
            />
            <q-btn
              outline
              color="primary"
              type="submit"
              label="开始测试"
              :disable="busy || loading"
              :loading="testLoading"
            />
          </div>
          <q-banner v-if="testError" dense rounded class="text-negative q-mt-md" role="alert">{{ testError }}</q-banner>
          <div v-if="testResult" class="test-result" role="status">
            <div class="test-field">
              <span class="text-secondary">处理前</span>
              <pre>{{ testResult.original_title }}</pre>
            </div>
            <div class="test-field">
              <span class="text-secondary">处理后</span>
              <pre>{{ output[0] }}<mark v-if="output[1]">{{ output[1] }}</mark>{{ output[2] }}{{ testResult.processed_title ? '' : '（空字符串）' }}</pre>
            </div>
            <template v-for="match in testMatches" :key="match.label">
              <div v-if="match.words.length" class="test-field">
                <span class="text-secondary">{{ match.label }}</span>
                <div class="test-matches">
                  <q-badge
                    v-for="(word, index) in match.words"
                    :key="index"
                    outline
                    color="primary"
                    class="test-match"
                    >{{ word }}</q-badge
                  >
                </div>
              </div>
            </template>
            <div v-if="!testMatched && !testResult.messages.length" class="text-secondary">
              {{
                testResult.original_title === testResult.processed_title
                  ? '未命中已启用的规则，名称未发生变化。'
                  : '未命中已启用的规则，名称仅进行了字符规范化。'
              }}
            </div>
            <q-banner v-for="(message, index) in testResult.messages" :key="index" dense rounded class="test-message">{{
              message
            }}</q-banner>
          </div>
        </form>
      </section>
    </div>

    <q-dialog v-model="editVisible" position="right" :maximized="$q.screen.lt.sm" persistent
      ><q-card class="edit-dialog"
        ><q-card-section class="row items-center no-wrap"
          ><div class="text-h6">{{ editTitle }} · {{ active ? groupName(active) : '' }}</div>
          <q-space /><q-btn
            flat
            round
            dense
            icon="close"
            aria-label="关闭"
            :disable="editSaving"
            @click="editVisible = false" /></q-card-section
        ><q-separator /><q-form @submit.prevent="submitWord"
          ><q-card-section class="dialog-body"
            ><q-option-group v-model="form.type" :options="wordTypes" color="primary" inline class="type-options" />
            <div class="form-grid q-mt-md">
              <q-input
                v-if="form.type !== 4"
                v-model="form.new_replaced"
                outlined
                dense
                label="被替换词 *"
                placeholder="被替换词"
              /><q-input
                v-if="form.type === 2 || form.type === 3"
                v-model="form.new_replace"
                outlined
                dense
                label="替换词 *"
                placeholder="替换词"
              />
            </div>
            <q-banner v-if="form.type === 3 || form.type === 4" dense rounded class="hint q-mt-md"
              >集偏移规则会在前、后定位词之间提取集数：前定位词填写集数前的内容，后定位词填写集数后的内容；偏移支持
              -10、EP+1、2*EP、2*EP-1 等表达式。</q-banner
            >
            <div v-if="form.type === 3 || form.type === 4" class="form-grid q-mt-md">
              <q-input
                v-model="form.new_front"
                outlined
                dense
                label="前定位词（集数前） *"
                placeholder="如 第"
              /><q-input
                v-model="form.new_back"
                outlined
                dense
                label="后定位词（集数后） *"
                placeholder="如 集"
              /><q-input v-model="form.new_offset" outlined dense label="偏移集数 *" placeholder="如 -10 或 EP+1"
                ><template #append
                  ><HelpTip text="定位词标定集数位置；偏移支持 EP+1、2*EP、2*EP-1 等表达式。" /></template
              ></q-input>
            </div>
            <div class="form-grid q-mt-md">
              <q-select
                v-model="form.regex"
                outlined
                dense
                emit-value
                map-options
                label="正则表达式"
                :disable="form.type === 3 || form.type === 4"
                :options="[
                  { value: 1, label: '使用' },
                  { value: 0, label: '不使用' }
                ]"
              /><q-select
                v-if="form.group_type === 2"
                v-model="form.season"
                outlined
                dense
                emit-value
                map-options
                label="季"
                :options="seasons"
              /><q-select
                v-model="form.enabled"
                outlined
                dense
                emit-value
                map-options
                label="状态"
                :options="[
                  { value: 1, label: '启用' },
                  { value: 0, label: '停用' }
                ]"
              />
            </div>
            <q-input
              v-model="form.new_help"
              outlined
              type="textarea"
              autogrow
              label="备注"
              class="q-mt-md" /></q-card-section
          ><q-separator /><q-card-actions align="right" class="dialog-actions"
            ><q-btn flat label="取消" :disable="editSaving" @click="editVisible = false" /><q-btn
              color="primary"
              unelevated
              :loading="editSaving"
              label="确定"
              type="submit" /></q-card-actions></q-form></q-card
    ></q-dialog>
    <q-dialog v-model="groupVisible" :maximized="$q.screen.lt.sm" :full-width="!$q.screen.lt.sm" persistent
      ><q-card class="small-dialog"
        ><q-card-section class="row items-center"
          ><div class="text-h6">{{ groupForm.gid === null ? '新增识别词组' : '修改组 TMDB ID' }}</div>
          <q-space /><q-btn
            flat
            round
            dense
            icon="close"
            aria-label="关闭"
            @click="groupVisible = false" /></q-card-section
        ><q-separator /><q-form @submit.prevent="submitGroup"
          ><q-card-section class="dialog-body"
            ><q-input
              v-model="groupForm.tmdb_id"
              :disable="groupSaving"
              outlined
              dense
              label="TMDB ID *"
              placeholder="TMDB 编号"
              inputmode="numeric" /><q-select
              v-model="groupForm.tmdb_type"
              :disable="groupForm.gid !== null || groupSaving"
              outlined
              dense
              emit-value
              map-options
              label="类型"
              :options="[
                { value: 'movie', label: '电影' },
                { value: 'tv', label: '电视剧' }
              ]"
              class="q-mt-md" /></q-card-section
          ><q-separator /><q-card-actions align="right" class="dialog-actions"
            ><q-btn flat label="取消" @click="groupVisible = false" /><q-btn
              color="primary"
              unelevated
              label="确定"
              :loading="groupSaving"
              type="submit" /></q-card-actions></q-form></q-card
    ></q-dialog>
    <q-dialog v-model="exportNoteVisible" :maximized="$q.screen.lt.sm" :full-width="!$q.screen.lt.sm" persistent
      ><q-card class="small-dialog"
        ><q-card-section class="row items-center"
          ><div class="text-h6">导出自定义识别词</div>
          <q-space /><q-btn
            flat
            round
            dense
            icon="close"
            aria-label="关闭"
            @click="exportNoteVisible = false" /></q-card-section
        ><q-separator /><q-form @submit.prevent="doExport"
          ><q-card-section class="dialog-body"
            ><q-input
              v-model="exportNote"
              outlined
              type="textarea"
              autogrow
              label="分享备注 *"
              placeholder="应用的资源标题、文件名、站点等"
              ><template #append
                ><HelpTip text="备注会和识别词一起分享给其他用户。" /></template></q-input></q-card-section
          ><q-separator /><q-card-actions align="right" class="dialog-actions"
            ><q-btn flat label="取消" @click="exportNoteVisible = false" /><q-btn
              color="primary"
              unelevated
              label="生成分享代码"
              type="submit" /></q-card-actions></q-form></q-card
    ></q-dialog>
    <q-dialog v-model="exportCodeVisible" :maximized="$q.screen.lt.sm" :full-width="!$q.screen.lt.sm"
      ><q-card class="small-dialog"
        ><q-card-section class="row items-center"
          ><div class="text-h6">导出自定义识别词</div>
          <q-space /><q-btn flat round dense icon="close" aria-label="关闭" v-close-popup /></q-card-section
        ><q-separator /><q-card-section>
          <pre class="code-box">{{ exportCode }}</pre></q-card-section
        ><q-card-actions align="right"
          ><q-btn outline icon="content_copy" label="复制" @click="copyExport" /><q-btn
            color="primary"
            label="关闭"
            v-close-popup /></q-card-actions></q-card
    ></q-dialog>
    <q-dialog v-model="importCodeVisible" :maximized="$q.screen.lt.sm" :full-width="!$q.screen.lt.sm" persistent
      ><q-card class="small-dialog"
        ><q-card-section class="row items-center"
          ><div class="text-h6">导入自定义识别词</div>
          <q-space /><q-btn
            flat
            round
            dense
            icon="close"
            aria-label="关闭"
            @click="importCodeVisible = false" /></q-card-section
        ><q-separator /><q-card-section class="dialog-body"
          ><q-input
            v-model="importCode"
            outlined
            type="textarea"
            autogrow
            label="分享代码"
            placeholder="粘贴分享的规则内容" /></q-card-section
        ><q-separator /><q-card-actions align="right" class="dialog-actions"
          ><q-btn flat label="取消" @click="importCodeVisible = false" /><q-btn
            color="primary"
            unelevated
            label="解析分享代码"
            :loading="importAnalysing"
            @click="analyseImport" /></q-card-actions></q-card
    ></q-dialog>
    <q-dialog v-model="importAnalyseVisible" :maximized="$q.screen.lt.sm" :full-width="!$q.screen.lt.sm" persistent
      ><q-card class="analyse-dialog"
        ><q-card-section class="row items-center no-wrap"
          ><div class="text-h6">导入自定义识别词</div>
          <q-space /><q-btn
            flat
            round
            dense
            icon="close"
            aria-label="关闭"
            @click="importAnalyseVisible = false" /></q-card-section
        ><q-separator /><q-card-section class="dialog-body"
          ><q-banner v-if="importAnalyseNote" rounded class="note-banner">
            <pre>{{ importAnalyseNote }}</pre>
          </q-banner>
          <div v-for="group in importAnalyseGroups" :key="group.id" class="analyse-group">
            <div class="analyse-header">
              <a v-if="group.link" :href="group.link" target="_blank" rel="noreferrer">{{ group.name }}</a
              ><span v-else>{{ group.name }}</span
              ><q-checkbox
                :model-value="
                  group.words.length > 0 && group.words.every((word) => importAnalyseSelected.has(keyOf(group, word)))
                "
                @update:model-value="(value) => selectImportGroupAll(group, value)"
              />
            </div>
            <div class="analyse-list">
              <div v-for="word in group.words" :key="word.id" class="analyse-item">
                <q-checkbox
                  :model-value="importAnalyseSelected.has(keyOf(group, word))"
                  @update:model-value="() => toggleImportSelect(keyOf(group, word))"
                /><span class="col">{{ word.replaced || word.front }}</span
                ><span v-if="word.replace" class="text-secondary">→ {{ word.replace }}</span
                ><q-badge v-if="word.offset" color="info" :label="word.offset" />
              </div>
            </div></div></q-card-section
        ><q-separator /><q-card-actions align="right" class="dialog-actions"
          ><q-btn flat label="取消" @click="importAnalyseVisible = false" /><q-btn
            color="primary"
            unelevated
            label="导入"
            :loading="importSaving"
            @click="doImport" /></q-card-actions></q-card
    ></q-dialog>
  </div>
</template>

<style scoped>
.customwords {
  position: relative;
  min-width: 0;
  color: var(--text-primary);
}
.workspace {
  display: grid;
  grid-template-columns: clamp(260px, 26%, 330px) minmax(0, 1fr);
  background: var(--surface);
  border: 1px solid var(--border-subtle);
  border-radius: 12px;
}
.compact {
  grid-template-columns: minmax(0, 1fr);
}
nav,
.rules {
  padding: 20px;
  min-width: 0;
}
nav {
  border-inline-end: 1px solid var(--border-subtle);
}
.compact nav {
  border: none;
}
.line,
.group,
.group button {
  display: flex;
  align-items: center;
  gap: 10px;
}
.line {
  flex-wrap: wrap;
  margin-bottom: 16px;
}
h2,
h3 {
  font-weight: 600;
  margin: 0;
  font-size: 1.125rem;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.rules h2 {
  font-size: 1.375rem;
}
nav .q-btn,
.add {
  margin-inline-start: auto;
}
.groups {
  margin-top: 14px;
  max-height: 65dvh;
  overflow: auto;
}
.compact .groups {
  max-height: none;
}
.group {
  position: relative;
  border-radius: 8px;
  padding: 8px;
}
.group:hover,
thead,
tbody tr:hover,
.poster {
  background: var(--surface-muted);
}
.group.current,
.batch,
.hint {
  background: color-mix(in srgb, var(--q-primary) 10%, var(--surface));
  color: var(--q-primary);
}
.batch {
  padding: 8px 16px;
  border-radius: 8px;
}
.poster {
  flex: none;
  width: 36px;
  height: 50px;
  border-radius: 5px;
  overflow: hidden;
  position: relative;
  z-index: 1;
}
.group-toggle {
  position: relative;
  z-index: 1;
  min-height: 44px;
}
.group button {
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: 3px;
  flex: 1;
  min-width: 0;
  min-height: 44px;
  text-align: start;
  border: none;
  padding: 0;
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.group button::after {
  content: '';
  position: absolute;
  inset: 0;
}
.group button small {
  font-size: 0.75rem;
}
.group button > span {
  overflow-wrap: anywhere;
}
small,
p,
th {
  color: var(--text-secondary);
  font-size: 0.875rem;
}
p {
  text-align: center;
  padding: 24px 0;
}
.rules {
  container-type: inline-size;
}
.filters {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 10rem 8rem;
  gap: 12px;
  margin: 18px 0;
}
table {
  width: 100%;
  border-collapse: collapse;
}
th,
td {
  text-align: start;
  padding: 7px 4px;
  border-bottom: 1px solid var(--border-subtle);
}
th {
  font-weight: 500;
}
th:first-child {
  width: 48px;
}
th:nth-child(2) {
  width: 17%;
}
td:nth-child(3) {
  overflow-wrap: anywhere;
  word-break: break-word;
  max-width: 0;
  white-space: pre-wrap;
}
td small {
  display: block;
  font-size: 0.8125rem;
}
th:nth-child(4),
th:nth-child(5) {
  width: 12%;
}
th:last-child {
  width: 102px;
}
td:last-child {
  white-space: nowrap;
}
.tester {
  margin-top: 28px;
  padding-top: 20px;
  border-top: 1px solid var(--border-subtle);
}
.tester .q-field {
  flex: 1 1 220px;
  min-width: 0;
}
mark {
  color: var(--text-primary);
  background: color-mix(in srgb, var(--q-positive) 24%, transparent);
}
@container (max-width: 640px) {
  .filters {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
  .filters .q-input {
    grid-column: 1/-1;
  }
  table,
  thead,
  tbody {
    display: block;
  }
  tr {
    display: grid;
    grid-template-columns: 40px minmax(0, 1fr) auto;
    align-items: center;
    border-bottom: 1px solid var(--border-subtle);
  }
  th,
  td {
    border: none;
    padding: 2px 0;
  }
  th:not(:first-child) {
    position: absolute;
    clip-path: inset(50%);
  }
  thead tr::after {
    content: '全选当前结果';
    color: var(--text-secondary);
  }
  td:nth-child(3) {
    grid-column: 2/-1;
    grid-row: 2;
    max-width: none;
  }
  td:nth-child(4) {
    grid-column: 2;
    grid-row: 3;
    color: var(--text-secondary);
  }
  td:nth-child(5) {
    grid-column: 3;
    grid-row: 1;
    justify-self: end;
  }
  td:last-child {
    grid-column: 3;
    grid-row: 3;
  }
}
.edit-dialog,
.small-dialog,
.analyse-dialog {
  width: min(600px, calc(100vw - 32px));
  max-width: none;
  border-radius: 16px;
  background: var(--surface);
  color: var(--text-primary);
}
.small-dialog {
  width: min(560px, calc(100vw - 32px));
}
.analyse-dialog {
  width: min(800px, calc(100vw - 32px));
}
.dialog-body {
  max-height: 68vh;
  overflow-y: auto;
  padding: 20px 24px;
}
.form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}
.type-options {
  gap: 12px;
}
.code-box,
.note-banner pre {
  max-height: 380px;
  margin: 0;
  overflow: auto;
  padding: 12px;
  border-radius: 8px;
  background: var(--surface-muted);
  color: var(--text-primary);
  white-space: pre-wrap;
  word-break: break-all;
  font:
    12px/1.6 Consolas,
    Monaco,
    monospace;
}
.note-banner {
  margin-bottom: 12px;
  background: var(--primary-soft);
}
.analyse-group {
  margin-bottom: 14px;
}
.analyse-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-weight: 600;
}
.analyse-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 5px;
}
.analyse-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 8px;
  border: 1px solid var(--border-subtle);
  border-radius: 8px;
  font-size: 13px;
}
.analyse-item .col {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
}
.text-secondary {
  color: var(--text-secondary);
}
.dialog-actions {
  gap: 8px;
  padding: 12px 24px 16px;
}
.test-result {
  display: grid;
  gap: 16px;
  margin-top: 20px;
}
.test-field {
  display: grid;
  gap: 6px;
  min-width: 0;
}
.test-field pre {
  margin: 0;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--surface-muted);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font:
    13px/1.6 Consolas,
    Monaco,
    monospace;
}
.test-matches {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.test-match {
  max-width: 100%;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  line-height: 1.5;
}
.test-message {
  overflow-wrap: anywhere;
}
.edit-dialog {
  height: 100dvh;
  max-height: 100dvh !important;
  border-radius: 0;
  display: flex;
  flex-direction: column;
}
.edit-dialog form {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.edit-dialog .dialog-body {
  flex: 1;
  min-height: 0;
  max-height: none;
}
.dialog-actions {
  background: var(--surface);
}
@media (max-width: 700px) {
  .form-grid {
    grid-template-columns: 1fr;
  }
  nav,
  .rules {
    padding: 12px;
  }
  .line {
    gap: 6px;
  }
  .customwords :deep(.q-btn) {
    min-height: 44px;
  }
}
@media (max-width: 599px) {
  .edit-dialog,
  .small-dialog,
  .analyse-dialog {
    width: 100%;
    min-height: 100dvh;
    border-radius: 0;
  }
  .dialog-body {
    max-height: none;
    padding: 16px;
  }
  .dialog-actions {
    position: sticky;
    bottom: 0;
    padding: 10px 16px calc(10px + var(--safe-bottom));
  }
  .dialog-actions :deep(.q-btn) {
    min-height: 44px;
  }
}
</style>
