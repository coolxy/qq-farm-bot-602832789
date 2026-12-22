<script setup lang="ts">
import { computed } from 'vue'

/**
 * 游戏化插画：把 assets/illustrations 下的 SVG 内联进来，
 * 这样 currentColor 与 --scene-* 变量才能跟着八套主题换色（<img> 做不到）。
 *
 * 约定：SVG 里禁止出现 id（内联多份会撞名），只用 CSS 变量着色。
 */
const props = defineProps<{
  name: string
  /** 像素或任意 CSS 长度；不传则由外层样式决定尺寸（例如页头插画带）。 */
  size?: number | string
  /** 传了才当有意义的图片播报；否则按装饰处理。 */
  label?: string
}>()

const sources = import.meta.glob('../../assets/illustrations/*.svg', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

const source = computed(() => {
  const path = Object.keys(sources).find(key => key.endsWith(`/${props.name}.svg`))
  return path ? sources[path] : ''
})
const box = computed(() => {
  if (props.size === undefined)
    return ''
  return typeof props.size === 'number' ? `${props.size}px` : props.size
})
</script>

<template>
  <span
    v-if="source"
    class="game-illustration"
    :style="box ? { width: box } : undefined"
    :role="label ? 'img' : undefined"
    :aria-label="label"
    :aria-hidden="label ? undefined : true"
    v-html="source"
  />
</template>

<style scoped>
.game-illustration {
  display: inline-block;
  color: var(--theme-primary);
  line-height: 0;
}

.game-illustration :deep(svg) {
  display: block;
  width: 100%;
  height: auto;
}
</style>
