<script setup lang="ts">
import type { Account } from '@/stores/account'
import { storeToRefs } from 'pinia'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, useTemplateRef } from 'vue'
import AccountModal from '@/components/AccountModal.vue'
import RemarkModal from '@/components/RemarkModal.vue'
import { beginAccountSwitch } from '@/composables/useAccountSwitchScroll'
import { getPlatformClass, getPlatformLabel, useAccountStore } from '@/stores/account'
import { useStatusStore } from '@/stores/status'

const accountStore = useAccountStore()
const statusStore = useStatusStore()
const { accounts, currentAccount } = storeToRefs(accountStore)
const { status } = storeToRefs(statusStore)

const showAccountDropdown = ref(false)
const showAccountModal = ref(false)
const showRemarkModal = ref(false)
const accountToEdit = ref<any>(null)
const failedAvatars = ref(new Set<string>())

const dropdownId = useId()
const menuSurface = ref<HTMLElement | null>(null)
const triggerRef = useTemplateRef<HTMLElement>('trigger')
// originX / originY：缩放原点；arrowX：小箭头位置。三者都指向头像中心，面板从头像里弹出来。
const dropdownPos = ref({ top: 0, left: 0, width: 280, maxHeight: 420, originX: 140, originY: -31, arrowX: 140 })

function onScroll() {
  if (showAccountDropdown.value)
    updateDropdownPos()
}

function onResize() {
  if (showAccountDropdown.value)
    updateDropdownPos()
}

onMounted(() => {
  window.addEventListener('scroll', onScroll, true)
  window.addEventListener('resize', onResize)
  accountStore.fetchAccounts()
})

onBeforeUnmount(() => {
  window.removeEventListener('scroll', onScroll, true)
  window.removeEventListener('resize', onResize)
})

const platform = computed(() => getPlatformLabel(currentAccount.value?.platform))

function cleanText(value: unknown) {
  return String(value || '').trim()
}

function liveAccountName() {
  const name = cleanText(status.value?.status?.name)
  return name && name !== '未登录' ? name : ''
}

function liveAccountAvatar() {
  return cleanText(
    status.value?.status?.avatarUrl
    || (status.value?.status as any)?.avatar
    || '',
  )
}

function accountDisplayName(acc?: Account | null) {
  if (!acc)
    return '选择账号'

  const liveName = currentAccount.value?.id === acc.id ? liveAccountName() : ''
  const nick = cleanText(liveName || acc.nick)
  const remark = cleanText(acc.name)
  if (nick && remark && nick !== remark)
    return `${nick} (${remark})`
  if (nick)
    return nick
  if (remark)
    return remark
  return cleanText(acc.uin || acc.id) || '选择账号'
}

function accountSubtitle(acc?: Account | null) {
  if (!acc)
    return ''
  return cleanText(acc.uin || acc.id)
}

function avatarSource(acc?: Account | null) {
  if (!acc)
    return ''
  const explicit = currentAccount.value?.id === acc.id
    ? cleanText(liveAccountAvatar() || acc.avatar)
    : cleanText(acc.avatar)
  if (explicit)
    return explicit
  const qq = cleanText(acc.uin)
  if (qq && /^\d+$/.test(qq))
    return `https://q1.qlogo.cn/g?b=qq&nk=${qq}&s=100`
  return ''
}

function avatarKey(acc?: Account | null) {
  return cleanText(acc?.id || acc?.uin || acc?.wxid || '')
}

function shouldShowAvatar(acc?: Account | null) {
  const key = avatarKey(acc)
  return !!avatarSource(acc) && !!key && !failedAvatars.value.has(key)
}

function markAvatarFailed(acc?: Account | null) {
  const key = avatarKey(acc)
  if (!key)
    return
  const next = new Set(failedAvatars.value)
  next.add(key)
  failedAvatars.value = next
}

function avatarInitial(acc?: Account | null) {
  return accountDisplayName(acc).replace(/[()（）\s]/g, '').slice(0, 1) || '账'
}

const displayName = computed(() => accountDisplayName(currentAccount.value))
const currentAvatarSrc = computed(() => avatarSource(currentAccount.value))
const currentSubtitle = computed(() => accountSubtitle(currentAccount.value))

