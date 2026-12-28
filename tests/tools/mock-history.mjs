import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'

const usage = { prompt_tokens: 363, completion_tokens: 33, total_tokens: 396, api_calls: 1, unknown_calls: 0, usage_complete: true }
const none = { ...usage, prompt_tokens: 0, completion_tokens: 0, total_tokens: 0, api_calls: 0 }
const scope = { canonical_name: 'example s01e02', media_type: 'tv', year: null }
const conflict = { code: 'primary_title_mismatch', provider_id: 'anitopy', title: '碧蓝之海 第三季', matched_title: '碧蓝之海', similarity: 2/3, threshold: .85 }
const candidate = { title: '碧蓝之海', rank: 1, media_type: 'tv', tmdb_id: 79166, score: .8999,
  scores: { title: 1, title_contribution: .55, type_episode: 1, type_episode_contribution: .2 },
  available_weights: { title: .55, type_episode: .2 }, title_checks: [conflict] }

function evidence(title) {
  return [
    ['preprocess', 'word_rule_matched', { rule_id: 42, operation: 'ignore', input_title: title, output_title: '碧蓝之海' }],
    ['preprocess', 'preprocess_completed', { input: { title }, output: { title: '碧蓝之海' }, matched_rule_count: 1 }],
    ['identity', 'identity_scope', { scope: { canonical_name: '碧蓝之海', media_type: 'tv' } }],
    ...['碧蓝之海','Grand Blue Dreaming'].map((query, i) => ['tmdb_search', 'search_page', {
      query_id: 'q' + i, request_params: { query }, page: 1, total_pages: 1, total_results: 1,
      returned_count: 1, consumed_count: 1, results: [{ title: query, id: 79166, media_type: 'tv' }]
    }]),
    ['rank', 'rank_completed', { conflicts: [conflict], candidates: [candidate], thresholds: { min_name_similarity: .85 } }]
  ]
}

function eventsFor(row) {
  const nodes = [['request', 'request_started', { input: row.input }, 'running']]
  if (row.kind === 'evidence') nodes.push(...evidence(row.title))
  if (row.kind === 'main') nodes.push(
    ['preprocess', 'preprocess_completed', {}],
    ['identity', 'identity_scope', { scope, override_version: 0 }],
    ['anitopy', 'parser_completed', { budget_ms: null, duration_ms: 50 }],
    ['openai', 'parser_completed', { release_metadata: { release_group: 'FixtureGroup' },
      llm: { model: 'fixture', extraction_mode: 'full', usage, attempts: [{ attempt_index: 1, http_status: 200, finish_reason: 'stop', usage }] } }],
    ['tmdb_search', 'search_page', {}],
    ['rank', 'rank_completed', {}])
  if (row.status !== 'RUNNING') nodes.push(['request', 'request_finished', row.outcome, row.status])
  return nodes.map(([node_id, event_type, payload, status = 'success'], i) => ({
    request_id: row.request_id, schema_version: 3, seq: i + (row.window ? 2 : 1), offset_ns: 1e6*i,
    node_id, event_type, status, payload, durability: row.durability, emitted_at_utc: row.started_at
  }))
}

function frame(event, data) {
  return 'event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n'
}

