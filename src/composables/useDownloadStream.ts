import { onMounted, onUnmounted, reactive, shallowRef, ref } from 'vue'
import type { DownloadTask } from '@/api/download'

interface Snapshot {
  code: number
  total?: number
  result: DownloadTask[]
}

export function useDownloadStream(summary = false) {
  const data = shallowRef<Snapshot>()
  const state = ref<'loading' | 'ready' | 'failed'>('loading')
  const base = (import.meta.env.VITE_FLASK_BASE || '').replace(/\/$/, '')
  const url = new URL(base + '/api/v1/downloads/stream', window.location.href)
  if (summary) url.searchParams.set('summary', '1')
  let connection: EventSource | undefined

  function close() {
    connection?.close()
    connection = undefined
  }

  function reload() {
    close()
    if (document.hidden) return
    state.value = 'loading'
    const source = new EventSource(url, { withCredentials: true })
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

  onMounted(() => {
    document.addEventListener('visibilitychange', reload)
    reload()
  })
  onUnmounted(() => {
    document.removeEventListener('visibilitychange', reload)
    close()
  })
  return reactive({ data, state, reload })
}
