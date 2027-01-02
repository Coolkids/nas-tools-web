import { expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { ClosePopup, QBtn } from 'quasar'
import ServiceView from '@/views/ServiceView.vue'
import { updateConfig } from '@/api/config'
import { saveRecognitionSettings } from '@/api/recognition'
import source from '../config/recognition-settings.json'

vi.mock('@/stores/modal', () => ({ useModalStore: () => ({ success: vi.fn() }) }))
vi.mock('@/api/config', () => ({
  getConfig: vi.fn().mockResolvedValue({ code: 0, config: { douban: { interval: 6 } } }),
  updateConfig: vi.fn().mockResolvedValue({ code: 0 })
}))
vi.mock('@/api/system', () => ({ getSchedulerJobs: vi.fn().mockResolvedValue({ code: 0, jobs: [] }) }))
vi.mock('@/api/recognition', async original => ({ ...await original<object>(),
  getRecognitionStatistics: vi.fn().mockResolvedValue({ can_manage: false }),
  getRecognitionSettings: vi.fn().mockImplementation(async () => structuredClone(source)),
  saveRecognitionSettings: vi.fn().mockImplementation(async () => structuredClone(source))
}))

it.each([
  ['database_statistics', 'scheduler.database_statistics'],
  ['transfer_history_cleanup', 'history.cleanup.transfer_history'],
  ['subscription_history_cleanup', 'history.cleanup.subscription_history'],
  ['download_history_cleanup', 'history.cleanup.download_history'],
  ['recognition_record_cleanup', 'recognition.records.cleanup']
])('%s 可选择 Cron 并校验后保存', async (task, path) => {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/service', component: ServiceView }] })
  await router.push({ path: '/service', query: { task } })
  const view = mount({ template: '<router-view />' }, { global: { plugins: [router], directives: { ClosePopup }, stubs: { QDialog: {
    props: ['modelValue'], template: '<div v-if="modelValue"><slot /></div>'
  } } } })
  try {
    await flushPromises()
    expect(view.text()).not.toContain('豆瓣想看')
    await view.findAll('[role="radio"]')[1].trigger('click')
    const save = async () => {
      await view.findAllComponents(QBtn).find(btn => String(btn.props('label')).startsWith('保存'))!.trigger('click')
      await flushPromises()
    }
    await view.get('input[name="cron"]').setValue('0 2')
    await save()
    expect(updateConfig).not.toHaveBeenCalled()
    expect(saveRecognitionSettings).not.toHaveBeenCalled()
    const cron = '0 2 * * 1-5'
    await view.get('input[name="cron"]').setValue(cron)
    await save()
    if (task === 'recognition_record_cleanup') {
      expect(vi.mocked(saveRecognitionSettings).mock.calls[0][0]).toEqual({ recognition: { records: { cleanup: { cron } } } })
    } else {
      expect(updateConfig).toHaveBeenCalledWith(expect.objectContaining({ [path + '.cron']: cron }))
    }
  } finally {
    view.unmount()
  }
})
