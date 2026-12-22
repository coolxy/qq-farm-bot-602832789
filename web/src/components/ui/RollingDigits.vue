<script setup lang="ts">
import { computed } from 'vue'

/**
 * 滚动数字（Lucian UX/UI Prompt #426 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#426）。
 *
 * 每一位数字是一列 0–9，数值变化时只有变化的那几列上下滚动，其余列不动；冒号这类字符原样显示。
 * 与 #426 原件的差别：不做入场滚动、悬停也不再滚一次 —— 这里一直在跳的实时倒计时，
 * 再来一遍装饰性滚动会盖住真实变化。
 */
const props = withDefaults(defineProps<{
  /** 要显示的文字，例如 `00:03:12` 或 `2天 05:00:00`。 */
  value: string
  /** 单个数字列的高度（px）。 */
  size?: number
}>(), {
  size: 26,
})

const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9]

interface Token { key: string, char: string, digit: number | null }

/** 把文本拆成字符序列；数字位记下自己的值，冒号等字符原样保留。 */
const tokens = computed<Token[]>(() => {
  let digitIndex = 0
  return [...String(props.value || '')].map((char) => {
    if (/\d/.test(char)) {
      const token: Token = { key: `d${digitIndex}`, char, digit: Number(char) }
      digitIndex += 1
      return token
    }
    return { key: `s${digitIndex}-${char}`, char, digit: null }
  })
})

function offset(digit: number) {
  // 用 +10 起跳，让 9 之后还有一格可滚（与原件一致）
  return -(digit + 10) * props.size
}
</script>

<template>
  <span class="rolling-digits" :style="{ '--roll-row': `${size}px` }">
    <template v-for="token in tokens" :key="token.key">
      <span v-if="token.digit !== null" class="rolling-digits__col">
        <span class="rolling-digits__strip" :style="{ transform: `translateY(${offset(token.digit)}px)` }">
          <b v-for="(digit, i) in DIGITS" :key="`${token.key}-${i}`">{{ digit }}</b>
        </span>
      </span>
      <i v-else class="rolling-digits__sym" aria-hidden="true">{{ token.char }}</i>
    </template>
    <span class="rolling-digits__sr">{{ value }}</span>
  </span>
</template>

<style scoped>
.rolling-digits {
  display: inline-flex;
  align-items: center;
  height: var(--roll-row, 26px);
  font-size: calc(var(--roll-row, 26px) * 0.8);
  font-weight: 850;
  line-height: var(--roll-row, 26px);
  font-variant-numeric: tabular-nums;
  letter-spacing: 0;
}
.rolling-digits__col {
  display: block;
  height: var(--roll-row, 26px);
  overflow: hidden;
}
.rolling-digits__strip {
  display: flex;
  flex-direction: column;
  transition: transform 0.55s cubic-bezier(0.25, 1.12, 0.4, 1);
}
.rolling-digits__strip b {
  display: block;
  height: var(--roll-row, 26px);
  padding: 0 0.5px;
  font-weight: inherit;
  text-align: center;
}
.rolling-digits__sym {
  display: inline-block;
  padding: 0 1px;
  font-style: normal;
  font-weight: 700;
  opacity: 0.65;
}
.rolling-digits__sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
@media (prefers-reduced-motion: reduce) {
  .rolling-digits__strip {
    transition: none;
  }
}
</style>
