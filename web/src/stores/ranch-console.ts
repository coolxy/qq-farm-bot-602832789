import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import api from '@/api'
import { foldConsole, foldResult, item, localView, str } from '@/utils/ranch-console-fold'
import { createRequestGuard } from '@/utils/request-guard'

/**
 * evolution 版牧场操作台的 store（移植自 qq-farm-evolution `stores/ranch.ts`）。
 *
 * 接口形状与 evolution 完全一致（refresh / prepare / execute / closeQuote / acknowledge /
 * readFriend / reportFriendPanel / blocked / uncertain / mallGiftLabel ...），
 * 但数据全部来自 3007 原生接口：
 * - `/api/ranch?view=console|shop|tasks|market|friends`（console 为一次进场读齐概览 + 背包 + 任务）
 * - `/api/ranch/:action/quote` → 报价；`/api/ranch/:action` 带 `expected.signature` → 执行
 * evolution 的服务端确认单（quoteId / TTL / cancel / acknowledge）在 3007 不存在，
 * 这里用「报价签名 + 本地 60 秒有效期」等价替代：状态变化后端会以 RANCH_OFFER_CHANGED 拒绝。
 */

const mallGiftLabels: Record<string, string> = {
  ready: '今日可领取',
  claimed: '今日已领取',
  unavailable: '今日暂无可领礼包',
  unknown: '正在核对限购记录，今天不会重复领取',
  unconfirmed: '商城暂未返回完整的领取条件',
}

/** 报价确认单本地有效期（毫秒），与 evolution 的服务端 TTL 对齐。 */
const QUOTE_TTL_MS = 60_000
/** evolution 动作名 → 3007 动作名。 */
const ACTION_ALIASES: Record<string, string> = { stealFriend: 'steal', cleanFriend: 'cleanFriend' }

