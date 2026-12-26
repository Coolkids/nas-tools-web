<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { doAction } from '@/api'
import { useModalStore } from '@/stores/modal'
import PageHeader from '@/components/PageHeader.vue'
import HelpTip from '@/components/HelpTip.vue'

interface FilterRule {
  id: number
  group: number
  name: string
  pri: number
  include: string | string[]
  exclude: string | string[]
  size: string
  free?: string
  free_text?: string
}
interface RuleGroup {
  id: number
  name: string
  default?: string
  rules: FilterRule[]
}
interface InitRuleGroup {
  id: number
  name: string
  rules: Array<
    Pick<FilterRule, 'id' | 'name' | 'include' | 'exclude'> & {
      priority: string
      size_limit?: string
      note?: string
    }
  >
}
interface DisplayGroup extends RuleGroup {
  key: string
  builtin: boolean
}

const modal = useModalStore()
const groups = ref<RuleGroup[]>([])
const initGroups = ref<InitRuleGroup[]>([])
const loading = ref(false)
const compact = ref(true)
const showRules = ref(false)
const selected = ref('')
const groupQuery = ref('')
const search = ref('')
const promotion = ref('*')
const loadError = ref('')
const fetchingRule = ref(false)
const FREE_OPTIONS = [
  { value: '', label: '全部' },
  { value: '1.0 1.0', label: '普通' },
  { value: '1.0 0.0', label: '免费' },
  { value: '2.0 0.0', label: '2X免费' }
]
const PRI_OPTIONS = Array.from({ length: 20 }, (_, i) => i + 1)

const ruleDialog = ref(false)
const ruleSaving = ref(false)
const ruleForm = reactive({
  rule_id: '' as string | number,
  group_id: '' as string | number,
  group_name: '',
  rule_name: '',
  rule_pri: 1,
  rule_include: '',
  rule_exclude: '',
  rule_sizelimit: '',
  rule_free: ''
})
const groupDialog = ref(false)
const groupSaving = ref(false)
const groupForm = reactive({ name: '', default: false })
const shareVisible = ref(false)
const shareContent = ref('')
const importVisible = ref(false)
const importSaving = ref(false)
const importContent = ref('')
const restoreVisible = ref(false)
const restoreSaving = ref(false)
const restoreSelected = ref<number[]>([])
const overwritten = computed(() => groups.value.filter((group) => restoreSelected.value.includes(group.id)))
const sizeError = computed(() => {
  const value = ruleForm.rule_sizelimit.trim()
  if (!value) return ''
  if (!/^(?:[0-9]+|[0-9]*,[0-9]+)$/.test(value)) return '请输入整数或大小范围，例如 1,10'
  const [min, max] = value.split(',')
  return max && Number(min) > Number(max) ? '下限不能大于上限' : ''
})

