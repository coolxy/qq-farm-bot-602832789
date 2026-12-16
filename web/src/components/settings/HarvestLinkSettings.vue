<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import api from '@/api'
import { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'

interface HarvestLink {
  mainAccountId: string | null
  altAccountIds: string[]
  eligibleMainAccountIds: string[]
  linkId?: string | null
}

interface HarvestLinkResponse {
  ok: boolean
  data?: HarvestLink
  error?: string
}

const props = defineProps<{
  accountId: string
  accounts: any[]
}>()

const link = ref<HarvestLink | null>(null)
const chosenMain = ref('')
const loading = ref(true)
const saving = ref(false)
const error = ref('')
const notice = ref('')

const selectableMainIds = computed(() => link.value?.eligibleMainAccountIds ?? [])

/** 已经当了大号的账号不能再选大号 —— 角色不能重叠。 */
const canSave = computed(() => Boolean(
  link.value
  && link.value.altAccountIds.length === 0
  && chosenMain.value !== (link.value.mainAccountId || '')
  && selectableMainIds.value.includes(chosenMain.value)
  && !saving.value,
))

function accountLabel(id: string) {
  const account = props.accounts.find(item => String(item.id) === String(id))
  const name = account?.name || account?.nick
  return name ? `${name} (#${id})` : `账号 #${id}`
}

function applyLink(response: HarvestLinkResponse, fallback: string) {
  if (!response.ok || !response.data)
    throw new Error(response.error || fallback)
  link.value = response.data
  chosenMain.value = response.data.mainAccountId || ''
}

async function loadLink() {
  const fallback = '读取收获关联失败，请重试'
  loading.value = true
  error.value = ''
  notice.value = ''
  try {
    const { data } = await api.get<HarvestLinkResponse>(
      `/api/accounts/${encodeURIComponent(props.accountId)}/harvest-link`,
      { skipErrorToast: true } as any,
    )
    applyLink(data, fallback)
  }
  catch (cause: unknown) {
    error.value = getApiErrorMessage(cause, fallback)
  }
  finally {
    loading.value = false
  }
}

async function saveLink(mainAccountId: string | null) {
  const fallback = mainAccountId ? '保存收获关联失败，请重试' : '解除关联失败，请重试'
  if (mainAccountId === null) {
    if (!link.value?.mainAccountId || saving.value)
      return
  }
  else if (!canSave.value) {
    return
  }

  saving.value = true
  error.value = ''
  notice.value = ''
  try {
    const { data } = await api.put<HarvestLinkResponse>(
      `/api/accounts/${encodeURIComponent(props.accountId)}/harvest-link`,
      { mainAccountId },
      { skipErrorToast: true } as any,
    )
    applyLink(data, fallback)
    notice.value = mainAccountId ? '收获关联已保存' : '已解除关联，小号恢复原有收获规则'
  }
  catch (cause: unknown) {
    error.value = getApiErrorMessage(cause, fallback)
  }
  finally {
    saving.value = false
  }
}

onMounted(loadLink)
onBeforeUnmount(() => { loading.value = false })
</script>

<template>
  <section class="mt-3 cursor-default border-t border-gray-200 pt-3 text-sm dark:border-gray-700" aria-label="收获关联">
    <p v-if="loading" role="status" class="text-gray-500 dark:text-gray-400">
      正在读取收获关联…
    </p>
    <p v-if="error" role="alert" class="mb-2 text-red-600 dark:text-red-400">
      {{ error }}
    </p>
    <BaseButton v-if="error && !saving" variant="text" size="sm" @click="loadLink">
      重新读取
    </BaseButton>

    <template v-if="link">
      <p class="font-semibold text-gray-900 dark:text-gray-100">
        当前角色：{{ link.mainAccountId ? '小号' : link.altAccountIds.length ? '大号' : '未关联' }}
      </p>
      <p v-if="link.mainAccountId" class="mt-1 break-all">
        关联大号：{{ accountLabel(link.mainAccountId) }}
      </p>
      <div v-if="link.altAccountIds.length" class="mt-2">
        <p>关联小号（{{ link.altAccountIds.length }}）</p>
        <ul class="mt-1 list-disc space-y-1 pl-5">
          <li v-for="id in link.altAccountIds" :key="id" class="break-all">
            {{ accountLabel(id) }}
          </li>
        </ul>
      </div>

      <div class="mt-2 space-y-1.5 text-gray-600 dark:text-gray-400">
        <p>
          关联后，小号的成熟作物要先被大号偷过，小号再收获才能拿到「被偷补偿」。大号离线或还没偷到时，小号会继续等待，不会提前收菜。
        </p>
        <p>
          请在大号上开启「好友巡查」与「自动偷菜」，并确保大号与小号是游戏好友。解除关联后恢复原有收获规则。
        </p>
      </div>

      <form v-if="!link.altAccountIds.length" class="mt-3 space-y-2" @submit.prevent="saveLink(chosenMain)">
        <p v-if="!link.mainAccountId && selectableMainIds.length" class="text-xs text-gray-600 dark:text-gray-400">
          选择大号并保存后，当前账号会成为小号。一个大号可关联多个小号。
        </p>
        <label v-if="selectableMainIds.length" class="flex flex-col gap-1.5 font-medium">
          大号账号
          <select
            v-model="chosenMain"
            :disabled="saving"
            class="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800"
          >
            <option value="" disabled>
              选择大号
            </option>
            <option v-for="id in selectableMainIds" :key="id" :value="id">
              {{ accountLabel(id) }}
            </option>
          </select>
        </label>
        <p class="text-xs text-gray-600 dark:text-gray-400">
          {{ selectableMainIds.length
            ? '可选择相同平台、且不是同一游戏角色的账号。'
            : '暂无符合条件的大号。可关联的大号须与小号平台相同，且不是同一游戏角色。' }}
        </p>
        <div class="flex flex-wrap gap-2">
          <BaseButton v-if="selectableMainIds.length" type="submit" variant="primary" size="sm" :disabled="!canSave">
            保存关联
          </BaseButton>
          <BaseButton v-if="link.mainAccountId" variant="outline" size="sm" :disabled="saving" @click="saveLink(null)">
            解除关联
          </BaseButton>
        </div>
      </form>
      <p v-if="saving || notice" role="status" class="mt-2 text-gray-600 dark:text-gray-400">
        {{ saving ? '正在保存收获关联…' : notice }}
      </p>
    </template>
  </section>
</template>
