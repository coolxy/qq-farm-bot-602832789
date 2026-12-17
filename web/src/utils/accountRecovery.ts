import type { Account } from '@/stores/account'

/**
 * 账号「连接恢复」文案。
 *
 * 移植自 evolution `web/src/utils/accountRecovery.ts`，但数据源换成本地版的
 * 账号运行时状态（`runtimeState` / `reloginAt`），而不是 evolution 的
 * `recovery` 对象 —— 本地版没有独立的「重连计划」实体，掉线后的自愈计划
 * 就是 `runtimeState === 'relogin_waiting'` 加上重登倒计时。
 *
 * evolution 的 `recovery.kind` 有「掉线」与「被踢接管」两种；本地版只有
 * 「掉线后等待自动重登」这一种，因此文案统一用「重连」。
 */
export function canStopAccount(account: Account): boolean {
  return account.running === true || account.runtimeState === 'relogin_waiting'
}

/** 离线时的恢复提示；在线时返回空串。 */
export function recoveryLabel(account?: Account | null): string {
  if (!account)
    return ''
  if (account.runtimeState === 'logging_in')
    return '登录中'
  if (account.runtimeState === 'relogin_waiting') {
    const at = Number(account.reloginAt || 0)
    return at > 0
      ? `等待重连 · 预计 ${new Date(at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}`
      : '等待重连'
  }
  return ''
}

/** 账号连接状态的一句话标签。 */
export function accountConnectionLabel(account: Account): string {
  if (account.connected)
    return '在线'
  if (account.autoLogin === false)
    return '不登录'
  if (account.needsWxRescan)
    return '需要重新扫码'
  return recoveryLabel(account) || (account.running === false ? '已停止' : '连接待确认')
}
