<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'

defineOptions({ inheritAttrs: false })

const props = defineProps<{
  variant?: 'primary' | 'secondary' | 'danger' | 'success' | 'warning' | 'ghost' | 'outline' | 'text'
  size?: 'sm' | 'md' | 'lg'
  loading?: boolean
  disabled?: boolean
  block?: boolean
  /** 圆形图标按钮：宽高相等、去掉内边距。 */
  circle?: boolean
  to?: string
  href?: string
  type?: 'button' | 'submit' | 'reset'
  /** 原生 title：禁用按钮可用它说明原因。 */
  title?: string
}>()

const emit = defineEmits<{
  (e: 'click', event: MouseEvent): void
}>()

// 外观全部交给 game-design.css 的 .game-btn 与变体类：墨线描边 + 按压位移。
const baseClasses = 'base-button game-btn inline-flex items-center justify-center gap-2 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60'

const variantClasses = computed(() => {
  switch (props.variant) {
    case 'secondary':
      return 'game-btn--secondary'
    case 'success':
      return 'game-btn--success'
    case 'danger':
      return 'game-btn--danger'
    case 'warning':
      return 'game-btn--warning'
    case 'ghost':
      return 'game-btn--ghost'
    case 'outline':
      return 'game-btn--outline'
    case 'text':
      return 'game-btn--text'
    default:
      return 'game-btn--primary'
  }
})

const sizeClasses = computed(() => {
  if (props.circle) {
    switch (props.size) {
      case 'sm':
        return 'h-8 w-8 p-0'
      case 'lg':
        return 'h-12 w-12 p-0'
      default:
        return 'h-10 w-10 p-0'
    }
  }
  if (props.variant === 'text')
    return ''
  switch (props.size) {
    case 'sm':
      return 'min-h-8 px-3 py-1.5 text-sm'
    case 'lg':
      return 'min-h-12 px-6 py-3 text-lg'
    default:
      return 'min-h-10 px-4 py-2 text-sm'
  }
})

const classes = computed(() => [baseClasses, variantClasses.value, sizeClasses.value, props.block ? 'w-full' : '', props.circle ? 'game-btn--circle' : ''])

function handleClick(event: MouseEvent) {
  if (props.disabled || props.loading) {
    event.preventDefault()
    return
  }
  emit('click', event)
}

function handleRouterClick(event: MouseEvent, navigate: (event?: MouseEvent) => void) {
  if (props.disabled || props.loading) {
    event.preventDefault()
    return
  }
  emit('click', event)
  navigate(event)
}
</script>

<template>
  <component
    :is="href ? 'a' : 'button'"
    v-if="!to"
    v-bind="$attrs"
    :href="href"
    :type="href ? undefined : (type || 'button')"
    :disabled="href ? undefined : (disabled || loading)"
    :aria-disabled="href && (disabled || loading) ? true : undefined"
    :tabindex="href && (disabled || loading) ? -1 : undefined"
    :title="title"
    :class="classes"
    @click="handleClick"
  >
    <span v-if="loading" class="i-svg-spinners-ring-resize animate-spin" aria-hidden="true" />
    <slot name="icon" />
    <slot />
  </component>
  <RouterLink v-else v-slot="{ href: routerHref, navigate }" :to="to" custom>
    <a
      v-bind="$attrs"
      :href="routerHref"
      :aria-disabled="disabled || loading ? true : undefined"
      :tabindex="disabled || loading ? -1 : undefined"
      :title="title"
      :class="classes"
      @click="handleRouterClick($event, navigate)"
    >
      <span v-if="loading" class="i-svg-spinners-ring-resize animate-spin" aria-hidden="true" />
      <slot name="icon" />
      <slot />
    </a>
  </RouterLink>
</template>
