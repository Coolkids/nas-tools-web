<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, useId } from 'vue'
import { getStorageConnection, saveStorageConnection, type StorageConnection, type StorageKind } from '@/api/storageConnection'

const props = defineProps<{ kind: StorageKind }>()
const emit = defineEmits<{ changed: [] }>()
const id = useId()
const mongo = computed(() => props.kind === 'mongodb')
const title = computed(() => mongo.value ? 'MongoDB 连接' : 'Valkey 连接')
const current = ref<StorageConnection>()
const form = ref<StorageConnection>()
const password = ref('')
const clearPassword = ref(false)
const error = ref('')
const failure = ref('')
const busy = ref(false)
const saving = ref(false)
const expanded = ref(false)
const errorSummary = ref<HTMLElement>()
let disposed = false
let timer: number | undefined

function retryStatus() {
  window.clearTimeout(timer)
  if (!disposed) timer = window.setTimeout(() => { void load() }, 2500)
}

async function load() {
  const wasBusy = busy.value
  try {
    const result = await getStorageConnection(props.kind)
    if (disposed) return
    if (result.code === 403) return
    if (result.code !== 0 || !result.connection) throw new Error(result.msg || '读取连接设置失败')
    current.value = result.connection
    busy.value = Boolean(result.busy)
    failure.value = result.error || ''
    if (busy.value) retryStatus()
    else if (wasBusy) emit('changed')
  } catch {
    if (disposed) return
    if (wasBusy) retryStatus()
    else error.value = '暂时无法读取连接设置'
  }
}

function toggleEditor() {
  if (expanded.value) {
    expanded.value = false
    password.value = ''
    return
  }
  if (!current.value) return
  form.value = { ...current.value }
  password.value = ''
  clearPassword.value = false
  error.value = ''
  expanded.value = true
}

async function submit() {
  if (!form.value || saving.value || busy.value) return
  const { mode, database, uri, host, port, db, prefix, tls, username, connect_timeout_seconds } = form.value
  const connection = mongo.value
    ? { mode, database: database?.trim(), uri: uri?.trim(), username: username?.trim(), connect_timeout_seconds: Number(connect_timeout_seconds) }
    : { mode, host: host?.trim(), port: Number(port), db: Number(db), prefix: prefix?.trim(), tls, username: username?.trim(),
        connect_timeout_seconds: Number(connect_timeout_seconds) }
  saving.value = true
  error.value = ''
  try {
    const result = await saveStorageConnection(props.kind, {
      ...connection, ...(mode === 'external' && (password.value || clearPassword.value)
        ? { password: password.value } : {})
    })
    if (result.code !== 0) throw new Error(result.msg || '无法提交连接设置')
    expanded.value = false
    password.value = ''
    busy.value = Boolean(result.pending)
    if (busy.value) {
      failure.value = ''
      retryStatus()
    }
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '无法提交连接设置'
    await nextTick()
    errorSummary.value?.focus()
  } finally {
    saving.value = false
  }
}

onMounted(() => { void load() })
onUnmounted(() => {
  disposed = true
  window.clearTimeout(timer)
})
</script>

<template>
  <div class="q-mt-sm">
    <div role="status" aria-live="polite">
      <div v-if="busy" class="text-body2">存储连接正在切换，服务恢复后会自动刷新。</div>
    </div>
    <div v-if="failure" role="alert" class="text-negative q-mt-xs">{{ failure }}</div>
    <q-btn v-if="current && !busy" flat color="primary" type="button"
      :label="expanded ? '收起连接设置' : '修改连接'" :aria-expanded="expanded"
      :aria-controls="id" :disable="saving" @click="toggleEditor" />
    <div v-if="!expanded && error" class="text-negative" role="alert">
      {{ error }}
      <q-btn flat type="button" label="重试" @click="error = ''; load()" />
    </div>
    <form v-if="expanded && form" :id="id" :aria-labelledby="`${id}-title`"
      method="post" class="storage-connection-form q-mt-sm" @submit.prevent="submit">
      <h3 :id="`${id}-title`" class="text-subtitle1 q-my-none">{{ title }}</h3>
      <div class="text-body2">
        {{ mongo ? '目标库必须为空。应用重启后会迁移并校验数据，失败时继续使用原库。' : '保存后应用将重启，新连接按需重新生成缓存。' }}
      </div>
      <fieldset class="mode-fieldset">
        <legend>连接方式</legend>
        <q-radio v-model="form.mode" name="mode" val="internal" label="容器内置" />
        <q-radio v-model="form.mode" name="mode" val="external" label="外部服务" />
      </fieldset>
      <div v-if="form.mode === 'internal'" class="text-caption">内置服务须已在当前容器启动。</div>
      <q-input v-if="mongo" v-model="form.database" outlined name="database" label="数据库名（必填）" required
        autocapitalize="none" :spellcheck="false" />
      <template v-if="form.mode === 'external'">
        <q-input v-if="mongo" v-model="form.uri" outlined name="uri" label="连接 URI（必填）" required
          autocomplete="off" autocapitalize="none" :spellcheck="false"
          hint="请填写副本集或分片集群的地址。用户名、口令和数据库名单独填写。" />
        <template v-else>
          <q-input v-model="form.host" outlined name="host" label="主机名或 IP（必填）" required
            autocomplete="off" autocapitalize="none" :spellcheck="false" />
          <q-input v-model.number="form.port" outlined name="port" type="number" min="1" max="65535"
            step="1" label="端口（必填）" required />
          <q-checkbox v-model="form.tls" name="tls" label="启用 TLS" />
        </template>
        <q-input v-model="form.username" outlined name="username" label="用户名" autocomplete="username"
          autocapitalize="none" :spellcheck="false" />
        <q-input v-model="password" outlined name="password" label="连接口令" type="password" autocomplete="new-password"
          :disable="clearPassword" hint="同一地址和用户名下留空可保留现有口令。" />
        <q-checkbox v-if="form.password_set && !password" v-model="clearPassword" name="clear-password" label="清除现有口令" />
        <div v-if="form.custom_ca" class="text-caption">已有的自定义 CA 文件仅在连接地址及 TLS 设置未变时继续使用。</div>
      </template>
      <template v-if="!mongo">
        <q-input v-model.number="form.db" outlined name="db" type="number" min="0" step="1" label="逻辑库编号（必填）" required />
        <q-input v-model="form.prefix" outlined name="prefix" label="缓存前缀（必填）" required
          autocapitalize="none" :spellcheck="false" hint="以冒号结尾，仅使用字母、数字、冒号、下划线或连字符。" />
      </template>
      <q-input v-model.number="form.connect_timeout_seconds" outlined name="timeout" type="number" min="1" max="120"
        step="1" label="连接超时（秒，必填）" required />
      <div ref="errorSummary" tabindex="-1" role="status" aria-live="polite" class="text-negative">{{ error }}</div>
      <q-btn type="submit" color="primary" unelevated :loading="saving"
        :label="mongo ? '校验目标并迁移' : '校验连接并重启'" />
    </form>
  </div>
</template>

<style scoped>
.storage-connection-form {
  display: grid;
  gap: 0.75rem;
  max-inline-size: 42rem;
}
.storage-connection-form > .q-btn { justify-self: start; min-block-size: 3rem; }
.mode-fieldset { border: 0; padding: 0; margin: 0; min-inline-size: 0; }
</style>
