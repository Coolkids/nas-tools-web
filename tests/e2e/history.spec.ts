import { test, expect, type Page } from '@playwright/test'
const API = '/api/v1/media'
const ORIGIN = { Origin: 'http://127.0.0.1:5178' }
let ids: Record<string, string>
async function login(page: Page, username = 'recognition-v3-test') {
  expect((await (await page.request.post('/login_json', { form: { username, password: 'recognition-fixture-password' } })).json()).success).toBe(true)
}
async function policy(page: Page, mode: 'all' | 'failed' | 'none') {
  const state = await (await page.request.get(API + '/recognition-settings')).json()
  expect((await page.request.put(API + '/recognition-settings', { headers: ORIGIN, data: { expected_version: state.version,
    patch: { recognition: { records: { mode, cleanup: { enabled: false, retention_value: 30, retention_unit: 'day', max_records: 200 } } } } } })).status()).toBe(200)
}
async function detail(page: Page, id: string) {
  await page.goto(`/recognition?request_id=${id}`)
  await expect(page.getByRole('region', { name: '识别记录详情', exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: '识别流程', exact: true })).toBeVisible()
}
test.beforeEach(async ({ page }) => {
  await login(page); await policy(page, 'all')
  const seed = await page.request.post(API + '/_test/history', { headers: ORIGIN, data: {} })
  expect(seed.status()).toBe(200); ids = (await seed.json()).ids
})
test.afterEach(async ({ page }) => {
  await login(page)
  await page.request.post(API + '/_test/history', { headers: ORIGIN, data: { fixture: 'empty' } })
})

