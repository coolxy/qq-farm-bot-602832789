<script setup lang="ts">
defineProps<{
  title: string
  description?: string
  icon?: string
  scene?: boolean
}>()
</script>

<template>
  <header class="farm-page-header" :class="{ 'farm-page-header--scene': scene }">
    <div class="farm-page-header-copy">
      <span v-if="icon" class="farm-page-header-icon" aria-hidden="true"><span :class="icon" /></span>
      <div class="min-w-0">
        <h1>{{ title }}</h1><p v-if="description">
          {{ description }}
        </p>
      </div>
    </div>
    <div v-if="$slots.default" class="farm-page-header-actions">
      <slot />
    </div>
  </header>
</template>

<style scoped>
.farm-page-header {
  display: flex;
  flex-shrink: 0;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 4px;
}
.farm-page-header-copy {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
}
.farm-page-header-icon {
  display: grid;
  place-items: center;
  flex-shrink: 0;
  width: 44px;
  height: 44px;
  border-radius: 14px;
  background: color-mix(in srgb, var(--theme-primary) 12%, transparent);
  color: var(--theme-primary);
  font-size: 22px;
}
.farm-page-header h1 {
  /* 整页唯一的大标题档 */
  font-size: var(--text-large-title, 34px);
  font-weight: 700;
  letter-spacing: -0.02em;
  line-height: 1.2;
  overflow-wrap: anywhere;
}
.farm-page-header p {
  margin-top: 4px;
  font-size: var(--text-footnote, 13px);
  line-height: 18px;
  color: var(--muted-text);
  overflow-wrap: anywhere;
}
.farm-page-header-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
@media (max-width: 639px) {
  .farm-page-header {
    gap: 12px;
  }
  .farm-page-header h1 {
    /* 窄屏跟着令牌走，同时用 clamp 防止超长标题撑破 320px */
    font-size: clamp(1.75rem, 6vw, var(--text-large-title, 34px));
  }
  .farm-page-header-icon {
    width: 40px;
    height: 40px;
    border-radius: 13px;
    font-size: var(--text-title, 20px);
  }
  .farm-page-header p {
    font-size: var(--text-footnote, 13px);
    line-height: 18px;
  }
}
.farm-page-header--scene {
  padding: 18px 22px;
  border: 1px solid var(--glass-border);
  border-radius: var(--ui-radius-card);
  background: var(--surface-1);
  box-shadow: var(--glass-shadow-soft);
  -webkit-backdrop-filter: var(--glass-blur);
  backdrop-filter: var(--glass-blur);
}
@media (max-width: 639px) {
  .farm-page-header--scene {
    padding: 14px 16px;
    border-radius: 24px;
  }
  .farm-page-header--scene .farm-page-header-actions {
    width: 100%;
  }
}
</style>
