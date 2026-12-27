<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { isAxiosError } from 'axios'
import PageHeader from '@/components/PageHeader.vue'
import { useModalStore } from '@/stores/modal'
import { manage, readService, type Batch, type Report, type Service, type Token } from '@/api/mcp'

const modal = useModalStore()
const service = ref<Service>()
const report = ref<Report>()
const busy = ref(false)
const error = ref('')
const expiryMode = ref<'keep' | 'days' | 'permanent'>('days')
const paths = ref('')
const pathList = computed(() => paths.value.split('\n').map(path => path.trim()).filter(Boolean))
const groups = [
  ['status:read'],
  ['subscriptions:read', 'subscriptions:add'],
  ['organize:preview', 'organize:write', 'organize:attachments'],
]
const panel = ref('tokens')
const name = ref('')
const scopes = ref<string[]>([])
const grantedTools = computed(() => Object.entries(service.value?.tools ?? {})
  .filter(([, scope]) => scopes.value.includes(scope))
  .map(([tool]) => tool))
const lifetime = ref(30)
const editing = ref<Token>()
const existingRoots = computed(() => service.value?.roots?.filter(root => root.owner === editing.value?.id) ?? [])
const needsPaths = computed(() => scopes.value.includes('organize:preview') && !existingRoots.value.length)
const modeNames: Record<string, string> = {
  MOVE: '移动', LINK: '硬链接', SOFTLINK: '软链接', COPY: '复制', QUARANTINE: '移入隔离区', RESTORE: '恢复',
}
const batchStates: Record<string, string> = { waiting: '待批准', approved: '等待启动', running: '执行中',
  pausing: '正在暂停', paused: '已暂停', cancelling: '正在取消', cancelled: '已取消', done: '已完成',
  stopped: '已停止，请核对', uncertain: '结果不明', queued: '待执行', applying: '执行中', failed: '失败' }
const approval = ref<HTMLDialogElement>()
const selectedBatch = ref<Batch>()
function confirmBatch(batch: Batch) {
  selectedBatch.value = batch
  approval.value?.showModal()
}
function approve() {
  approval.value?.close()
  if (selectedBatch.value) void update('approve_batch', { id: selectedBatch.value.id })
}
const editor = ref(false)
const secret = ref('')
const secretVisible = ref(false)
const days = ref(30)
const group = ref('')
const offset = ref(0)
const now = () => Date.now() / 1000
const address = computed(() => (service.value?.origin || '') + '/mcp')
const config = computed(() => `[mcp_servers.nas_tools]\nurl = "${address.value}"\nhttp_headers = { Authorization = "Bearer <替换为专用Token>" }`)
const state = computed(() => !service.value?.running ? '服务进程异常' : !service.value.enabled ? '未启用'
  : service.value.origin !== service.value.current ? '站点地址不一致' : '运行中')
const lastUsed = computed(() => Math.max(0, ...(service.value?.tokens.map(t => t.last_used || 0) || [])))
const labels: Record<string, string> = { stale: '长期未更新', baseline: '历史不足', recent: '近期有进展', waiting: '等待播出',
  unknown: '待核对', edition: '洗版', complete: '已入库', error: '检查失败' }
const filters = [{ label: '全部状态', value: '' }, ...Object.entries(labels).map(([value, label]) => ({ value, label }))]
const time = (value?: number | null) => value ? new Date(value * 1000).toLocaleString() : '暂无'
const valid = (token: Token) => !token.revoked && (token.expires === 0 || token.expires > now())