test('title, matched rules, all search pages and component scores are readable in each node', async ({ page }, info) => {
  const seeded = await page.request.post(API + '/_test/history', { headers: ORIGIN, data: { fixture: 'evidence' } })
  const identity = (await seeded.json()).ids.evidence
  await detail(page, identity)
  const node = page.getByRole('region', { name: '流程节点详情', exact: true })
  async function select(name: string) {
    await page.getByRole('region', { name: '识别流程', exact: true }).getByRole('button', {name:new RegExp(name)}).click()
  }
  await expect(node).toContainText('输入标题')
  await expect(node).toContainText('[沸班亚马制作组] 碧蓝之海 第三季 - 01')
  await select('名称预处理')
  await expect(node).toContainText('规则 #42 · 屏蔽')
  await expect(node).toContainText('输出标题')
  await expect(node).toContainText('处理前')
  await select('作品缓存检查')
  await expect(node).toContainText('复用已确认的 TMDB ID，跳过作品名称解析与搜索')
  await select('TMDB 搜索')
  await expect(node).toContainText('搜索关键词：碧蓝之海')
  await expect(node).toContainText('搜索关键词：Grand Blue Dreaming')
  await expect(node).toContainText('本页返回 1 个 · 参与候选 1 个')
  await expect(node.getByRole('link', { name: '碧蓝之海 · TMDB 79166', exact: true })).toHaveAttribute('href', 'https://www.themoviedb.org/tv/79166')
  await page.screenshot({ path: info.outputPath('search-evidence.png'), fullPage: true, animations: 'disabled' })
  await select('候选评分')
  await expect(node).toContainText('相似度 0.6667，要求 0.8500')
  await expect(node).toContainText('总分 0.8999')
  await expect(node.getByLabel('评分分项').locator('tbody tr')).toHaveCount(5)
  await expect(node).toContainText('独立引擎共识')
  await node.getByLabel('评分分项').scrollIntoViewIfNeeded()
  await expect(node.getByLabel('评分分项').locator('tbody tr').first()).toBeVisible()
  await page.screenshot({ path: info.outputPath('candidate-score-evidence.png'), fullPage: true, animations: 'disabled' })
  await page.getByRole('tab', { name: '候选评分', exact: true }).click()
  await expect(page.getByRole('region', { name: '识别候选', exact: true }).getByLabel('评分分项').locator('tbody tr')).toHaveCount(5)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

test('summary pagination and filtered JSONL/XLSX exports use actual owned rows', async ({ page }) => {
  await page.goto('/ai_recognition')
  await expect(page).toHaveURL(/\/recognition/)
  await expect(page.getByRole('heading', { name: '媒体识别记录', exact: true })).toBeVisible()
  await expect(page.getByLabel('历史覆盖范围')).toContainText('记录全部')
  const summary = page.getByRole('button', { name: '查看流程', exact: true })
  await expect(summary).toHaveCount(20)
  if (test.info().project.name === 'desktop') {
    await page.getByLabel('记录分页').getByRole('button', { name: '2', exact: true }).click()
    await expect(summary).toHaveCount(14)
  } else {
    await page.getByRole('button', { name: '加载更多记录', exact: true }).click()
    await expect(summary).toHaveCount(34)
  }
  await page.getByLabel('原始名称', { exact: true }).fill('Example S01E02')
  await page.getByRole('button', { name: '查询记录', exact: true }).click()
  await expect(summary).toHaveCount(1)
  const jsonDownload = page.waitForEvent('download')
  await page.getByRole('button', {name:'导出记录'}).click()
  await page.getByText('导出 JSONL',{exact:true}).click()
  const download = await jsonDownload
  const stream = await download.createReadStream(); const chunks: Buffer[] = []
  for await (const chunk of stream!) chunks.push(chunk as Buffer)
  const rows = Buffer.concat(chunks).toString().trim().split('\n').map(line => JSON.parse(line))
  expect(rows.map(row => row.request_id)).toEqual([ids.main])
  const xlsx = page.waitForEvent('download')
  await page.getByRole('button', {name:'导出记录'}).click()
  await page.getByText('导出 Excel',{exact:true}).click()
  expect((await xlsx).suggestedFilename()).toMatch(/\.xlsx$/)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

test('flow, nullable node budget, candidate pages and replay show recorded evidence', async ({ page }, info) => {
  await detail(page, ids.main)
  await page.getByRole('button', {name:/Anitopy/}).first().click()
  const node = page.getByRole('region', { name: '流程节点详情', exact: true })
  await expect(node).toContainText('50 毫秒'); await expect(node).toContainText('不限时')
  await page.screenshot({ path: info.outputPath('recognition-flow.png'), animations: 'disabled' })
  await page.getByRole('tab', { name: '候选评分', exact: true }).click()
  await expect(page.getByRole('region', { name: '识别候选', exact: true })).toContainText('共 75 条已记录候选')
  await expect(page.getByText('硬拒绝：year_mismatch', { exact: true })).toBeVisible()
  await page.getByLabel('候选分页').getByRole('button', { name: '2', exact: true }).click()
  await expect(page.getByRole('heading', { name: '#51 Candidate 51', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: '#1 Candidate 1', exact: true })).toHaveCount(0)
  await page.getByRole('tab', { name: '事件时间线', exact: true }).click()
  await page.getByLabel('定位关键事件', { exact: true }).click()
  await page.getByRole('option', { name: '#1 识别请求 · 运行中', exact: true }).click()
  await expect(page.getByRole('region', { name: '识别事件时间线', exact: true })).toContainText('当前 1 / 8 个事件')
  await page.getByRole('tab', { name: '流程与节点', exact: true }).click()
  await expect(node).toContainText('选择一个节点')
  await page.getByRole('tab', { name: '事件时间线', exact: true }).click()
  await page.getByRole('button', { name: '播放回放', exact: true }).click()
  await expect(page.getByRole('region', { name: '识别事件时间线', exact: true })).toContainText('当前 8 / 8 个事件')
})

test('saved usage appears in filtered totals, list and per-call parser log without charging cache hits', async ({ page }, info) => {
  await page.goto('/recognition')
  await page.getByLabel('原始名称', { exact: true }).fill('Example S01E02')
  await page.getByRole('button', { name: '查询记录', exact: true }).click()
  const totals = page.getByLabel('API Token 用量统计', { exact: true })
  await expect(totals).toContainText('输入 363')
  await expect(totals).toContainText('输出 33')
  await expect(totals).toContainText('396')
  await page.getByRole('button',{name:'统计说明'}).click()
  await expect(page.getByText(/包含仅解析与连接测试/)).toBeVisible()
  const listing = await (await page.request.get(API + '/recognitions?title=Example%20S01E02')).json()
  expect(listing.items[0].llm_usage.api_calls).toBe(1)
  await detail(page, ids.main)
  await page.getByRole('button', {name:/OpenAI/}).first().click()
  const node = page.getByRole('region', { name: '流程节点详情', exact: true })
  await expect(node).toContainText('提取方案：full')
  await expect(node).toContainText('FixtureGroup')
  await expect(node).toContainText('输入 363')
  await expect(node).toContainText('输出 33')
  await expect(node).toContainText('396')
  await node.getByText('单次 API 调用用量', { exact: true }).click()
  await expect(node).toContainText('第 1 次 · HTTP 200 · stop')
  await page.screenshot({ path: info.outputPath('llm-usage-and-full-metadata.png'), animations: 'disabled' })
  const exported = await page.request.get('/recognition_export.jsonl?title=Example%20S01E02')
  expect(JSON.parse((await exported.text()).trim()).overall_result.llm_usage.prompt_tokens).toBe(363)
  const cached = await (await page.request.get(API + '/recognitions?title=Cached%20result')).json()
  expect(cached.items[0].llm_usage.api_calls).toBe(0)
  expect(cached.items[0].llm_usage.total_tokens).toBe(0)
})

test('source jumps require retained access and invalid identities have no final link', async ({ page }) => {
  await detail(page, ids.cached)
  await expect(page.getByRole('button', { name: '查看来源识别流程', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '查看来源识别流程', exact: true }).click()
  await expect(page).toHaveURL(new RegExp(ids.source))
  await expect(page.getByRole('region', { name: '识别记录详情', exact: true })).toContainText('Retained source')
  await detail(page, ids.missing_source)
  await expect(page.getByRole('button', { name: '查看来源识别流程', exact: true })).toHaveCount(0)
  await expect(page.getByRole('region', { name: '识别记录详情', exact: true })).toContainText('来源流程未保留')
  await detail(page, ids.invalid)
  await expect(page.getByRole('link', { name: '查看最终 TMDB', exact: true })).toHaveCount(0)
})

test('real nonempty cleanup respects expired scope, confirmation cancel and protected rows', async ({ page }) => {
  await policy(page, 'none'); await page.goto('/recognition')
  await expect(page.getByLabel('历史覆盖范围')).toContainText('不记录')
  await page.getByRole('button', { name: '立即清理过期记录', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('预计可清理 1 条')
  await page.getByRole('button', { name: '确认清理过期记录', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: '已删除 1 条记录' })).toBeVisible()
  expect((await page.request.get(API + '/recognitions/' + ids.expired)).status()).toBe(404)
  await page.getByRole('button', { name: '清理所有记录', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click()
  await expect(page.getByRole('dialog')).not.toBeVisible()
  expect((await page.request.get(API + '/recognitions')).status()).toBe(200)
  await page.getByRole('button', { name: '清理所有记录', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: '清理所有记录', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: '已删除 31 条记录' })).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: '已删除 31 条记录' })).toContainText('运行或活跃保护 1 条，导出保护 1 条')
  expect((await (await page.request.get(API + '/recognitions')).json()).total).toBe(2)
})

test('ordinary user sees only owned records and receives an actionable forbidden detail', async ({ page }) => {
  await login(page, 'recognition-v3-user'); await page.goto('/recognition')
  await expect(page.getByRole('button', { name: '查看流程', exact: true })).toHaveCount(1)
  await expect(page.getByRole('button', { name: '清理所有记录', exact: true })).toHaveCount(0)
  await page.goto(`/recognition?request_id=${ids.main}`)
  await expect(page.getByRole('region', { name: '识别记录详情', exact: true }).getByRole('alert')).toContainText('不存在或无权访问')
})

test('real live stream reconnects and none-mode reset is visible without persistent history', async ({ page }) => {
  await policy(page, 'none')
  const accepted = await page.request.post(API + '/recognitions', { headers: ORIGIN, data: { title: 'Window Example', idempotency_key: crypto.randomUUID() } })
  expect(accepted.status()).toBe(202); const id = (await accepted.json()).request_id
  let connections = 0
  await page.route(`**/recognitions/${id}/stream?*`, async route => {
    connections++
    if (connections === 1) await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ code: 'OWNER_UNAVAILABLE', message: 'fixture reconnect' }) })
    else await route.continue()
  })
  await page.goto(`/recognition?request_id=${id}`)
  const panel = page.getByRole('region', { name: '识别记录详情', exact: true })
  await expect(panel).toContainText('当前事件窗口不完整')
  await expect.poll(() => connections).toBeGreaterThanOrEqual(2)
  await expect(panel).toContainText('实时连接')
  expect((await (await page.request.get(API + '/recognitions')).json()).items.some((row: { request_id: string }) => row.request_id === id)).toBe(false)
  await page.request.post(API + '/_test/release/' + id, { headers: ORIGIN, data: {} })
  await expect(panel).toContainText('已解析')
  await expect(panel).toContainText('已结束')
  await expect.poll(async () => (await page.request.post(API + '/_test/collect', { headers: ORIGIN, data: {} })).status()).toBe(200)
  await page.getByRole('button', { name: '关闭识别详情', exact: true }).click()
  await page.goto(`/recognition?request_id=${id}`)
  await expect(panel.getByRole('alert')).toContainText('没有保留')
})