/** 状态圆点：当前账号在游戏服在线为绿，掉线为灰；没有账号时不显示。 */
const isConnected = computed(() => !!status.value?.connection?.connected)

/** 顶栏只剩头像，名称、平台、uin 与连接状态放进悬停提示。 */
const triggerTitle = computed(() => {
  const parts = [displayName.value]
  if (platform.value)
    parts.push(platform.value)
  if (currentSubtitle.value)
    parts.push(currentSubtitle.value)
  if (currentAccount.value?.id)
    parts.push(isConnected.value ? '运行中' : '未连接')
  return parts.join(' · ')
})

const anchorStyle = computed(() => ({
  'top': `${dropdownPos.value.top}px`,
  'left': `${dropdownPos.value.left}px`,
  'width': `${dropdownPos.value.width}px`,
  '--menu-origin-x': `${dropdownPos.value.originX}px`,
  '--menu-origin-y': `${dropdownPos.value.originY}px`,
  '--menu-arrow-x': `${dropdownPos.value.arrowX}px`,
}))

function menuFocusables() {
  return Array.from(menuSurface.value?.querySelectorAll<HTMLElement>('button:not([disabled]), a[href]') || [])
}

async function openDropdown(focusAt = 0) {
  updateDropdownPos()
  showAccountDropdown.value = true
  await nextTick()
  updateDropdownPos()
  const items = menuFocusables()
  items[(focusAt + items.length) % items.length]?.focus()
}

function closeDropdown(returnFocus = false) {
  showAccountDropdown.value = false
  if (returnFocus)
    nextTick(() => triggerRef.value?.focus())
}

function toggleDropdown() {
  if (showAccountDropdown.value) {
    closeDropdown()
    return
  }
  openDropdown()
}

function updateDropdownPos() {
  const el = triggerRef.value
  if (!el)
    return

  const rect = el.getBoundingClientRect()
  const viewportGap = 8
  const menuGap = 12
  const width = Math.min(280, window.innerWidth - viewportGap * 2)
  const left = Math.min(
    Math.max(viewportGap, rect.right - width),
    window.innerWidth - width - viewportGap,
  )

  const top = Math.min(rect.bottom + menuGap, Math.max(viewportGap, window.innerHeight - 160))
  const anchorX = Math.min(Math.max(rect.left + rect.width / 2 - left, 16), width - 16)
  dropdownPos.value = {
    top,
    maxHeight: Math.max(0, window.innerHeight - top - viewportGap),
    left,
    width,
    originX: anchorX,
    originY: rect.top + rect.height / 2 - top,
    arrowX: anchorX,
  }
}

function onMenuKeydown(event: KeyboardEvent) {
  const items = menuFocusables()
  const index = items.indexOf(document.activeElement as HTMLElement)
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    items[(index + 1) % items.length]?.focus()
  }
  else if (event.key === 'ArrowUp') {
    event.preventDefault()
    items[(index - 1 + items.length) % items.length]?.focus()
  }
  else if (event.key === 'Home') {
    event.preventDefault()
    items[0]?.focus()
  }
  else if (event.key === 'End') {
    event.preventDefault()
    items[items.length - 1]?.focus()
  }
  else if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    closeDropdown(true)
  }
}

function onMenuFocusout(event: FocusEvent) {
  const next = event.relatedTarget as Node | null
  if (next && !menuSurface.value?.contains(next) && !triggerRef.value?.contains(next))
    showAccountDropdown.value = false
}

function selectAccount(acc: any) {
  // 点当前账号不算切号，别触发一次无意义的数据重载
  if (String(acc?.id ?? '') === String(accountStore.currentAccountId || '')) {
    closeDropdown(true)
    return
  }
  // 先记录页面与所有滚动容器的位置，再切号；布局层会在数据回填期间持续还原
  beginAccountSwitch()
  accountStore.setCurrentAccount(acc)
  closeDropdown(true)
}

function openAddAccount() {
  accountToEdit.value = null
  showAccountModal.value = true
  closeDropdown()
}

