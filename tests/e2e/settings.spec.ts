import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { getSetting, setSetting, settingsFields } from '../../src/components/recognition/settingsFields'
const API = '/api/v1/media/recognition-settings'
const ORIGIN = { Origin: 'http://127.0.0.1:5178' }
const password = 'recognition-fixture-password'
const source = JSON.parse(readFileSync(new URL('../config/recognition-settings.json', import.meta.url), 'utf8'))
// 连接测试会提交模拟密钥，关闭网络跟踪以免将其写入报告。
test.use({ trace: 'off' })

async function login(page: Page, username = 'recognition-v3-test') {
  const response = await page.request.post('/login_json', { form: { username, password } })
  expect((await response.json()).success).toBe(true)
}
async function reset(page: Page) {
  await login(page)
  const state = await (await page.request.get(API)).json()
  if (state.recognition.providers.openai.api_key_set) await page.request.put(API + '/openai/credential', {
    headers: ORIGIN, data: { api_key: null, clear_api_key: true, expected_version: state.version } })
  const current = await (await page.request.get(API)).json()
  const patch = {}
  for (const field of settingsFields) setSetting(patch, field.path, getSetting(source, field.path))
  expect((await page.request.put(API, { headers: ORIGIN, data: { patch, expected_version: current.version } })).status()).toBe(200)
}
async function open(page: Page, group = '解析引擎') {
  await page.goto('/basic?tab=ai')
  await expect(page.getByRole('region', { name: '媒体识别设置' })).toBeVisible()
  if (group !== '解析引擎') await page.getByRole('tab', { name: group, exact: true }).click()
}
async function navigateGroup(page: Page, name: string) {
  if (test.info().project.name === 'mobile') await page.getByRole('button', { name: '基础设置', exact: true }).click()
  await page.getByRole('navigation', { name: '基础设置分组' }).getByRole('button', { name: new RegExp(name) }).click()
}

async function editTtl(page: Page, label: string) {
  await page.getByLabel('搜索缓存名称').fill(label)
  await page.getByRole('button', { name: '有效期设置' }).click()
  const dialog = page.getByRole('dialog').filter({ has: page.locator('[data-duration-label]') })
  await expect(dialog.getByLabel('有效时长单位')).toBeEnabled()
  return dialog
}

async function saveTtl(page: Page) {
  const dialog = page.getByRole('dialog').filter({ has: page.locator('[data-duration-label]') })
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog).toBeHidden()
}

async function save(page: Page) {
  await page.getByRole('button', { name: '保存设置', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: '设置已保存' })).toBeVisible()
}
test.beforeEach(async ({ page }) => { await reset(page) })

