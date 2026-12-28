import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { createHistory } from './mock-history.mjs'

const defaults = JSON.parse(readFileSync(new URL('../config/recognition-settings.json', import.meta.url)))
const sessions = new Map()

function patch(target, changes) {
  for (const [key, value] of Object.entries(changes)) {
    if (!Object.hasOwn(target, key)) continue
    if (value && typeof value === 'object' && !Array.isArray(value)) patch(target[key], value)
    else target[key] = value
  }
}

// 每个浏览器上下文独立保存草稿和历史，切换账号时保留当前测试场景。
async function handle(req, res) {
  const url = new URL(req.url, 'http://127.0.0.1')
  const path = url.pathname.replace(/^\/api\/v1\/media/, '')
  const send = (data, status = 200) => {
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(data))
  }
  const ok = (data = {}, status) => send({ code: 0, ...data }, status)
  const error = (status, code, message = code) => send({ code, message }, status)
  if (path === '/index') return ok()
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const raw = Buffer.concat(chunks).toString()
  const form = new URLSearchParams(raw)
  const sid = req.headers.cookie?.match(/(?:^|; )fixture=([\w-]+)/)?.[1]
  let state = sessions.get(sid)
  if (path === '/login_json') {
    if (!state) {
      const id = randomUUID()
      state = { settings: structuredClone(defaults), history: createHistory() }
      sessions.set(id, state)
      res.setHeader('set-cookie', 'fixture=' + id + '; Path=/; HttpOnly; SameSite=Strict')
    }
    state.admin = form.get('username') === 'recognition-v3-test'
    return ok({ success: true })
  }
  if (!state) return error(401, 'LOGIN_REQUIRED')
  const { settings, admin } = state
  if (path === '/do') {
    switch (form.get('cmd')) {
      case 'get_config': return ok({ config: { app: { logtype: 'console' }, media: {}, pt: {} } })
      case 'get_scheduler_jobs': return ok({ jobs: [] })
      case 'get_users': return ok({ users: [] })
      default: return ok({ result: [], data: [], genres: [] })
    }
  }
  const body = raw ? JSON.parse(raw) : {}
  if (path.startsWith('/recognition-settings')) {
    if (!admin) return error(403, 'ADMINISTRATOR_REQUIRED')
    if (req.method === 'GET') return send(settings)
    if (req.headers.origin !== 'http://127.0.0.1:19091') return error(403, 'ORIGIN_NOT_ALLOWED')
    if (body.expected_version !== settings.version) return error(409, 'VERSION_CONFLICT')
    if (path.endsWith('/test')) {
      const { service_type, extraction_mode } = body.options
      const completion_tokens = extraction_mode === 'full' ? 60 : 30
      return ok({ status: 'success', capabilities: { service_type, extraction_mode },
        usage: { prompt_tokens: 100, completion_tokens, total_tokens: 100 + completion_tokens, usage_complete: true, api_calls: 1 } })
    }
    if (path.endsWith('/credential')) settings.recognition.providers.openai.api_key_set = Boolean(body.api_key)
    else patch(settings, body.patch)
    settings.version = randomUUID()
    return send(settings)
  }
  state.history({ path, req, res, ok, error, body, admin, query: url.searchParams, mode: settings.recognition.records.mode })
}

createServer((req, res) => handle(req, res).catch(err => {
  console.error(err)
  res.statusCode = 500
  res.end()
})).listen(19091, '127.0.0.1')
