<script setup lang="ts">
import { storeToRefs } from 'pinia'
// embedded=true 时不自带卡片外框与标题，由父级 SettingsSection 提供。
import { computed, onMounted, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import { useAccountStore } from '@/stores/account'
import { getAccountRuntimeStatus, isAccountActive } from '@/utils/account-runtime'

withDefaults(defineProps<{ embedded?: boolean }>(), { embedded: false })

const accountStore = useAccountStore()
const { accounts, currentAccountId } = storeToRefs(accountStore)

const code = ref('')
const selectedIds = ref<string[]>([])
const submitting = ref(false)
const results = ref<any[]>([])
const summary = ref('')
const error = ref('')
// 用户手动改过选择后，就不再跟随「当前账号」自动切换，避免切号把选择冲掉
const touched = ref(false)

const accountList = computed(() => (accounts.value || []) as any[])
const activeAccounts = computed(() => accountList.value.filter(acc => isAccountActive(acc)))
const selectedSet = computed(() => new Set(selectedIds.value))
const selectedCount = computed(() => selectedIds.value.length)
const activeSelectedCount = computed(() => selectedIds.value.filter(id => activeAccounts.value.some(acc => String(acc.id) === id)).length)

function nameOf(accountId: string) {
  const acc = accountList.value.find(item => String(item.id) === String(accountId))
  return acc?.name || acc?.nick || String(accountId)
}

function platformOf(accountId: string) {
  const acc = accountList.value.find(item => String(item.id) === String(accountId))
  return acc?.platform === 'wx' ? '微信' : 'QQ'
}

function runtimeText(accountId: string) {
  const acc = accountList.value.find(item => String(item.id) === String(accountId))
  if (!acc)
    return '未知'
  if (!isAccountActive(acc))
    return '离线'
  const status = getAccountRuntimeStatus(acc, Date.now())
  return status.text || '在线'
}

/** 回包能解出物品时展示「金币×100、种子×2」，解不出就退回服务端文案。 */
function formatRewardItems(items: any): string {
  if (!Array.isArray(items) || items.length === 0)
    return ''
  return items
    .map(item => `${item?.name || `物品#${item?.id ?? '?'}`}×${item?.count ?? 0}`)
    .join('、')
}

function resultText(item: any): string {
  if (item?.ok) {
    const reward = formatRewardItems(item.items)
    return reward ? `兑换成功：${reward}` : (item.message || '兑换成功')
  }
  return item.message || '兑换失败'
}

/**
 * 三种结果分开上色：成功灰、业务失败红、结果未知琥珀。
 * 「未知」不能显示成红色失败——用户会立刻重兑，可能撞上服务端的重复兑换限制。
 */
function resultTone(item: any): { icon: string, text: string } {
  if (item?.ok)
    return { icon: 'text-[var(--ui-success)]', text: 'text-[var(--muted-text)]' }
  if (item?.outcomeUnknown)
    return { icon: 'text-[var(--ui-warning)]', text: 'text-[var(--ui-warning)]' }
  return { icon: 'text-[var(--ui-danger)]', text: 'text-[var(--ui-danger)]' }
}

function toggle(id: string) {
  touched.value = true
  const index = selectedIds.value.indexOf(id)
  if (index >= 0)
    selectedIds.value.splice(index, 1)
  else
    selectedIds.value.push(id)
}

function selectOnline() {
  touched.value = true
  selectedIds.value = activeAccounts.value.map(acc => String(acc.id))
}

function selectCurrent() {
  touched.value = true
  const id = String(currentAccountId.value || '')
  selectedIds.value = id ? [id] : []
}

function clearSelection() {
  touched.value = true
  selectedIds.value = []
}

async function redeem() {
  const text = code.value.trim()
  if (!text) {
    error.value = '请输入口令码'
    return
  }
  if (selectedCount.value === 0) {
    error.value = '请至少选择一个账号'
    return
  }
  submitting.value = true
  error.value = ''
  summary.value = ''
  results.value = []
  try {
    const { data } = await api.post('/api/giftcode/redeem', {
      code: text,
      accountIds: selectedIds.value,
    }, { timeout: 60000 })
    if (data?.ok) {
      results.value = data.data?.results || []
      summary.value = data.message || ''
    }
    else {
      error.value = getApiErrorMessage(data, '兑换失败')
    }
  }
  catch (e: any) {
    error.value = getApiErrorMessage(e, '兑换失败')
  }
  finally {
    submitting.value = false
  }
}

onMounted(() => {
  const id = String(currentAccountId.value || '')
  if (id)
    selectedIds.value = [id]
  // 当前账号还没选出来（账号列表异步加载）时，等它到位再补一次
  if (!id) {
    const stop = watch(currentAccountId, (value) => {
      if (!touched.value && value)
        selectedIds.value = [String(value)]
      if (value)
        stop()
    })
  }
})
</script>

<template>
  <section :class="embedded ? '' : 'farm-card rounded-lg p-4'">
    <div v-if="!embedded" class="mb-4 flex items-start gap-3">
      <div class="h-9 w-9 flex shrink-0 items-center justify-center rounded-lg bg-[var(--ui-danger-soft)] text-[var(--ui-danger)]">
        <span class="i-carbon-gift text-xl" />
      </div>
      <div>
        <h4 class="text-base text-[var(--theme-text)] font-bold">
          口令码兑换
        </h4>
        <p class="mt-0.5 text-xs text-[var(--muted-text)]">
          向指定在线账号或全部在线账号发送游戏口令码 / 礼包码兑换请求
        </p>
      </div>
    </div>

    <div class="flex flex-col gap-2 sm:flex-row sm:items-end">
      <div class="min-w-0 flex-1">
        <BaseInput
          v-model="code"
          label="口令码 / 礼包码"
          type="text"
          placeholder="粘贴或输入游戏内发放的口令码"
          :disabled="submitting"
          @keyup.enter="redeem"
        />
      </div>
      <BaseButton
        variant="primary"
        size="sm"
        class="shrink-0"
        :loading="submitting"
        :disabled="submitting || selectedCount === 0"
        @click="redeem"
      >
        立即兑换（{{ selectedCount }} 个账号）
      </BaseButton>
    </div>

    <div class="mt-3 border border-[var(--surface-border)] rounded-lg p-3">
      <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span class="text-xs text-[var(--muted-text)]">
          在线 {{ activeAccounts.length }} / 共 {{ accountList.length }} 个账号，已选 {{ selectedCount }} 个
          <span v-if="selectedCount > activeSelectedCount" class="text-[var(--ui-warning)]">
            （其中 {{ selectedCount - activeSelectedCount }} 个离线）
          </span>
        </span>
        <div class="flex items-center gap-2 text-xs">
          <button type="button" class="text-[var(--ui-success)] hover:underline disabled:opacity-40" :disabled="submitting || activeAccounts.length === 0" @click="selectOnline">
            全选在线
          </button>
          <span class="text-[var(--ui-subtle)]">|</span>
          <button type="button" class="text-[var(--muted-text)] hover:underline disabled:opacity-40" :disabled="submitting || !currentAccountId" @click="selectCurrent">
            仅当前账号
          </button>
          <span class="text-[var(--ui-subtle)]">|</span>
          <button type="button" class="text-[var(--muted-text)] hover:underline disabled:opacity-40" :disabled="submitting || selectedCount === 0" @click="clearSelection">
            清空
          </button>
        </div>
      </div>

      <div v-if="accountList.length === 0" class="py-2 text-xs text-[var(--muted-text)]">
        暂无账号
      </div>
      <div v-else class="flex flex-wrap gap-2">
        <button
          v-for="acc in accountList"
          :key="String(acc.id)"
          type="button"
          class="flex items-center gap-1.5 border rounded-md px-2.5 py-1 text-xs transition"
          :class="selectedSet.has(String(acc.id))
            ? 'border-[color-mix(in_srgb,var(--ui-success)_40%,transparent)] bg-[var(--ui-success-soft)] text-[var(--ui-success)]'
            : 'border-[var(--surface-border)] text-[var(--muted-text)] hover:border-[var(--surface-border)]'"
          :disabled="submitting"
          @click="toggle(String(acc.id))"
        >
          <span
            class="h-1.5 w-1.5 rounded-full"
            :class="isAccountActive(acc) ? 'bg-[var(--ui-success)]' : 'bg-[var(--surface-3)]'"
          />
          <span class="font-medium">{{ acc.platform === 'wx' ? '微信' : 'QQ' }}</span>
          <span>{{ acc.name || acc.nick || String(acc.id) }}</span>
          <span class="text-[10px] opacity-70">{{ runtimeText(String(acc.id)) }}</span>
        </button>
      </div>
    </div>

    <p class="mt-2 text-xs text-[var(--muted-text)] leading-relaxed">
      奖励通常以游戏内邮件或背包道具形式发放；同一口令码在同一个账号只能用一次，重复兑换会被服务端拒绝。
    </p>

    <div v-if="summary" class="mt-3 rounded-md bg-[var(--ui-success-soft)] px-3 py-2 text-xs text-[var(--ui-success)]">
      {{ summary }}
    </div>
    <div v-if="error" class="mt-3 rounded-md bg-[var(--ui-danger-soft)] px-3 py-2 text-xs text-[var(--ui-danger)]">
      {{ error }}
    </div>

    <div v-if="results.length" class="mt-2 border border-[var(--surface-border)] rounded-md divide-y">
      <div v-for="item in results" :key="String(item.accountId)" class="flex items-start gap-2 px-3 py-1.5 text-xs">
        <span :class="resultTone(item).icon" class="mt-0.5 shrink-0">
          {{ item.ok ? '✔' : (item.outcomeUnknown ? '?' : '✘') }}
        </span>
        <span class="shrink-0 text-[var(--theme-text)] font-medium">
          {{ platformOf(String(item.accountId)) }} {{ nameOf(String(item.accountId)) }}
        </span>
        <span class="min-w-0 flex-1 break-words" :class="resultTone(item).text">
          {{ resultText(item) }}
        </span>
      </div>
    </div>
  </section>
</template>
