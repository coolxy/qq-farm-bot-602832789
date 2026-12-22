<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ forecast: any }>()
const timeText = computed(() => {
  const value = props.forecast
  if (!value || !value.estimatedAt)
    return value?.animalCount ? '本轮生产/收获不足升级' : '等待预测数据'
  if (value.source === 'ready')
    return '收产物后可升级'
  const minutes = Math.max(1, Math.ceil((value.estimatedAt - value.generatedAt) / 60000))
  const duration = minutes < 60 ? `${minutes} 分钟` : `${(minutes / 60).toFixed(1)} 小时`
  return value.source === 'planted' ? `约 ${duration}后收产物可升级` : `约 ${duration}后升级`
})
const basis = computed(() => ({
  planted: '按当前动物',
  ready: '待收产物',
  mixed: '生产排期 + 历史均值',
  history: '历史均值估算',
}[props.forecast?.source as string] || ''))
</script>

<template>
  <div class="mt-2 text-xs space-y-1" aria-label="牧场升级预测">
    <div class="flex flex-wrap items-center justify-between gap-1">
      <span class="text-[var(--theme-text)]">{{ timeText }}</span>
      <span class="text-[var(--muted-text)]">{{ basis }}</span>
    </div>
    <div v-if="forecast?.animalCount" class="text-[var(--muted-text)]" title="按当前动物的生产与收获经验估算，不计未确认的随机加成；经验需生产或收获后获得。">
      在栏 {{ forecast.animalCount }} 只 · 预计 {{ forecast.scheduledExp.toLocaleString('zh-CN') }} 经验
    </div>
    <div v-if="forecast?.animalCount && !forecast.automatic" class="text-[var(--ui-warning)]">
      生产与收获时间取决于手动操作或开启自动牧场
    </div>
  </div>
</template>
