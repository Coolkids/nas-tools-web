import { test, expect } from '@playwright/test'

// The API contract is covered by the backend's real coordinator regression.
// These fixed responses exercise file-row and full-dialog presentation on both viewports.
for (const [status, reason, label, message] of [
  ['MATCHED', null, '已匹配媒体', null],
  ['PARSED', 'tmdb_disallowed_by_profile', '已解析', '匹配说明：当前识别配置禁止查询 TMDB'],
  ['REVIEW_REQUIRED', 'insufficient_score_gap', '待确认', '待确认原因：前两名评分过于接近，需要人工确认'],
  ['FAILED', 'no_candidates', '识别失败', '失败原因：没有可用候选'],
] as const) {
  test(`file manager name test displays ${status} in its row and full dialog`, async ({ page }, info) => {
    expect((await (await page.request.post('/login_json', { form: {
      username: 'recognition-v3-test', password: 'recognition-fixture-password',
    } })).json()).success).toBe(true)
    const name = 'Example.Show.S01E09.1080p.mkv'
    const path = `/recognition-fixture/${name}`
    let requests = 0
    await page.route(url => url.pathname === '/do', async route => {
      const form = new URLSearchParams(route.request().postData() || '')
      const data = JSON.parse(form.get('data') || '{}')
      if (form.get('cmd') === 'get_sub_path') {
        return route.fulfill({ json: { code: 0, data: data.filter === 'ONLYDIR' ? [] : [
          { name, path, ext: '.mkv', size: '1 GB' },
        ] } })
      }
      if (form.get('cmd') !== 'name_test') return route.continue()
      expect(data).toEqual({ name }); requests++
      return route.fulfill({ json: { code: 0, data: {
        name: 'Example Show', title: status === 'MATCHED' ? 'Example Show' : '',
        type: '电视剧', year: '2020', season_episode: 'S01 E09', pix: '1080p',
        tmdbid: status === 'MATCHED' ? 77 : 0, tmdblink: '', tmdb_S_E_link: '',
        recognition_status: status, recognition_reason: reason,
      } } })
    })
    await page.goto('/mediafile?path=/recognition-fixture')
    await page.getByRole('button', { name: '识别', exact: true }).click()
    const row = page.locator('.name-test-result.compact')
    await expect(row).toContainText(label)
    await expect(row).toContainText('Example Show')
    await expect(row).toContainText('S01 E09')
    if (message) await expect(row).toContainText(message)
    if (status !== 'FAILED') await expect(row).not.toContainText('失败原因')
    await row.getByRole('button', { name: '完整识别结果', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('名称识别结果')
    await expect(dialog).toContainText(label)
    if (message) await expect(dialog).toContainText(message)
    if (status === 'MATCHED') {
      await expect(dialog.getByRole('button', { name: 'TMDB ID：77', exact: true })).toBeVisible()
      await expect(dialog).not.toContainText('失败原因')
    }
    expect(requests).toBe(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.screenshot({ path: info.outputPath(`name-test-${status}.png`), animations: 'disabled' })
  })
}