test('closing live detail leaves task running; explicit cancel finishes it', async ({ page }) => {
  const accepted = await page.request.post(API + '/recognitions', { headers: ORIGIN, data: { title: 'Live Example', idempotency_key: crypto.randomUUID() } })
  const id = (await accepted.json()).request_id
  await detail(page, id)
  await page.getByRole('button', { name: '关闭识别详情', exact: true }).click()
  expect((await (await page.request.get(API + '/recognitions/' + id)).json()).status).toBe('RUNNING')
  await detail(page, id)
  await page.getByRole('button', { name: '取消识别任务', exact: true }).click()
  await page.getByRole('dialog').filter({ hasText: '取消此识别任务' }).getByRole('button', { name: '确定', exact: true }).click()
  await expect(page.getByRole('region', { name: '识别记录详情', exact: true })).toContainText('已取消')
})

test('failed mode changes temporary live evidence to retained failure history', async ({ page }) => {
  await policy(page, 'failed')
  const accepted = await page.request.post(API + '/recognitions', { headers: ORIGIN, data: { title: 'Live Failure Example', idempotency_key: crypto.randomUUID() } })
  const id = (await accepted.json()).request_id
  await detail(page, id)
  const panel = page.getByRole('region', { name: '识别记录详情', exact: true })
  await expect(panel).toContainText('仅临时缓冲')
  await page.request.post(API + '/_test/release/' + id, { headers: ORIGIN, data: {} })
  await expect(panel).toContainText('识别失败'); await expect(panel).toContainText('已持久保存')
  await page.reload()
  await expect(panel).toContainText('fixture_failure')
})

