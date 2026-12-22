<script setup lang="ts">
import type { BuyDialogItem } from '@/components/commerce/ShopBuyDialog.vue'
import type { ActivityPetDto, PetShopGoodsDto } from '@/stores/commerce'
import { NCard } from 'naive-ui/es/card'
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref, watch } from 'vue'
import CommerceItemImage from '@/components/commerce/CommerceItemImage.vue'
import RarityStars from '@/components/commerce/RarityStars.vue'
import ShopBuyDialog from '@/components/commerce/ShopBuyDialog.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useAccountStore } from '@/stores/account'
import { useCommerceStore } from '@/stores/commerce'
import { useToastStore } from '@/stores/toast'

const accountStore = useAccountStore()
const commerceStore = useCommerceStore()
const toast = useToastStore()
const { currentAccountId } = storeToRefs(accountStore)
const { petDecor, petDecorLoading, purchasingGoodsId, error, notice } = storeToRefs(commerceStore)

// 宠物装扮：服务端 /api/pet-decor 只下发装扮/时装，不含犬只(看护页)与食物(旅行页)。
// 前端不再做 filter 隐藏——数据源本身就是纯装扮。
const skins = computed<PetShopGoodsDto[]>(() => petDecor.value?.skins || [])
const fashion = computed<ActivityPetDto[]>(() => petDecor.value?.fashion || [])
const fashionGroups = computed(() => {
  const groups: Record<string, ActivityPetDto[]> = {}
  for (const p of fashion.value) {
    const key = p.source || p.acquire || '其他'
    ;(groups[key] ||= []).push(p)
  }
  return groups
})

// 购买确认弹窗（在售装扮皮肤）
const buyShow = ref(false)
const buyItem = ref<BuyDialogItem | null>(null)
const buyGoods = ref<PetShopGoodsDto | null>(null)
function openBuy(g: PetShopGoodsDto) {
  buyGoods.value = g
  buyItem.value = {
    key: `pet-decor-${g.id}`,
    name: g.name,
    image: g.image,
    rarity: g.rarity,
    rarityColor: g.rarityColor,
    price: g.price,
    currencyName: g.currency?.name || '金币',
    currencyImage: g.currency?.image || '',
    limitRemaining: g.limitCount ? Math.max(0, g.limitCount - g.bought) : null,
    owned: g.owned,
  }
  buyShow.value = true
}
async function confirmBuy(count: number) {
  const id = String(currentAccountId.value || '')
  const g = buyGoods.value
  if (!id || !g)
    return
  const ok = await commerceStore.buyShopGoods(id, 3, g, count)
  if (ok) {
    toast.success(`购买成功：${g.name}`)
    buyShow.value = false
  }
  else {
    toast.error(error.value || '购买失败')
  }
}

function load() {
  const id = String(currentAccountId.value || '')
  if (!id)
    return
  void commerceStore.fetchPetDecor(id)
}
watch(currentAccountId, load)
onMounted(load)
</script>