const promotionOptions = [
  { label: '全部促销', value: '*' },
  ...FREE_OPTIONS.map((option) => (option.value ? option : { label: '不限促销', value: '' }))
]
const custom = computed<DisplayGroup[]>(() =>
  groups.value.map((group) => ({
    ...group,
    key: 'custom-' + group.id,
    builtin: false
  }))
)
const builtin = computed<DisplayGroup[]>(() =>
  initGroups.value.map((group) => ({
    id: group.id,
    name: group.name,
    key: 'builtin-' + group.id,
    builtin: true,
    rules: group.rules.map((rule) => ({
      ...rule,
      group: group.id,
      pri: Number(rule.priority),
      size: rule.size_limit || '',
      free: rule.note || ''
    }))
  }))
)
const folders = computed(() => {
  const matches = (group: DisplayGroup) => group.name.toLowerCase().includes(groupQuery.value.trim().toLowerCase())
  return [
    { label: '自定义', builtin: false, items: custom.value.filter(matches) },
    { label: '内置', builtin: true, items: builtin.value.filter(matches) }
  ]
})
const active = computed(() => [...custom.value, ...builtin.value].find((group) => group.key === selected.value))
const rows = computed(() => {
  const term = search.value.trim().toLowerCase()
  return (active.value?.rules ?? [])
    .map((rule) => ({
      ...rule,
      includes: splitArr(rule.include),
      excludes: splitArr(rule.exclude),
      promotionLabel: rule.free_text || FREE_OPTIONS.find((option) => option.value === rule.free)?.label || '全部'
    }))
    .filter(
      (rule) =>
        (promotion.value === '*' || promotion.value === (rule.free || '')) &&
        [rule.name, ...rule.includes, ...rule.excludes].some((text) => text.toLowerCase().includes(term))
    )
    .sort((a, b) => a.pri - b.pri)
})
function clearFilters() {
  search.value = ''
  promotion.value = '*'
}
watch(selected, clearFilters)
function choose(group: DisplayGroup) {
  selected.value = group.key
  showRules.value = true
  if (compact.value) window.scrollTo(0, 0)
}
function splitArr(value: string | string[] | undefined): string[] {
  if (!value) return []
  const values = Array.isArray(value) ? value : [value]
  return values.flatMap((item) =>
    item
      .split('\n')
      .map((v) => v.trim())
      .filter(Boolean)
  )
}
async function load(focusNew = false) {
  loading.value = true
  loadError.value = ''
  const previous = new Set(groups.value.map((group) => group.id))
  try {
    const res = await doAction<{ code: number; msg?: string; ruleGroups?: RuleGroup[]; initRules?: InitRuleGroup[] }>(
      'get_filterrules',
      {}
    )
    if (res.code !== 0) throw new Error(res.msg || '获取过滤规则失败')
    groups.value = res.ruleGroups || []
    initGroups.value = res.initRules || []
    const added = focusNew && custom.value.find((group) => !previous.has(group.id))
    if (added) {
      groupQuery.value = ''
      choose(added)
    } else if (!active.value) {
      const first = custom.value.find((group) => group.default === 'Y') ?? custom.value[0] ?? builtin.value[0]
      selected.value = first?.key ?? ''
      showRules.value = false
    }
  } catch (error) {
    loadError.value = error instanceof Error ? error.message : '获取过滤规则失败'
  } finally {
    loading.value = false
  }
}
function applyTemplate(rule: InitRuleGroup['rules'][number]) {
  ruleForm.rule_name = rule.name
  ruleForm.rule_include = splitArr(rule.include).join('\n')
  ruleForm.rule_exclude = splitArr(rule.exclude).join('\n')
}
function openAddRule(group: RuleGroup) {
  Object.assign(ruleForm, {
    rule_id: '',
    group_id: group.id,
    group_name: group.name,
    rule_name: '',
    rule_pri: 1,
    rule_include: '',
    rule_exclude: '',
    rule_sizelimit: '',
    rule_free: ''
  })
  ruleDialog.value = true
}
async function openEditRule(group: DisplayGroup, rule: FilterRule) {
  if (fetchingRule.value || group.builtin) return
  fetchingRule.value = true
  try {
    const res = await doAction<{ code: number; msg?: string; info?: FilterRule }>('filterrule_detail', {
      ruleid: rule.id,
      groupid: group.id
    })
    if (selected.value !== group.key || (compact.value && !showRules.value)) return
    if (res.code === 0 && res.info?.id) {
      Object.assign(ruleForm, {
        rule_id: res.info.id,
        group_id: group.id,
        group_name: group.name,
        rule_name: res.info.name,
        rule_pri: Number(res.info.pri) || 1,
        rule_include: splitArr(res.info.include).join('\n'),
        rule_exclude: splitArr(res.info.exclude).join('\n'),
        rule_sizelimit: String(res.info.size || ''),
        rule_free: res.info.free || ''
      })
      ruleDialog.value = true
    } else modal.error(res.msg || '获取规则详情失败')
  } catch {
    modal.error('获取规则详情失败')
  } finally {
    fetchingRule.value = false
  }
}
async function submitRule() {
  if (ruleSaving.value) return
  if (!ruleForm.rule_name.trim()) return modal.warning('规则名称不能为空')
  if (sizeError.value) return modal.warning(sizeError.value)
  ruleSaving.value = true
  try {
    const res = await doAction<{ code: number; msg?: string }>('add_filterrule', {
      rule_id: ruleForm.rule_id,
      group_id: ruleForm.group_id,
      rule_name: ruleForm.rule_name,
      rule_pri: ruleForm.rule_pri,
      rule_include: ruleForm.rule_include,
      rule_exclude: ruleForm.rule_exclude,
      rule_sizelimit: ruleForm.rule_sizelimit.trim(),
      rule_free: ruleForm.rule_free
    })
    if (res.code === 0) {
      ruleDialog.value = false
      modal.success('保存成功')
      clearFilters()
      await load()
    } else modal.error(res.msg || '保存失败')
  } finally {
    ruleSaving.value = false
  }
}
async function deleteRule(rule: Pick<FilterRule, 'id' | 'name'>) {
  const ok = await modal.confirm(`确认删除规则「${rule.name}」？`)
  if (!ok) return
  const res = await doAction<{ code: number; msg?: string }>('del_filterrule', { id: rule.id })
  if (res.code === 0) {
    ruleDialog.value = false
    modal.success('删除成功')
    load()
  } else modal.error(res.msg || '删除失败')
}
function openAddGroup() {
  groupForm.name = ''
  groupForm.default = false
  groupDialog.value = true
}
async function submitGroup() {
  if (!groupForm.name) return modal.warning('规则组名称不能为空')
  groupSaving.value = true
  try {
    const res = await doAction<{ code: number; msg?: string }>('add_filtergroup', {
      name: groupForm.name,
      default: groupForm.default ? 'Y' : 'N'
    })
    if (res.code === 0) {
      groupDialog.value = false
      modal.success('新增成功')
      await load(true)
    } else modal.error(res.msg || '新增失败')
  } finally {
    groupSaving.value = false
  }
}
async function deleteGroup(group: RuleGroup) {
  const ok = await modal.confirm(`删除规则组后，该组下所有规则将同时被删除，是否确认删除「${group.name}」？`)
  if (!ok) return
  const res = await doAction<{ code: number; msg?: string }>('del_filtergroup', { id: group.id })
  if (res.code === 0) {
    modal.success('删除成功')
    load()
  } else modal.error(res.msg || '删除失败')
}
async function setDefault(group: RuleGroup) {
  const res = await doAction<{ code: number; msg?: string }>('set_default_filtergroup', { id: group.id })
  if (res.code === 0) {
    modal.success('已设为默认')
    load()
  } else modal.error(res.msg || '设置失败')
}
async function shareGroup(group: RuleGroup) {
  const res = await doAction<{ code: number; string?: string; msg?: string }>('share_filtergroup', { id: group.id })
  if (res.code === 0) {
    shareContent.value = res.string || ''
    shareVisible.value = true
  } else modal.error(res.msg || '无法生成分享')
}
function openImport() {
  importContent.value = ''
  importVisible.value = true
}
async function submitImport() {
  if (!importContent.value) return modal.warning('请粘贴规则内容')
  importSaving.value = true
  try {
    const res = await doAction<{ code: number; msg?: string }>('import_filtergroup', { content: importContent.value })
    if (res.code === 0) {
      importVisible.value = false
      modal.success('导入成功')
      await load(true)
    } else modal.error(res.msg || '规则导入失败')
  } finally {
    importSaving.value = false
  }
}
function openRestore() {
  restoreSelected.value = []
  restoreVisible.value = true
}
async function submitRestore() {
  if (!restoreSelected.value.length) return modal.warning('请选择要恢复的规则组')
  restoreSaving.value = true
  try {
    const res = await doAction<{ code: number; msg?: string }>('restore_filtergroup', {
      groupids: restoreSelected.value
    })
    if (res.code === 0) {
      restoreVisible.value = false
      modal.success('恢复成功')
      await load(true)
    } else modal.error(res.msg || '恢复失败')
  } finally {
    restoreSaving.value = false
  }
}
onMounted(() => load())
</script>

