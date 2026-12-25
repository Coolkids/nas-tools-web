import request from './request'

export interface TransferTask {
  task_id: string
  source: string
  return_dir: string
  focus_path?: string
  state: 'queued' | 'running' | 'succeeded' | 'partial' | 'failed' | 'interrupted'
  progress: number | null
  message: string | null
}

const endpoint = '/api/v1/transfer-tasks'

export const transferStreamUrl = (import.meta.env.VITE_FLASK_BASE || '').replace(/\/$/, '') + endpoint + '/stream'

export async function createTransferTask(params: Record<string, string>, requestId: string) {
  try {
    await request.post(endpoint, { ...params, client_request_id: requestId })
  } catch (error) {
    const response = error as { response?: { data?: { message?: string } } }
    throw new Error(response.response?.data?.message || '暂时无法确认是否已受理，请查看任务后再试')
  }
}
