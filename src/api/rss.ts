import instance, { doAction } from './request'

export interface RssHistoryItem {
  ID: number
  TYPE: string
  RSSID: string
  NAME: string
  KEYWORD?: string | null
  YEAR: string
  TMDBID: string
  SEASON: string
  IMAGE: string
  DESC: string
  TOTAL?: number
  START?: number
  FINISH_TIME: string
  NOTE?: string
}

export interface RssMediaItem {
  id: number
  name: string
  year: string
  tmdbid: string
  image: string
  overview: string
  search_sites: string[]
  over_edition: boolean
  filter_restype: string
  filter_pix: string
  filter_team: string
  filter_rule: string
  save_path: string
  download_setting: string | number
  fuzzy_match: boolean
  state: string
  poster?: string
  release_date?: string
  vote?: string
  keyword?: string
  season?: string
  total?: number
  lack?: number
  total_ep?: number
  current_ep?: number
}

export interface RssParser {
  id: number
  name: string
  type: string
  format: string
  params: string
  note?: string
}

export type RssType = 'MOV' | 'TV'

interface ListResult<T> {
  code: number
  msg?: string
  result: T
}

interface RssHistoryResult extends ListResult<RssHistoryItem[]> {
  total?: number
}
interface RssListResult extends ListResult<Record<string, RssMediaItem>> {}
interface RssParserListResult {
  code: number
  msg?: string
  detail: RssParser[]
}
interface RssParserDetailResult {
  code: number
  detail: RssParser
}
interface SimpleResult {
  code: number
  msg?: string
}

export function getMovieRssList(): Promise<RssListResult> {
  return doAction<RssListResult>('get_movie_rss_list', {})
}

export function getTvRssList(): Promise<RssListResult> {
  return doAction<RssListResult>('get_tv_rss_list', {})
}

export function getRssHistory(type?: RssType, page = 1, pageSize = 30, keyword = ''): Promise<RssHistoryResult> {
  const params: Record<string, string | number> = { page, page_size: pageSize }
  if (type) params.type = type
  if (keyword) params.keyword = keyword
  return doAction<RssHistoryResult>('get_rss_history', params)
}

export function deleteRssHistory(rssid: string | number): Promise<SimpleResult> {
  return doAction<SimpleResult>('delete_rss_history', { rssid })
}

export function reRssHistory(rssid: string | number, type: RssType): Promise<SimpleResult> {
  return doAction<SimpleResult>('re_rss_history', { rssid, type })
}

export interface RemoveRssMediaParams {
  name: string
  type: RssType
  year?: string
  season?: string
  rssid?: string | number
  tmdbid?: string | number
  [key: string]: unknown
}

export function removeRssMedia(params: RemoveRssMediaParams): Promise<SimpleResult> {
  return doAction<SimpleResult>('remove_rss_media', params)
}

export function getRssParserList(): Promise<RssParserListResult> {
  return doAction<RssParserListResult>('get_rssparser', {})
}

export function getRssParserDetail(id: string | number): Promise<RssParserDetailResult> {
  return doAction<RssParserDetailResult>('get_rssparser', { id })
}

export interface RssParserPayload {
  id?: string | number
  name: string
  type: string
  format: string
  params: string
  [key: string]: unknown
}

export function updateRssParser(parser: RssParserPayload): Promise<SimpleResult> {
  return doAction<SimpleResult>('update_rssparser', parser)
}

export function deleteRssParser(id: string | number): Promise<SimpleResult> {
  return doAction<SimpleResult>('delete_rssparser', { id })
}

export interface UserRssTask {
  id: number
  name: string
  address: string
  parser: number | string
  parser_name?: string
  interval: number | string
  uses: 'D' | 'R'
  uses_text?: string
  include?: string
  exclude?: string
  filter?: string | number
  filter_name?: string
  state: string
  save_path?: string
  download_setting?: string | number
  recognization?: string
  over_edition?: number | string
  sites?: { search_sites: Array<string | number> }
  filter_args?: { restype?: string; pix?: string; team?: string }
  update_time?: string
  counter?: number
  [key: string]: unknown
}

