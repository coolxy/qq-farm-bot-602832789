<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseInput from '@/components/ui/BaseInput.vue'
import BrandMark from '@/components/ui/BrandMark.vue'
import { useUserStore } from '@/stores/user'

declare const __APP_VERSION_LABEL__: string

const userStore = useUserStore()
// 构建期常量只作首屏兜底：提交钩子 bump 版本号时不会重建前端，
// 只认常量的话登录页会一直挂着旧版本。挂载后向服务端要真值。
const appVersionLabel = ref(__APP_VERSION_LABEL__)
const gameVersion = ref('')
const wxGameVersion = ref('')
const username = ref('')
const password = ref('')
const loading = ref(false)
const succeeded = ref(false)
const signedIn = ref(false)
/** 哪一步出错：username / password / form（网络等整体错误）。 */
const errorField = ref<'username' | 'password' | 'form' | ''>('')
const errorMessage = ref('')
const remainingAttempts = ref<number | null>(null)
const capsLockOn = ref(false)
const shaking = ref(false)
const mustChangePassword = ref(false)
const cardRef = ref<HTMLElement | null>(null)
const passwordRef = ref<{ focus: () => void, select: () => void } | null>(null)

/** 锁定 / 限流的截止时间（毫秒时间戳）；0 表示不在倒计时。 */
const lockoutUntil = ref(0)
const rateLimitUntil = ref(0)
const lockoutTotalMs = ref(0)
const now = ref(Date.now())
let ticker: ReturnType<typeof setInterval> | undefined

const lockoutLeftMs = computed(() => Math.max(0, lockoutUntil.value - now.value))
const rateLimitLeftMs = computed(() => Math.max(0, rateLimitUntil.value - now.value))
const isLocked = computed(() => lockoutLeftMs.value > 0)
const isRateLimited = computed(() => rateLimitLeftMs.value > 0)
const blocked = computed(() => isLocked.value || isRateLimited.value)
const lockoutRatio = computed(() => {
  const total = lockoutTotalMs.value
  return total > 0 ? lockoutLeftMs.value / total : 0
})

const usernameValid = computed(() => {
  const name = username.value
  if (!name)
    return { valid: false, message: '' }
  if (name.length < 3)
    return { valid: false, message: '用户名至少3位' }
  if (name.length > 32)
    return { valid: false, message: '用户名最多32位' }
  if (!/^\w+$/.test(name))
    return { valid: false, message: '只能包含字母、数字、下划线' }
  return { valid: true, message: '' }
})
const passwordError = computed(() => (errorField.value === 'password' ? errorMessage.value : ''))
const usernameError = computed(() => (errorField.value === 'username' ? errorMessage.value : ''))
const formError = computed(() => (errorField.value === 'form' ? errorMessage.value : ''))

/** 倒计时文案：锁定按分秒显示，限流按秒显示。 */
const lockoutText = computed(() => {
  const total = Math.ceil(lockoutLeftMs.value / 1000)
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
})
const rateLimitText = computed(() => `${Math.ceil(rateLimitLeftMs.value / 1000)} 秒`)

/** 每半秒走一次：倒计时结束就把「锁定 / 限流」提示清掉，回到正常表单。 */
function tick() {
  now.value = Date.now()
  if (lockoutUntil.value && now.value >= lockoutUntil.value) {
    lockoutUntil.value = 0
    clearError()
  }
  if (rateLimitUntil.value && now.value >= rateLimitUntil.value) {
    rateLimitUntil.value = 0
    if (errorField.value === 'form' && !lockoutUntil.value)
      clearError()
  }
}

