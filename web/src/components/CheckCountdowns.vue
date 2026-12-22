<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core'
import { computed, ref } from 'vue'
import RollingDigits from '@/components/ui/RollingDigits.vue'
import { useStatusStore } from '@/stores/status'
import { formatDuration } from '@/utils/duration'

const props = defineProps<{ ranch?: boolean }>()
const store = useStatusStore()
const now = ref(Date.now())
useIntervalFn(() => {
  now.value = Date.now()
}, 1000)
const status = computed(() => store.currentStatusReady ? store.status : null)
const checks = computed(() => props.ranch ? status.value?.ranchNextChecks : status.value?.nextChecks)
const helpExpCapped = computed(() => checks.value?.helpExpCapped === true)
function remaining(seconds: number) {
  const elapsed = Math.max(0, Math.floor((now.value - store.statusReceivedAt) / 1000))
  return Math.max(0, Number(seconds || 0) - elapsed)
}
function countdown(seconds: number, enabled: boolean | undefined, steal = false) {
  if (status.value && !status.value.connection?.connected)
    return '账号未登录'
  if (!checks.value)
    return '--:--:--'
  if (enabled === false)
    return '已关闭'
  if (steal && checks.value.stealScheduled === false)
    return '等待调度'
  if (seconds == null || !Number.isFinite(Number(seconds)))
    return '--:--:--'
  const left = remaining(seconds)
  if (steal && checks.value.stealPending) {
    if (props.ranch)
      return left ? `采摘重试 ${formatDuration(left)}` : '正在检查货架...'
    return left ? `抢收重试 ${formatDuration(left)}` : '正在抢收...'
  }
  return left ? formatDuration(left) : '检查中...'
}
const nextHarvest = computed(() => {
  const seconds = checks.value?.harvestRemainSec
  if (!status.value?.connection?.connected || seconds == null || !Number.isFinite(seconds))
    return ''
  const left = remaining(seconds)
  return left ? formatDuration(left) : '已到收获时间'
})
const nextFarmCheck = computed(() => countdown(checks.value?.farmRemainSec, checks.value?.farmEnabled))
const nextHelpCheck = computed(() => countdown(checks.value?.helpRemainSec, checks.value?.helpEnabled))
const nextStealCheck = computed(() => {
  const c = checks.value
  const next = c?.stealPending ? c.stealRetryRemainSec : c?.stealKnownRemainSec || c?.stealRemainSec
  return countdown(next, c?.stealEnabled, true)
})
const nextStealKnown = computed(() => {
  const c = checks.value
  if (!c || !status.value.connection?.connected || c.stealEnabled === false)
    return ''
  const partial = c.stealTimePartial || (!props.ranch && String(status.value.status?.platform).toLowerCase() === 'wx')
  if (!partial)
    return ''
  return c.stealKnownRemainSec || c.stealPending ? '部分好友成熟时刻不可见' : '部分好友成熟时刻不可见 · 下次探访倒计时'
})

/**
 * 三格倒计时（Lucian #426 三段滚动数字）。
 *
 * 每格显示一条：能换算成时间的直接给滚动数字；「已关闭 / 等待调度 / 抢收重试 …」这类
 * 状态文案仍按原文显示，不做滚动。`digits` 为空表示这一格显示的是文字状态。
 */
interface CountdownCell {
  key: string
  label: string
  icon: string
  /** 有值就是可滚动的剩余时间，形如 00:03:12。 */
  digits: string
  /** 不能滚动时的状态文案。 */
  text: string
}

function splitCountdown(value: string) {
  // formatDuration 的产物是 00:03:12 或 2天 05:00:00；只有整串都是时间时才滚动
  return /^\d{2}:\d{2}:\d{2}$|^\d+天 \d{2}:\d{2}:\d{2}$/.test(value) ? value : ''
}

