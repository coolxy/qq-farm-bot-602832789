import type { TravelContact, TravelOffer, TravelPartyState } from './TravelParty.vue'
import type { Book } from './TravelPostcards.vue'
import type { TravelActivityDto, TravelCardHolderDto } from '@/stores/travel'

/**
 * evolution 版游历面板（TravelParty / TravelPostcards / TravelAtlas）是纯 props 组件，
 * 这里把 404 基线 `/api/activity-center/travel/*` 的 DTO 折叠成它们要的形状。
 * 只做字段改名与缺省补齐，不改数值含义：拿不到的字段一律留 null/0 并在界面上写明不可读。
 */

/** 好友游历状态码（TravelData 好友项的 state）：1 可邀请 / 3 旅行中 / 4 疲劳中 / 6 已结伴 */
const FRIEND_STATE_LABEL: Record<number, string> = {
  1: '空闲，可邀请',
  3: '旅行中',
  4: '疲劳中',
  6: '已结伴',
}

export function friendStateName(state: number) {
  return FRIEND_STATE_LABEL[state] || '状态未知'
}

/** 明信片 id 在 404 侧是字符串，evolution 组件里带数值型 card 字段，这里做一次稳定数值化。 */
export function cardNumber(id: string | number | undefined | null) {
  const value = Number(id)
  return Number.isFinite(value) ? value : 0
}

/** 数值化后的 card id 反查原字符串（给 store 提交用） */
export function cardIdOf(activity: TravelActivityDto | null, code: number) {
  const row = activity?.collection.cards.find(card => cardNumber(card.id) === code)
  return row?.id || String(code)
}

export function toBook(
  activity: TravelActivityDto | null,
  holders: TravelCardHolderDto[] | null | undefined,
  selectedId: number,
): Book {
  const cards = activity?.collection.cards || []
  const holdersKnown = Array.isArray(holders)
  const peers: Book['peers'] = holdersKnown
    ? holders!.map(row => ({
        ref: row.uid,
        name: row.name || row.uid,
        count: row.count,
        ask: row.count > 0,
        give: true,
      }))
    : []
  return {
    quiet: false,
    /** 卡牌碎片持有数（cardChip.count 由后端按背包算好） */
    funds: activity?.cardChip?.count ?? null,
    mark: activity?.cardChip?.name || '卡牌碎片',
    total: cards.length,
    selected: selectedId,
    inventory: cards.map(card => ({
      id: cardNumber(card.id),
      name: card.name,
      stars: card.star,
      cost: card.cost,
      exchange: card.canExchange,
      cities: card.city ? [card.city] : [],
      fresh: card.fresh,
      count: card.count,
      owned: card.owned,
      unlock: card.desc,
    })),
    remaining: activity?.cardQuota
      ? { gifts: activity.cardQuota.giveLeft, requests: activity.cardQuota.askLeft }
      : null,
    mail: (activity?.cardInbox || []).map((row, index) => ({
      ref: row.message,
      id: index + 1,
      name: row.nickname || row.uid,
      kind: row.kind === 1 ? 1 : 2,
      claim: row.kind === 1,
      decline: row.kind === 2,
      agree: row.kind === 2,
    })),
    peers,
    countsKnown: !!activity?.cardQuota,
    inboxKnown: !!activity,
  }
}

export function toParty(activity: TravelActivityDto | null, now: number): TravelPartyState {
  const invites = activity?.invites
  const sent = invites?.sent || []
  const received = invites?.received || []
  const friends: TravelContact[] = sent.map(row => ({
    key: row.uid,
    name: row.nickname || row.uid,
    stateName: friendStateName(row.state),
    /** 可邀请 = 好友空闲且本次还没发过邀请 */
    available: row.state === 1 && !row.pending,
    level: row.level,
    ref: row.uid,
  }))
  const incoming: TravelOffer[] = received.map(row => ({
    name: row.nickname || row.uid,
    count: row.gifts?.length || 0,
    available: row.state === 1,
    ends: row.invitedAt ? row.invitedAt + (row.durationSec || 0) : 0,
    ref: row.uid,
  }))
  const phase: TravelPartyState['phase'] = invites?.alreadyCompanion
    ? 'together'
    : invites?.degraded
      ? 'checking'
      : invites?.inviteOpen && (invites.inviteDeadline || 0) > now
        ? 'open'
        : 'closed'
  return {
    friends,
    incoming,
    phase,
    quiet: !friends.length && !incoming.length,
    pending: false,
    failed: !!invites?.degraded,
    until: invites?.inviteDeadline || 0,
  }
}

/** 行程阶段：404 侧只有 trip.status + settlePending，这里按协议枚举翻译成 evolution 的阶段名。 */
export function stageOf(activity: TravelActivityDto | null) {
  if (!activity)
    return 'home' as const
  const status = activity.trip?.status ?? 0
  if (activity.settlePending)
    return 'settle' as const
  if (status === 2)
    return 'traveling' as const
  if (status === 1)
    return 'preparing' as const
  return 'home' as const
}

/** 宠物犬状态（trip 里 field 2 的原始枚举）：0 空闲 / 2 旅行中 / 3 休息中 / 4 疲劳中 */
export function dogStateName(state: number, guarding: boolean) {
  if (guarding)
    return '农场守护中'
  if (state === 2)
    return '游历中'
  if (state === 3)
    return '休息中'
  if (state === 4)
    return '疲劳中'
  return '空闲'
}