export const useRanchConsoleStore = defineStore('ranch-console', () => {
  const accountId = ref('')
  const view = ref('animals')
  const shopId = ref('5')
  const state = ref<any>(null)
  const readError = ref(false)
  const loading = ref(false)
  const preparing = ref(false)
  const operating = ref(false)
  const acknowledging = ref(false)
  const error = ref('')
  const errorCode = ref('')
  const quote = ref<any>(null)
  const reviewNotice = ref('')
  const result = ref<any>(null)
  const automation = ref<any>(null)
  const savingAutomation = ref(false)
  const optionState = ref<any>(null)
  const optionShops = ref<Record<string, any>>({})
  const optionError = ref('')
  const loadingOptions = ref(false)
  const guard = createRequestGuard({ accountId: () => accountId.value })
  let expiryTimer: ReturnType<typeof setTimeout> | undefined
  const quoteSeq = createRequestGuard()
  const outcomes = new Map<string, any>()
  /**
   * 本地确认模型只产出 confirmed / not_sent；待核对由 operation-state 保存，
   * 并在刷新后收敛为 acknowledged。evolution 的服务端回执字段不会出现在这里。
   */
  const uncertain = computed(() => ['pending', 'unknown', 'partial'].includes(result.value?.outcome || '')
    && !(result.value?.action === 'claimMallGift' && result.value?.automatic))
  const mallGiftLabel = computed(() => {
    if (loading.value)
      return '查询中…'
    if (readError.value)
      return '重新查询'
    return mallGiftLabels[state.value?.mallGift?.status] || '查看今日礼包'
  })
  const blocked = computed(() => !state.value || readError.value || loading.value || preparing.value || operating.value || acknowledging.value || uncertain.value || !!state.value?.sceneRecoveryRequired)

  function cancel() {
    void closeQuote()
    guard.invalidate()
    quoteSeq.invalidate()
    loadingOptions.value = false
    loading.value = false
    preparing.value = false
    operating.value = false
    acknowledging.value = false
    savingAutomation.value = false
  }
  function bind(id: string) {
    cancel()
    accountId.value = String(id || '')
    state.value = null
    optionState.value = null
    optionShops.value = {}
    optionError.value = ''
    automation.value = null
    readError.value = false
    error.value = ''
    errorCode.value = ''
    result.value = outcomes.get(accountId.value) || null
  }
  function headers(id: string) {
    return { headers: { 'x-account-id': id }, skipErrorToast: true } as any
  }
  function failure(e: any) {
    const body = e?.response?.data
    error.value = body?.error || e?.message || '牧场请求暂时失败，请稍后重试'
    errorCode.value = body?.code || body?.errorCode || ''
  }
  function clearQuote() {
    clearTimeout(expiryTimer)
    quote.value = null
    reviewNotice.value = ''
  }
  function showQuote(selected: any) {
    clearQuote()
    quote.value = selected
    const remaining = selected.deadline - performance.now()
    if (remaining <= 0) {
      reviewNotice.value = '本次确认已到期，请重新核对数量和费用。'
      return
    }
    expiryTimer = setTimeout(() => {
      reviewNotice.value = '本次确认已到期，请重新核对数量和费用。'
    }, remaining)
  }

  async function read(nextView: string, nextShop: string) {
    const id = accountId.value
    const { view: local, shopId: shop } = localView(nextView, nextShop)
    const { data } = await api.get('/api/ranch', { params: { view: local, shopId: shop }, ...headers(id), timeout: 45000 })
    if (data?.ok !== true || !data.data)
      throw Object.assign(new Error(data?.error || '牧场数据未能读取'), { response: { data } })
    if (data.data.unlocked === false)
      throw Object.assign(new Error(data.data.reason || '牧场尚未解锁'), { response: { data: { code: 'RANCH_LOCKED', error: data.data.reason } } })
    return data.data
  }

  async function refresh(nextView = view.value, nextShop = shopId.value) {
    const id = accountId.value
    if (!id || operating.value || acknowledging.value)
      return false
    const ticket = guard.next(id)
    preparing.value = false
    view.value = nextView
    shopId.value = nextShop
    if (nextView === 'mallGift' || nextView === 'animals')
      state.value = state.value ? { ...state.value, mallGift: undefined } : null
    loading.value = true
    error.value = ''
    errorCode.value = ''
    void closeQuote()
    try {
      const data = await read(nextView, nextShop)
      if (guard.isStale(ticket))
        return false
      if (nextView === 'animals') {
        state.value = foldConsole(data)
        rememberOptions(state.value)
      }
      else if (nextView === 'shop') {
        state.value = { ...(state.value || {}), ...data, shop: { ...(data.shop || {}), goods: (data.shop?.goods || []).map((good: any) => ({ ...good, id: str(good.id), reward: item(good.reward), price: item(good.price) })) } }
      }
      else if (nextView === 'market') {
        state.value = { ...(state.value || {}), ...data, market: { ...(data.market || {}), goods: (data.market?.goods || []).map((good: any) => ({ ...good, id: str(good.id), reward: item(good.reward), price: item(good.price) })) } }
      }
      else {
        state.value = { ...(state.value || {}), ...data, tasks: data.tasks || (state.value?.tasks || []), tasksState: data.tasks ? 'known' : (state.value?.tasksState || 'unknown'), mallGift: data.mallGift || state.value?.mallGift }
      }
      readError.value = false
      return true
    }
    catch (e: any) {
      if (!guard.isStale(ticket) && e?.code !== 'ERR_CANCELED') {
        failure(e)
        readError.value = true
      }
      return false
    }
    finally {
      if (!guard.isStale(ticket))
        loading.value = false
    }
  }

  /** 3007 的 produce / harvest 单只动物入参是 { ranchId, animalId }。 */
  function localInput(action: string, input: Record<string, any>) {
    if (input?.targets?.length === 1)
      return { ...input, ranchId: input.targets[0].ranchId, animalId: input.targets[0].animalId, targets: undefined }
    if (action === 'claimTasks' && input.double === false)
      return { ...input, double: undefined }
    return input
  }

  async function prepare(action: string, input: Record<string, any> = {}, renewing = false) {
    const id = accountId.value
    if (!id || blocked.value)
      return false
    if (!renewing)
      void closeQuote()
    const local = ACTION_ALIASES[action] || action
    const ticket = quoteSeq.next(id)
    preparing.value = true
    error.value = ''
    errorCode.value = ''
    try {
      const intent = { action, input: JSON.parse(JSON.stringify(input)) }
      const { data } = await api.post(`/api/ranch/${local}/quote`, localInput(local, input), { ...headers(id), timeout: 45000 })
      if (quoteSeq.isStale(ticket))
        return false
      if (data?.ok !== true)
        throw Object.assign(new Error(data?.error || '未能准备操作'), { response: { data } })
      const offer = data.data
      if (offer?.skipped || !offer?.count)
        throw Object.assign(new Error(offer?.message || '当前没有可操作项目'), { response: { data: { ...data, code: 'RANCH_NOTHING_TODO' } } })
      const deadline = performance.now() + QUOTE_TTL_MS
      showQuote({ ...offer, id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, intent, deadline, renewed: renewing, costItems: (offer.costItems || []).map(item), rewards: (offer.rewards || []).map(item) })
      return true
    }
    catch (e: any) {
      if (!quoteSeq.isStale(ticket) && e?.code !== 'ERR_CANCELED') {
        failure(e)
        if (renewing)
          reviewNotice.value = error.value
      }
      return false
    }
    finally {
      if (!quoteSeq.isStale(ticket))
        preparing.value = false
    }
  }

  async function execute() {
    const selected = quote.value
    const id = accountId.value
    if (!selected || !id || preparing.value || operating.value || acknowledging.value)
      return false
    if (reviewNotice.value || performance.now() >= selected.deadline) {
      await prepare(selected.intent.action, selected.intent.input, true)
      return false
    }
    const local = ACTION_ALIASES[selected.intent.action] || selected.intent.action
    const ticket = guard.snapshot(id)
    clearQuote()
    operating.value = true
    error.value = ''
    const pendingOutcome = { id: selected.id, action: selected.intent.action, outcome: 'unknown', label: selected.label, message: '请求结果正在确认；不会自动重试' }
    outcomes.set(id, pendingOutcome)
    result.value = pendingOutcome
    try {
      const { data } = await api.post(`/api/ranch/${local}`, { ...localInput(local, selected.intent.input), expected: selected.expected }, { ...headers(id), timeout: 45000 })
      const folded = foldResult(selected.id, selected.intent.action, selected.label, data?.data)
      if (data?.ok !== true) {
        const body = data
        // 后端同时下发 `code` 与 `errorCode`（commerce-routes 的 failureBody）；
        // 历史上只给 errorCode，这里的分支全读 `code`，导致「结果未知」永远走不到。
        const code = body?.code || body?.errorCode
        if (code === 'RANCH_RESULT_UNKNOWN' || body?.outcomeUnknown === true) {
          // pendingOperationId 是后端保留的待核对记录号，acknowledge() 靠它解除保护。
          outcomes.set(id, { ...pendingOutcome, message: body?.error || '操作结果未知，请刷新核对', pendingOperationId: body?.pendingOperationId })
          if (!guard.isStale(ticket))
            result.value = outcomes.get(id)
          failure({ response: { data } })
          return false
        }
        throw Object.assign(new Error(body?.error || '操作未完成'), { response: { data } })
      }
      if (guard.isStale(ticket))
        return false
      outcomes.set(id, folded)
      result.value = folded
      if (data.data?.snapshot)
        state.value = { ...state.value, ...foldConsole({ ...data.data.snapshot, bag: [], tasks: [] }) }
      if (selected.intent.action === 'claimMallGift')
        state.value = { ...state.value, mallGift: folded.outcome === 'confirmed' ? { status: 'claimed' } : state.value?.mallGift }
      // 3007 的回执快照只含设施与资产，背包 / 任务需重新读取。
      void refresh(view.value)
      return folded.outcome === 'confirmed'
    }
    catch (e: any) {
      const body = e?.response?.data
      const code = body?.code || body?.errorCode
      const unsent = { id: selected.id, action: selected.intent.action, outcome: 'not_sent', label: selected.label, message: body?.error || '本次请求未发出' }
      outcomes.set(id, unsent)
      if (!guard.isStale(ticket)) {
        failure(e)
        result.value = unsent
        if (['RANCH_QUOTE_EXPIRED', 'RANCH_STATE_CHANGED', 'RANCH_OFFER_CHANGED'].includes(code)) {
          quote.value = selected
          reviewNotice.value = error.value
        }
        else if (code === 'RANCH_RESULT_UNKNOWN' || body?.outcomeUnknown === true) {
          outcomes.set(id, { ...pendingOutcome, message: body?.error || '操作结果未知，请刷新核对', pendingOperationId: body?.pendingOperationId })
          result.value = outcomes.get(id)
        }
      }
      return false
    }
    finally {
      // 执行后已发起后台 refresh（会让票据过期），这里按账号而不是票据复位。
      if (accountId.value === id)
        operating.value = false
    }
  }

  /**
   * 解除「结果未知」保护。
   *
   * 必须同时做两件事，缺一不可：
   * 1. 调后端 `/api/ranch/acknowledge` 删掉 `operation-state` 里那条待核对记录 —— 否则
   *    `spend()` 的 `PENDING_CONFIRMATION` 会永久拒绝这个 target 的后续操作，用户只能
   *    重启进程再手改数据文件。
   * 2. 重新读一次牧场，让用户看到核对后的真实状态。
   *
   * 历史缺陷：这里原本只改本地 `outcome`、不调后端，而且 `acknowledging=true` 时
   * `refresh()` 会被自己的守卫直接 `return false` —— 相当于「已核对，允许继续」点了
   * 什么都没发生，保护也从未解除。
   */
  async function acknowledge() {
    const selected = result.value
    const id = accountId.value
    if (!selected || !id || !uncertain.value || operating.value || loading.value || acknowledging.value)
      return false
    const operationId = selected.pendingOperationId
    acknowledging.value = true
    try {
      if (operationId) {
        try {
          await api.post('/api/ranch/acknowledge', { id: operationId }, { ...headers(id), timeout: 30000 })
        }
        catch (cause: any) {
          if (accountId.value === id) {
            failure(cause)
            return false
          }
          return false
        }
      }
      // 先放开 acknowledging 再刷新：refresh() 自己在 acknowledging 时直接返回 false。
      acknowledging.value = false
      await refresh(view.value)
      if (result.value === selected) {
        result.value = { ...selected, outcome: 'acknowledged', message: operationId ? '已核对结果，保护已解除' : '已核对结果' }
        outcomes.set(id, result.value)
        error.value = ''
      }
      return true
    }
    finally {
      acknowledging.value = false
    }
  }

  /**
   * 后端落盘的待核对记录（`state.pendingOperations`）。
   *
   * 这些记录不只来自操作台——后台托管自动化同样会留下。它们一旦存在，同 target 的后续
   * 操作就会被 `PENDING_CONFIRMATION` 永久拒绝，所以操作台必须把它们列出来给用户核对。
   * 历史上操作台完全没有这段 UI（RanchGate 只挂在旧面板上），用户只能从「操作莫名
   * 被拒绝」反推。
   */
  const pendingOperations = computed(() => {
    const rows = state.value?.pendingOperations
    return Array.isArray(rows) ? rows : []
  })

  /** 解除指定待核对记录（不依赖 result / uncertain，列表里的每条都要能单独解除）。 */
  async function acknowledgePending(operationId: string) {
    const id = accountId.value
    const target = String(operationId || '').trim()
    if (!id || !target || operating.value || loading.value || acknowledging.value)
      return false
    acknowledging.value = true
    try {
      await api.post('/api/ranch/acknowledge', { id: target }, { ...headers(id), timeout: 30000 })
    }
    catch (cause: any) {
      if (accountId.value === id)
        failure(cause)
      return false
    }
    finally {
      acknowledging.value = false
    }
    // 解除成功后 result 可能还停在「结果未知」，一并收敛掉，否则操作台继续锁着。
    if (accountId.value !== id)
      return true
    if (result.value?.pendingOperationId === target) {
      result.value = { ...result.value, outcome: 'acknowledged', message: '已核对结果，保护已解除', pendingOperationId: undefined }
      outcomes.set(id, result.value)
      error.value = ''
    }
    await refresh(view.value)
    return true
  }
  async function closeQuote() {
    if (operating.value)
      return false
    if (preparing.value) {
      quoteSeq.invalidate()
      preparing.value = false
    }
    clearQuote()
    return true
  }

  /**
   * 读好友名单（不带 gid）或某位好友的牧场详情（带 gid）。
   *
   * `lookupSignal` 必须透传给 axios：evolution 的 `readFriend(gid?, lookupSignal?)` 用它
   * 取消上一次请求。本地 `useRanchFriendRoster.ts:63` 一直在传 signal，此前被静默丢弃——
   * 快速切换好友时旧请求不取消，慢响应会盖掉新选中的好友。
   *
   * 与 evolution 的差别：evolution 的 lookup 会在服务端额外做「好友静默时段 / 黑名单」
   * 预检（`ranch-service.js:694` 的 `checkLookup`），本地后端 `friends.getFriend` 没有
   * 这一层，所以这里只在**前端**取消请求，不改语义。
   */
  async function readFriend(gid?: string, lookupSignal?: AbortSignal) {
    const id = accountId.value
    if (!id || lookupSignal?.aborted)
      return null
    const ticket = guard.snapshot(id)
    const { data } = await api.get('/api/ranch', {
      params: { view: 'friends', hostGid: gid || undefined },
      ...headers(id),
      timeout: 65000,
      ...(lookupSignal ? { signal: lookupSignal } : {}),
    })
    if (lookupSignal?.aborted || guard.isStale(ticket))
      return null
    if (data?.ok !== true || !data.data)
      throw Object.assign(new Error(data?.error || '好友牧场暂不可用'), { response: { data } })
    if (gid) {
      const ranch = data.data.friendRanch
      if (!ranch)
        throw Object.assign(new Error('好友牧场暂不可用'), { response: { data } })
      return { host: String(ranch.gid || gid), name: ranch.name, stealCount: Number(ranch.stealableShelves) || 0, cleanCount: Number(ranch.cleanableHazards) || 0, cleanHeld: false }
    }
    if (data.data.friendsError)
      throw Object.assign(new Error(data.data.friendsError), { response: { data } })
    const list = Array.isArray(data.data.friends) ? data.data.friends : []
    return { friends: list.map((row: any) => ({ gid: String(row.gid), name: String(row.name || row.remark || row.gid), ranchSummary: { canSteal: !!row.canSteal, canHelp: !!row.canHelp } })), knownOnly: false }
  }

  /** 打开好友面板即上报「拜访好友」引导任务（3007 的 reportEntry，entry=friends）。 */
  async function reportFriendPanel() {
    const id = accountId.value
    if (!id)
      return false
    const ticket = guard.snapshot(id)
    try {
      const quote = await api.post('/api/ranch/reportEntry/quote', { entry: 'friends' }, { ...headers(id), timeout: 45000 })
      if (quote.data?.ok !== true || quote.data.data?.skipped || !quote.data.data?.expected)
        return false
      const { data } = await api.post('/api/ranch/reportEntry', { entry: 'friends', expected: quote.data.data.expected }, { ...headers(id), timeout: 45000 })
      return !guard.isStale(ticket) && data?.ok === true && data.data?.status === 'confirmed'
    }
    catch {
      return false
    }
  }

  async function refreshAutomaticReceipt() {
    return refresh(view.value)
  }
  /** 策略编辑器要读的快照（设施 / 幼崽 / 货币），随主快照刷新一起记住。 */
  function rememberOptions(snapshot: any) {
    if (!snapshot)
      return
    if (!optionState.value || Number(snapshot.serverTime ?? 0) >= Number(optionState.value.serverTime ?? 0))
      optionState.value = { ...snapshot }
    if (snapshot.shop && Array.isArray(snapshot.shop.goods))
      optionShops.value = { ...optionShops.value, [String(snapshot.shop.shopId || 5)]: { ...snapshot.shop, fetchedAt: Date.now() } }
    if (snapshot.market && Array.isArray(snapshot.market.goods))
      optionShops.value = { ...optionShops.value, 7: { ...snapshot.market, shopId: '7', fetchedAt: Date.now() } }
  }

  // 读取 / 保存牧场托管策略（对应 evolution `/api/ranch/automation`）。
  // 策略原文存在账号配置里，与 worker 无关——账号离线也能改设置。
  async function loadAutomation() {
    const id = accountId.value
    if (!id || savingAutomation.value)
      return false
    savingAutomation.value = true
    try {
      const { data } = await api.get('/api/ranch/automation', { ...headers(id), timeout: 30000 })
      if (data?.ok !== true || !data.data)
        throw Object.assign(new Error(data?.error || '自动化设置未能读取'), { response: { data } })
      automation.value = data.data
      return true
    }
    catch (e: any) {
      if (e?.code !== 'ERR_CANCELED')
        failure(e)
      return false
    }
    finally {
      savingAutomation.value = false
    }
  }
  async function saveAutomation(policy?: Record<string, any>) {
    const id = accountId.value
    if (!id || savingAutomation.value)
      return false
    if (!policy)
      return loadAutomation()
    savingAutomation.value = true
    error.value = ''
    errorCode.value = ''
    try {
      const { data } = await api.post('/api/ranch/automation', policy, { ...headers(id), timeout: 30000 })
      if (data?.ok !== true || !data.data)
        throw Object.assign(new Error(data?.error || '自动化设置未保存'), { response: { data } })
      automation.value = data.data
      return true
    }
    catch (e: any) {
      if (e?.code !== 'ERR_CANCELED')
        failure(e)
      return false
    }
    finally {
      savingAutomation.value = false
    }
  }
  /** 读取商店 / 集市货架，填充策略编辑器里的幼崽、商品与集市选项。 */
  async function loadOptions(selectedShop: string, force = false) {
    const id = accountId.value
    if (!id || !['5', '6', '7'].includes(String(selectedShop)))
      return
    const shop = String(selectedShop)
    if (!force && optionShops.value[shop] && Date.now() - Number(optionShops.value[shop].fetchedAt || 0) < 60_000)
      return
    loadingOptions.value = true
    optionError.value = ''
    try {
      if (shop === '7') {
        const { data } = await api.get('/api/ranch', { params: { view: 'market' }, ...headers(id), timeout: 45000 })
        if (data?.ok !== true || !data.data)
          throw Object.assign(new Error(data?.error || '集市暂时不可用'), { response: { data } })
        const cash = (value: any) => (value ? { ...value, id: str(value.id), count: str(value.count) } : value)
        // 3007 的集市货架没有 evolution 的 terms 分组；这里现场拼一份供策略编辑器预览。
        const marketGoods = (data.data.market?.goods || []).map((good: any) => {
          const reward = cash(good.reward)
          const price = cash(good.price)
          const count = Number(price?.count) || 0
          const remaining = good.remaining === null || good.remaining === undefined ? null : good.remaining
          return {
            ...good,
            id: str(good.id),
            reward,
            price,
            shelf: good.shelfName || (good.shelfId ? `货架 ${good.shelfId}` : '货架'),
            terms: { price: count, base: count, remaining, permitted: good.available !== false },
            held: undefined,
          }
        })
        const market = { ...(data.data.market || {}), status: data.data.market?.present ? 'open' : 'closed', goods: marketGoods }
        optionShops.value = { ...optionShops.value, 7: { ...market, shopId: '7', fetchedAt: Date.now() } }
      }
      else {
        const { data } = await api.get('/api/ranch', { params: { view: 'shop', shopId: Number(shop) }, ...headers(id), timeout: 45000 })
        if (data?.ok !== true || !data.data)
          throw Object.assign(new Error(data?.error || '商店暂时不可用'), { response: { data } })
        const cash = (value: any) => (value ? { ...value, id: str(value.id), count: str(value.count) } : value)
        const shopData = { ...(data.data.shop || {}), goods: (data.data.shop?.goods || []).map((good: any) => ({ ...good, id: str(good.id), reward: cash(good.reward), price: cash(good.price) })) }
        optionShops.value = { ...optionShops.value, [shop]: { ...shopData, shopId: shop, fetchedAt: Date.now() } }
        // 选项面板的幼崽列表取一次背包（含数量与窝/棚）。
        if (!optionState.value || String(optionState.value.shopId) !== shop)
          optionState.value = state.value
      }
    }
    catch (e: any) {
      if (e?.code !== 'ERR_CANCELED')
        optionError.value = e?.response?.data?.error || e?.message || '选项暂时无法读取'
    }
    finally {
      loadingOptions.value = false
    }
  }

  return { accountId, view, shopId, state, mallGiftLabel, loading, preparing, operating, acknowledging, error, errorCode, quote, reviewNotice, result, uncertain, blocked, pendingOperations, automation, savingAutomation, optionState, optionShops, optionError, loadingOptions, loadOptions, loadAutomation, saveAutomation, bind, cancel, refresh, refreshAutomaticReceipt, readFriend, reportFriendPanel, prepare, execute, acknowledge, acknowledgePending, closeQuote }
})