test('manual candidate confirmation carries the original scope and handles a conflict', async ({ page }) => {
  await detail(page, ids.main)
  await page.getByRole('tab', { name: '候选评分', exact: true }).click()
  let sent: Record<string, unknown> | undefined
  await page.route(`**/recognitions/${ids.main}/confirm`, async route => {
    sent = route.request().postDataJSON()
    await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ code: 'VALIDATION_CONFLICT', message: 'fixture version changed' }) })
  })
  await page.getByRole('button', { name: '人工选择此候选', exact: true }).first().click()
  await page.getByRole('dialog').filter({ hasText: '确认选择此作品' }).getByRole('button', { name: '确定', exact: true }).click()
  await expect(page.getByRole('alert').filter({ hasText: '确认范围或版本已变化' })).toBeVisible()
  expect(sent?.scope).toEqual({ canonical_name: 'example s01e02', media_type: 'tv', year: null })
  expect(sent?.expected_override_version).toBe(0)
  expect(sent?.tmdb_id).toBe(701)
})

test('new task opens from the original page and a cleaned retained trace gives explicit 410 feedback', async ({ page }) => {
  await page.goto('/recognition')
  await page.getByRole('button', { name: '发起识别', exact: true }).click()
  await page.getByLabel('待识别名称', { exact: true }).fill('Retained short Example')
  const accepted = page.waitForResponse(response => response.url().endsWith(API + '/recognitions') && response.request().method() === 'POST')
  await page.getByRole('button', { name: '开始识别', exact: true }).click()
  const id = (await (await accepted).json()).request_id
  const panel = page.getByRole('region', { name: '识别记录详情', exact: true })
  await expect(panel).toContainText('已解析')
  await page.getByRole('button', { name: '关闭识别详情', exact: true }).click()
  const preview = await (await page.request.post(API + '/recognition-records/cleanup/preview', { headers: ORIGIN, data: { scope: 'all_completed' } })).json()
  const job = await (await page.request.post(API + '/recognition-records/cleanup', { headers: ORIGIN, data: { scope: 'all_completed', confirmation_token: preview.confirmation_token, idempotency_key: crypto.randomUUID() } })).json()
  await expect.poll(async () => (await (await page.request.get(API + '/recognition-records/cleanup/jobs/' + job.job_id)).json()).state).toBe('SUCCEEDED')
  expect((await page.request.get(API + '/recognitions/' + id)).status()).toBe(410)
  await page.goto(`/recognition?request_id=${id}`)
  await expect(panel.getByRole('alert')).toContainText('识别历史已清理')
})

test('service page offers the shared two-scope preview without changing the schedule', async ({ page }) => {
  await page.goto('/service')
  await page.getByRole('button', { name: /手动操作/ }).click()
  const cleanup = page.getByRole('region', { name: '手动清理识别记录', exact: true })
  await expect(cleanup).toBeVisible()
  const before = await (await page.request.get(API + '/recognition-settings')).json()
  await cleanup.getByRole('button', { name: '清理全部', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('不受保留期限或筛选限制')
  await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click()
  expect((await (await page.request.get(API + '/recognition-settings')).json()).version).toBe(before.version)
})
