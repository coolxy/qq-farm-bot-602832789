<script setup lang="ts">
import type { BaseRadioContext } from '@/components/ui/group-context'
import { provide, toRef } from 'vue'

const props = defineProps<{ name?: string, disabled?: boolean }>()
const model = defineModel<string | number>()

provide<BaseRadioContext>('base-radio', {
  model,
  name: toRef(props, 'name'),
  disabled: toRef(props, 'disabled'),
})
</script>

<template>
  <div class="base-radio-group" role="radiogroup">
    <slot />
  </div>
</template>

<style scoped>
.base-radio-group {
  display: contents;
}
</style>
