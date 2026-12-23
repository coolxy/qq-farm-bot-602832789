<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useSettingStore } from '@/stores/setting'

// 牧场「更多自动化」：把本地早已实现、但此前只在设置页可调的牧场开关，
// 直接补进牧场操作台。全部映射到既有的扁平 ranch_* 开关，执行器现成消费，
// 不新增执行逻辑，因此不存在「死开关」。
const props = defineProps<{ accountId: string }>()
const setting = useSettingStore()
const saving = ref(false)
const notice = ref('')
const noticeError = ref(false)

const EXTRA_KEYS: Array<{ key: string, label: string, desc: string, group: 'own' | 'friend' | 'reward' }> = [
  { key: 'ranch_activate_shed', label: '自动解锁一级棚', desc: '牧场 21 级后免费激活待解锁的一级棚', group: 'own' },
  { key: 'ranch_fill_cans', label: '自动补充罐头桶', desc: '用背包里的罐头为罐头桶增加时长', group: 'own' },
  { key: 'ranch_feed_normal', label: '自动普通罐头加速', desc: '用普通罐头桶加速非限制动物', group: 'own' },
  { key: 'ranch_feed_organic', label: '自动有机罐头加速', desc: '用有机罐头桶加速，含限制罐头动物', group: 'own' },
  { key: 'ranch_stroke', label: '自动抚摸动物', desc: '抚摸好友牧场可触发巨大变异的动物（受每日次数限制）', group: 'friend' },
  { key: 'ranch_share', label: '自动领取每日分享', desc: '上报分享并领取每日首次分享礼包', group: 'reward' },
  { key: 'ranch_illustrated', label: '自动领取图鉴奖励', desc: '领取普通、巨大、闪耀图鉴的可领奖励', group: 'reward' },
  { key: 'ranch_daily_benefit', label: '自动领取每日福利', desc: '领取牧场每日福利礼包', group: 'reward' },
]
const GROUPS: Array<{ key: string, title: string }> = [
  { key: 'own', title: '栏舍与罐头' },
  { key: 'friend', title: '好友互动' },
  { key: 'reward', title: '每日奖励' },
]
const FEED_STAGES = [
  { value: 'any', label: '任意阶段' },
  { value: 'longest', label: '仅最长阶段' },
  { value: 'to_production', label: '接近生产' },
  { value: 'near_harvest', label: '接近成熟' },
]

const automation = computed<Record<string, any>>(() => (setting.settings as any).automation || {})
const loaded = computed(() => setting.loadedAccountId === props.accountId)
const grouped = computed(() => GROUPS.map(group => ({ ...group, items: EXTRA_KEYS.filter(row => row.group === group.key) })))

async function ensureLoaded() {
  if (props.accountId && !loaded.value)
    await setting.fetchSettings(props.accountId)
}
watch(() => props.accountId, () => {
  notice.value = ''
  void ensureLoaded()
}, { immediate: true })

async function save() {
  if (!props.accountId || saving.value)
    return
  saving.value = true
  notice.value = ''
  noticeError.value = false
  try {
    const result = await setting.saveSettings(props.accountId, { automation: { ...automation.value } } as any)
    noticeError.value = result?.ok !== true
    notice.value = result?.ok === true ? '已保存' : (result?.error || '保存失败')
  }
  finally {
    saving.value = false
  }
}

const open = ref(false)
</script>