function reducedMotion() {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

function fail(field: 'username' | 'password' | 'form', message: string) {
  errorField.value = field
  errorMessage.value = message
  remainingAttempts.value = null
  if (reducedMotion()) {
    shaking.value = false
    return
  }
  shaking.value = false
  // 连续两次失败时让动画从头再播一遍
  void cardRef.value?.offsetWidth
  shaking.value = true
}

function validateForm(): boolean {
  if (!username.value) {
    fail('username', '请输入用户名')
    return false
  }
  if (!usernameValid.value.valid) {
    fail('username', usernameValid.value.message)
    return false
  }
  if (!password.value) {
    fail('password', '请输入密码')
    return false
  }
  return true
}

function clearError() {
  if (!errorField.value)
    return
  errorField.value = ''
  errorMessage.value = ''
  remainingAttempts.value = null
}

async function handleSubmit() {
  if (loading.value || blocked.value || !validateForm())
    return

  loading.value = true
  clearError()

  try {
    const result = await userStore.login(username.value, password.value)
    if (result.ok) {
      succeeded.value = true
      mustChangePassword.value = result.data?.mustChangePassword === true
      setTimeout(() => {
        signedIn.value = true
      }, 650)
      setTimeout(() => {
        window.location.href = '/'
      }, 1500)
    }
    else if (result.errorType === 'rate_limit') {
      // 剩余秒数由下方的实时倒计时给出，这里不带秒数，避免过期后还写着旧值
      fail('form', '请求过于频繁')
      rateLimitUntil.value = result.remainingMs ? Date.now() + result.remainingMs : 0
    }
    else if (result.errorType === 'locked') {
      fail('form', result.error || '账户已被锁定')
      if (result.remainingMs) {
        lockoutTotalMs.value = result.remainingMs
        lockoutUntil.value = Date.now() + result.remainingMs
      }
      else {
        lockoutUntil.value = 0
      }
    }
    else if (result.errorType === 'invalid_credentials') {
      fail('password', '用户名或密码错误')
      remainingAttempts.value = typeof result.remainingAttempts === 'number' ? result.remainingAttempts : null
      passwordRef.value?.select()
    }
    else {
      fail('form', result.error || '登录失败')
    }
  }
  catch (e: any) {
    const data = e.response?.data
    if (data?.errorType === 'rate_limit') {
      fail('form', '请求过于频繁')
      rateLimitUntil.value = data.remainingMs ? Date.now() + data.remainingMs : 0
    }
    else if (data?.errorType === 'locked') {
      fail('form', getApiErrorMessage(data, '账户已被锁定'))
      if (data.remainingMs) {
        lockoutTotalMs.value = data.remainingMs
        lockoutUntil.value = Date.now() + data.remainingMs
      }
    }
    else {
      fail('form', getApiErrorMessage(e, '操作异常'))
    }
  }
  finally {
    loading.value = false
  }
}

function onPasswordKeyup(event: KeyboardEvent) {
  capsLockOn.value = !!event.getModifierState?.('CapsLock')
}

async function fetchGameVersion() {
  try {
    const res = await api.get('/api/game-version')
    if (res.data.ok) {
      gameVersion.value = res.data.clientVersion
      wxGameVersion.value = res.data.wxClientVersion || ''
    }
  }
  catch (e) {
    console.error('获取游戏版本失败:', e)
  }
}

/** 面板版本号取服务端仓库根 version.json，构建期常量只兜底（服务不可达时不清空）。 */
async function fetchWebVersion() {
  try {
    const res = await api.get('/api/version')
    const label = String(res.data?.data?.label || '').trim()
    if (label)
      appVersionLabel.value = label
  }
  catch (e) {
    console.error('获取面板版本失败:', e)
  }
}

onMounted(() => {
  void fetchGameVersion()
  void fetchWebVersion()
  ticker = setInterval(tick, 500)
})

onBeforeUnmount(() => clearInterval(ticker))
</script>

<template>
  <main class="login-container">
    <section ref="cardRef" class="login-card" :class="{ 'is-shaking': shaking }" @animationend.self="shaking = false">
      <!-- 锁定倒计时（#067）：时间到之前不显示表单，到点后自动回到表单 -->
      <div v-if="isLocked" class="lockout">
        <div class="lockout__dial" role="timer" :aria-label="`还剩 ${lockoutText}`">
          <svg viewBox="0 0 168 168" aria-hidden="true">
            <circle class="lockout__ring-bg" cx="84" cy="84" r="78" />
            <circle class="lockout__ring" cx="84" cy="84" r="78" pathLength="100" :style="{ '--p': lockoutRatio }" />
          </svg>
          <span class="lockout__ticks" aria-hidden="true" />
          <span class="lockout__lock" aria-hidden="true">
            <svg viewBox="0 0 62 70"><path class="lockout__shackle" d="M16 32V22a15 15 0 0 1 30 0v10" /><rect class="lockout__body" x="6" y="30" width="50" height="38" rx="10" /><circle class="lockout__keyhole" cx="31" cy="47" r="5" /><rect class="lockout__keyhole" x="29" y="49" width="4" height="9" rx="2" /></svg>
          </span>
          <span class="lockout__time" aria-hidden="true">{{ lockoutText }}</span>
        </div>
        <h2 class="lockout__title">
          暂时锁定
        </h2>
        <p class="lockout__text">
          连续密码错误次数过多。<br>时间到后自动回到登录。
        </p>
      </div>

      <!-- 登录表单 -->
      <div v-else-if="!signedIn" class="login-pane">
        <header class="logo-area">
          <span class="logo-icon">
            <BrandMark :size="34" />
          </span>
          <div class="logo-text">
            <span class="logo-kicker">QQ FARM</span>
            <h1 class="logo-title">
              QQ农场智能助手
            </h1>
            <p class="logo-subtitle">
              超级管理员登录
            </p>
          </div>
        </header>

        <form class="form-area" @submit.prevent="handleSubmit">
          <div class="form-group" :class="{ 'is-bad': errorField === 'username' }">
            <label class="form-label" for="username">
              <span class="i-carbon-user" />
              用户名
            </label>
            <BaseInput
              id="username"
              v-model="username"
              type="text"
              placeholder="请输入用户名"
              autocomplete="username"
              :aria-invalid="errorField === 'username' || undefined"
              aria-describedby="username-error"
              required
              @input="clearError"
            />
            <p id="username-error" class="field-error" :class="{ 'is-on': !!usernameError || (!!username && !usernameValid.valid) }">
              <span>{{ usernameError || (username && !usernameValid.valid ? usernameValid.message : '') }}</span>
            </p>
          </div>

          <div class="form-group" :class="{ 'is-bad': errorField === 'password' }">
            <label class="form-label" for="password">
              <span class="i-carbon-locked" />
              密码
            </label>
            <span class="caps-hint" :class="{ 'is-on': capsLockOn }" aria-live="polite">大写锁定已开启</span>
            <BaseInput
              id="password"
              ref="passwordRef"
              v-model="password"
              type="password"
              placeholder="请输入密码"
              autocomplete="current-password"
              :aria-invalid="errorField === 'password' || undefined"
              aria-describedby="password-error"
              required
              @input="clearError"
              @keyup="onPasswordKeyup"
            />
            <p id="password-error" class="field-error" :class="{ 'is-on': !!passwordError }" role="alert">
              <span>{{ passwordError }}<template v-if="passwordError && remainingAttempts !== null"> · 还剩 {{ remainingAttempts }} 次</template></span>
            </p>
          </div>

          <!-- 整体错误：网络异常、限流 -->
          <div class="message error-message" :class="{ 'is-on': !!formError }" role="alert">
            <span><span class="i-carbon-warning-alt" aria-hidden="true" />{{ formError }}<template v-if="formError && isRateLimited">（{{ rateLimitText }}后可重试）</template></span>
          </div>

          <button
            type="submit"
            class="submit-btn"
            :class="{ 'is-busy': loading, 'is-ok': succeeded }"
            :disabled="loading || succeeded || blocked"
            :aria-label="loading ? '正在验证' : succeeded ? '登录成功' : undefined"
          >
            <span class="submit-btn__label"><span class="i-carbon-login" />登录</span>
            <i class="submit-btn__spinner" aria-hidden="true" />
            <svg class="submit-btn__check" viewBox="0 0 26 26" aria-hidden="true"><path d="M6 13.5l4.5 4.5L20 8.5" /></svg>
          </button>
        </form>

        <footer class="card-footer">
          <div class="footer-info">
            <span>Web {{ appVersionLabel }}</span>
            <span v-if="gameVersion">QQ {{ gameVersion }}</span>
            <span v-if="wxGameVersion">微信 {{ wxGameVersion }}</span>
          </div>
          <a href="https://github.com/602832789/qq-farm-bot" target="_blank" rel="noopener noreferrer" class="github-link" aria-label="GitHub">
            <span class="i-carbon-logo-github" />
          </a>
        </footer>
      </div>

      <!-- 登录成功（#062）：对勾画完后滑进来 -->
      <div v-else class="welcome" role="status">
        <span class="welcome__mark">
          <BrandMark :size="44" />
        </span>
        <h2 class="welcome__title">
          欢迎回来
        </h2>
        <p class="welcome__text">
          {{ mustChangePassword ? '登录成功，请修改默认密码' : '登录成功，正在进入面板' }}
        </p>
      </div>
    </section>
  </main>
</template>

<style scoped>
/* 登录页反馈（Lucian UX/UI Prompt #062 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#062
   与 #067 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#067）。
   #062：提交时按钮缩成圆形转圈；出错时整张卡片摇头、字段下方滑出提示；成功时按钮变对勾再切到欢迎页。
   #067：锁定时显示带环形倒计时的锁。 */
.login-container {
  position: relative;
  display: grid;
  width: 100%;
  min-height: 100dvh;
  place-items: center;
  overflow: hidden;
  padding: 28px 18px;
  color: var(--theme-text);
  background: var(--app-bg);
}

.login-card {
  position: relative;
  z-index: 1;
  width: min(430px, 100%);
  border: 1px solid var(--glass-border);
  border-radius: var(--ui-radius-card);
  background: var(--surface-1);
  box-shadow: var(--glass-edge), var(--glass-shadow);
}

.login-card.is-shaking {
  animation: login-shake 0.5s cubic-bezier(0.36, 0.07, 0.19, 0.97);
}

@keyframes login-shake {
  15% {
    transform: translateX(-9px) rotate(-0.6deg);
  }
  30% {
    transform: translateX(8px) rotate(0.5deg);
  }
  45% {
    transform: translateX(-6px);
  }
  60% {
    transform: translateX(4px);
  }
  75% {
    transform: translateX(-2px);
  }
}

.login-pane,
.lockout,
.welcome {
  padding: 30px;
}

.lockout,
.welcome {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  animation: login-pane-in 0.5s cubic-bezier(0.2, 0.8, 0.2, 1);
}

@keyframes login-pane-in {
  from {
    opacity: 0;
    transform: translateX(24px);
  }
}

.logo-area {
  display: flex;
  align-items: center;
  gap: 14px;
  padding-bottom: 22px;
  border-bottom: 1px solid var(--surface-border);
}

.logo-icon {
  display: grid;
  width: 56px;
  height: 56px;
  flex: none;
  place-items: center;
  border: 1px solid var(--surface-border);
  border-radius: 16px;
  background: color-mix(in srgb, var(--theme-primary) 10%, var(--surface-1));
}

.logo-text {
  min-width: 0;
}

.logo-kicker {
  color: var(--theme-primary);
  font-size: var(--text-caption, 12px);
  font-weight: 700;
  letter-spacing: 0;
}

.logo-title {
  margin: 2px 0 0;
  font-size: var(--text-title, 20px);
  font-weight: 700;
  line-height: 1.2;
  letter-spacing: 0;
}

.logo-subtitle {
  margin: 5px 0 0;
  color: var(--muted-text);
  font-size: var(--text-caption, 12px);
}

.form-area {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding-top: 24px;
}

.form-group {
  position: relative;
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 7px;
}

.form-label {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  color: var(--theme-text);
  font-size: var(--text-footnote, 13px);
  font-weight: 600;
}

.form-label > span {
  color: var(--theme-primary);
}

.login-card :deep(.base-input) {
  height: 42px;
  border-radius: var(--ui-radius-control);
  transition:
    background-color 0.25s,
    box-shadow 0.25s;
}

.login-card :deep(.base-input:focus) {
  background: var(--surface-1);
  box-shadow:
    inset 0 0 0 1.5px var(--theme-primary),
    0 0 0 4px color-mix(in srgb, var(--theme-primary) 12%, transparent);
}

.form-group.is-bad :deep(.base-input) {
  background: color-mix(in srgb, var(--ui-danger) 6%, var(--surface-1));
  box-shadow: inset 0 0 0 1.5px var(--ui-danger);
}

.caps-hint {
  position: absolute;
  right: 0;
  top: 0;
  color: var(--ui-warning);
  font-size: var(--text-caption, 12px);
  font-weight: 800;
  opacity: 0;
  transition: opacity 0.2s;
}

.caps-hint.is-on {
  opacity: 1;
}

/* 字段级提示：平时折叠，出错时展开 */
.field-error {
  display: grid;
  grid-template-rows: 0fr;
  margin: 0;
  color: var(--ui-danger);
  font-size: var(--text-footnote, 13px);
  font-weight: 650;
  transition: grid-template-rows 0.35s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.field-error.is-on {
  grid-template-rows: 1fr;
}

.field-error::before {
  content: '';
  display: block;
  height: 0;
  transition: height 0.35s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.field-error.is-on::before {
  height: 2px;
}

.field-error > span {
  min-height: 0;
  overflow: hidden;
}

.message {
  display: grid;
  grid-template-rows: 0fr;
  align-items: start;
  color: var(--ui-danger);
  font-size: var(--text-caption, 12px);
  line-height: 1.5;
  transition: grid-template-rows 0.35s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.message.is-on {
  grid-template-rows: 1fr;
}

.message::before {
  content: '';
  display: block;
  height: 0;
  transition: height 0.35s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.message.is-on::before {
  height: 2px;
}

.message > span {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  min-height: 0;
  overflow: hidden;
  padding: 0;
  border: 0 solid transparent;
  border-radius: 8px;
  transition:
    padding 0.35s cubic-bezier(0.2, 0.8, 0.2, 1),
    background-color 0.35s,
    border-color 0.35s;
}

.message.is-on > span {
  padding: 10px 11px;
  border-width: 1px;
  border-color: color-mix(in srgb, var(--ui-danger) 24%, transparent);
  background: var(--ui-danger-soft);
}

/* 提交按钮：平时是整条胶囊，提交时缩成圆形转圈，成功时变绿画勾 */
.submit-btn {
  position: relative;
  align-self: center;
  width: 100%;
  height: 46px;
  margin-top: 4px;
  overflow: hidden;
  border: 0;
  border-radius: 999px;
  background: var(--theme-primary);
  color: #fff;
  font-size: var(--text-body, 16px);
  font-weight: 600;
  box-shadow: 0 6px 16px color-mix(in srgb, var(--theme-primary) 26%, transparent);
  cursor: pointer;
  transition:
    width 0.45s cubic-bezier(0.34, 1.45, 0.64, 1),
    border-radius 0.45s cubic-bezier(0.34, 1.45, 0.64, 1),
    background-color 0.4s,
    box-shadow 0.4s,
    transform 0.3s cubic-bezier(0.34, 1.45, 0.64, 1);
}

.submit-btn:hover:not(:disabled) {
  filter: brightness(1.03);
}

.submit-btn:active:not(:disabled) {
  transform: scale(0.97);
}

.submit-btn:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: 3px;
}

.submit-btn:disabled {
  cursor: not-allowed;
}

.submit-btn__label {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  transition: opacity 0.2s;
}

.submit-btn__spinner {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 22px;
  height: 22px;
  margin: -11px 0 0 -11px;
  border: 2.5px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  opacity: 0;
  animation: login-spin 0.7s linear infinite;
}

.submit-btn__check {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 26px;
  height: 26px;
  margin: -13px 0 0 -13px;
  fill: none;
  stroke: currentColor;
  stroke-width: 3;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.submit-btn__check path {
  stroke-dasharray: 26;
  stroke-dashoffset: 26;
  transition: stroke-dashoffset 0.4s cubic-bezier(0.2, 0.8, 0.2, 1) 0.1s;
}

.submit-btn.is-busy,
.submit-btn.is-ok {
  width: 46px;
  border-radius: 23px;
}

.submit-btn.is-busy .submit-btn__label,
.submit-btn.is-ok .submit-btn__label {
  opacity: 0;
}

.submit-btn.is-busy .submit-btn__spinner {
  opacity: 1;
}

.submit-btn.is-ok {
  background: var(--ui-success);
  box-shadow: 0 6px 16px color-mix(in srgb, var(--ui-success) 30%, transparent);
}

.submit-btn.is-ok .submit-btn__check path {
  stroke-dashoffset: 0;
}

@keyframes login-spin {
  to {
    transform: rotate(360deg);
  }
}

.card-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 22px;
  padding-top: 17px;
  border-top: 1px solid var(--surface-border);
  color: var(--muted-text);
  font-size: var(--text-caption, 12px);
}

.footer-info {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
}

.github-link {
  display: grid;
  width: 30px;
  height: 30px;
  place-items: center;
  border-radius: 8px;
  color: var(--muted-text);
  text-decoration: none;
  transition:
    color 0.15s,
    background 0.15s;
}

.github-link:hover {
  color: var(--theme-primary);
  background: var(--surface-2);
}

/* 锁定倒计时 */
.lockout__dial {
  position: relative;
  width: 168px;
  height: 168px;
  flex: none;
}

.lockout__dial > svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  transform: rotate(-90deg);
}

.lockout__dial circle {
  fill: none;
  stroke-width: 8;
}

.lockout__ring-bg {
  stroke: var(--surface-3);
}

.lockout__ring {
  stroke: var(--ui-warning);
  stroke-linecap: round;
  stroke-dasharray: 100;
  stroke-dashoffset: calc(100 - var(--p, 1) * 100);
  transition: stroke 0.4s;
}

.lockout__ticks {
  position: absolute;
  inset: 16px;
  border-radius: 50%;
  background: repeating-conic-gradient(var(--surface-border-strong) 0 1deg, transparent 1deg 15deg);
  -webkit-mask: radial-gradient(circle, transparent 62%, #000 63%, #000 68%, transparent 69%);
  mask: radial-gradient(circle, transparent 62%, #000 63%, #000 68%, transparent 69%);
}

.lockout__lock {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 62px;
  height: 70px;
  margin: -40px 0 0 -31px;
}

.lockout__lock svg {
  width: 100%;
  height: 100%;
  overflow: visible;
}

.lockout__shackle {
  fill: none;
  stroke: var(--theme-text);
  stroke-width: 6;
  stroke-linecap: round;
  transform-origin: 46px 30px;
  transition: transform 0.7s cubic-bezier(0.34, 1.45, 0.64, 1);
}

.lockout__body {
  fill: var(--theme-text);
  transition: fill 0.4s;
}

.lockout__keyhole {
  fill: var(--surface-1);
}

.lockout__time {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 30px;
  color: var(--muted-text);
  font-size: var(--text-body, 16px);
  font-weight: 850;
  font-variant-numeric: tabular-nums;
}

.lockout__title,
.welcome__title {
  margin: 22px 0 6px;
  font-size: var(--text-title, 20px);
  font-weight: 700;
  line-height: 1.2;
}

.lockout__text,
.welcome__text {
  margin: 0;
  color: var(--muted-text);
  font-size: var(--text-footnote, 13px);
  line-height: 1.55;
}

/* 登录成功 */
.welcome {
  min-height: 420px;
  justify-content: center;
}

.welcome__mark {
  display: grid;
  width: 88px;
  height: 88px;
  place-items: center;
  border-radius: 28px;
  background: var(--surface-1);
  box-shadow:
    0 0 0 6px var(--surface-1),
    0 0 0 8px var(--ui-success);
}

@media (max-width: 480px) {
  .login-container {
    padding: 16px 12px;
  }

  .login-pane,
  .lockout,
  .welcome {
    padding: 24px 20px;
  }

  .logo-title {
    font-size: var(--text-headline, 17px);
  }
}

@media (prefers-reduced-motion: reduce) {
  .login-card.is-shaking,
  .lockout,
  .welcome,
  .submit-btn__spinner {
    animation: none;
  }
}
</style>
