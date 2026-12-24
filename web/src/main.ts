import { createPinia } from 'pinia'
import { createApp } from 'vue'
import { getApiErrorMessage } from '@/api'
import { vGlideTooltip } from '@/directives/glide-tooltip'
import { useToastStore } from '@/stores/toast'
import { applyThemeToDocument, resolveInitialTheme } from '@/utils/theme'
import App from './App.vue'
import router from './router'
import '@unocss/reset/tailwind.css'
import 'virtual:uno.css'
import './style.css'
import './styles/evolution-design.css'
import './styles/game-design.css'
import './styles/liquid-glass.css'
import './styles/glide-tooltip.css'
import './styles/automation-surface.css'

const app = createApp(App)
const pinia = createPinia()

app.use(pinia)
app.use(router)

// 首帧就按「手动档位 / 跟随系统」解析出配色，避免挂载瞬间闪错色。
applyThemeToDocument(resolveInitialTheme())

// 图标按钮的滑行提示：v-glide-tooltip="文案"，页面底部用 v-glide-tooltip:bottom
app.directive('glide-tooltip', vGlideTooltip)

// Global Error Handling
const toast = useToastStore()

app.config.errorHandler = (err: any, _instance, info) => {
  console.error('全局 Vue 错误:', err, info)
  const message = getApiErrorMessage(err, String(err))
  if (message.includes('ResizeObserver loop'))
    return
  toast.error(`应用错误: ${message}`)
}

window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason
  if (reason && typeof reason === 'object' && 'isAxiosError' in reason)
    return

  console.error('Unhandled Rejection:', reason)
  const message = getApiErrorMessage(reason, String(reason))
  toast.error(`异步错误: ${message}`)
})

window.onerror = (message, _source, _lineno, _colno, error) => {
  console.error('Global Error:', message, error)
  if (String(message).includes('Script error'))
    return
  toast.error(`系统错误: ${getApiErrorMessage(error || message, String(message))}`)
}

app.mount('#app')