export interface UserRssArticle {
  title: string
  enclosure?: string
  link?: string
  date?: string
  size?: string | number
  finish_flag?: boolean | number
  [key: string]: unknown
}

export interface UserRssHistory {
  title: string
  downloader?: string
  date: string
  [key: string]: unknown
}

interface UserRssListResult {
  code: number
  detail: UserRssTask | UserRssTask[]
}

interface UserRssArticlesResult {
  code: number
  msg?: string
  data?: UserRssArticle[]
  count?: number
  uses?: string
}

interface UserRssHistoryResult {
  code: number
  msg?: string
  data?: UserRssHistory[]
  count?: number
}

export interface UpdateUserRssTaskParams {
  id?: string | number
  name: string
  address: string
  parser: string | number
  interval: string | number
  uses: 'D' | 'R'
  state: string
  include?: string
  exclude?: string
  rule?: string | number
  save_path?: string
  download_setting?: string | number
  recognization?: string
  over_edition?: string | number
  sites?: { search_sites: Array<string | number> }
  restype?: string
  pix?: string
  team?: string
  [key: string]: unknown
}

export function getUserRssTasks(): Promise<UserRssListResult> {
  return doAction<UserRssListResult>('get_userrss_task', {})
}

export function getUserRssTaskDetail(id: string | number): Promise<UserRssListResult> {
  return doAction<UserRssListResult>('get_userrss_task', { id })
}

export function updateUserRssTask(params: UpdateUserRssTaskParams): Promise<SimpleResult> {
  return doAction<SimpleResult>('update_userrss_task', params)
}

export function deleteUserRssTask(id: string | number): Promise<SimpleResult> {
  return doAction<SimpleResult>('delete_userrss_task', { id })
}

export function runUserRss(id: string | number): Promise<SimpleResult> {
  return doAction<SimpleResult>('run_userrss', { id })
}

export function listRssArticles(id: string | number): Promise<UserRssArticlesResult> {
  return doAction<UserRssArticlesResult>('list_rss_articles', { id })
}

export function rssArticlesDownload(
  taskid: string | number,
  articles: Array<{ title: string; enclosure?: string }>
): Promise<SimpleResult> {
  return doAction<SimpleResult>('rss_articles_download', { taskid, articles })
}

export function rssArticlesCheck(
  flag: 'set_finished' | 'set_unfinish',
  articles: Array<{ title: string; enclosure?: string }>
): Promise<SimpleResult> {
  return doAction<SimpleResult>('rss_articles_check', { flag, articles })
}

export function rssArticleTest(
  taskid: string | number,
  title: string
): Promise<{ code: number; data?: Record<string, unknown> }> {
  return doAction('rss_article_test', { taskid, title })
}

export function listRssHistory(id: string | number): Promise<UserRssHistoryResult> {
  return doAction<UserRssHistoryResult>('list_rss_history', { id })
}

// ---- 电影/电视剧订阅 ----

export interface AddRssMediaParams {
  type: RssType
  name: string
  year?: string
  keyword?: string
  season?: string | number
  fuzzy_match?: boolean
  mediaid?: string | number
  over_edition?: boolean
  search_sites?: Array<string | number>
  filter_restype?: string
  filter_pix?: string
  filter_team?: string
  filter_rule?: string | number
  save_path?: string
  download_setting?: string | number
  total_ep?: string | number
  current_ep?: string | number
  rssid?: string | number
  page?: string
  [key: string]: unknown
}

export function addRssMedia(params: AddRssMediaParams): Promise<SimpleResult> {
  return doAction<SimpleResult>('add_rss_media', params)
}

export interface IndexerItem {
  name: string
}

