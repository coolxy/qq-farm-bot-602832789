<script setup lang="ts">
import type { PageTabOption } from '@/components/PageTabs.vue'
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import CollectionsPanel from '@/components/CollectionsPanel.vue'
import IllustratedPanel from '@/components/IllustratedPanel.vue'
import MutationCatalogPanel from '@/components/MutationCatalogPanel.vue'
import PageTabs from '@/components/PageTabs.vue'
import FarmPageHeader from '@/components/ui/FarmPageHeader.vue'

type BookTab = 'crop' | 'mutant' | 'collection' | 'catalog'
const pageTabs: PageTabOption<BookTab>[] = [
  { value: 'crop', label: '作物图鉴', icon: 'i-carbon-sprout' },
  { value: 'mutant', label: '超变图鉴', icon: 'i-carbon-gem' },
  { value: 'collection', label: '藏品', icon: 'i-carbon-trophy' },
  { value: 'catalog', label: '变异宝典', icon: 'i-carbon-catalog' },
]
const route = useRoute()
const router = useRouter()
const currentTab = computed<BookTab>({
  get: () => route.query.tab === 'mutant' || route.query.tab === 'collection' || route.query.tab === 'catalog' ? route.query.tab : 'crop',
  set: tab => void router.replace({ query: { ...route.query, tab: tab === 'crop' ? undefined : tab } }),
})
</script>

<template>
  <div class="page-stack">
    <FarmPageHeader title="图鉴" description="作物、超变与藏品，都记在这里。" icon="i-carbon-book" />
    <PageTabs v-model:value="currentTab" :tabs="pageTabs" />
    <CollectionsPanel v-if="currentTab === 'collection'" />
    <MutationCatalogPanel v-else-if="currentTab === 'catalog'" />
    <IllustratedPanel v-else :book-type="currentTab" />
  </div>
</template>