async function run(work: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await work()
  } catch (e) {
    if (!isAxiosError(e)) {
      error.value = '操作未完成，请刷新后核对状态'
    } else if (!e.response) {
      error.value = '无法连接管理接口，请检查网络和站点地址'
    } else {
      const { status, data } = e.response
      const hint = status === 404
        ? '未找到 MCP 管理接口（404），请检查后端版本及反向代理路径'
        : `MCP 管理请求失败（HTTP ${status}），请检查服务日志`
      error.value = data?.message || hint
    }
    if (editor.value) modal.error(error.value)
  } finally {
    busy.value = false
  }
}
async function load() {
  service.value = await readService()
}
onMounted(() => run(load))

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    modal.success('已复制')
  } catch {
    modal.warning('无法使用剪贴板，请手动复制')
  }
}
const pathOwner = ref<Token>()
function addPath(token: Token) {
  paths.value = ''
  pathOwner.value = token
  editor.value = true
}
function edit(token?: Token) {
  pathOwner.value = undefined
  editing.value = token
  scopes.value = token ? [...token.scopes] : Object.keys(service.value!.scopes).filter(key => key.endsWith(':read'))
  name.value = token?.name || ''
  expiryMode.value = token && valid(token) ? 'keep' : 'days'
  paths.value = ''
  lifetime.value = 30
  editor.value = true
}
function update(action: string, data: Record<string, unknown> = {}) {
  return run(async () => {
    const result = await manage(service.value!.csrf, action, data)
    editor.value = false
    if (result.secret) {
      secret.value = result.secret
      await nextTick()
      secretVisible.value = true
    } else modal.success(action === 'refresh' ? '已请求后台更新，稍后重新查询即可查看结果' : '操作已保存')
    await load()
  })
}
function toggleScope(group: string[], index: number, enabled: boolean) {
  const selected = new Set(scopes.value)
  if (enabled) group.slice(0, index + 1).forEach(key => selected.add(key))
  else group.slice(index).forEach(key => selected.delete(key))
  scopes.value = [...selected]
}
function save() {
  if (pathOwner.value) return update('grant_root', { owner: pathOwner.value.id, path: paths.value.trim() })
  const data = {
    scopes: scopes.value,
    ...(needsPaths.value ? { paths: pathList.value } : {}),
    ...(expiryMode.value === 'keep' ? {} : { days: expiryMode.value === 'permanent' ? 0 : lifetime.value }),
  }
  if (editing.value) return update('update', { id: editing.value.id, ...data })
  return update('create', { name: name.value.trim(), ...data })
}
async function change(token: Token, rotate: boolean) {
  const title = rotate ? '轮换令牌' : '撤销令牌'
  const message = `“${token.name}”的旧令牌将立即失效。${rotate ? '有效期不变，请同步更新 Codex 配置。' : '已连接的客户端将无法继续访问。'}`
  if (await modal.confirm(message, title, title)) await update(rotate ? 'rotate' : 'revoke', { id: token.id })
}
async function toggle() {
  const enabled = service.value?.enabled
  if (enabled && !await modal.confirm('所有客户端将暂停访问。保留令牌和订阅观测。', '停用 MCP', '停用服务')) return
  await update(enabled ? 'disable' : 'enable')
}
function query(cursor = 0) {
  return run(async () => {
    report.value = undefined
    report.value = await manage<Report>(service.value!.csrf, 'report', { days: days.value, group: group.value, cursor })
    offset.value = cursor
  })
}
function switchPanel(value: string) {
  panel.value = value
  if (value === 'report') void query()
  else void run(load)
}
</script>

