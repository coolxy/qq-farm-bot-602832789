<script setup lang="ts" generic="T extends string | number = string | number">
import type { BaseCheckboxGroupContext } from '@/components/ui/group-context'
import { provide } from 'vue'

/**
 * 多选组：自己持有数组模型，子项 BaseCheckbox 通过注入判断与切换成员。
 * 与 naive 的 NCheckboxGroup 用法一致，但类型跟着数组元素走。
 */
const model = defineModel<T[]>()

function toggle(value: T, checked: boolean) {
  const list = [...(model.value ?? [])]
  const index = list.indexOf(value)
  if (checked && index === -1)
    list.push(value)
  else if (!checked && index !== -1)
    list.splice(index, 1)
  model.value = list
}

provide<BaseCheckboxGroupContext<T>>('base-checkbox-group', { model, toggle })
</script>

<template>
  <div class="base-checkbox-group">
    <slot />
  </div>
</template>

<style scoped>
.base-checkbox-group {
  display: contents;
}
</style>