<template>
  <div class="filterrule-view">
    <q-resize-observer @resize="compact = $event.width < 900" />
    <PageHeader title="过滤规则">
      <template #actions>
        <q-btn outline icon="restore" label="恢复预设" :disable="loading || !initGroups.length" @click="openRestore" />
        <q-btn outline icon="upload" label="导入" :disable="loading" @click="openImport" />
      </template>
    </PageHeader>
    <q-linear-progress v-if="loading || fetchingRule" indeterminate />
    <div v-if="loadError" role="alert">
      {{ loadError }}
      <q-btn flat color="primary" label="重试" @click="load()" />
    </div>
    <div class="workspace" :class="{ compact }">
      <nav v-show="!compact || !showRules" aria-label="过滤规则组">
        <div class="line">
          <h2>规则组</h2>
          <q-btn class="push" flat color="primary" icon="add" label="新增组" :disable="loading" @click="openAddGroup" />
        </div>
        <q-input v-model="groupQuery" dense outlined aria-label="搜索规则组" placeholder="搜索规则组">
          <template #prepend><q-icon name="search" /></template>
        </q-input>
        <div class="folders">
          <section v-for="folder in folders" :key="folder.label">
            <h3>
              {{ folder.label }}
              <small v-if="folder.builtin">
                <q-icon name="lock" />
                只读
              </small>
            </h3>
            <button
              v-for="group in folder.items"
              :key="group.key"
              type="button"
              :aria-current="selected === group.key"
              @click="choose(group)"
            >
              <q-icon name="folder_open" size="20px" />
              <span>{{ group.name }}</span>
              <small v-if="group.default === 'Y'" class="badge">默认</small>
              <span class="count">{{ group.rules.length }}</span>
            </button>
            <p v-if="!folder.items.length && !loading">{{ groupQuery ? '没有匹配的规则组' : '暂无规则组' }}</p>
          </section>
        </div>
      </nav>
      <section v-if="active && (!compact || showRules)" class="rules">
        <q-btn flat v-if="compact" icon="arrow_back" label="规则组" @click="showRules = false" />
        <div class="line">
          <h2>{{ active.name }}</h2>
          <small v-if="active.default === 'Y'" class="badge">默认</small>
          <small v-if="active.builtin">
            <q-icon name="lock" />
            内置 · 只读
          </small>
          <div v-else class="actions push">
            <q-btn flat icon="share" label="分享" @click="shareGroup(active!)" />
            <q-btn flat round icon="more_horiz" aria-label="规则组操作" :disable="loading">
              <q-menu auto-close>
                <q-list>
                  <q-item v-if="active.default !== 'Y'" clickable @click="setDefault(active!)">
                    <q-item-section>设为默认</q-item-section>
                  </q-item>
                  <q-item clickable class="text-negative" @click="deleteGroup(active!)">
                    <q-item-section>删除组</q-item-section>
                  </q-item>
                </q-list>
              </q-menu>
            </q-btn>
            <q-btn
              unelevated
              color="primary"
              icon="add"
              label="新增规则"
              :disable="loading || fetchingRule"
              @click="openAddRule(active!)"
            />
          </div>
        </div>
        <div class="filters">
          <q-input v-model="search" outlined dense aria-label="搜索规则名称或关键词" placeholder="搜索规则名称或关键词">
            <template #prepend><q-icon name="search" /></template>
          </q-input>
          <q-select
            v-model="promotion"
            :options="promotionOptions"
            dense
            outlined
            emit-value
            map-options
            aria-label="促销筛选"
          />
        </div>
        <table v-if="rows.length" :aria-label="active.name + '过滤规则'">
          <thead>
            <tr>
              <th scope="col">优先级</th>
              <th scope="col">规则名称</th>
              <th scope="col">匹配条件</th>
              <th scope="col">大小 (GB)</th>
              <th scope="col">促销</th>
              <th v-if="!active.builtin" scope="col">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="rule in rows" :key="active.key + '-' + rule.id">
              <td class="priority">
                <span>优先级</span>
                {{ rule.pri }}
              </td>
              <th scope="row">{{ rule.name }}</th>
              <td class="conditions">
                <div v-if="rule.includes.length">
                  <span class="include">包含</span>
                  <code>{{ rule.includes.join(' · ') }}</code>
                </div>
                <div v-if="rule.excludes.length">
                  <span class="exclude">排除</span>
                  <code>{{ rule.excludes.join(' · ') }}</code>
                </div>
                <small v-if="!rule.includes.length && !rule.excludes.length">不限</small>
              </td>
              <td class="size">
                {{ rule.size ? String(rule.size).replace(/^,/, '0,').replace(',', '–') : '不限' }}
                <span v-if="rule.size">GB</span>
              </td>
              <td class="promo">
                <span>促销</span>
                {{ rule.promotionLabel }}
              </td>
              <td v-if="!active.builtin" class="tools">
                <q-btn
                  flat
                  round
                  icon="edit"
                  :aria-label="'编辑' + rule.name"
                  :disable="loading || fetchingRule"
                  @click="openEditRule(active!, rule)"
                />
                <q-btn flat round icon="more_horiz" :aria-label="rule.name + '更多操作'" :disable="loading">
                  <q-menu auto-close>
                    <q-list>
                      <q-item clickable class="text-negative" @click="deleteRule(rule)">
                        <q-item-section>删除规则</q-item-section>
                      </q-item>
                    </q-list>
                  </q-menu>
                </q-btn>
              </td>
            </tr>
          </tbody>
        </table>
        <p v-if="rows.length">共 {{ rows.length }} 条规则</p>
        <p v-else-if="active.rules.length">
          没有匹配的规则
          <q-btn flat color="primary" label="清除筛选" @click="clearFilters" />
        </p>
        <p v-else>本组暂无规则</p>
      </section>
    </div>
    <q-dialog v-model="ruleDialog" :maximized="$q.screen.lt.sm" persistent>
      <q-card class="rule-dialog">
        <q-card-section class="row items-center no-wrap">
          <div class="text-h6">
            {{ ruleForm.rule_id ? `编辑规则：${ruleForm.group_name}` : `新增规则：${ruleForm.group_name}` }}
          </div>
          <q-space />
          <q-btn flat round dense icon="close" aria-label="关闭" :disable="ruleSaving" @click="ruleDialog = false" />
        </q-card-section>
        <q-separator />
        <q-form @submit.prevent="submitRule">
          <q-card-section class="dialog-body">
            <div class="form-grid">
              <q-input v-model="ruleForm.rule_name" outlined dense label="规则名称 *" placeholder="自定义规则名称" />
              <q-select
                v-model="ruleForm.rule_pri"
                outlined
                dense
                emit-value
                map-options
                label="优先级"
                hint="数值越小，优先级越高"
                :options="PRI_OPTIONS.map((value) => ({ value, label: String(value) }))"
              >
                <template #append><HelpTip text="同一个规则组内，数值越小优先级越高。" /></template>
              </q-select>
            </div>
            <div class="form-grid q-mt-md">
              <q-input
                v-model="ruleForm.rule_include"
                outlined
                type="textarea"
                autogrow
                label="包含规则"
                hint="例如 2160p|4K，多行需同时匹配"
                placeholder="必须包含的关键字或正则表达式"
              >
                <template #append><HelpTip text="多行之间为与关系，单行内使用 | 表示或。" /></template>
              </q-input>
              <q-input
                v-model="ruleForm.rule_exclude"
                outlined
                type="textarea"
                autogrow
                label="排除规则"
                hint="例如 CAM|TS，多行同时匹配才排除"
                placeholder="不能包含的关键字或正则表达式"
              >
                <template #append><HelpTip text="单行内用 | 分隔可排除任一匹配项。" /></template>
              </q-input>
            </div>
            <div class="form-grid q-mt-md">
              <q-input
                v-model="ruleForm.rule_sizelimit"
                :error="!!sizeError"
                :error-message="sizeError"
                outlined
                dense
                label="大小限制（GB）"
                placeholder="如 1,10"
                hint="用英文逗号分隔上下限，留空不限"
              />
              <q-select
                v-model="ruleForm.rule_free"
                outlined
                dense
                emit-value
                map-options
                label="促销"
                :options="FREE_OPTIONS"
              />
            </div>
            <div v-if="initGroups.length" class="template-section">
              <div class="template-title">规则模板 · 选择后填入名称、包含和排除条件</div>
              <section v-for="group in initGroups" :key="group.id">
                <h3>{{ group.name }}</h3>
                <div class="template-rules">
                  <q-btn
                    v-for="(rule, index) in group.rules"
                    :key="index"
                    type="button"
                    outline
                    no-caps
                    color="primary"
                    :label="rule.name"
                    @click="applyTemplate(rule)"
                  />
                </div>
              </section>
            </div>
          </q-card-section>
          <q-separator />
          <q-card-actions align="right" class="dialog-actions">
            <q-space />
            <q-btn flat label="取消" :disable="ruleSaving" @click="ruleDialog = false" />
            <q-btn color="primary" unelevated :loading="ruleSaving" label="保存规则" type="submit" />
          </q-card-actions>
        </q-form>
      </q-card>
    </q-dialog>
    <q-dialog v-model="groupDialog" :maximized="$q.screen.lt.sm" :full-width="!$q.screen.lt.sm" persistent>
      <q-card class="small-dialog">
        <q-card-section class="row items-center">
          <div class="text-h6">新增规则组</div>
          <q-space />
          <q-btn flat round dense icon="close" aria-label="关闭" @click="groupDialog = false" />
        </q-card-section>
        <q-separator />
        <q-form @submit.prevent="submitGroup">
          <q-card-section class="dialog-body">
            <q-input v-model="groupForm.name" outlined dense label="规则组名称 *" placeholder="别名" />
            <q-toggle v-model="groupForm.default" color="primary" label="设为默认规则组" />
          </q-card-section>
          <q-separator />
          <q-card-actions align="right" class="dialog-actions">
            <q-btn flat label="取消" @click="groupDialog = false" />
            <q-btn color="primary" unelevated label="新增" :loading="groupSaving" type="submit" />
          </q-card-actions>
        </q-form>
      </q-card>
    </q-dialog>
    <q-dialog v-model="shareVisible" :maximized="$q.screen.lt.sm" :full-width="!$q.screen.lt.sm">
      <q-card class="small-dialog share-dialog">
        <q-card-section class="row items-center">
          <div class="text-h6">规则分享</div>
          <q-space />
          <q-btn flat round dense icon="close" aria-label="关闭" v-close-popup />
        </q-card-section>
        <q-separator />
        <q-card-section>
          <pre class="share-content">{{ shareContent }}</pre>
        </q-card-section>
        <q-card-actions align="right"><q-btn color="primary" label="关闭" v-close-popup /></q-card-actions>
      </q-card>
    </q-dialog>
    <q-dialog v-model="importVisible" :maximized="$q.screen.lt.sm" :full-width="!$q.screen.lt.sm" persistent>
      <q-card class="small-dialog share-dialog">
        <q-card-section class="row items-center">
          <div class="text-h6">规则导入</div>
          <q-space />
          <q-btn flat round dense icon="close" aria-label="关闭" @click="importVisible = false" />
        </q-card-section>
        <q-separator />
        <q-card-section>
          <q-input
            v-model="importContent"
            outlined
            type="textarea"
            autogrow
            label="分享内容"
            placeholder="粘贴分享的规则内容"
          />
        </q-card-section>
        <q-separator />
        <q-card-actions align="right" class="dialog-actions">
          <q-btn flat label="取消" @click="importVisible = false" />
          <q-btn color="primary" unelevated label="导入" :loading="importSaving" @click="submitImport" />
        </q-card-actions>
      </q-card>
    </q-dialog>
    <q-dialog v-model="restoreVisible" :maximized="$q.screen.lt.sm" :full-width="!$q.screen.lt.sm" persistent>
      <q-card class="small-dialog">
        <q-card-section class="row items-center">
          <div class="text-h6">恢复初始规则</div>
          <q-space />
          <q-btn flat round dense icon="close" aria-label="关闭" @click="restoreVisible = false" />
        </q-card-section>
        <q-separator />
        <q-card-section class="restore-group">
          <div v-if="overwritten.length" role="alert" class="text-negative">
            恢复将覆盖以下规则组及组内所有规则，无法撤销。
            <ul>
              <li v-for="group in overwritten" :key="group.id">{{ group.name }}</li>
            </ul>
          </div>
          <q-checkbox
            v-for="group in initGroups"
            :key="group.id"
            v-model="restoreSelected"
            :val="group.id"
            :label="group.name"
            color="primary"
          />
        </q-card-section>
        <q-separator />
        <q-card-actions align="right" class="dialog-actions">
          <q-btn flat label="取消" @click="restoreVisible = false" />
          <q-btn
            color="primary"
            unelevated
            :label="overwritten.length ? '覆盖并恢复' : '恢复'"
            :disable="!restoreSelected.length"
            :loading="restoreSaving"
            @click="submitRestore"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>
  </div>
