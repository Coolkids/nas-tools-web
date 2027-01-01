import { doAction } from '@/api/request'

export type StorageKind = 'mongodb' | 'valkey'

export interface StorageConnection {
  mode: 'internal' | 'external'
  database?: string
  uri?: string | null
  host?: string | null
  port?: number
  db?: number
  prefix?: string
  tls?: boolean
  username?: string | null
  connect_timeout_seconds: number
  password_set?: boolean
  custom_ca?: boolean
}

interface ConnectionResult {
  code: number
  msg?: string
  connection?: StorageConnection
  busy?: boolean
  error?: string
  pending?: boolean
}

export function getStorageConnection(kind: StorageKind) {
  return doAction<ConnectionResult>('get_storage_connection', { kind }, { timeout: 5000 })
}

export function saveStorageConnection(kind: StorageKind, connection: object) {
  return doAction<ConnectionResult>('save_storage_connection', { kind, connection, confirm: true })
}