function openRemarkModal(acc: any) {
  accountToEdit.value = acc
  showRemarkModal.value = true
  closeDropdown()
}

async function handleAccountSaved() {
  await accountStore.fetchAccounts()
  showAccountModal.value = false
  showRemarkModal.value = false
  accountToEdit.value = null
}
</script>

<template>
  <div class="account-menu">
    <button
      ref="trigger"
      type="button"
      class="account-avatar-button"
      :aria-expanded="showAccountDropdown"
      :aria-controls="dropdownId"
      aria-haspopup="menu"
      aria-label="选择和管理账号"
      :title="showAccountDropdown ? undefined : triggerTitle"
      @keydown.escape="closeDropdown(true)"
      @keydown.arrow-down.prevent="openDropdown(0)"
      @keydown.arrow-up.prevent="openDropdown(-1)"
      @click="toggleDropdown"
    >
      <img
        v-if="shouldShowAvatar(currentAccount)"
        :src="currentAvatarSrc"
        :alt="displayName"
        class="account-avatar-image"
        @error="markAvatarFailed(currentAccount)"
      >
      <span v-else class="account-avatar-initial">
        {{ avatarInitial(currentAccount) }}
      </span>
    </button>
    <span
      v-if="currentAccount?.id"
      class="account-status-dot"
      :class="{ 'is-offline': !isConnected }"
      aria-hidden="true"
    />

    <Teleport to="body">
      <div
        v-if="showAccountDropdown"
        class="fixed inset-0 z-[9998] bg-transparent"
        @click="closeDropdown()"
      />

      <Transition name="account-menu">
        <div
          v-if="showAccountDropdown"
          class="account-menu-anchor fixed z-[9999]"
          :style="anchorStyle"
        >
          <div
            :id="dropdownId"
            ref="menuSurface"
            role="menu"
            aria-label="账号列表与管理"
            class="account-menu-surface custom-scrollbar"
            :style="{ maxHeight: `${dropdownPos.maxHeight}px` }"
            @keydown="onMenuKeydown"
            @focusout="onMenuFocusout"
          >
            <div class="account-menu-list custom-scrollbar" role="none">
              <template v-if="accounts.length > 0">
                <div
                  v-for="(acc, index) in accounts"
                  :key="acc.id || acc.uin"
                  class="account-menu-row account-menu-stagger"
                  role="none"
                  :style="{ '--i': index }"
                >
                  <button
                    type="button"
                    class="account-menu-row-main"
                    role="menuitemradio"
                    :aria-checked="currentAccount?.id === acc.id"
                    :aria-label="`选择账号 ${accountDisplayName(acc)}`"
                    @click="selectAccount(acc)"
                  >
                    <span class="account-menu-avatar">
                      <img
                        v-if="shouldShowAvatar(acc)"
                        :src="avatarSource(acc)"
                        :alt="accountDisplayName(acc)"
                        @error="markAvatarFailed(acc)"
                      >
                      <span v-else class="account-avatar-initial">
                        {{ avatarInitial(acc) }}
                      </span>
                    </span>
                    <span class="account-menu-text">
                      <span class="account-menu-name">{{ accountDisplayName(acc) }}</span>
                      <span class="account-menu-sub">
                        <span
                          v-if="getPlatformLabel(acc.platform)"
                          class="account-menu-badge"
                          :class="getPlatformClass(acc.platform)"
                        >
                          {{ getPlatformLabel(acc.platform) }}
                        </span>
                        <span v-if="accountSubtitle(acc)">{{ accountSubtitle(acc) }}</span>
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    class="account-menu-edit"
                    role="menuitem"
                    :aria-label="`修改 ${accountDisplayName(acc)} 的备注`"
                    title="修改备注"
                    @click.stop="openRemarkModal(acc)"
                  >
                    <span class="i-carbon-edit" aria-hidden="true" />
                  </button>
                  <span
                    v-if="currentAccount?.id === acc.id"
                    class="account-menu-check i-carbon-checkmark"
                    aria-hidden="true"
                  />
                </div>
              </template>
              <div v-else class="account-menu-empty">
                暂无账号
              </div>
            </div>

            <div
              class="account-menu-divider account-menu-stagger"
              role="separator"
              :style="{ '--i': accounts.length }"
            />

            <div class="account-menu-footer" role="none">
              <button
                type="button"
                class="account-menu-action account-menu-stagger"
                role="menuitem"
                :style="{ '--i': accounts.length + 1 }"
                @click="openAddAccount"
              >
                <span class="i-carbon-add" aria-hidden="true" />
                <span>添加账号</span>
              </button>
              <router-link
                to="/settings"
                class="account-menu-action account-menu-stagger"
                role="menuitem"
                :style="{ '--i': accounts.length + 2 }"
                @click="closeDropdown()"
              >
                <span class="i-carbon-add-alt" aria-hidden="true" />
                <span>管理账号</span>
              </router-link>
            </div>
          </div>
        </div>
      </Transition>

      <AccountModal
        :show="showAccountModal"
        :edit-data="accountToEdit"
        @close="showAccountModal = false; accountToEdit = null"
        @saved="handleAccountSaved"
      />

      <RemarkModal
        :show="showRemarkModal"
        :account="accountToEdit"
        @close="showRemarkModal = false; accountToEdit = null"
        @saved="handleAccountSaved"
      />
    </Teleport>
  </div>