const cells = computed<CountdownCell[]>(() => {
  const farmValue = nextFarmCheck.value
  const helpValue = nextHelpCheck.value
  const stealValue = nextStealCheck.value
  return [
    {
      key: 'farm',
      label: props.ranch ? '牧场' : '农场',
      icon: props.ranch ? 'i-fas-horse' : 'i-carbon-sprout',
      digits: splitCountdown(farmValue),
      text: farmValue,
    },
    {
      key: 'help',
      label: '帮助',
      icon: 'i-carbon-user-multiple',
      digits: splitCountdown(helpValue),
      text: helpValue,
    },
    {
      key: 'steal',
      label: props.ranch ? '偷产物' : '偷菜',
      icon: 'i-carbon-run',
      digits: splitCountdown(stealValue),
      text: stealValue,
    },
  ]
})
</script>

<template>
  <section class="countdowns ui-card" aria-label="下次检查倒计时">
    <header>
      <h2 class="inline-flex items-center gap-2 text-base font-semibold">
        <span class="i-carbon-time text-lg text-[var(--theme-primary)]" />下次检查
      </h2>
      <span v-if="helpExpCapped" class="text-xs text-[var(--ui-warning)]" title="今日农场帮助经验已达上限，北京时间 0 点恢复。牧场好友清理照常。">
        帮助经验上限
      </span>
    </header>
    <ul class="cells" aria-label="下次检查剩余时间">
      <li v-for="cell in cells" :key="cell.key" class="cell">
        <span class="cell__label"><span :class="cell.icon" class="cell__icon" />{{ cell.label }}</span>
        <strong v-if="cell.digits" class="cell__value"><RollingDigits :value="cell.digits" :size="24" /></strong>
        <strong v-else class="cell__value cell__value--text">{{ cell.text }}</strong>
      </li>
    </ul>
    <div v-if="nextHarvest" class="harvest">
      <span class="inline-flex items-center gap-2"><span class="i-carbon-crop-growth text-lg" />最近收获</span>
      <strong v-if="splitCountdown(nextHarvest)"><RollingDigits :value="nextHarvest" :size="20" /></strong>
      <strong v-else>{{ nextHarvest }}</strong>
    </div>
    <p v-if="nextStealKnown" class="hint" :title="ranch ? '根据好友动物生产和货架的最近一次观察安排复查' : '根据好友农田的最近一次观察安排检查'">
      <span class="i-carbon-information" />{{ nextStealKnown }}
    </p>
  </section>
</template>

<style scoped>
.countdowns {
  container-type: inline-size;
  min-width: 0;
  padding: 1rem 1.1rem;
  border-radius: 1.1rem;
  display: flex;
  flex-direction: column;
  gap: 0.78rem;
  justify-content: space-between;
  font-variant-numeric: tabular-nums;
}
header,
.harvest,
dt,
.hint {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.35rem;
}
header,
.harvest {
  justify-content: space-between;
}
.harvest {
  font-size: var(--text-footnote, 13px);
  font-weight: 550;
  padding: 0.72rem 0.84rem;
  border-radius: 0.8rem;
  color: var(--theme-primary);
  background: color-mix(in srgb, var(--theme-primary) 8%, transparent);
}
.harvest strong {
  font-size: var(--text-title, 20px);
  font-weight: 700;
}
/* 三格并排，中间一条细线（Lucian #426） */
.cells {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  margin: 0;
  padding: 0.6rem 0;
  border-radius: 0.9rem;
  background: var(--surface-3);
  list-style: none;
}
.cell {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.3rem;
  min-width: 0;
  padding: 0.15rem 0.2rem;
}
.cell + .cell::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0.2rem;
  bottom: 0.2rem;
  width: 1px;
  background: var(--surface-border-strong);
}
.cell__label {
  display: inline-flex;
  align-items: center;
  gap: 0.28rem;
  color: var(--muted-text);
  font-size: var(--text-footnote, 13px);
}
.cell__icon {
  font-size: var(--text-subhead, 15px);
}
.cell__value {
  display: block;
  min-width: 0;
  max-width: 100%;
  color: var(--theme-text);
  font-weight: 750;
  line-height: 1.15;
  overflow-wrap: anywhere;
  text-align: center;
}
.cell__value--text {
  font-size: clamp(0.7rem, 4.4cqi, 0.88rem);
  font-weight: 650;
}
.hint {
  color: var(--muted-text);
  font-size: var(--text-caption, 12px);
}
@container (max-width: 17.5rem) {
  .cell__value--text {
    font-size: var(--text-caption, 12px);
  }
}
</style>
