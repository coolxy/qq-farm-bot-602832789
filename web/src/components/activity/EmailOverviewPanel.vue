<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import api from '@/api'

// 邮箱概览（只读）：读取 /api/email/overview，展示两盒邮件的未领数量与最近邮件。
// 只做读取，不触发任何领取写操作。
const props = defineProps<{ accountId: string }>()
const emit = defineEmits<{ back: [] }>()
const data = ref<any>(null)
const loading = ref(false)
const error = ref('')
const turn = ref(0)

const boxes = computed<any[]>(() => data.value?.boxes || [])
const totalClaimable = computed(() => boxes.value.reduce((sum, box) => sum + (Number(box.claimable) || 0), 0))
const BOX_LABELS: Record<number, string> = { 1: '系统邮件', 2: '奖励邮件' }

function fmtTime(ms: number) {
  if (!ms)
    return ''
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

async function load() {
  if (!props.accountId || loading.value)
    return
  const my = ++turn.value
  loading.value = true
  error.value = ''
  try {
    const { data: res } = await api.get('/api/email/overview', { headers: { 'x-account-id': props.accountId }, timeout: 60000 })
    if (my !== turn.value)
      return
    if (res?.ok !== true)
      throw new Error(res?.error || '邮箱读取失败')
    data.value = res.data
  }
  catch (cause: any) {
    if (my === turn.value)
      error.value = cause?.response?.data?.error || cause?.message || '邮箱读取失败'
  }
  finally {
    if (my === turn.value)
      loading.value = false
  }
}
// 账号切换时重读；首次挂载即拉取。
watch(() => props.accountId, () => {
  void load()
})
onMounted(() => {
  void load()
})
defineExpose({ load })
</script>

<template>
  <section class="email-overview" aria-label="邮箱概览">
    <header class="email-overview__head">
      <button type="button" class="email-overview__back" aria-label="返回活动列表" @click="emit('back')">
        <span class="i-carbon-arrow-left" aria-hidden="true" />
      </button>
      <div class="email-overview__titles">
        <h2>邮箱概览</h2>
        <p>{{ totalClaimable > 0 ? `共 ${totalClaimable} 封可领取` : '当前没有可领取的邮件' }}</p>
      </div>
      <button type="button" class="email-overview__btn" :disabled="loading" @click="load">
        {{ loading ? '读取中…' : '刷新邮箱' }}
      </button>
    </header>
    <p v-if="error" class="email-overview__error" role="alert">
      {{ error }}
    </p>
    <div class="email-overview__grid">
      <article v-for="box in boxes" :key="box.boxType" class="email-overview__card">
        <div class="email-overview__card-head">
          <span class="i-carbon-email" aria-hidden="true" />
          <strong>{{ BOX_LABELS[box.boxType] || `邮箱 ${box.boxType}` }}</strong>
          <span class="email-overview__count">{{ box.ok ? `可领 ${box.claimable} / 共 ${box.total}` : '读取失败' }}</span>
        </div>
        <p v-if="!box.ok" class="email-overview__box-error">
          {{ box.error }}
        </p>
        <ul v-else-if="box.emails.length" class="email-overview__list">
          <li v-for="mail in box.emails" :key="mail.id">
            <span class="email-overview__title" :title="mail.title">{{ mail.title }}</span>
            <span v-if="mail.hasReward && !mail.claimed" class="email-overview__tag">可领</span>
            <span v-else-if="mail.claimed" class="email-overview__tag is-muted">已领</span>
            <time class="email-overview__time">{{ fmtTime(mail.sentAt) }}</time>
          </li>
        </ul>
        <p v-else class="email-overview__empty">
          暂无邮件
        </p>
      </article>
    </div>
  </section>
</template>

<style scoped>
.email-overview {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.email-overview__head {
  display: flex;
  align-items: center;
  gap: 12px;
}
.email-overview__back {
  flex: none;
  display: inline-grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border: 1px solid var(--surface-border);
  border-radius: 999px;
  background: var(--surface-2, #f1f5f9);
  color: var(--theme-text);
  font-size: 16px;
  cursor: pointer;
}
.email-overview__titles {
  flex: 1;
  min-width: 0;
}
.email-overview__head h2 {
  font-size: var(--text-headline, 17px);
  font-weight: 700;
  color: var(--theme-text);
}
.email-overview__head p {
  margin-top: 2px;
  font-size: var(--text-footnote, 13px);
  color: var(--muted-text);
}
.email-overview__btn {
  flex: none;
  padding: 7px 14px;
  border: 1px solid var(--surface-border);
  border-radius: var(--ui-radius-control, 10px);
  background: var(--surface-2, #f1f5f9);
  color: var(--theme-text);
  font-size: var(--text-footnote, 13px);
  font-weight: 600;
  cursor: pointer;
}
.email-overview__btn:disabled {
  opacity: 0.6;
  cursor: default;
}
.email-overview__error {
  color: var(--ui-danger, #e03131);
  font-size: var(--text-footnote, 13px);
}
.email-overview__grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 20rem), 1fr));
  gap: 12px;
}
.email-overview__card {
  padding: 12px 14px;
  border: 1px solid var(--surface-border);
  border-radius: var(--ui-radius-card);
  background: var(--surface-1);
}
.email-overview__card-head {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: var(--text-footnote, 13px);
  color: var(--theme-text);
}
.email-overview__card-head strong {
  flex: 1;
}
.email-overview__count {
  font-size: var(--text-caption, 12px);
  color: var(--muted-text);
  font-variant-numeric: tabular-nums;
}
.email-overview__list {
  margin-top: 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.email-overview__list li {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: var(--text-footnote, 13px);
}
.email-overview__title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--theme-text);
}
.email-overview__tag {
  flex: none;
  padding: 0 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--ui-success, #2f9e44) 16%, transparent);
  color: var(--ui-success, #2f9e44);
  font-size: 11px;
  font-weight: 600;
}
.email-overview__tag.is-muted {
  background: var(--surface-2, #f1f5f9);
  color: var(--muted-text);
}
.email-overview__time {
  flex: none;
  font-size: var(--text-caption, 12px);
  color: var(--muted-text);
  font-variant-numeric: tabular-nums;
}
.email-overview__box-error {
  margin-top: 10px;
  font-size: var(--text-caption, 12px);
  color: var(--ui-danger, #e03131);
}
.email-overview__empty {
  margin-top: 10px;
  font-size: var(--text-caption, 12px);
  color: var(--muted-text);
}
</style>
