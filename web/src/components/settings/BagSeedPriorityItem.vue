<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseCheckbox from '@/components/ui/BaseCheckbox.vue'
import BaseCheckboxGroup from '@/components/ui/BaseCheckboxGroup.vue'

export interface BagSeedPriorityItemSeed {
  seedId: number
  name: string
  count: number
  requiredLevel: number
  plantSize: number
  image?: string
}

const props = defineProps<{
  seed: BagSeedPriorityItemSeed
  index: number
  landTypes?: string[]
  landTypeOptions: Array<{ label: string, value: string }>
  dragging: boolean
  canMoveUp: boolean
  canMoveDown: boolean
}>()

const emit = defineEmits<{
  'moveUp': []
  'moveDown': []
  'update:landTypes': [value: string[]]
  'dragStart': [event: DragEvent]
  'dragEnd': []
  'dragOver': [event: DragEvent]
  'drop': [event: DragEvent]
}>()

const chevronUpIconClass = 'i-carbon-chevron-up'
const chevronDownIconClass = 'i-carbon-chevron-down'

const imageFailed = ref(false)
const editing = ref(false)

// 勾满全部类型和一个都不勾都等价于不限制，不在界面上保留这两种中间态。
const restricted = computed(() => {
  const count = props.landTypes?.length ?? 0
  return count > 0 && count < props.landTypeOptions.length
})

const restrictionLabel = computed(() => {
  if (!restricted.value)
    return '不限制'
  const labels = props.landTypeOptions
    .filter(option => props.landTypes?.includes(option.value))
    .map(option => option.label)
  return `仅种 ${labels.join('、')}`
})

watch(restricted, (value) => {
  if (!value)
    editing.value = false
})

function handleLandTypesChange(value: (string | number)[]) {
  const next = value.map(String)
  emit('update:landTypes', next.length === props.landTypeOptions.length ? [] : next)
}
</script>

<template>
  <div
    class="flex flex-col gap-2 border cartoon-card border-[color-mix(in_srgb,var(--ui-warning-fill)_40%,transparent)] rounded-xl bg-[var(--surface-1)] px-3 py-2.5"
    :class="{ 'opacity-60 ring-2 ring-[color-mix(in_srgb,var(--ui-warning-fill)_40%,transparent)]': dragging }"
    draggable="true"
    @dragstart="emit('dragStart', $event)"
    @dragend="emit('dragEnd')"
    @dragover.prevent="emit('dragOver', $event)"
    @drop="emit('drop', $event)"
  >
    <div class="flex items-center gap-2">
      <div class="h-9 w-9 flex shrink-0 items-center justify-center rounded-lg bg-[var(--ui-warning-soft)] text-xs text-[var(--ui-warning)] font-bold">
        {{ index + 1 }}
      </div>
      <div class="h-9 w-9 flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[var(--ui-warning-soft)]">
        <img
          v-if="seed.image && !imageFailed"
          :src="seed.image"
          :alt="`${seed.name}种子`"
          class="h-9 w-9 object-contain"
          loading="lazy"
          @error="imageFailed = true"
        >
        <span v-else class="i-carbon-sprout text-lg text-[var(--ui-warning)]" />
      </div>
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-1.5">
          <div class="truncate text-sm text-[var(--theme-text)] font-semibold">
            {{ seed.name }}
          </div>
          <span class="shrink-0 rounded bg-[var(--ui-warning-soft)] px-1.5 py-0.5 text-[10px] text-[var(--ui-warning)] font-semibold">
            {{ seed.plantSize }}x{{ seed.plantSize }}
          </span>
        </div>
        <div class="mt-0.5 text-xs text-[var(--muted-text)]">
          库存 {{ seed.count }} · {{ seed.requiredLevel }} 级 · ID {{ seed.seedId }}
        </div>
      </div>
      <div class="flex shrink-0 flex-col gap-2">
        <BaseButton variant="ghost" size="sm" :disabled="!canMoveUp" title="上移" aria-label="上移" circle @click="emit('moveUp')">
          <span :class="chevronUpIconClass" />
        </BaseButton>
        <BaseButton variant="ghost" size="sm" :disabled="!canMoveDown" title="下移" aria-label="下移" circle @click="emit('moveDown')">
          <span :class="chevronDownIconClass" />
        </BaseButton>
      </div>
    </div>

    <div class="border-t border-[color-mix(in_srgb,var(--ui-warning-fill)_40%,transparent)] pt-2" @mousedown.stop>
      <button
        type="button"
        class="w-full flex items-center justify-between gap-2 rounded text-left text-xs"
        :class="restricted ? 'text-[var(--ui-warning)] font-medium' : 'text-[var(--muted-text)]'"
        @click="editing = !editing"
      >
        <span class="truncate">土地：{{ restrictionLabel }}</span>
        <span class="shrink-0" :class="editing ? chevronUpIconClass : chevronDownIconClass" />
      </button>
      <div v-if="editing" class="mt-2">
        <BaseCheckboxGroup
          :model-value="landTypes ?? []"
          @update:model-value="value => handleLandTypesChange(value ?? [])"
        >
          <div class="grid grid-cols-2 gap-1.5">
            <BaseCheckbox
              v-for="option in landTypeOptions"
              :key="option.value"
              :value="option.value"
            >
              <span class="text-xs">{{ option.label }}</span>
            </BaseCheckbox>
          </div>
        </BaseCheckboxGroup>
        <p class="mt-1.5 text-[11px] text-[var(--muted-text)]">
          不勾或勾满即为不限制。
        </p>
      </div>
    </div>
  </div>
</template>
