<script setup lang="ts">
import type { PageTabOption } from '@/components/PageTabs.vue'
import { useIntervalFn } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import DecorPanel from '@/components/commerce/DecorPanel.vue'
import MallCatalogPanel from '@/components/commerce/MallCatalogPanel.vue'
import MysteryArrivalBanner from '@/components/commerce/MysteryArrivalBanner.vue'
import MysteryShopPanel from '@/components/commerce/MysteryShopPanel.vue'
import RareShopPanel from '@/components/commerce/RareShopPanel.vue'
import PageTabs from '@/components/PageTabs.vue'
import FarmPageHeader from '@/components/ui/FarmPageHeader.vue'
import { useAccountStore } from '@/stores/account'
import { useCommerceStore } from '@/stores/commerce'

type MallTab = 'mall' | 'svip' | 'mystery' | 'limited' | 'props' | 'rare' | 'decor'
const TAB_KEYS: MallTab[] = ['mall', 'limited', 'props', 'mystery', 'rare', 'svip', 'decor']
/** 直接打开 /game-mall 时的默认页签；侧栏「农场商城」入口由 menuLink 带 ?tab=mystery 打开神秘商人。 */
const DEFAULT_TAB: MallTab = 'mall'

const route = useRoute()
const router = useRouter()
const accountStore = useAccountStore()
const commerceStore = useCommerceStore()
const { currentAccountId } = storeToRefs(accountStore)
const { purchasingGoodsId, mysteryPurchasing, rareRefreshing, rarePurchasingIndex } = storeToRefs(commerceStore)
const tabs: Array<{ key: MallTab, label: string, icon: string }> = [
  { key: 'mall', label: '游戏商城', icon: 'i-carbon-shopping-bag' },
  { key: 'limited', label: '限时商店', icon: 'i-carbon-timer' },
  { key: 'props', label: '道具商店', icon: 'i-carbon-store' },
  { key: 'mystery', label: '神秘商人', icon: 'i-carbon-store' },
  { key: 'rare', label: '稀有商店', icon: 'i-carbon-flash' },
  { key: 'svip', label: 'SVIP 专属商城', icon: 'i-carbon-diamond-outline' },
  // 场景装扮（上游 PR #20）排在末位：不挤掉「侧栏入口默认打开神秘商人」的第 4 位约定。
  { key: 'decor', label: '场景装扮', icon: 'i-carbon-paint-brush' },
]
const activeTab = computed<MallTab>(() => {
  const tab = route.query.tab
  return typeof tab === 'string' && (TAB_KEYS as string[]).includes(tab) ? tab as MallTab : DEFAULT_TAB
})
const purchasing = computed(() => purchasingGoodsId.value !== null || mysteryPurchasing.value || rareRefreshing.value || rarePurchasingIndex.value !== null)
const pageTabs = computed<PageTabOption<MallTab>[]>(() => tabs.map(tab => ({
  value: tab.key,
  label: tab.label,
  icon: tab.icon,
  disabled: purchasing.value && activeTab.value !== tab.key,
})))

// 旧链接兼容：宠物商店已合并进「宠物 → 宠物装扮」页签（本地无「个人 → 宠物」子页），自动跳转过去。
watch(() => route.query.tab, (tab) => {
  if (tab === 'petshop') {
    void router.replace({ path: '/pet', query: { tab: 'shop' } })
  }
}, { immediate: true })

function selectTab(tab: MallTab) {
  if (purchasing.value || tab === activeTab.value)
    return
  router.replace({ query: { ...route.query, tab: tab === DEFAULT_TAB ? undefined : tab }, hash: route.hash })
}

/** 来访横幅常驻商城页顶部；停在其它页签时也要能读到当前来访与购买状态。 */
function refreshMysteryBanner() {
  const id = String(currentAccountId.value || '').trim()
  if (!id)
    return
  void commerceStore.fetchMystery(id)
  void commerceStore.fetchMysteryHistory(id)
}

onMounted(() => {
  if (activeTab.value !== 'mystery')
    refreshMysteryBanner()
})
watch(currentAccountId, () => refreshMysteryBanner())
useIntervalFn(() => {
  if (activeTab.value !== 'mystery')
    refreshMysteryBanner()
}, 30000)
</script>

<template>
  <div class="mall-page page-stack">
    <FarmPageHeader title="游戏商城" description="神秘商人、限时商店与道具，一处买齐。" icon="i-carbon-shopping-bag" />
    <PageTabs :value="activeTab" :tabs="pageTabs" @update:value="selectTab" />

    <MysteryArrivalBanner @go="selectTab('mystery')" />

    <MysteryShopPanel v-if="activeTab === 'mystery'" />
    <RareShopPanel v-else-if="activeTab === 'rare'" />
    <DecorPanel v-else-if="activeTab === 'decor'" />
    <MallCatalogPanel v-else :slot-type="activeTab === 'svip' ? 4 : activeTab === 'limited' ? 5 : 1" :props-shop="activeTab === 'props'" />
  </div>
</template>

<style scoped>
.mall-page {
  min-height: 100%;
  color: var(--ui-ink);
}
</style>
