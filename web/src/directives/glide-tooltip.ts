import type { DirectiveBinding, ObjectDirective } from 'vue'

/**
 * 滑行提示（Lucian UX/UI Prompt #076 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#076）。
 *
 * 挂在按钮上（v-glide-tooltip="文案" 或 v-glide-tooltip:bottom="文案"）：
 *   - 悬停 450ms 后升起气泡；移到另一个带同指令的按钮上时，气泡直接滑过去，不再等待。
 *   - 默认向下弹，冒号参数写 bottom 则向上弹（给页面底部的按钮用）。
 *   - 贴边时气泡整体内收，箭头仍然指向按钮。Esc 收起；点击按钮收起。
 *   - 触屏没有悬停，不显示。
 *
 * 页面里第一处使用会挂上共享的气泡节点与监听，最后一处卸载时自动清理。
 */
interface Handlers {
  enter: (event: PointerEvent) => void
  leave: (event: PointerEvent) => void
  focus: () => void
  blur: () => void
  click: () => void
}

interface TipState {
  el: HTMLElement
  label: HTMLElement
  arrow: HTMLElement
  current: HTMLElement | null
  warm: boolean
  showTimer: ReturnType<typeof setTimeout> | undefined
  hideTimer: ReturnType<typeof setTimeout> | undefined
  coolTimer: ReturnType<typeof setTimeout> | undefined
  onPointerDown: (event: PointerEvent) => void
  onKeyDown: (event: KeyboardEvent) => void
}

const DELAY = 450
const GAP = 8
const EDGE = 8
const SELECTOR = '[data-glide-tooltip]'

const handlersMap = new WeakMap<HTMLElement, Handlers>()
let active: TipState | null = null
let tipId = 0

function place(state: TipState, target: HTMLElement, glide: boolean) {
  const { el, label, arrow } = state
  const below = !target.hasAttribute('data-glide-tooltip-above')
  label.textContent = target.getAttribute('data-glide-tooltip') || ''
  el.classList.toggle('is-above', !below)
  el.classList.toggle('is-glide', glide)

  const rect = target.getBoundingClientRect()
  const width = el.offsetWidth
  const height = el.offsetHeight
  const centerX = rect.left + rect.width / 2
  const x = Math.max(EDGE, Math.min(window.innerWidth - width - EDGE, centerX - width / 2))
  const y = below ? rect.bottom + GAP : rect.top - height - GAP
  el.style.setProperty('--glide-x', `${Math.round(x)}px`)
  el.style.setProperty('--glide-y', `${Math.round(y)}px`)
  arrow.style.setProperty('--glide-ax', `${Math.round(centerX - x)}px`)
}

function show(state: TipState, target: HTMLElement) {
  clearTimeout(state.hideTimer)
  clearTimeout(state.coolTimer)
  clearTimeout(state.showTimer)
  const reveal = () => {
    const wasVisible = state.el.classList.contains('is-on')
    place(state, target, wasVisible)
    state.el.classList.add('is-on')
    state.warm = true
    state.current = target
    document.querySelectorAll(SELECTOR).forEach(node => node.removeAttribute('aria-describedby'))
    target.setAttribute('aria-describedby', state.el.id)
  }
  if (state.warm)
    reveal()
  else
    state.showTimer = setTimeout(reveal, DELAY)
}

function hide(state: TipState, now: boolean) {
  clearTimeout(state.showTimer)
  const fold = () => {
    state.el.classList.remove('is-on')
    state.current?.removeAttribute('aria-describedby')
    state.current = null
    state.coolTimer = setTimeout(() => {
      state.warm = false
    }, 300)
  }
  if (now)
    fold()
  else
    state.hideTimer = setTimeout(fold, 80)
}

function ensureState(): TipState {
  if (active)
    return active
  const el = document.createElement('div')
  el.className = 'glide-tooltip'
  el.setAttribute('role', 'tooltip')
  el.id = `glide-tooltip-${++tipId}`
  const box = document.createElement('div')
  box.className = 'glide-tooltip__box'
  const label = document.createElement('span')
  const arrow = document.createElement('i')
  arrow.className = 'glide-tooltip__arrow'
  box.append(label)
  el.append(box, arrow)
  document.body.appendChild(el)

  const state: TipState = {
    el,
    label,
    arrow,
    current: null,
    warm: false,
    showTimer: undefined,
    hideTimer: undefined,
    coolTimer: undefined,
    onPointerDown(event: PointerEvent) {
      if (!state.current || state.current.contains(event.target as Node))
        return
      hide(state, true)
    },
    onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && state.current) {
        event.preventDefault()
        hide(state, true)
      }
    },
  }
  document.addEventListener('pointerdown', state.onPointerDown, true)
  document.addEventListener('keydown', state.onKeyDown, true)
  active = state
  return state
}

function teardown(state: TipState) {
  clearTimeout(state.showTimer)
  clearTimeout(state.hideTimer)
  clearTimeout(state.coolTimer)
  document.removeEventListener('pointerdown', state.onPointerDown, true)
  document.removeEventListener('keydown', state.onKeyDown, true)
  state.el.remove()
  active = null
}

function detach(el: HTMLElement) {
  const handlers = handlersMap.get(el)
  if (!handlers)
    return
  el.removeEventListener('pointerenter', handlers.enter)
  el.removeEventListener('pointerleave', handlers.leave)
  el.removeEventListener('focus', handlers.focus)
  el.removeEventListener('blur', handlers.blur)
  el.removeEventListener('click', handlers.click)
  handlersMap.delete(el)
}

function apply(el: HTMLElement, binding: DirectiveBinding<string>) {
  // updated 也会进来：先摘掉旧监听，再按当前文案重挂
  detach(el)
  const text = String(binding.value || '')
  if (!text) {
    el.removeAttribute('data-glide-tooltip')
    el.removeAttribute('data-glide-tooltip-above')
    if (active?.current === el)
      hide(active, true)
    return
  }
  if (binding.arg === 'bottom')
    el.setAttribute('data-glide-tooltip-above', '')
  else
    el.removeAttribute('data-glide-tooltip-above')
  el.setAttribute('data-glide-tooltip', text)
  // 标题提示与气泡重复：去掉，避免同时弹出两个
  el.removeAttribute('title')

  const handlers: Handlers = {
    enter(event) {
      if (event.pointerType !== 'mouse')
        return
      show(ensureState(), el)
    },
    leave(event) {
      if (event.pointerType !== 'mouse' || !active)
        return
      hide(active, false)
    },
    focus() {
      if (!el.matches(':focus-visible'))
        return
      const state = ensureState()
      state.warm = true
      show(state, el)
    },
    blur() {
      if (active)
        hide(active, false)
    },
    click() {
      if (active)
        hide(active, true)
    },
  }
  handlersMap.set(el, handlers)
  el.addEventListener('pointerenter', handlers.enter)
  el.addEventListener('pointerleave', handlers.leave)
  el.addEventListener('focus', handlers.focus)
  el.addEventListener('blur', handlers.blur)
  el.addEventListener('click', handlers.click)
}

function cleanup(el: HTMLElement) {
  detach(el)
  el.removeAttribute('data-glide-tooltip')
  el.removeAttribute('data-glide-tooltip-above')
  if (!active)
    return
  if (active.current === el)
    hide(active, true)
  // 最后一个使用方卸载后，气泡与全局监听一并清理
  if (document.querySelectorAll(SELECTOR).length === 0)
    teardown(active)
}

export const vGlideTooltip: ObjectDirective<HTMLElement, string> = {
  mounted: apply,
  updated: apply,
  beforeUnmount: cleanup,
}
