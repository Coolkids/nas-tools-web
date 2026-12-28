import { doAction } from './request'

export interface RecommendItem {
  history_id?: number
  resource?: string
  id: string | number
  orgid?: string | number
  tmdbid?: string | number
  title: string
  type?: string
  media_type?: string
  year?: string
  vote?: string | number
  image?: string
  backdrop?: string
  animated?: boolean
  overview?: string
  fav?: string
  rssid?: string | number
  weekday?: string
  date?: string
  site?: string
}

export type DownloadCursor = { date: string | null; id: number } | null

export interface GetRecommendParams {
  cursor?: DownloadCursor
  type: string
  subtype?: string
  page?: number
  week?: string
  tmdbid?: string | number
  personid?: string | number
  keyword?: string
  source?: string
  params?: Record<string, unknown>
}

interface RecommendResponse {
  next_cursor?: DownloadCursor
  code: number
  msg?: string
  message?: string
  Items?: RecommendItem[]
  data?: {
    next_cursor?: DownloadCursor
    Items?: RecommendItem[]
  }
}

export interface GetRecommendResult {
  next_cursor?: DownloadCursor
  code: number
  msg?: string
  Items: RecommendItem[]
}

export async function getRecommend(params: GetRecommendParams): Promise<GetRecommendResult> {
  const response = await doAction<RecommendResponse>('get_recommend', params)
  return {
    code: response.code,
    next_cursor: response.next_cursor ?? response.data?.next_cursor,
    msg: response.msg || response.message,
    Items: response.Items || response.data?.Items || []
  }
}

export interface PersonItem {
  id: string | number
  name: string
  role?: string
  image?: string
  gender?: number
  known_for_department?: string
  original_name?: string
  popularity?: number
  cast_id?: number
  credit_id?: string
  order?: number
  profile?: string
}

export interface MediaDetail {
  seasons?: Array<{ number: number; episodes?: number; rssid?: number | string }>
  tmdbid: string | number
  douban_id?: string
  background?: string
  image?: string
  vote?: string | number
  year?: string
  title: string
  genres?: string
  overview?: string
  runtime?: string
  fact?: Array<Record<string, string>>
  crews?: Array<Record<string, string>>
  actors?: PersonItem[]
  link?: string
  douban_link?: string
  fav?: string
  rssid?: string | number
}

export interface MediaDetailResult {
  code: number
  msg?: string
  data: MediaDetail
}

export interface MediaListResult {
  code: number
  msg?: string
  data: RecommendItem[]
}

export interface PersonListResult {
  code: number
  msg?: string
  data: PersonItem[]
}

export function mediaDetail(type: string, tmdbid: string | number): Promise<MediaDetailResult> {
  return doAction<MediaDetailResult>('media_detail', { type, tmdbid })
}

export function mediaRecommendations(
  type: string,
  tmdbid: string | number,
  page = 1
): Promise<MediaListResult> {
  return doAction<MediaListResult>('media_recommendations', { type, tmdbid, page })
}

export function mediaPerson(type: string, tmdbid: string | number): Promise<PersonListResult> {
  return doAction<PersonListResult>('media_person', { type, tmdbid })
}

export function personMedias(
  personid: string | number,
  type?: string,
  page = 1
): Promise<MediaListResult> {
  return doAction<MediaListResult>('person_medias', { personid, type, page })
}

export interface TvSeason {
  text: string
  num: number
}

export interface TvSeasonListResult {
  code: number
  seasons: TvSeason[]
}

export function getTvSeasonList(params: { tmdbid: string | number; title?: string }): Promise<TvSeasonListResult> {
  return doAction<TvSeasonListResult>('get_tvseason_list', params)
}

export function proxyDoubanImage(url?: string): string {
  if (!url) return ''
  if (url.indexOf('doubanio.com') !== -1) {
    return `/img?url=${url}`
  }
  return url
}
