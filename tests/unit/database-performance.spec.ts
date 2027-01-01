import { expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import DatabaseManagement from '@/components/DatabaseManagement.vue'
import { getDatabaseInfo } from '@/api/database'

vi.mock('@/api/database', async original => ({ ...await original<object>(), getDatabaseInfo: vi.fn() }))
vi.mock('@/stores/modal', () => ({ useModalStore: () => ({}) }))

it('展示 MongoDB 集合统计、迁移报告及刷新后的外部节点', async () => {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: DatabaseManagement }] })
  await router.push('/')
  vi.mocked(getDatabaseInfo)
    .mockResolvedValueOnce({ code: 0, database: {
      active: { name: 'nastools', mode: 'internal', nodes: ['localhost:27017'] },
      server_version: '9.0.9', connected: true,
      migration: { source: 'sqlite', package: 'abc', tables: { USERS: 23 } },
      logical_domains: { MongoDB: { users: 23 } }, table_count_mode: 'exact',
      storage: { data_bytes: 1024, index_bytes: 512, total_bytes: 2048 }
    } })
    .mockResolvedValueOnce({ code: 0, database: {
      active: { name: 'external_db', mode: 'external', nodes: ['mongo.lan:27017'] }, connected: true
    } })
  const wrapper = mount(DatabaseManagement, { global: { plugins: [router] } })
  try {
    await flushPromises()
    expect(wrapper.text()).toContain('9.0.9')
    expect(wrapper.text()).toContain('配置目录/db/mongodb')
    expect(wrapper.text()).toContain('下载迁移报告')
    expect(wrapper.text()).toContain('23')
    expect(wrapper.text()).not.toMatch(/NaN|Infinity|SQLite 性能/)
    await wrapper.vm.refresh()
    expect(wrapper.text()).toContain('mongo.lan:27017')
    expect(wrapper.text()).not.toContain('配置目录/db/mongodb')
    expect(wrapper.text()).not.toContain('下载迁移报告')
  } finally {
    wrapper.unmount()
  }
})
