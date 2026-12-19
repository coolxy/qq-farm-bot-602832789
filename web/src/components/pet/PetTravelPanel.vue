<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, ref } from 'vue'
import EvolutionTravelPanel from '@/components/pet/travel/TravelPanel.vue'
import { useAccountStore } from '@/stores/account'

const accountStore = useAccountStore()
const { currentAccountId } = storeToRefs(accountStore)
const panel = ref<InstanceType<typeof EvolutionTravelPanel> | null>(null)
const busy = computed(() => panel.value?.busy === true)

function refresh(resetPolicy = false) {
  return panel.value?.refresh(resetPolicy)
}

defineExpose({ refresh, busy })
</script>

<template>
  <div v-if="currentAccountId" class="pet-travel-panel">
    <EvolutionTravelPanel
      ref="panel"
      :key="String(currentAccountId)"
      :account-id="String(currentAccountId)"
    />
  </div>
  <div v-else class="pet-travel-empty">
    请先选择账号
  </div>
</template>

<style scoped>
.pet-travel-panel {
  display: flex;
  min-width: 0;
  min-height: 0;
  flex: 1 1 auto;
}
.pet-travel-panel :deep(.travel) {
  min-width: 0;
  min-height: 0;
  flex: 1 1 auto;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.pet-travel-empty {
  display: flex;
  min-height: 12rem;
  align-items: center;
  justify-content: center;
  color: var(--ui-muted);
}
</style>
