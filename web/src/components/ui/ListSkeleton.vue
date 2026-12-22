<script setup lang="ts">
/**
 * 列表骨架屏（Lucian UX/UI Prompt #439 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#439）。
 *
 * 用和真实列表行同高同宽的灰块占位，一道光扫过；数据到了直接替换，不发生跳动。
 * 只做「若干行 + 头像 + 两行文字」这一种版式：好友、日志、图鉴这类列表都是这个结构。
 */
withDefaults(defineProps<{
  /** 渲染几行。 */
  rows?: number
  /** 每行右侧是否留一个按钮位。 */
  withAction?: boolean
  /** list = 一行行的列表；grid = 图鉴那种方块卡片网格。 */
  layout?: 'list' | 'grid'
}>(), {
  rows: 6,
  withAction: true,
  layout: 'list',
})
</script>

<template>
  <div class="list-skeleton" :class="`is-${layout}`" role="status" aria-label="正在加载">
    <div v-for="row in rows" :key="row" class="list-skeleton__row">
      <i class="list-skeleton__avatar" />
      <div class="list-skeleton__lines">
        <i class="list-skeleton__line list-skeleton__line--title" />
        <i class="list-skeleton__line list-skeleton__line--sub" />
      </div>
      <i v-if="withAction" class="list-skeleton__action" />
    </div>
    <span class="list-skeleton__sr">正在加载</span>
  </div>
</template>

<style scoped>
.list-skeleton {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.list-skeleton__row {
  display: flex;
  align-items: center;
  gap: 12px;
  height: 64px;
  padding: 10px 14px;
  border: 1px solid var(--surface-border);
  border-radius: var(--ui-radius-control);
  background: var(--surface-1);
}
.list-skeleton__row > i,
.list-skeleton__lines i {
  display: block;
  background-color: var(--surface-3);
  background-image: linear-gradient(
    100deg,
    transparent 30%,
    color-mix(in srgb, #ffffff 75%, transparent) 50%,
    transparent 70%
  );
  background-repeat: no-repeat;
  background-size: 220% 100%;
  animation: list-skeleton-sh 1.25s ease-in-out infinite;
}
.list-skeleton__avatar {
  width: 38px;
  height: 38px;
  flex: none;
  border-radius: 50%;
}
.list-skeleton__lines {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
  gap: 7px;
}
.list-skeleton__line {
  height: 11px;
  border-radius: 6px;
}
.list-skeleton__line--title {
  width: 32%;
}
.list-skeleton__line--sub {
  width: 56%;
}
.list-skeleton__action {
  width: 76px;
  height: 30px;
  flex: none;
  border-radius: 999px;
}
.list-skeleton__sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
/* 图鉴那种方块卡片网格：与 .book-section__grid 的列宽保持一致 */
.list-skeleton.is-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(112px, 1fr));
  gap: 10px;
}
.list-skeleton.is-grid .list-skeleton__row {
  display: block;
  height: 0;
  padding: 0 0 100%;
  border-radius: var(--ui-radius-inner, 14px);
  background-color: var(--surface-3);
  background-image: linear-gradient(
    100deg,
    transparent 30%,
    color-mix(in srgb, #ffffff 75%, transparent) 50%,
    transparent 70%
  );
  background-repeat: no-repeat;
  background-size: 220% 100%;
  animation: list-skeleton-sh 1.25s ease-in-out infinite;
  overflow: hidden;
}
.list-skeleton.is-grid .list-skeleton__avatar,
.list-skeleton.is-grid .list-skeleton__lines,
.list-skeleton.is-grid .list-skeleton__action {
  display: none;
}
@keyframes list-skeleton-sh {
  from {
    background-position: 130% 0;
  }
  to {
    background-position: -30% 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .list-skeleton__row > i,
  .list-skeleton__lines i {
    animation: none;
    background-image: none;
  }
}
@media (max-width: 639px) {
  .list-skeleton__action {
    width: 48px;
  }
}
</style>