<template>
  <div class="petshop-panel page-stack">
    <NCard size="small" class="petshop-head">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div class="text-base font-semibold">
            宠物装扮
          </div>
          <div class="mt-1 text-xs opacity-70">
            装扮皮肤 · 品质星级 · 货币图标 · 活动限时获取 · 数据来自游戏实时读取
          </div>
        </div>
        <BaseButton variant="secondary" size="sm" :loading="petDecorLoading" :disabled="!currentAccountId" @click="load">
          刷新
        </BaseButton>
      </div>
    </NCard>

    <div v-if="notice && !error" class="petshop-notice">
      {{ notice }}
    </div>

    <EmptyState v-if="!currentAccountId" title="请先选择账号" description="宠物装扮按当前账号读取" icon="i-carbon-user-avatar" />
    <EmptyState v-else-if="error" title="宠物装扮加载失败" :description="error" icon="i-carbon-warning" tone="error" />
    <EmptyState
      v-else-if="!petDecorLoading && skins.length === 0 && fashion.length === 0"
      title="暂无宠物装扮" description="该账号当前没有可见的宠物装扮或时装" icon="i-carbon-paint-brush"
    />

    <!-- 在售装扮皮肤（可购买） -->
    <NCard v-if="skins.length > 0" size="small" class="petshop-section">
      <template #header>
        <div class="flex items-center gap-2">
          <span class="font-semibold">宠物装扮</span>
          <span class="text-xs opacity-50">· {{ skins.length }} 件</span>
        </div>
      </template>
      <div class="pet-grid">
        <div v-for="g in skins" :key="g.id" class="pet-item" :class="{ 'pet-item--owned': g.owned }">
          <CommerceItemImage :src="g.image" :alt="g.name" size="lg" />
          <div class="pet-item__name" :title="g.name">
            {{ g.name }}
          </div>
          <RarityStars :rarity="g.rarity" :color="g.rarityColor" />
          <div class="pet-item__price">
            <CommerceItemImage :src="g.currency?.image || ''" :alt="g.currency?.name || '金币'" size="sm" />
            <span>{{ g.price.toLocaleString() }}</span>
            <del v-if="g.originalPrice">{{ g.originalPrice.toLocaleString() }}</del>
          </div>
          <div class="pet-item__tag">
            <span v-if="g.owned" class="owned">✓ 已拥有</span>
            <span v-else-if="!g.unlocked" class="locked">未解锁</span>
          </div>
          <BaseButton v-if="!g.owned && g.unlocked" size="sm" class="pet-item__buy" :disabled="!!purchasingGoodsId" :loading="purchasingGoodsId === g.id" @click="openBuy(g)">
            购买
          </BaseButton>
        </div>
      </div>
    </NCard>

    <!-- 活动限时获取时装（小程序同款）：比熊时装等，按活动来源分组 -->
    <NCard v-for="(items, source) in fashionGroups" :key="source" size="small" class="petshop-section activity-section">
      <template #header>
        <div class="flex items-center gap-2">
          <span class="font-semibold">活动限时获取 · {{ source }}</span>
          <span class="text-xs opacity-60">{{ items.length }} 件</span>
        </div>
      </template>
      <div class="pet-grid">
        <div v-for="p in items" :key="p.itemId" class="pet-item activity-pet" :title="p.desc">
          <CommerceItemImage :src="p.image" :alt="p.name" size="lg" />
          <div class="pet-item__name" :title="p.name">
            {{ p.name }}
          </div>
          <RarityStars :rarity="p.rarity" :color="p.rarityColor" />
          <div class="pet-item__tag">
            <span class="activity-badge">{{ p.acquire || '活动获取' }}</span>
          </div>
          <div class="pet-item__cond">
            时装
          </div>
        </div>
      </div>
    </NCard>

    <ShopBuyDialog v-model:show="buyShow" :item="buyItem" :pending="!!purchasingGoodsId" @confirm="confirmBuy" />
  </div>
</template>

<style scoped>
.petshop-panel {
  min-width: 0;
  /* 本地布局：Pet.vue 在桌面端把整页设为 lg:overflow-hidden（上游父级自己滚动），
     所以滚动必须由面板根容器承担，否则内容被裁掉无法下滑。 */
  min-height: 0;
  flex: 1 1 auto;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.petshop-head {
  margin-bottom: 12px;
}
.petshop-notice {
  margin-bottom: 12px;
  padding: 8px 12px;
  border-radius: 8px;
  font-size: var(--text-caption, 12px);
  color: var(--theme-primary);
  background: color-mix(in srgb, var(--theme-primary) 10%, transparent);
}
.petshop-section {
  margin-bottom: 12px;
}
.pet-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
  gap: 12px;
}
.pet-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  padding: 10px 6px;
  border: 1px solid var(--surface-border);
  border-radius: 10px;
  text-align: center;
}
.pet-item--owned {
  border-color: var(--theme-primary);
  background: color-mix(in srgb, var(--theme-primary) 8%, transparent);
}
.pet-item__name {
  font-size: var(--text-caption, 12px);
  font-weight: 600;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pet-item__price {
  display: flex;
  align-items: center;
  gap: 3px;
  font-size: var(--text-caption, 12px);
  color: var(--ui-warning, #e0a33e);
}
.pet-item__price del {
  font-size: var(--text-caption, 12px);
  opacity: 0.5;
}
.pet-item__tag {
  font-size: var(--text-caption, 12px);
}
.pet-item__tag .owned {
  color: var(--theme-primary);
  font-weight: 600;
}
.pet-item__tag .locked {
  color: var(--ui-danger);
}
.pet-item__buy {
  margin-top: 2px;
}
.pet-item__cond {
  font-size: var(--text-caption, 12px);
  opacity: 0.55;
}
.activity-section {
  border-left: 3px solid #b874d6;
}
.activity-pet {
  opacity: 0.9;
}
.pet-item__tag .activity-badge {
  display: inline-block;
  padding: 1px 6px;
  border-radius: 8px;
  font-size: var(--text-caption, 12px);
  color: #fff;
  background: linear-gradient(135deg, #b874d6, #7d5bd0);
}
</style>
