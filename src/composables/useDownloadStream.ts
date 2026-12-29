import { computed, onMounted, onUnmounted, reactive, shallowRef, ref } from 'vue'
import type { DownloadTask } from '@/api/download'

interface Snapshot {
  code: number
  result: DownloadTask[]
}

// 同一标签页内的首页和下载页共享连接及最新快照。
const data = shallowRef<Snapshot>()
const state = ref<'loading' | 'ready' | 'failed'>('loading')
const base = (import.meta.env.VITE_FLASK_BASE || '').replace(/\/$/, '')
let connection: EventSource | undefined
let subscribers = 0
let cleanup: ReturnType<typeof setTimeout> | undefined

function close() {
  connection?.close()
  connection = undefined
}

function reload() {
  close()
  if (!subscribers || document.hidden) return
  state.value = 'loading'
  const source = new EventSource(base + '/api/v1/downloads/stream', { withCredentials: true })
  connection = source
  source.onmessage = event => {
    if (source !== connection) return
    try {
      const snapshot: Snapshot = JSON.parse(event.data)
      if (snapshot.code !== 0 || !Array.isArray(snapshot.result)) {
        state.value = 'failed'
        return
      }
      data.value = snapshot
      state.value = 'ready'
    } catch {
      state.value = 'failed'
    }
  }
  // 断线由浏览器自动重连，保留最后一次成功的快照。
  source.onerror = () => {
    if (source === connection) state.value = 'failed'
  }
}

const downloads = reactive({
  state,
  tasks: computed(() => data.value?.result ?? []),
  title: computed(() => data.value ? `正在下载（${data.value.result.length}）` : '正在下载'),
  reload
})

export function useDownloadStream() {
  onMounted(() => {
    subscribers++
    if (subscribers > 1) return
    clearTimeout(cleanup)
    document.addEventListener('visibilitychange', reload)
    if (!connection || connection.readyState === EventSource.CLOSED) reload()
  })
  onUnmounted(() => {
    subscribers--
    if (subscribers > 0) return
    // 路由切换时给下一页留出接管连接的时间。
    cleanup = setTimeout(() => {
      document.removeEventListener('visibilitychange', reload)
      close()
      data.value = undefined
      state.value = 'loading'
    }, 300)
  })
  return downloads
}
