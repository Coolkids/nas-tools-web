import { expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import DatabaseManagement from '@/components/DatabaseManagement.vue'
import { getDatabaseInfo } from '@/api/database'

vi.mock('@/api/database', async original => ({ ...await original<object>(), getDatabaseInfo: vi.fn() }))
vi.mock('@/stores/modal', () => ({ useModalStore: () => ({}) }))

it('只为活动 SQLite 展示性能，刷新后切换到远程数据库时隐藏', async () => {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: DatabaseManagement }] })
  await router.push('/')
  const sqlite = { performance: {
    sqlite_write_waiting: 2, sqlite_write_capacity: 256, sqlite_write_peak: 5, sqlite_write_count: 4,
    sqlite_write_last_minute: 3, sqlite_write_active_seconds: 16, sqlite_write_scope: 'recognition',
    sqlite_write_congested: true, sqlite_write_slow_count: 4, sqlite_write_longest_seconds: 16,
    sqlite_write_execution_timeouts: 2, sqlite_write_timeout_seconds: 30, sqlite_write_deferred: 1,
    retries: 6, sqlite_write_rollback_failures: 0, sqlite_write_wait_seconds: 0.01,
    sqlite_write_max_wait_seconds: 0.005, sqlite_write_timeouts: 1, sqlite_write_rejected: 0,
    sqlite_busy_snapshot_errors: 1, sqlite_pending_write_conflicts: 9, sqlite_unguarded_writes: 2,
    sqlite_busy_errors: 3, sql_count: 0, sql_seconds: 0, sql_max_seconds: 0, sql_errors: 0
  } }
  vi.mocked(getDatabaseInfo)
    .mockResolvedValueOnce({ code: 0, database: { active: { type: 'sqlite' }, sqlite } })
    .mockResolvedValueOnce({ code: 0, database: { active: { type: 'sqlite' },
      sqlite: { performance: { ...sqlite.performance, sqlite_write_fault: true } } } })
    .mockResolvedValueOnce({ code: 0, database: { active: { type: 'mysql' }, sqlite } })
  const wrapper = mount(DatabaseManagement, { global: { plugins: [router] } })
  try {
    await flushPromises()
    const grid = wrapper.get('.performance-grid').text()
    expect(grid).toContain('2 / 256')
    expect(grid).toContain('2.5 ms')
    expect(grid).toContain('锁冲突 3 次')
    expect(grid).toContain('旧快照冲突1')
    expect(grid).toContain('入队前拦截9')
    expect(grid).toContain('未授权写入拦截2')
    expect(wrapper.text()).toContain('识别记录已占用 16.00 秒')
    expect(wrapper.text()).toContain('写入拥塞')
    expect(grid).toContain('写入超时2')
    expect(grid).toContain('事务重试6')
    expect(grid).toContain('回滚失败 0 次')
    expect(grid).not.toMatch(/NaN|Infinity/)
    await wrapper.vm.refresh()
    expect(wrapper.text()).toContain('主库写入已暂停')
    expect(wrapper.text()).not.toContain('写入拥塞')
    await wrapper.vm.refresh()
    expect(wrapper.text()).not.toContain('SQLite 性能')
  } finally {
    wrapper.unmount()
  }
})