export function createHistory() {
  const records = new Map(), streams = new Map(), removed = new Map(), jobs = new Map(), previews = new Map()
  function add(kind, title, retention = 'all', status = 'MATCHED') {
    const request_id = randomUUID()
    const started_at = new Date().toISOString()
    const row = { kind, request_id, title, started_at, finished_at: status === 'RUNNING' ? null : started_at,
      status, retention, record_mode: retention, source: 'manual', input: { title, scope }, outcome: { result: {} },
      nodes: {}, version: 1, llm_usage: kind === 'main' ? usage : none,
      durability: retention === 'all' ? 'persistent' : retention === 'none' ? 'memory' : 'temporary' }
    records.set(request_id, row)
    return row
  }
  function seed(fixture) {
    for (const stream of streams.values()) stream.end()
    streams.clear()
    records.clear()
    removed.clear()
    if (fixture === 'empty') return {}
    if (fixture === 'evidence') return { evidence: add('evidence', '[沸班亚马制作组] 碧蓝之海 第三季 - 01').request_id }
    add('main', 'Example S01E02', 'all', 'REVIEW_REQUIRED')
    const source = add('source', 'Retained source')
    const cached = add('cached', 'Cached result')
    cached.outcome.result.source_trace_id = source.request_id
    add('missing_source', 'Missing source').outcome.result.source_trace_id = randomUUID()
    add('invalid', 'Invalid identity').outcome.result = { media_type: 'tv', tmdb_id: -1 }
    add('expired', 'Expired').finished_at = '2000-01-01T00:00:00Z'
    add('active', 'Active', 'all', 'RUNNING')
    add('export', 'Export in progress')
    add('owned', 'User record')
    for (let i=1; i<=25; i++) add('sample'+i, 'Sample '+i)
    return Object.fromEntries([...records].map(([id, row]) => [row.kind, id]))
  }
  function finish(row, status) {
    row.status = status
    row.finished_at = new Date().toISOString()
    if (status === 'FAILED') {
      row.outcome.failure_code = 'fixture_failure'
      if (row.retention === 'failed') row.durability = 'persistent'
    }
    streams.get(row.request_id)?.end(frame('recognition_event', eventsFor(row).at(-1)))
  }

  return ({path, req, res, ok, error, body, admin, query, mode}) => {
    const all = [...records.values()]
    const page = Math.max(1, Number(query.get('page')) || 1)
    const list = (rows, size) => ok({ total: rows.length, page, page_size: size, items: rows.slice((page-1)*size, page*size) })
    const allowed = row => admin || row.kind === 'owned'
    const saved = all.filter(row => allowed(row) && row.durability === 'persistent')
    const filtered = saved.filter(row => row.title.includes(query.get('title') || ''))
    if (path === '/_test/history') return ok({ ids: seed(body.fixture) })
    if (path === '/_test/collect') {
      for (const row of all.filter(r => r.durability === 'memory' && r.finished_at)) {
        records.delete(row.request_id)
        removed.set(row.request_id, 'HISTORY_NOT_RETAINED')
      }
      return ok()
    }
    if (path.startsWith('/_test/release/')) {
      const row = records.get(path.split('/').at(-1))
      finish(row, row.title.includes('Failure') ? 'FAILED' : 'PARSED')
      return ok()
    }
    if (path.startsWith('/recognition-records/cleanup')) {
      if (!admin) return error(403, 'ADMINISTRATOR_REQUIRED')
      if (path.endsWith('/preview')) {
        const confirmation_token = randomUUID()
        const eligible = saved.filter(r => r.finished_at && r.kind !== 'export' && (body.scope === 'all_completed' || r.kind === 'expired'))
        const counts = { protected_active: saved.filter(r => !r.finished_at).length, protected_export: saved.filter(r => r.kind === 'export').length }
        previews.set(confirmation_token, { eligible, counts, scope: body.scope })
        return ok({ ...counts, protected: counts.protected_active + counts.protected_export, eligible: eligible.length,
          scope: body.scope, confirmation_token, finished_before: new Date().toISOString(), expires_at: 9999999999 })
      }
      if (req.method === 'GET') return ok(jobs.get(path.split('/').at(-1)))
      const preview = previews.get(body.confirmation_token)
      if (!preview || preview.scope !== body.scope) return error(409, 'INVALID_PREVIEW')
      previews.delete(body.confirmation_token)
      for (const row of preview.eligible) {
        records.delete(row.request_id)
        if (row.kind === 'task') removed.set(row.request_id, 'HISTORY_EXPIRED')
      }
      const job_id = randomUUID()
      jobs.set(job_id, { task_id: job_id, state: 'SUCCEEDED', kind: 'cleanup',
        control: { ...preview.counts, deleted: preview.eligible.length, remaining: records.size } })
      return ok({ job_id, state: 'QUEUED' }, 202)
    }
    if (path === '/recognitions/stats') return ok({ can_manage: admin, record_mode: mode, counts: {},
      saved_count: filtered.length, coverage: 'saved_records', llm_usage: filtered.some(r => r.kind === 'main') ? usage : none })
    if (path.startsWith('/recognition_export.')) {
      const ext = path.split('.').at(-1)
      res.setHeader('Content-Disposition', 'attachment; filename=history.' + ext)
      // 工作簿使用固定下载样本，筛选和归属由 JSONL 分支验证。
      if (ext === 'xlsx') {
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        return res.end(readFileSync(new URL('../config/history.xlsx', import.meta.url)))
      }
      res.setHeader('Content-Type', 'application/x-ndjson')
      return res.end(filtered.map(r => JSON.stringify({ request_id: r.request_id, overall_result: { llm_usage: r.llm_usage } })).join('\n'))
    }
    if (path === '/recognitions') {
      if (req.method === 'GET') return list(filtered, Number(query.get('page_size')) || 20)
      const row = add('task', body.title, mode, body.title.startsWith('Retained short') ? 'PARSED' : 'RUNNING')
      row.window = body.title.startsWith('Window')
      return ok({ request_id: row.request_id, job_id: randomUUID(), status: row.status }, 202)
    }
    if (path.startsWith('/recognition-cache/')) return ok({ layers: {}, items: [], total: 0 })
    if (!path.startsWith('/recognitions/')) return error(404, 'UNKNOWN_ROUTE')
    const [, , id, action] = path.split('/')
    const row = records.get(id)
    if (removed.has(id)) return error(410, removed.get(id), removed.get(id)==='HISTORY_EXPIRED' ? '识别历史已清理' : '没有保留历史')
    if (!row || !allowed(row)) return error(404, 'NOT_FOUND', '不存在或无权访问')
    const events = eventsFor(row)
    const last_seq = events.at(-1).seq
    if (!action) return ok({ ...row, last_seq })
    if (action === 'candidates') return list(row.kind === 'evidence' ? [candidate] : Array.from({length:75}, (_,i) => ({
      rank:i+1, title:'Candidate '+(i+1), media_type:'tv', tmdb_id:701+i, hard_reject:i===1?['year_mismatch']:[]
    })), 50)
    if (action === 'cancel') {
      finish(row, 'CANCELLED')
      return ok({ request_id:id, status:row.status })
    }
    if (action === 'events') {
      const after = Number(query.get('after_seq'))
      return ok({ events:events.filter(e=>e.seq>after), last_seq, next_seq:last_seq, first_available_seq:events[0].seq,
        reset_required:after<events[0].seq-1, has_more:false, terminal:!!row.finished_at, nodes:row.nodes,
        durability:row.durability, status:row.status, retention:row.retention })
    }
    if (action === 'stream') {
      res.writeHead(200, { 'Content-Type':'text/event-stream', 'Cache-Control':'no-cache' })
      res.write(frame('snapshot', { ...row, last_seq }))
      if (row.finished_at) return res.end(frame('recognition_event',events.at(-1)))
      streams.set(id,res)
      res.on('close',()=>{ if (streams.get(id)===res) streams.delete(id) })
      return
    }
    return error(404, 'UNKNOWN_ROUTE')
  }
}
