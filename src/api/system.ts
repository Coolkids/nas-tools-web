import { doAction } from './request'

export interface MediaCountResult {
  reason?: string
  code: number
  msg?: string
  Movie?: string
  Series?: string
  Episodes?: string
  Music?: string
  User?: number
}

export interface LibrarySpaceResult {
  code: number
  UsedPercent?: number | string
  FreeSpace?: string
  UsedSapce?: string
  TotalSpace?: string
}

export interface TransferStatisticsResult {
  code: number
  MovieChartLabels: string[]
  MovieNums: number[]
  TvChartLabels: string[]
  TvNums: number[]
  AnimeNums: number[]
}

export interface PlayHistoryItem {
  type: string
  event: string
  date: string
}

export interface PlayHistoryResult {
  code: number
  result: PlayHistoryItem[]
}

export function getLibraryMediacount(): Promise<MediaCountResult> {
  return doAction<MediaCountResult>('get_library_mediacount', {})
}

export function getLibrarySpacesize(): Promise<LibrarySpaceResult> {
  return doAction<LibrarySpaceResult>('get_library_spacesize', {})
}

export function getTransferStatistics(): Promise<TransferStatisticsResult> {
  return doAction<TransferStatisticsResult>('get_transfer_statistics', {})
}

export function getLibraryPlayhistory(): Promise<PlayHistoryResult> {
  return doAction<PlayHistoryResult>('get_library_playhistory', {})
}

export interface MediaSyncStartResult {
  code: number
  msg?: string
}

export function startMediaSync(): Promise<MediaSyncStartResult> {
  return doAction<MediaSyncStartResult>('start_mediasync', {})
}

export interface RefreshProcessResult {
  code: number
  value: number
  text: string
}

export function refreshProcess(type: string): Promise<RefreshProcessResult> {
  return doAction<RefreshProcessResult>('refresh_process', { type })
}

export interface SchResult {
  retmsg?: string
  item?: string
}

export function runScheduler(item: string): Promise<SchResult> {
  return doAction<SchResult>('sch', { item })
}

export interface SchedulerJob {
  namespace: 'main' | 'rss' | 'torrent_remover' | 'speed_limiter'
  id: string
  next_run_time: string | null
}

export function getSchedulerJobs(): Promise<{ code: number; msg?: string; jobs: SchedulerJob[]; timezone?: string | null }> {
  return doAction('get_scheduler_jobs', {})
}

export interface TruncateResult {
  code: number
  msg?: string
}

export function truncateBlacklist(): Promise<TruncateResult> {
  return doAction<TruncateResult>('truncate_blacklist', {})
}

export function truncateRsshistory(): Promise<TruncateResult> {
  return doAction<TruncateResult>('truncate_rsshistory', {})
}

export interface ClearSearchHistoryResult extends TruncateResult {
  deleted_tasks?: number
  deleted_results?: number
  skipped_tasks?: number
}

export function clearSearchHistory(): Promise<ClearSearchHistoryResult> {
  return doAction<ClearSearchHistoryResult>('clear_search_history', {})
}

export interface NameTestError {
  name: string
  recognition_status?: string
  recognition_reason?: string | null
  recognition_request_id?: string
}

export interface NameTestData extends NameTestError {
  type: string
  recognition_source: 'original' | 'ai' | string
  name: string
  title: string
  year: string | number
  season_episode: string
  part: string
  tmdbid: number | string
  tmdblink: string
  tmdb_S_E_link: string
  category: string
  restype: string
  effect: string
  pix: string
  team: string
  video_codec: string
  audio_codec: string
  org_string: string
  recognition_original_title?: string
  recognition_processed_title?: string
  ignored_words: string | string[]
  replaced_words: string | string[]
  offset_words: string | string[]
}

export interface NameTestResult {
  code: number
  msg?: string
  data?: NameTestData | NameTestError
}

export function nameTest(name: string): Promise<NameTestResult> {
  return doAction<NameTestResult>('name_test', { name })
}

export function getTmdbGenres(): Promise<{
  code: number
  msg?: string
  genres: Array<{ id: number; name: string }>
}> {
  return doAction('get_tmdb_genres', {})
}

export interface NetTestResult {
  target: string
  res: boolean
  time: string
  reason: string
  status_code: number | null
}

export interface NetTestBatchResult {
  results: NetTestResult[]
}

export function netTest(): Promise<NetTestBatchResult> {
  return doAction<NetTestBatchResult>('net_test')
}

export interface RefreshMessageResult {
  code: number
  message: string[]
  lst_time: string
}

export function refreshMessage(lstTime: string): Promise<RefreshMessageResult> {
  return doAction<RefreshMessageResult>('refresh_message', { lst_time: lstTime })
}

export interface LogEntry {
  id: number
  time: string
  level: string
  source: string
  text: string
}

export interface LoggingResult {
  loglist: LogEntry[]
  last_id: number
  stream_id: string
  reset?: boolean
}

export function getLogging(afterId: number, source: string, streamId = ''): Promise<LoggingResult> {
  return doAction<LoggingResult>('logging', { after_id: afterId, source, stream_id: streamId })
}
