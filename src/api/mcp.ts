import request from './request'

export interface Token {
  id: string
  name: string
  expires: number
  created: number
  last_used: number | null
  revoked: number | null
  scopes: string[]
}
export interface Batch {
  id: string
  owner: string
  plan: string
  version: number
  state: string
  scope: string
  items: Array<{ file: string; source: string; target: string; mode: string; size: number; state: string; message?: string }>
}
export interface Service {
  batches?: Batch[]
  csrf: string
  enabled: boolean
  running: boolean
  origin: string
  current: string
  scopes: Record<string, string>
  tools?: Record<string, string>
  roots?: Array<{ id: string; label: string; path: string; owner: string }>
  tokens: Token[]
  logs: Array<{ id: string; token: string | null; time: number; action: string; result: string }>
}
export interface Report {
  counts: Record<string, number>
  next_cursor: number | null
  as_of: number
  threshold: number
  total: number
  items: Array<{
    id: number; title: string; type: string; season: number | null; state: string
    reason: string; days: number | null; last_progress: number | null
    last_success: number | null; since: number | null; available?: number; aired_missing?: number[]
  }>
}
const path = '/api/v1/mcp-admin/'
export const readService = async () => (await request.get<Service>(path)).data
export async function manage<T = { secret?: string }>(csrf: string, action: string, data: Record<string, unknown> = {}) {
  return (await request.post<T>(path, { ...data, action }, { headers: { 'X-MCP-CSRF': csrf } })).data
}