</template>

<style scoped>
.filterrule-view {
  position: relative;
  min-width: 0;
  color: var(--text-primary);
}
.workspace {
  display: grid;
  grid-template-columns: clamp(240px, 25%, 310px) minmax(0, 1fr);
  border: 1px solid var(--border-subtle);
  border-radius: 12px;
  background: var(--surface);
}
.compact {
  grid-template-columns: minmax(0, 1fr);
}
nav,
.rules {
  padding: 20px;
  min-width: 0;
}
.workspace:not(.compact) nav {
  border-inline-end: 1px solid var(--border-subtle);
}
.line,
.actions,
.filters,
nav button {
  display: flex;
  align-items: center;
  gap: 10px;
}
.line,
.actions,
.filters {
  flex-wrap: wrap;
}
.line,
.filters {
  margin-bottom: 18px;
}
.push {
  margin-inline-start: auto;
}
h2,
h3 {
  font-weight: 600;
  line-height: 1.45;
  margin: 0;
  overflow-wrap: anywhere;
}
h2 {
  font-size: 1.125rem;
}
.rules h2 {
  font-size: 1.375rem;
}
h3 {
  font-size: 1rem;
  margin: 16px 0 8px;
}
p,
small,
h3 {
  color: var(--text-secondary);
}
small {
  font-size: 0.8125rem;
  font-weight: 400;
}
p {
  margin: 16px 0 0;
}
.folders {
  max-height: 65dvh;
  overflow: auto;
}
.compact .folders {
  max-height: none;
}
.folders section + section {
  border-top: 1px solid var(--border-subtle);
  margin-top: 16px;
}
nav button {
  width: 100%;
  border: none;
  background: none;
  color: inherit;
  border-radius: 7px;
  padding: 10px;
  min-height: 46px;
  font: inherit;
  text-align: start;
  cursor: pointer;
}
nav button > span:first-of-type {
  flex: 1;
  overflow-wrap: anywhere;
}
.count {
  margin-inline-start: auto;
  font-variant-numeric: tabular-nums;
}
nav button:hover,
thead,
tbody tr:hover {
  background: var(--surface-muted);
}
nav button[aria-current='true'],
.badge {
  color: var(--q-primary);
  background: color-mix(in srgb, var(--q-primary) 10%, var(--surface));
}
.badge {
  border-radius: 4px;
  padding: 2px 6px;
  flex: none;
}
.rules {
  container-type: inline-size;
}
.filters .q-input {
  flex: 1 1 220px;
  max-width: 420px;
}
.filters .q-select {
  width: 10rem;
}
table {
  width: 100%;
  border-collapse: collapse;
  font-variant-numeric: tabular-nums;
}
th,
td {
  text-align: start;
  padding: 14px 6px;
  border-bottom: 1px solid var(--border-subtle);
  overflow-wrap: anywhere;
}
th {
  font-weight: 600;
}
thead th {
  white-space: nowrap;
}
thead th:first-child {
  width: 10%;
}
thead th:nth-child(2) {
  width: 18%;
}
thead th:nth-child(4) {
  width: 14%;
}
thead th:nth-child(5) {
  width: 11%;
}
.conditions {
  width: 32%;
  max-width: 0;
}
.conditions div {
  display: flex;
  align-items: baseline;
  gap: 8px;
  line-height: 1.7;
}
.conditions span {
  flex: none;
}
code {
  white-space: pre-wrap;
  font: inherit;
}
.include {
  color: #16734a;
}
.exclude {
  color: #ad4827;
}
:global(body.body--dark .filterrule-view .include) {
  color: #78dba8;
}
:global(body.body--dark .filterrule-view .exclude) {
  color: #ffaa88;
}
.priority span,
.size span,
.promo span {
  display: none;
}
.tools {
  white-space: nowrap;
  width: 96px;
}
@container (max-width:660px) {
  table,
  tbody {
    display: block;
  }
  thead {
    position: absolute;
    clip-path: inset(50%);
    width: 1px;
    height: 1px;
    overflow: hidden;
  }
  tr {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 6px 10px;
    border-bottom: 1px solid var(--border-subtle);
    padding-block: 12px;
  }
  td,
  th {
    padding: 0;
    border: none;
  }
  th {
    grid-row: 1;
    grid-column: 1;
  }
  .priority {
    grid-row: 1;
    grid-column: 2;
    justify-self: end;
  }
  .priority,
  .size,
  .promo {
    color: var(--text-secondary);
    font-size: 0.8125rem;
  }
  .priority span,
  .size span,
  .promo span {
    display: inline;
  }
  .conditions {
    width: auto;
    grid-column: 1/-1;
    max-width: none;
  }
  .size,
  .promo {
    grid-column: 1;
  }
  .tools {
    grid-column: 2;
    grid-row: 3/5;
    justify-self: end;
  }
}
.rule-dialog,
.small-dialog {
  width: min(720px, calc(100vw - 32px));
  max-width: none;
  border-radius: 16px;
  background: var(--surface);
  color: var(--text-primary);
}
.small-dialog {
  width: min(480px, calc(100vw - 32px));
}
.share-dialog {
  width: min(700px, calc(100vw - 32px));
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
.template-section {
  margin-top: 20px;
  padding-top: 14px;
  border-top: 1px solid var(--border-subtle);
}
.template-title {
  margin-bottom: 8px;
  color: var(--text-secondary);
  font-size: 13px;
  font-weight: 600;
}
.template-rules {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 6px 0 4px 14px;
}
.share-content {
  max-height: 400px;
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
.restore-group {
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.dialog-actions {
  gap: 8px;
  padding: 12px 24px 16px;
}
.rule-dialog {
  display: flex;
  flex-direction: column;
}
.rule-dialog form {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
}
.rule-dialog .dialog-body {
  flex: 1 1 auto;
  min-height: 0;
  max-height: none;
}
.rule-dialog .text-h6 {
  overflow-wrap: anywhere;
  min-width: 0;
}
.rule-dialog .dialog-actions {
  flex-shrink: 0;
}
.dialog-actions {
  background: var(--surface);
}
@media (max-width: 700px) {
  .form-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  nav,
  .rules {
    padding: 12px;
  }
  .actions {
    gap: 4px;
  }
  .actions .q-btn {
    padding-inline: 8px;
  }
  .filterrule-view :deep(.q-btn),
  .rule-dialog :deep(.q-btn) {
    min-height: 44px;
  }
}
@media (max-width: 599px) {
  .rule-dialog,
  .small-dialog {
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