test('current engines and related desktop controls use compact grouped rows', async ({ page }, info) => {
  await open(page)
  await expect(page.getByLabel('识别实现', { exact: true })).toHaveCount(0)
  await expect(page.getByText('兼容算法', { exact: false })).toHaveCount(0)
  const settings = await (await page.request.get(API)).json()
  expect(settings.recognition.execution.implementation).toBeUndefined()
  expect(settings.recognition.execution.mode).toBe('complete_parallel')
  if (info.project.name === 'desktop') {
    const address = await page.locator('[data-field="recognition.providers.openai.base_url"]').boundingBox()
    const model = await page.locator('[data-field="recognition.providers.openai.model"]').boundingBox()
    expect(Math.round(address!.y)).toBe(Math.round(model!.y))
    expect((await page.locator('.baseline-engine .q-badge').boundingBox())!.width).toBeLessThan(150)
  }
  await page.screenshot({ path: info.outputPath('grouped-engines.png'), fullPage: true })
  await page.getByRole('tab', { name: '并行与超时', exact: true }).click()
  if (info.project.name === 'desktop') {
    const fields = await page.getByRole('region', { name: '并发限制', exact: true }).locator('[data-field]').evaluateAll(items =>
      items.map(item => ({ y: item.getBoundingClientRect().top, width: item.getBoundingClientRect().width })))
    expect(fields.length).toBe(5)
    expect(new Set(fields.slice(0, 3).map(field => Math.round(field.y))).size).toBe(1)
    expect(Math.max(...fields.map(field => field.width))).toBeLessThan(400)
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.screenshot({ path: info.outputPath('grouped-budgets.png'), fullPage: true })
  await page.getByRole('tab', { name: '记录与清理', exact: true }).click()
  await expect(page.getByRole('region', { name: '定时清理', exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.screenshot({ path: info.outputPath('grouped-cleanup.png'), fullPage: true })
  await navigateGroup(page, '实验室')
  await expect(page.getByRole('switch')).toHaveCount(2)
  await page.getByRole('switch', { name: '使用豆瓣名称联想' }).click()
  await expect(page.getByText('使用AI推理解析', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '保存实验室设置', exact: true }).click()
  await expect(page.getByText('保存成功', { exact: true })).toBeVisible()
})

test('real route preserves drafts, nullable budgets and shared exact durations', async ({ page }, info) => {
  await open(page, '并行与超时')
  const total = page.locator('[data-field="recognition.timeouts.total_ms"]')
  await total.getByRole('checkbox', { name: '不限时', exact: true }).check()
  await page.getByLabel('同时识别任务数', { exact: true }).fill('7')
  await page.getByRole('tab', { name: '缓存策略', exact: true }).click()
  await page.getByRole('tab', { name: '并行与超时', exact: true }).click()
  await expect(total.getByRole('checkbox', { name: '不限时', exact: true })).toBeChecked()
  await save(page)
  await page.goto('/basic?tab=cache')
  const ttl = await editTtl(page, '作品身份')
  await ttl.getByLabel('有效时长单位').click()
  await page.getByRole('option', { name: '小时', exact: true }).click()
  await expect(ttl.getByLabel('有效时长', { exact: true })).toHaveValue('168')
  await ttl.getByLabel('有效时长', { exact: true }).fill('1.5')
  await saveTtl(page)
  await page.reload()
  await expect(await editTtl(page, '作品身份')).toContainText('实际时长：90 分钟')
  const saved = await (await page.request.get(API)).json()
  expect(saved.recognition.timeouts.total_ms).toBeNull()
  expect(saved.recognition.execution.max_running_tasks).toBe(7)
  expect(saved.cache.ttl_seconds.recognition_identity).toBe(5400)
  await page.screenshot({ path: info.outputPath('cache-settings.png'), fullPage: true })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

test('409 retains local draft and merges another page TTL before resaving', async ({ page }) => {
  await open(page, '记录与清理')
  await page.getByLabel('媒体识别记录类型', { exact: true }).click()
  await page.getByRole('option', { name: '不记录', exact: true }).click()
  const old = await (await page.request.get(API)).json()
  expect((await page.request.put(API, { headers: ORIGIN, data: { expected_version: old.version, patch: { cache: { ttl_seconds: { recognition_search: 90 } } } } })).status()).toBe(200)
  await page.getByRole('button', { name: '保存设置', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('当前草稿已保留')
  await page.getByRole('button', { name: '重新读取并合并', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('保留本页修改')
  await save(page)
  const saved = await (await page.request.get(API)).json()
  expect(saved.recognition.records.mode).toBe('none')
  expect(saved.cache.ttl_seconds.recognition_search).toBe(90)
})

test('invalid fraction is blocked, reset restores finite and forever selections', async ({ page }) => {
  await page.goto('/basic?tab=cache')
  const ttl = await editTtl(page, '原始搜索')
  await ttl.getByLabel('有效时长单位', { exact: true }).click()
  await page.getByRole('option', { name: '秒', exact: true }).click()
  await ttl.getByLabel('有效时长', { exact: true }).fill('1.5')
  await expect(ttl.getByRole('button', { name: '保存', exact: true })).toBeDisabled()
  await expect(ttl).toContainText('整数秒')
  await ttl.getByRole('button', { name: '取消' }).click()
  await expect(ttl).toBeHidden()
  await editTtl(page, '原始搜索')
  await expect(ttl).not.toContainText('整数秒')
  await expect(ttl.getByLabel('有效时长', { exact: true })).toHaveValue('1')
  await ttl.getByLabel('有效时长单位', { exact: true }).click()
  await page.getByRole('option', { name: '秒', exact: true }).click()
  const version = (await (await page.request.get(API)).json()).version
  await ttl.getByLabel('有效时长', { exact: true }).fill('90')
  await ttl.getByLabel('有效时长单位', { exact: true }).click()
  await page.getByRole('option', { name: '不过期', exact: true }).click()
  await expect(ttl.getByLabel('有效时长', { exact: true })).toHaveCount(0)
  await ttl.getByLabel('有效时长单位', { exact: true }).click()
  await page.getByRole('option', { name: '秒', exact: true }).click()
  await expect(ttl.getByLabel('有效时长', { exact: true })).toHaveValue('90')
  await saveTtl(page)
  expect((await (await page.request.get(API)).json()).version).not.toBe(version)
})

test('cache tab and service editor use the same canonical policy', async ({ page }) => {
  await page.goto('/basic?tab=cache')
  const ttl = await editTtl(page, '作品详情')
  await ttl.getByLabel('有效时长', { exact: true }).fill('9')
  await saveTtl(page)
  await page.goto('/service')
  const row = page.locator('tr, .service-item').filter({ hasText: '清理过期媒体识别记录' }).first()
  await row.getByRole('button', { name: '清理设置' }).click()
  await expect(page.getByRole('heading', { name: '定时清理识别记录', exact: true })).toBeVisible()
  await page.getByLabel('最多保留记录数', { exact: true }).fill('321')
  const saved = page.waitForResponse(response => response.url().endsWith(API) && response.request().method() === 'PUT')
  await page.getByRole('button', { name: '保存设置', exact: true }).click()
  expect((await saved).status()).toBe(200)
  await expect(page.getByRole('dialog')).not.toBeVisible()
  await page.goto('/basic?tab=ai')
  await page.getByRole('tab', { name: '记录与清理', exact: true }).click()
  await expect(page.getByLabel('最多保留记录数', { exact: true })).toHaveValue('321')
  const current = await (await page.request.get(API)).json()
  expect(current.cache.ttl_seconds.recognition_detail).toBe(9 * 86400)
  await navigateGroup(page, '系统')
  await expect(page.getByLabel('日志输出类型', { exact: true })).toBeVisible()
})

test('none mode can preview all-history cleanup and cancellation sends no submit', async ({ page }) => {
  await open(page, '记录与清理')
  await page.getByLabel('媒体识别记录类型', { exact: true }).click()
  await page.getByRole('option', { name: '不记录', exact: true }).click()
  await save(page)
  const submissions: string[] = []
  page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith('/recognition-records/cleanup')) submissions.push(request.url()) })
  await page.getByRole('button', { name: '清理所有记录', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('不受保留期限或筛选限制')
  await page.getByRole('button', { name: '取消', exact: true }).click()
  expect(submissions).toHaveLength(0)
  await expect(page.getByRole('dialog')).not.toBeVisible()
  await page.getByRole('region', { name: '手动清理识别记录', exact: true }).getByRole('button', { name: '清理所有记录', exact: true }).click()
  const confirmation = page.getByRole('dialog')
  await confirmation.getByRole('button', { name: '清理所有记录', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: '已删除 0 条记录' })).toBeVisible()
  expect(submissions).toHaveLength(1)
  await expect(page.getByRole('status').filter({ hasText: '已删除 0 条记录' })).toContainText('确认之后完成的新记录也会保留')
})

test('dirty tab navigation can be cancelled and all three record modes persist', async ({ page }) => {
  await open(page, '记录与清理')
  for (const [label, mode] of [['记录全部', 'all'], ['不记录', 'none'], ['只记录失败', 'failed']]) {
    await page.getByLabel('媒体识别记录类型', { exact: true }).click()
    await page.getByRole('option', { name: label, exact: true }).click()
    await page.getByRole('button', { name: test.info().project.name === 'mobile' ? '基础设置' : '系统', exact: true }).click()
    await expect(page.getByRole('dialog')).toContainText('离开前放弃修改')
    await page.getByRole('button', { name: '取消', exact: true }).click()
    await save(page)
    expect((await (await page.request.get(API)).json()).recognition.records.mode).toBe(mode)
  }
})

test('ordinary user cannot load admin settings', async ({ page }) => {
  const crossOrigin = await page.request.put(API, { headers: { Origin: 'http://127.0.0.1:59999' }, data: {} })
  expect(crossOrigin.status()).toBe(403)
  expect((await crossOrigin.json()).code).toBe('ORIGIN_NOT_ALLOWED')
  await login(page, 'recognition-v3-user')
  await page.goto('/basic?tab=ai')
  await expect(page.getByRole('alert')).toContainText('需要管理员权限')
  expect((await page.request.get(API)).status()).toBe(403)
})

test.describe('credential and unsaved probe', () => {
  test('保存密钥失败时显示原因并保留输入，重试后刷新仍显示已配置', async ({ page }) => {
    await open(page)
    const card = page.locator('.credential-card')
    const input = card.getByLabel('新的 API 密钥（留空保持）')
    const saveKey = card.getByRole('button', { name: '保存密钥', exact: true })
    await input.fill('fixture-retry-key')
    for (const message of ['数据库写入失败，请检查写权限。', '识别主密钥文件权限不安全。']) {
      await page.route('**/openai/credential', route => route.fulfill({
        status: 503, json: { code: 'CREDENTIAL_WRITE_FAILED', message }
      }), { times: 1 })
      await saveKey.click()
      await expect(card.getByRole('alert')).toContainText(message)
      await expect(input).toHaveValue('fixture-retry-key')
    }
    await saveKey.click()
    await expect(input).toHaveValue('')
    await expect(card.getByText('已配置', { exact: true })).toBeVisible()
    await page.reload()
    await expect(card.getByText('已配置', { exact: true })).toBeVisible()
    await expect(input).toHaveValue('')
    const probe = page.waitForRequest(req => req.url().endsWith(API + '/openai/test'))
    await card.getByRole('button', { name: '测试 OpenAI 连接' }).click()
    expect((await probe).postDataJSON().api_key).toBeNull()
    await expect(card.getByText('连接测试成功', { exact: false })).toBeVisible()
  })

  test('all service profiles probe custom addresses without auth and retain vendor settings after save', async ({ page }, info) => {
    const seen: { options: Record<string, unknown>; api_key: string | null }[] = []
    page.on('request', req => {
      if (req.url().endsWith(API + '/openai/test')) seen.push(req.postDataJSON())
    })
    await open(page)
    await page.getByLabel('兼容 API 服务类型', { exact: true }).click()
    await page.getByRole('option', { name: 'DeepSeek', exact: true }).click()
    await page.getByRole('button', { name: '填入推荐地址', exact: true }).click()
    await expect(page.getByLabel('OpenAI API 地址', { exact: true })).toHaveValue('https://api.deepseek.com/v1')
    await expect(page.getByLabel('模型名称', { exact: true })).toHaveValue('deepseek-flash')
    const address = 'https://fixture.invalid/custom/v1'
    await page.getByLabel('OpenAI API 地址', { exact: true }).fill(address)
    await page.getByLabel('模型名称', { exact: true }).fill('custom-fixture')
    const version = (await (await page.request.get(API)).json()).version
    for (const [label, service] of [['其他 OpenAI 兼容服务', 'compatible'], ['Ollama', 'ollama'], ['llama.cpp', 'llama_cpp'], ['DeepSeek', 'deepseek']]) {
      await page.getByLabel('兼容 API 服务类型', { exact: true }).click()
      await page.getByRole('option', { name: label, exact: true }).click()
      await expect(page.getByLabel('OpenAI API 地址', { exact: true })).toHaveValue(address)
      await expect(page.getByLabel('模型名称', { exact: true })).toHaveValue('custom-fixture')
      for (const [plan, mode] of [['Core · 作品核心字段', 'core'], ['Full · 核心与发布信息', 'full']]) {
        await page.getByLabel('API 提取方案', { exact: true }).click()
        await page.getByRole('option', { name: plan, exact: true }).click()
        await page.getByRole('button', { name: '测试 OpenAI 连接', exact: true }).click()
        const result = page.getByRole('status').filter({ hasText: '连接测试成功' })
        await expect(result).toBeVisible()
        await expect(result).toContainText(`提取方案：${mode}`)
        await expect(result).toContainText("输入 100")
        await expect(result).toContainText(`输出 ${mode === 'full' ? 60 : 30}`)
        expect(seen.at(-1)).toMatchObject({ api_key: null, options: {
          base_url: address, model: 'custom-fixture', service_type: service, extraction_mode: mode
        } })
      }
    }
    expect(seen).toHaveLength(8)
    expect((await (await page.request.get(API)).json()).version).toBe(version)
    await save(page)
    await page.reload()
    await expect(page.getByLabel('兼容 API 服务类型', { exact: true })).toHaveValue('DeepSeek')
    expect((await (await page.request.get(API)).json()).recognition.providers.openai.service_type).toBe('deepseek')
    expect((await (await page.request.get(API)).json()).recognition.providers.openai.extraction_mode).toBe('full')
    await page.screenshot({ path: info.outputPath('compatible-api-services.png'), fullPage: true })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })
  test('temporary key is sent to the probe but not exposed in settings', async ({ page }, info) => {
    const seen: string[] = []
    page.on('request', req => {
      if (req.url().endsWith(API + '/openai/test')) seen.push(req.postDataJSON().api_key)
    })
    await open(page)
    const before = await (await page.request.get(API)).json()
    await page.getByLabel('OpenAI API 地址', { exact: true }).fill('https://fixture.invalid/v1')
    await page.getByLabel('模型名称', { exact: true }).fill('draft-fixture')
    await page.getByLabel('新的 API 密钥（留空保持）', { exact: true }).fill('ephemeral-e2e-key')
    await page.getByRole('button', { name: '测试 OpenAI 连接', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: '连接测试成功' })).toBeVisible()
    expect(seen).toEqual(['ephemeral-e2e-key'])
    expect((await (await page.request.get(API)).json()).version).toBe(before.version)
    await page.getByRole('button', { name: '保存密钥', exact: true }).click()
    await expect(page.getByLabel('新的 API 密钥（留空保持）', { exact: true })).toHaveValue('')
    const after = await (await page.request.get(API)).json()
    expect(after.recognition.providers.openai.api_key_set).toBe(true)
    expect(JSON.stringify(after)).not.toContain('ephemeral-e2e-key')
    expect(JSON.stringify(await page.evaluate(() => ({ ...localStorage, ...sessionStorage })))).not.toContain('ephemeral-e2e-key')
    await page.screenshot({ path: info.outputPath('engines-settings.png'), fullPage: true })
  })
})

test('Token 用量与峰谷价格试算、保存、回读', async ({page})=>{
  await reset(page)
  await open(page,'Token 用量')
  const dashboard=page.locator('.dashboard')
  await expect(dashboard).toContainText('Token 构成')
  await expect(dashboard).not.toContainText(/API Key|全部模型/)
  await dashboard.getByRole('button',{name:'全部时间'}).click()
  await dashboard.getByRole('button',{name:'价格设置'}).click()
  const fields=dashboard.locator('.matrix input')
  await expect(fields).toHaveCount(6)
  for(const [i,value] of ['0.5000001','0.25','2','1','8','4'].entries()) await fields.nth(i).fill(value)
  await expect(dashboard).toContainText('¥2.45')
  await expect(dashboard).toContainText('¥1.23')
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true)
  await page.getByRole('button',{name:'保存设置（含价格）'}).click()
  await expect(page.getByRole('status').filter({hasText:'设置已保存'})).toBeVisible()
  expect((await (await page.request.get(API)).json()).recognition.pricing.peak_hit).toBe('0.5000001')
})