</template>

<style scoped>
/* Lucian UX/UI Prompt #408 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#408
   Account menu：触发器只留头像，面板从头像弹出。账号列表、备注、添加 / 管理沿用本项目原有功能。 */
.account-menu {
  position: relative;
  width: 38px;
  height: 38px;
  flex: none;
}
.account-avatar-button {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  width: 100%;
  height: 100%;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: var(--surface-2);
  overflow: hidden;
  /* 展开时描一圈强调色，描边与头像之间留 3px 空隙 */
  outline: 2px solid transparent;
  outline-offset: 3px;
  transition:
    outline-color 0.3s,
    transform 0.45s cubic-bezier(0.34, 1.45, 0.64, 1);
}
.account-avatar-button:hover {
  transform: scale(1.05);
}
.account-avatar-button:active {
  transform: scale(0.94);
  transition-duration: 0.3s, 0.1s;
}
.account-avatar-button[aria-expanded='true'] {
  outline-color: var(--theme-primary);
}
.account-avatar-button:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: 3px;
}
.account-avatar-image {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.account-avatar-initial {
  color: var(--muted-text);
  font-size: var(--text-subhead, 15px);
  font-weight: 600;
}
.account-status-dot {
  position: absolute;
  left: 50%;
  top: 27px;
  margin-left: 8px;
  width: 11px;
  height: 11px;
  border-radius: 50%;
  background: var(--ui-success);
  box-shadow: 0 0 0 2.5px var(--surface-2);
  pointer-events: none;
  transition: background 0.3s;
}
.account-status-dot.is-offline {
  background: var(--surface-border-strong);
}

/* 定位层只负责弹出动效与小箭头，滚动交给里面的面板 */
.account-menu-anchor {
  transform-origin: var(--menu-origin-x, 50%) var(--menu-origin-y, -31px);
}
.account-menu-anchor::before {
  content: '';
  position: absolute;
  left: var(--menu-arrow-x, 50%);
  top: -5px;
  width: 10px;
  height: 10px;
  margin-left: -5px;
  border-radius: 2px;
  background: color-mix(in srgb, var(--surface-1) 97%, transparent);
  box-shadow: -1px -1px 0 0 var(--surface-border);
  transform: rotate(45deg);
}
.account-menu-enter-from {
  opacity: 0;
  transform: scale(0.16);
}
.account-menu-enter-active {
  transition:
    transform 0.55s cubic-bezier(0.34, 1.45, 0.64, 1),
    opacity 0.15s;
}
.account-menu-leave-active {
  transition:
    transform 0.28s cubic-bezier(0.2, 0.8, 0.2, 1),
    opacity 0.2s;
}
.account-menu-leave-to {
  opacity: 0;
  transform: scale(0.16);
}
/* 面板里的条目逐个浮入；收起时跟着面板一起缩回去 */
.account-menu-enter-from .account-menu-stagger {
  opacity: 0;
  transform: translateY(-6px);
}
.account-menu-enter-active .account-menu-stagger {
  transition-delay: calc(70ms + var(--i, 0) * 35ms);
}

.account-menu-surface {
  --account-menu-hover: color-mix(in srgb, var(--theme-text) 6%, transparent);
  padding: 6px;
  border-radius: 16px;
  background: color-mix(in srgb, var(--surface-1) 97%, transparent);
  box-shadow:
    inset 0 0 0 1px var(--surface-border),
    var(--surface-shadow);
  overflow-y: auto;
}
.account-menu-list {
  max-height: 288px;
  overflow-y: auto;
}
.account-menu-row {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  height: 46px;
  padding: 0 10px;
  border-radius: 10px;
  transition:
    background 0.15s,
    opacity 0.15s,
    transform 0.35s cubic-bezier(0.34, 1.45, 0.64, 1);
}
.account-menu-row:hover,
.account-menu-row:focus-within {
  background: var(--account-menu-hover);
}
.account-menu-row-main {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 10px;
  min-width: 0;
  height: 100%;
  padding: 0;
  border: 0;
  border-radius: 10px;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
}
.account-menu-row-main:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: -2px;
}
.account-menu-avatar {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  flex: none;
  overflow: hidden;
  border-radius: 50%;
  background: var(--surface-3);
}
.account-menu-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.account-menu-avatar .account-avatar-initial {
  font-size: var(--text-caption, 12px);
}
.account-menu-text {
  flex: 1;
  min-width: 0;
}
.account-menu-name {
  display: block;
  overflow: hidden;
  color: var(--theme-text);
  font-size: var(--text-footnote, 13px);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.account-menu-sub {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--muted-text);
  font-size: var(--text-caption, 12px);
}
.account-menu-sub > span:last-child {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.account-menu-badge {
  padding: 1px 4px;
  border-radius: 4px;
  font-size: var(--text-caption, 12px);
  font-weight: 500;
  line-height: 1.3;
}
.account-menu-edit {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  flex: none;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: none;
  color: var(--muted-text);
  font-size: var(--text-subhead, 15px);
  transition:
    background 0.2s,
    color 0.2s;
}
.account-menu-edit:hover,
.account-menu-edit:focus-visible {
  background: color-mix(in srgb, var(--theme-primary) 12%, transparent);
  color: var(--theme-primary);
}
.account-menu-edit:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: 1px;
}
.account-menu-check {
  flex: none;
  color: var(--theme-primary);
  font-size: var(--text-body, 16px);
}
.account-menu-empty {
  padding: 12px 10px;
  color: var(--muted-text);
  font-size: var(--text-footnote, 13px);
  text-align: center;
}
.account-menu-divider {
  height: 1px;
  margin: 5px 4px;
  background: var(--surface-border);
  transition:
    opacity 0.15s,
    transform 0.35s cubic-bezier(0.34, 1.45, 0.64, 1);
}
.account-menu-action {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  height: 36px;
  padding: 0 10px;
  border: 0;
  border-radius: 10px;
  background: none;
  color: var(--theme-text);
  font-size: var(--text-footnote, 13px);
  font-weight: 500;
  text-align: left;
  transition:
    background 0.15s,
    opacity 0.15s,
    transform 0.35s cubic-bezier(0.34, 1.45, 0.64, 1);
}
.account-menu-action:hover,
.account-menu-action:focus-visible {
  background: var(--account-menu-hover);
}
.account-menu-action:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: -2px;
}
.account-menu-action > span:first-child {
  color: var(--muted-text);
  font-size: var(--text-title, 20px);
}

.custom-scrollbar::-webkit-scrollbar {
  width: 4px;
}
.custom-scrollbar::-webkit-scrollbar-track {
  background: transparent;
}
.custom-scrollbar::-webkit-scrollbar-thumb {
  background-color: rgba(156, 163, 175, 0.3);
  border-radius: 2px;
}
.custom-scrollbar:hover::-webkit-scrollbar-thumb {
  background-color: rgba(156, 163, 175, 0.5);
}
</style>
