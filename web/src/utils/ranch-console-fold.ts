/**
 * 3007 牧场 DTO → evolution 牧场操作台快照的纯折叠函数（无副作用，便于单测）。
 * 与 stores/ranch-console.ts 配套使用。
 */

/** evolution 读接口的 view → 3007 的 view + 参数。 */
export function localView(view: string, shopId: string): { view: string, shopId?: number } {
  if (view === 'animals')
    return { view: 'console' }
  if (view === 'shop')
    return { view: 'shop', shopId: Number(shopId) || 5 }
  if (view === 'mallGift')
    return { view: 'tasks' }
  return { view }
}

export function str(value: unknown): string {
  return value === undefined || value === null ? '' : String(value)
}

/** 3007 的栏舍类型是中文字符串（窝/棚），evolution 快照用 1/2。 */
export function housingType(value: unknown): number | null {
  if (value === 1 || value === '1' || value === '窝')
    return 1
  if (value === 2 || value === '2' || value === '棚')
    return 2
  return null
}

/** 把 3007 的 itemDto（id 为数字）统一成 evolution 形状（id 为字符串）。 */
export function item(value: any): any {
  if (!value || typeof value !== 'object')
    return value
  return { ...value, id: str(value.id), count: str(value.count ?? value.total ?? '') }
}

export function facilityDto(row: any, serverTime: number): any {
  const next = row.next
  const inProgress = [1, 2].includes(Number(row.upgradeState)) && Number(row.upgradeEndTime) > serverTime
  const endTimeMs = Number(row.upgradeEndTime) || 0
  const canComplete = !!row.upgradeState && endTimeMs > 0 && endTimeMs <= serverTime
  const upgrade = {
    status: inProgress ? 'in_progress' : next ? (next.available ? 'available' : 'not_available') : 'max',
    nextLevel: next?.level ?? null,
    nextCapacity: next?.capacity ?? null,
    requiredLevel: next?.requiredLevel ?? null,
    durationSec: next?.durationSec ?? null,
    costs: (next?.costs || []).map(item),
    canStart: !!next?.available,
    canComplete,
    endTimeMs: endTimeMs || null,
    reason: !next ? '已达到最高等级' : (!next.available && next.requiredLevel != null && Number(row.level) > 0 ? `牧场 ${next.requiredLevel} 级可升` : ''),
    upgradeState: row.upgradeState,
  }
  return {
    ...row,
    id: str(row.id),
    upgrade,
    feed: row.feed ? { ...row.feed, remainingSec: row.feed.remainingSec } : null,
    ranch: row.ranch
      ? {
          ...row.ranch,
          husbandryType: housingType(row.ranch.husbandryType) ?? housingType(row.ranch.husbandryTypeCode),
          animals: (row.ranch.animals || []).map((animal: any) => ({ ...animal, id: str(animal.id), ranchId: str(animal.ranchId) })),
        }
      : null,
  }
}

/** console 视图 → evolution 的 animals 视图快照。 */
export function foldConsole(data: any): any {
  const serverTime = Number(data.serverTime) || Date.now()
  const inventory = (data.bag || []).map((row: any) => ({
    ...row,
    id: str(row.id),
    uid: str(row.uid),
    count: str(row.count),
    husbandryType: housingType(row.husbandryType) ?? housingType(row.husbandryTypeCode),
  }))
  const cubs = inventory.filter((row: any) => row.animalId)
  return {
    ...data,
    currencies: (data.currencies || []).map((row: any) => ({ ...row, id: str(row.id), total: str(row.count), available: str(row.count) })),
    facilities: (data.facilities || []).map((row: any) => facilityDto(row, serverTime)),
    animals: (data.facilities || []).flatMap((row: any) => (row.ranch?.animals || []).map((animal: any) => ({ ...animal, ranchId: str(row.id) }))),
    inventory,
    cubs,
    tasks: data.tasks || [],
    tasksState: data.tasks ? 'known' : 'unknown',
    mallGift: data.mallGift || undefined,
    sceneRecoveryRequired: false,
    grass: str(data.grass),
    dailyEarnings: data.dailyEarnings,
    automaticRevision: 0,
  }
}

/** 把 3007 的操作回执折成 evolution 的 result 形状。 */
export function foldResult(id: string, action: string, label: string, data: any): any {
  const confirmed = data?.status === 'confirmed'
  return {
    id,
    action,
    outcome: confirmed ? 'confirmed' : 'not_sent',
    label,
    message: data?.notice || (confirmed ? '操作已确认' : '当前没有可操作项目'),
    completed: Number(data?.completed ?? (confirmed ? 1 : 0)),
    rewards: (data?.rewards || []).map(item),
    costs: (data?.costs || []).map(item),
    automatic: false,
  }
}