<template>
  <main class="mcp">
    <PageHeader title="MCP 管理" description="管理 Codex 连接、订阅权限与访问记录。">
      <template #actions><q-btn outline color="primary" icon="refresh" label="刷新" :disable="busy" @click="panel === 'report' ? query() : run(load)" /></template>
    </PageHeader>
    <q-banner v-if="error" role="alert" class="card q-mb-md">{{ error }}</q-banner>
    <p v-if="!service && busy" role="status">正在读取服务状态…</p>
    <template v-if="service">
      <section class="card connection" aria-label="连接设置">
        <div class="line">
          <div><h2><q-icon name="hub" color="primary" /> 内置服务</h2>
            <p role="status">{{ state }} · 最近成功访问 {{ time(lastUsed) }}</p>
          </div>
          <q-btn :outline="service.enabled" color="primary" :label="service.enabled ? '停用服务' : '启用服务'"
            :disable="busy || (!service.running && !service.enabled)" @click="toggle" />
        </div>
        <p v-if="service.enabled && service.origin !== service.current">当前站点与授权地址不同。若已更换域名，请确认后停用并重新启用。</p>
        <div class="endpoint"><code>{{ address }}</code>
          <q-btn flat color="primary" icon="content_copy" label="复制地址" @click="copy(address)" />
          <q-btn flat color="primary" label="复制 Codex 配置" @click="copy(config)" />
        </div>
        <p>Streamable HTTP · 配置模板不含密钥。将占位符替换为专用 Token，勿使用 NAS 登录密码。</p>
      </section>
      <div class="card content">
        <q-tabs aria-label="MCP 管理" :model-value="panel" align="left" active-color="primary" indicator-color="primary" :breakpoint="0" @update:model-value="switchPanel">
          <q-tab :disable="busy" name="tokens" label="访问令牌" />
          <q-tab v-if="service.batches" id="mcp-batches-tab" :disable="busy" name="batches" label="整理批次" />
          <q-tab :disable="busy" name="report" label="订阅检查" /><q-tab :disable="busy" name="logs" label="调用记录" />
        </q-tabs>
        <q-separator />
        <section v-if="panel === 'tokens'">
          <div class="line"><div><h2>访问令牌</h2><p>默认只读。已有和新建的整理写入令牌均可直接执行新批次。</p></div>
            <q-btn icon="add" color="primary" label="新建令牌" :disable="busy" @click="edit()" /></div>
          <p v-if="!service.tokens.length" class="empty">尚未创建令牌。创建后，请立即保存仅展示一次的密钥。</p>
          <article v-for="token in service.tokens" :key="token.id" class="item">
            <div><strong>{{ token.name }}</strong><p>{{ token.id.slice(0, 8) }} · {{ token.revoked ? '已撤销' : valid(token) ? '有效' : '已过期' }}</p></div>
            <div>{{ token.scopes.map(key => service?.scopes[key]).join('、') }}<p>{{ token.expires === 0 ? '长期有效' : '到期 ' + time(token.expires) }} · 最近使用 {{ time(token.last_used) }}</p>
              <template v-if="valid(token) && token.scopes.includes('organize:preview')">
                <div v-for="root in service.roots?.filter(r => r.owner === token.id)" :key="root.id">
                  <bdi>{{ root.path }}</bdi>
                  <q-btn flat dense color="negative" label="取消授权" :disable="busy" @click="update('revoke_root', { id: root.id })" />
                </div>
                <q-btn flat dense color="primary" label="添加来源目录" :disable="busy" @click="addPath(token)" />
              </template>
            </div>
            <div v-if="!token.revoked" class="actions">
              <q-btn flat color="primary" label="编辑令牌" :disable="busy" @click="edit(token)" />
              <q-btn v-if="valid(token)" flat color="primary" label="轮换" :disable="busy" @click="change(token, true)" />
              <q-btn flat color="negative" label="撤销" :disable="busy" @click="change(token, false)" />
            </div>
          </article>
        </section>
        <section v-else-if="panel === 'batches'" role="tabpanel" aria-labelledby="mcp-batches-tab">
          <div class="line"><h2>整理批次</h2><q-btn flat label="刷新批次" :disable="busy" @click="run(load)" /></div>
          <p v-if="!service.batches?.length">暂无整理批次。</p>
          <p v-else>显示最近 20 批，优先显示待处理批次。令牌可直接启动新批次。手动暂停后，需在此允许继续。</p>
          <article v-for="batch in service.batches" :key="batch.id" class="batch">
            <div class="line">
              <strong>{{ batchStates[batch.state] }} · {{ batch.items.length }} 项 · {{ (batch.items.reduce((n, i) => n + i.size, 0) / 1073741824).toFixed(2) }} GiB</strong>
              <span>{{ service.tokens.find(t => t.id === batch.owner)?.name }} · {{ batch.owner.slice(0, 8) }}</span>
            </div>
            <p>批次 {{ batch.id }} · 清单版本 {{ batch.version }} · 已完成 {{ batch.items.filter(i => i.state === 'done').length }} 项</p>
            <div v-for="item in batch.items" :key="item.file" class="item">
              <strong>{{ modeNames[item.mode] }}</strong>
              <div><bdi>{{ item.source }}</bdi><p>至 <bdi>{{ item.target }}</bdi></p></div>
              <div>{{ item.size.toLocaleString() }} 字节<p>{{ batchStates[item.state] }} {{ item.message }}</p></div>
            </div>
            <div class="actions">
              <q-btn v-if="['waiting', 'paused'].includes(batch.state)" color="primary" :label="batch.state === 'paused' ? '批准续跑' : '核准本批'" :disable="busy" @click="confirmBatch(batch)" />
              <q-btn v-if="batch.state === 'running'" flat color="primary" label="暂停本批" :disable="busy" @click="update('pause_batch', { id: batch.id })" />
              <q-btn v-if="['running', 'paused', 'waiting', 'approved'].includes(batch.state)" flat color="negative" label="取消后续操作" :disable="busy" @click="update('cancel_batch', { id: batch.id })" />
            </div>
          </article>
          <dialog ref="approval" aria-labelledby="approval-title" class="sheet approval">
            <h2 id="approval-title">批准这 {{ selectedBatch?.items.length }} 项操作？</h2>
            <p>批次 {{ selectedBatch?.id }}。批准后，原令牌可在一小时内启动本批。移动后文件将离开原位置，取消不会撤销已完成项。</p>
            <div class="actions">
              <q-btn autofocus flat label="返回核对" @click="approval?.close()" />
              <q-btn color="primary" label="批准本批" @click="approve" />
            </div>
          </dialog>
        </section>
        <section v-else-if="panel === 'report'">
          <h2>长期未更新订阅</h2>
          <p>按实际入库和 TMDB 播出日判断。旧订阅从首次观测起计时，重新搜索不会重置天数。</p>
          <form class="actions filters" @submit.prevent="query()">
            <q-input v-model.number="days" type="number" outlined dense required min="1" max="3650" label="阈值（天）" />
            <q-select v-model="group" outlined dense label="状态" emit-value map-options :options="filters" />
            <q-btn type="submit" color="primary" label="查询" :loading="busy" />
            <q-btn flat color="primary" label="更新播出数据" :disable="busy" @click="update('refresh')" />
          </form>
          <p v-if="busy && !report" role="status">正在检查订阅…</p>
          <template v-if="report">
            <p role="status">已查到 {{ report.total }} 项 · 全部订阅中有 {{ report.counts.stale || 0 }} 项至少 {{ report.threshold }} 天无进展 · {{ time(report.as_of) }}</p>
            <p v-if="!report.items.length" class="empty">当前条件下没有订阅。</p>
            <article v-for="row in report.items" :key="row.type + row.id" class="item">
              <div><strong>{{ row.title }}</strong><p>{{ row.type === 'MOV' ? '电影' : '剧集' }} {{ row.season == null ? '' : '第 ' + row.season + ' 季' }}</p></div>
              <div>{{ row.reason }}<p>首次观测 {{ time(row.since) }} · 最近入库 {{ time(row.last_progress) }}</p>
                <p v-if="row.aired_missing?.length">已播缺集（最多展示 20 集） {{ row.aired_missing.join('、') }}</p>
                <p>最近成功检查 {{ time(row.last_success) }}</p></div>
              <strong :class="{ stale: row.state === 'stale' }">{{ labels[row.state] }} {{ row.days == null ? '' : row.days + ' 天' }}</strong>
            </article>
            <div v-if="report.total > 50" class="actions">
              <q-btn flat label="上一页" :disable="busy || !offset" @click="query(offset - 50)" />
              <q-btn flat label="下一页" :disable="busy || report.next_cursor == null" @click="query(report.next_cursor ?? 0)" />
            </div>
          </template>
        </section>
        <section v-else>
          <h2>最近 50 次访问与管理操作</h2>
          <p v-if="!service.logs.length" class="empty">暂无记录</p>
          <article v-for="log in service.logs" :key="log.id" class="item">
            <div>{{ time(log.time) }}<p>{{ log.token?.slice(0, 8) || '—' }}</p></div>
            <div>{{ log.action }}<p>请求编号 {{ log.id }}</p></div><strong>{{ log.result }}</strong>
          </article>
        </section>
      </div>
      <q-dialog v-model="editor" aria-labelledby="token-title">
        <q-card class="sheet">
          <form v-if="pathOwner" @submit.prevent="save">
            <h2 id="token-title">为「{{ pathOwner.name }}」添加来源目录</h2>
            <q-input v-model="paths" autofocus outlined required label="程序可访问的绝对路径" placeholder="/downloads/movies" />
            <div class="actions"><q-btn v-close-popup flat label="取消" /><q-btn type="submit" color="primary" label="授权目录" :loading="busy" /></div>
          </form>
          <form v-else @submit.prevent="save">
            <h2 id="token-title">{{ editing ? '编辑令牌' : '新建令牌' }}</h2>
            <q-input v-model="name" label="令牌名称" autofocus outlined required maxlength="60" :readonly="!!editing" placeholder="例如 书房 Codex" />
            <fieldset><legend>有效期</legend>
              <p v-if="editing">当前{{ editing.expires === 0 ? '长期有效' : (valid(editing) ? '到期时间为 ' : '已过期，原到期时间为 ') + time(editing.expires) }}</p>
              <q-radio v-if="editing && valid(editing)" v-model="expiryMode" val="keep" label="保持原有效期" />
              <q-radio v-model="expiryMode" val="days" label="从保存时起按天计算" />
              <q-input v-if="expiryMode === 'days'" v-model.number="lifetime" type="number" min="1" max="365" required outlined label="有效天数（1 至 365）" />
              <q-radio v-model="expiryMode" val="permanent" label="长期有效" />
              <p v-if="editing">保存后原密钥继续使用，所有使用它的客户端都会获得新权限。</p>
            </fieldset>
            <fieldset><legend>令牌权限</legend>
              <p>勾选下级会同时选中上级，取消上级会一并取消下级。</p>
              <template v-for="groupKeys in groups" :key="groupKeys.join()">
                <div v-for="(key, depth) in groupKeys" :key="key">
                  <q-checkbox
                    :style="{ marginInlineStart: depth * 1.5 + 'rem' }"
                    :model-value="scopes.includes(key)" :label="service.scopes[key]"
                    @update:model-value="toggleScope(groupKeys, depth, $event)" />
                </div>
              </template>
              <p v-if="scopes.includes('subscriptions:add')">添加订阅可能触发自动下载。</p>
              <p v-if="scopes.includes('organize:write')">可直接将来源文件整理到已配置的媒体库，包括移动文件，无需逐批审批。</p>
              <p v-if="scopes.includes('organize:attachments')">可直接处理附件，包括隔离和恢复。</p>
              <template v-if="scopes.includes('organize:preview') && existingRoots.length">
                <p>已授权来源目录</p>
                <bdi v-for="root in existingRoots" :key="root.id">{{ root.path }}</bdi>
              </template>
              <div v-if="needsPaths" class="q-my-sm">
                <q-input v-model="paths" type="textarea" rows="3" outlined required label="整理来源目录（每行一个绝对路径）"
                  placeholder="/downloads/movies" aria-describedby="path-hint" />
                <p id="path-hint">授权范围包含子目录。请填写 NAS-Tools 运行时可访问的路径，执行整理还需要写入权限。</p>
              </div>
              <div v-if="service.tools" class="tool-list" aria-live="polite">
                <p>所选权限允许调用 {{ grantedTools.length }} 个工具</p>
                <code v-for="tool in grantedTools" :key="tool">{{ tool }}</code>
              </div>
            </fieldset>
            <div class="actions"><q-btn v-close-popup flat label="取消" /><q-btn color="primary" type="submit" :label="editing ? '保存修改' : '创建令牌'" :disable="!scopes.length || !name.trim() || (needsPaths && !pathList.length)" :loading="busy" /></div>
          </form>
        </q-card>
      </q-dialog>
      <q-dialog v-model="secretVisible" persistent aria-labelledby="secret-title" @hide="secret = ''">
        <q-card class="sheet">
          <h2 id="secret-title">请保存令牌</h2><p>完整密钥仅显示一次。关闭后若遗失，需要轮换。</p>
          <q-input outlined readonly label="专用 Token" type="textarea" autogrow :model-value="secret" />
          <div class="actions"><q-btn outline color="primary" label="复制 Token" @click="copy(secret)" /><q-btn v-close-popup color="primary" label="我已保存" /></div>
        </q-card>
      </q-dialog>
    </template>
  </main>
