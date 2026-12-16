<script setup lang="ts">
import { storeToRefs } from 'pinia'
import EvolutionTravelPanel from '@/components/pet/travel/TravelPanel.vue'
import { useAccountStore } from '@/stores/account'

const accountStore = useAccountStore()
const { currentAccountId } = storeToRefs(accountStore)
</script>

<template>
  <EvolutionTravelPanel
    v-if="currentAccountId"
    :key="String(currentAccountId)"
    :account-id="String(currentAccountId)"
  />
  <div v-else class="pet-travel-empty">
    请先选择账号
  </div>
</template>

<style scoped>
.pet-travel-empty {
  display: flex;
  min-height: 12rem;
  align-items: center;
  justify-content: center;
  color: var(--ui-muted);
}
</style>
