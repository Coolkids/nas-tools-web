import { defineBoot } from '#q-app'
import { Dark } from 'quasar'
import { createPinia } from 'pinia'
import 'v-viewer/style.css'

export default defineBoot(({ app }) => {
  app.use(createPinia())
  try {
    const theme = window.localStorage.getItem('nastool-theme')
    Dark.set(theme === 'light' ? false : theme === 'dark' ? true : 'auto')
  } catch {
    Dark.set('auto')
  }
})