</template>

<style scoped>
.mcp { max-width: 1120px; margin: auto; overflow-wrap: anywhere; color: var(--text-primary) }
.card, .sheet { border: 1px solid var(--border-subtle); border-radius: 16px; background: var(--surface); color: var(--text-primary) }
.connection, section, .sheet { padding: clamp(16px, 3vw, 26px) }
.sheet { width: min(460px, 94vw) }
.sheet form, .sheet { display: grid; gap: 18px }
.batch { padding-block: 20px; border-top: 1px solid var(--border-subtle) }
.approval:not([open]) { display: none }
.approval { padding: 24px; margin: auto }
.approval::backdrop { background: rgb(0 0 0 / 45%) }
.tool-list { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px }
.tool-list p { width: 100% }
.tool-list code { flex: none; max-width: 100%; background: var(--surface-muted); padding: 4px 6px; border-radius: 5px; overflow-wrap: anywhere }
fieldset { min-width: 0; display: grid; margin: 0; padding: 8px; border: 1px solid var(--border-subtle); border-radius: 10px }
.content { margin-top: 20px; overflow: hidden }
h2 { margin: 0; font-size: 19px; font-weight: 600; line-height: 1.5 }
p { margin: 5px 0 0; font-size: 14px; color: var(--text-secondary) }
.line, .actions, .endpoint { display: flex; flex-wrap: wrap; align-items: center; gap: 8px }
.line { justify-content: space-between; margin-bottom: 16px }
.endpoint { background: var(--surface-muted); border-radius: 10px; padding: 8px 12px; margin-bottom: 10px }
code { flex: 1 1 230px; min-width: 0 }
.item { display: grid; grid-template-columns: minmax(0,1fr) minmax(0,2fr) auto; gap: 16px; align-items: center; border-top: 1px solid var(--border-subtle); padding: 18px 0 }
section > .item:first-of-type { margin-top: 14px }
.filters { margin: 18px 0 }
.filters :deep(.q-field) { width: 160px }
.empty { text-align: center; padding: 36px 0 }
.stale { color: var(--q-negative, #ad293d) }
:global(.body--dark) .stale { color: #ffb2ba }
:deep(.q-btn) { min-height: 44px; border-radius: 9px }
@media (max-width: 760px) {
  .item { grid-template-columns: 1fr; gap: 8px }
  .filters :deep(.q-field) { flex: 1 1 130px }
  .content :deep(.q-tab) { padding-inline: 8px }
  .actions { gap: 4px }
}
</style>
