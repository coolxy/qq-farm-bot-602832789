export interface AccountRuntime {
  running?: boolean
  runtimeState?: 'logging_in' | 'relogin_waiting' | 'running' | 'offline' | 'stopping' | 'stopped'
  reloginAt?: number | null
}

export function isAccountActive(account: AccountRuntime) {
  return !!account.running || account.runtimeState === 'logging_in' || account.runtimeState === 'relogin_waiting'
}

export function getAccountRuntimeStatus(account: AccountRuntime, now: number) {
  switch (account.runtimeState) {
    case 'logging_in':
      return { text: '登录中', color: 'bg-[var(--ui-blue)]', busy: true, pulse: true }
    case 'relogin_waiting': {
      const deadline = Number(account.reloginAt)
      const seconds = Number.isFinite(deadline) ? Math.max(0, Math.ceil((deadline - now) / 1000)) : 0
      // 重登等待给呼吸脉冲：倒计时在走，状态点必须是“活着”的（旧版登录动画）。
      return { text: seconds > 0 ? `掉线重登，剩余 ${seconds} 秒` : '掉线重登，即将登录', color: 'bg-[var(--ui-warning-fill)]', busy: false, pulse: true }
    }
    case 'running':
      return { text: '运行中', color: 'bg-[var(--ui-success)]', busy: false, pulse: false }
    case 'offline':
      return { text: '已掉线', color: 'bg-[var(--ui-danger)]', busy: false, pulse: false }
    case 'stopping':
      return { text: '停止中', color: 'bg-[var(--surface-3)]', busy: true, pulse: true }
    case 'stopped':
      return { text: '已停止', color: 'bg-[var(--surface-3)]', busy: false, pulse: false }
    default:
      return { text: account.running ? '运行中' : '已停止', color: account.running ? 'bg-[var(--ui-success)]' : 'bg-[var(--surface-3)]', busy: false, pulse: false }
  }
}
