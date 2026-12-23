<script setup lang="ts">
import { NCard } from 'naive-ui/es/card'
import { NModal } from 'naive-ui/es/modal'
import BaseButton from '@/components/ui/BaseButton.vue'

const props = defineProps<{
  show: boolean
  title?: string
  message?: string
  confirmText?: string
  cancelText?: string
  type?: 'danger' | 'primary'
  isAlert?: boolean
  loading?: boolean
}>()

const emit = defineEmits<{
  (e: 'confirm'): void
  (e: 'cancel'): void
  (e: 'close'): void
}>()

function handleShowChange(show: boolean) {
  if (!show && !props.loading) {
    emit('cancel')
    emit('close')
  }
}
</script>

<template>
  <NModal
    :show="show"
    :mask-closable="!loading"
    :close-on-esc="!loading"
    :auto-focus="false"
    :class="{ 'confirm-modal--sheet': !isAlert }"
    @update:show="handleShowChange"
  >
    <NCard
      class="confirm-card"
      role="dialog"
      aria-modal="true"
      :bordered="false"
      :title="title || '确认操作'"
      size="medium"
    >
      <p v-if="message !== ''" class="confirm-card__message">
        {{ message ?? '确定要执行此操作吗？' }}
      </p>
      <slot />
      <template #footer>
        <div class="flex justify-end gap-2">
          <BaseButton
            v-if="!isAlert"
            variant="secondary"
            :disabled="loading"
            @click="emit('cancel')"
          >
            {{ cancelText || '取消' }}
          </BaseButton>
          <BaseButton
            :variant="type === 'danger' ? 'danger' : 'primary'"
            :loading="loading"
            @click="emit('confirm')"
          >
            {{ confirmText || '确定' }}
          </BaseButton>
        </div>
      </template>
    </NCard>
  </NModal>
</template>

<style scoped>
.confirm-card {
  width: min(420px, calc(100vw - 32px));
}

.confirm-card__message {
  margin: 0;
  white-space: pre-line;
  color: var(--n-text-color);
  line-height: 1.65;
}

/*
 * 手机端把确认弹窗改成从底部升起的抽屉（Lucian #336 的三档底部抽屉简化版）。
 * 只取「从底边升起 + 顶部抓握条」这两个特征：三档拖拽在这个尺寸上收益不大，
 * 反而和「确认 / 取消」这种一步到位的交互打架。
 * 桌面端与 alert（只告知、无取消）保持原来的居中卡片。
 */
@media (max-width: 639px) {
  :global(.confirm-modal--sheet.n-modal) {
    align-items: flex-end;
    padding: 0;
  }

  .confirm-card {
    width: 100%;
    max-width: 100%;
    border-radius: var(--ui-radius-card) var(--ui-radius-card) 0 0 !important;
    padding-bottom: calc(12px + env(safe-area-inset-bottom));
    animation: confirm-sheet-up 0.32s cubic-bezier(0.2, 0.8, 0.2, 1);
  }

  /* 顶部抓握条：告诉用户这是可以从底部收起的面板 */
  .confirm-card::before {
    content: '';
    display: block;
    width: 44px;
    height: 4px;
    margin: 0 auto 12px;
    border-radius: 2px;
    background: var(--surface-border-strong);
  }
}

@keyframes confirm-sheet-up {
  from {
    transform: translateY(24px);
    opacity: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .confirm-card {
    animation: none;
  }
}
</style>
