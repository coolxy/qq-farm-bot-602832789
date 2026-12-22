<script setup lang="ts">
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'

defineProps<{
  title: string
  description: string
  icon: string
  enabled: boolean
  disabled: boolean
  status: string
  tags: string[]
  /** 卡片内部自带具名开关时隐藏右上角总开关，避免出现两个含义不清的开关。 */
  hideSwitch?: boolean
}>()
const emit = defineEmits<{ toggle: [enabled: boolean], configure: [] }>()
</script>

<template>
  <article class="farm-content-card group min-h-[184px] min-w-0 flex flex-col border border-[var(--surface-border)] rounded-lg bg-[var(--surface-1)] p-4 transition hover:border-[var(--theme-primary)] hover:shadow-sm">
    <div class="flex items-start justify-between gap-3">
      <div class="min-w-0 flex items-center gap-3">
        <span class="inline-grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-[var(--surface-2)] text-xl" :class="icon" />
        <div class="min-w-0">
          <h4 class="break-words text-[var(--theme-text)] font-semibold">
            {{ title }}
          </h4>
          <p class="mt-0.5 break-words text-xs text-[var(--muted-text)]">
            {{ description }}
          </p>
        </div>
      </div>
      <BaseSwitch v-if="!hideSwitch" :aria-label="title" :model-value="enabled" :disabled="disabled" @update:model-value="emit('toggle', !!$event)" />
    </div>
    <div class="mt-4 min-h-[56px] flex flex-wrap content-start gap-2">
      <span v-for="tag in tags" :key="tag" class="max-w-full break-words rounded-md bg-[var(--surface-2)] px-2.5 py-1 text-xs text-[var(--muted-text)]">{{ tag }}</span>
    </div>
    <slot name="extra" />
    <div class="mt-auto flex items-center justify-between gap-3 pt-4">
      <span class="min-w-0 flex items-center gap-1.5 text-xs text-[var(--muted-text)]">
        <span class="h-2 w-2 shrink-0 rounded-full" :class="enabled ? 'bg-[var(--ui-success)]' : 'bg-[var(--surface-3)]'" />
        {{ status }}
      </span>
      <BaseButton variant="primary" size="sm" :disabled="disabled" @click="emit('configure')">
        配置
      </BaseButton>
    </div>
  </article>
</template>