<template>
  <details class="ranch-extra" :open="open" @toggle="open = ($event.currentTarget as HTMLDetailsElement).open">
    <summary class="ranch-extra__head">
      <span class="ranch-extra__icon i-carbon-toggle-on" aria-hidden="true" />
      <span class="ranch-extra__title">更多牧场自动化</span>
      <span class="ranch-extra__chevron i-carbon-chevron-down" aria-hidden="true" />
    </summary>

    <div class="ranch-extra__body">
      <p v-if="!loaded" class="ranch-extra__hint">
        正在读取当前账号的自动化设置…
      </p>
      <template v-else>
        <section v-for="group in grouped" :key="group.key" class="ranch-extra__group" :aria-label="group.title">
          <h4 class="ranch-extra__group-title">
            {{ group.title }}
          </h4>
          <div class="ranch-extra__rows">
            <label v-for="item in group.items" :key="item.key" class="ranch-extra__row" :title="item.desc">
              <span class="ranch-extra__row-text">
                {{ item.label }}
              </span>
              <BaseSwitch v-model="automation[item.key]" :label="item.label" />
            </label>
          </div>
        </section>

        <section class="ranch-extra__group" aria-label="罐头加速时机">
          <h4 class="ranch-extra__group-title">
            罐头加速时机
          </h4>
          <div class="ranch-extra__fields">
            <BaseSelect v-model="automation.ranch_feed_normal_stage" label="普通罐头使用时机" :options="FEED_STAGES" :disabled="!automation.ranch_feed_normal" />
            <BaseSelect v-model="automation.ranch_feed_organic_stage" label="有机罐头使用时机" :options="FEED_STAGES" :disabled="!automation.ranch_feed_organic" />
          </div>
        </section>

        <section class="ranch-extra__group" aria-label="牧草与巡查">
          <h4 class="ranch-extra__group-title">
            牧草与巡查
          </h4>
          <div class="ranch-extra__fields">
            <BaseInput v-model.number="automation.ranch_grass_threshold_percent" label="牧草余量不超过（%）时补充" type="number" :min="1" :max="100" :step="1" :disabled="!automation.ranch_grass" />
            <BaseInput v-model.number="automation.ranch_check_minutes" label="巡查间隔（分钟）" type="number" :min="1" :max="60" :step="1" />
          </div>
        </section>

        <div class="ranch-extra__footer">
          <span v-if="notice" class="ranch-extra__notice" :class="{ 'is-error': noticeError }" role="status">{{ notice }}</span>
          <BaseButton :loading="saving" :disabled="saving" @click="save">
            保存更多自动化
          </BaseButton>
        </div>
      </template>
    </div>
  </details>
</template>

<style scoped>
.ranch-extra {
  margin-bottom: 16px;
  border: 1px solid var(--surface-border);
  border-radius: var(--ui-radius-card);
  background: var(--surface-1);
}
.ranch-extra__head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 14px;
  cursor: pointer;
  list-style: none;
}
.ranch-extra__head::-webkit-details-marker {
  display: none;
}
.ranch-extra__icon {
  color: var(--theme-primary);
  font-size: 18px;
}
.ranch-extra__title {
  flex: 1;
  font-size: var(--text-subhead, 15px);
  font-weight: 700;
  color: var(--theme-text);
}
.ranch-extra__chevron {
  color: var(--muted-text);
  transition: transform 0.2s ease;
}
.ranch-extra[open] .ranch-extra__chevron {
  transform: rotate(180deg);
}
.ranch-extra__body {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 0 14px 14px;
}
.ranch-extra__hint {
  font-size: var(--text-footnote, 13px);
  color: var(--muted-text);
}
.ranch-extra__group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.ranch-extra__group-title {
  font-size: var(--text-caption, 12px);
  font-weight: 700;
  letter-spacing: 0.02em;
  color: var(--muted-text);
}
.ranch-extra__rows {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr));
  gap: 8px 16px;
}
.ranch-extra__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-height: 34px;
}
.ranch-extra__row-text {
  font-size: var(--text-footnote, 13px);
  color: var(--theme-text);
}
.ranch-extra__fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
  gap: 10px;
}
.ranch-extra__footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
}
.ranch-extra__notice {
  font-size: var(--text-footnote, 13px);
  color: var(--ui-success, #2f9e44);
}
.ranch-extra__notice.is-error {
  color: var(--ui-danger, #e03131);
}
</style>
