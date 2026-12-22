<script setup lang="ts">
import { ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import BagPanel from '@/components/BagPanel.vue'
import FarmPanel from '@/components/FarmPanel.vue'
import PersonalResourceStrip from '@/components/PersonalResourceStrip.vue'
import TaskPanel from '@/components/TaskPanel.vue'
import FarmPageHeader from '@/components/ui/FarmPageHeader.vue'

type PersonalTab = 'farm' | 'bag' | 'task'

// 「宠物旅行」已移到「宠物」页（宠物小屋 → 宠物旅行页签），不再挂在这里。
// 宠物相关玩法统一收在宠物页，避免同一功能在两处入口。
const TABS: Array<{ key: PersonalTab, label: string, icon: string }> = [
  { key: 'farm', label: '我的农场', icon: 'i-carbon-sprout' },
  { key: 'bag', label: '我的背包', icon: 'i-carbon-box' },
  { key: 'task', label: '我的任务', icon: 'i-carbon-task' },
]

const route = useRoute()
const PERSONAL_TABS: PersonalTab[] = ['farm', 'bag', 'task']
const currentTab = ref<PersonalTab>(PERSONAL_TABS.includes(route.query.tab as PersonalTab) ? route.query.tab as PersonalTab : 'farm')

const tabPanels: Record<PersonalTab, any> = {
  farm: FarmPanel,
  bag: BagPanel,
  task: TaskPanel,
}

const visitedTabs = ref<PersonalTab[]>([currentTab.value])

watch(currentTab, (tab) => {
  if (!visitedTabs.value.includes(tab))
    visitedTabs.value.push(tab)
})
</script>

<template>
  <div class="personal-page">
    <FarmPageHeader title="我的农场" description="照看作物，整理背包，收下每一份成长。" icon="i-carbon-sprout" />
    <PersonalResourceStrip />
    <div class="personal-tabs" role="tablist" aria-label="个人板块">
      <button
        v-for="tab in TABS"
        :key="tab.key"
        class="personal-tab" role="tab"
        :class="{ 'is-active': currentTab === tab.key }"
        :aria-selected="currentTab === tab.key"
        @click="currentTab = tab.key"
      >
        <div class="flex items-center space-x-2">
          <div :class="tab.icon" class="text-lg" />
          <span>{{ tab.label }}</span>
        </div>
      </button>
    </div>

    <div class="personal-content">
      <div v-for="tab in visitedTabs" v-show="tab === currentTab" :key="tab">
        <component :is="tabPanels[tab]" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.personal-page {
  display: flex;
  flex-direction: column;
  gap: var(--stack-gap);
}
.personal-tabs {
  display: flex;
  gap: 8px;
  overflow-x: auto;
}
.personal-tab {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  min-height: 40px;
  padding: 8px 16px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  font-size: var(--text-footnote, 13px);
  font-weight: 500;
  color: var(--muted-text);
  transition:
    background 150ms,
    color 150ms;
}
.personal-tab:hover {
  color: var(--theme-primary);
  background: color-mix(in srgb, var(--theme-text) 6%, transparent);
}
.personal-tab.is-active {
  color: var(--theme-primary);
  background: var(--glass-fill-strong);
  box-shadow: var(--glass-edge), var(--glass-shadow-soft);
  font-weight: 600;
}
.personal-content {
  min-width: 0;
  padding-bottom: 16px;
}
:deep(.personal-panel) {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 16px;
}
:deep(.personal-panel__card) {
  min-width: 0;
  display: flex;
  flex-direction: column;
}
:deep(.personal-panel__scroll) {
  min-width: 0;
}
@media (max-width: 639px) {
  .personal-page {
    gap: 14px;
  }
  .personal-tabs {
    gap: 6px;
  }
  .personal-tab {
    min-height: 36px;
    padding: 6px 12px;
    font-size: var(--text-caption, 12px);
  }
  :deep(.personal-panel) {
    gap: 12px;
  }
}
</style>