export function getIndexers(): Promise<{ code: number; indexers: IndexerItem[] }> {
  return doAction<{ code: number; indexers: IndexerItem[] }>('get_indexers', { check: true, basic: true })
}

export function getRssDetail(rssid: string | number, type: RssType): Promise<{ code: number; detail?: RssMediaItem }> {
  return doAction<{ code: number; detail?: RssMediaItem }>('rss_detail', { rssid, rsstype: type })
}

export function refreshRss(rssid: string | number, type: RssType): Promise<SimpleResult> {
  return doAction<SimpleResult>('refresh_rss', { rssid, type })
}

// ---- Excel 批量导入订阅 ----

export interface RssImportValues {
  name: string
  year?: string
  keyword?: string
  season?: string
  fuzzy_match?: boolean
  search_sites?: string[]
  over_edition?: boolean
  filter_restype?: string
  filter_pix?: string
  filter_team?: string
  filter_rule?: string
  download_setting?: string
  save_path?: string
  total_ep?: string
  current_ep?: string
}

export interface RssImportRow {
  row: number
  values: RssImportValues
  status: 'pending' | 'processing' | 'success' | 'failed'
  reason?: string
}

export interface RssImportJob {
  id: string
  type: RssType
  total: number
  processed: number
  succeeded: number
  failed: number
  current_row?: number
  state: 'running' | 'completed'
  rows: RssImportRow[]
}

export async function uploadRssImportFile(file: File): Promise<{ code: number; filepath?: string; msg?: string }> {
  const form = new FormData()
  form.append('file', file)
  const response = await instance.post<{ code: number; filepath?: string; msg?: string }>('/rss_import_upload', form)
  return response.data
}

export function startRssImport(filepath: string, type: RssType): Promise<{ code: number; msg?: string; job?: RssImportJob }> {
  return doAction('start_rss_excel_import', { filepath, type })
}

export function getRssImportStatus(jobId: string): Promise<{ code: number; msg?: string; job?: RssImportJob }> {
  return doAction('get_rss_excel_import', { job_id: jobId })
}

export function retryRssImportRows(jobId: string, rows: Array<Pick<RssImportRow, 'row' | 'values'>>): Promise<{ code: number; msg?: string; job?: RssImportJob }> {
  return doAction('retry_rss_excel_import', { job_id: jobId, rows })
}

async function downloadBlob(url: string): Promise<Blob> {
  const response = await instance.get(url, { responseType: 'blob' })
  return response.data
}

export function downloadRssImportTemplate(type: RssType): Promise<Blob> {
  return downloadBlob(`/rss_import_template?type=${encodeURIComponent(type)}`)
}

export function downloadRssImportErrors(jobId: string): Promise<Blob> {
  return downloadBlob(`/rss_import_errors/${encodeURIComponent(jobId)}.xlsx`)
}

function archiveForm(type: RssType, password: string, operation: 'export' | 'import') {
  const form = new FormData()
  form.set('type', type)
  form.set('password', password)
  form.set('operation', operation)
  return form
}

export async function exportRssArchive(type: RssType, password: string): Promise<Blob> {
  const { data } = await instance.post<Blob>('/rss_archive', archiveForm(type, password, 'export'), { responseType: 'blob' })
  if (data.type.includes('application/json')) {
    throw new Error(JSON.parse(await data.text()).msg || '导出订阅失败')
  }
  if (data.type !== 'application/octet-stream') throw new Error('导出失败，请检查登录状态')
  return data
}

export async function importRssArchive(type: RssType, password: string, file: File): Promise<RssImportJob> {
  const form = archiveForm(type, password, 'import')
  form.set('file', file)
  const { data } = await instance.post<{ code: number; msg?: string; job?: RssImportJob }>('/rss_archive', form)
  if (data.code !== 0 || !data.job) throw new Error(data.msg || '导入订阅失败')
  return data.job
}
