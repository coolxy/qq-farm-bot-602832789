import type { NotificationTypes } from '../config/notification-types';
import type { RanchAutomationConfig } from '../config/ranch-automation';
export {};
export type PlantingStrategy =
  | 'preferred'
  | 'level'
  | 'max_exp'
  | 'max_fert_exp'
  | 'max_profit'
  | 'max_fert_profit'
  | 'bag_priority';

export type BagSeedFallbackStrategy = Exclude<PlantingStrategy, 'bag_priority'>;

export type FertilizerMode = 'both' | 'normal' | 'organic' | 'smart' | 'none' | 'normal_ripen' | 'organic_ripen';

export type FertilizerLandType = 'blue-crystal' | 'purple-gold' | 'gold' | 'black' | 'red' | 'normal';

/** 牧场托管策略存档：策略原文 + 版本号 + 轮转游标 + 当日额度用量。 */
export interface RanchPolicyState {
  policy: Record<string, any>;
  revision: number;
  cursor: number;
  day: string;
  usage: Record<string, string>;
}

/**
 * 宠物游历托管策略存档（对齐 evolution `pet-travel.js` 的 settings / record）。
 *
 * - `policy`：evolution 的 defaultPolicy 全量字段（smart / dailyGold / autoClaim / …）。
 * - `revision` / `seq`：revision 每次保存自增（前端拿它做乐观锁）；seq 由动作提交自增，
 *   参与 stamp 计算，任何一次写动作后旧 stamp 都会失效。
 * - `spent` / `fragmentsSpent`：当日已花金币与已用碎片（跨日由 `day` 清零）。
 * - `seenLetters`：已领取过的来信 key。本地 `ClaimLetter` 请求体不带 letter_id
 *   （只发 {letter_state:1}），用记录避开同一封信反复展示「可领取」。
 * - `uids`：同游好友 key（fingerprint）→ uid 反查表。前端的策略名单存的是 key，
 *   投影到扁平开关 `travel_auto_invite_uids/accept_uids` 时只认纯 uid。
 * - `recent`：最近一次动作结果（前端 `state.recent` 展示用）。
 */
export interface PetTravelPolicyState {
  policy: Record<string, any>;
  revision: number;
  seq: number;
  day: string;
  spent: number;
  fragmentsSpent: number;
  seenLetters: string[];
  uids: Record<string, string>;
  recent: { message: string; source?: string; at?: number } | null;
}

export interface AutomationConfig extends RanchAutomationConfig {
  farm: boolean;
  farm_harvest_tiangong: boolean;
  farm_push: boolean;
  farm_illustrated: boolean;
  land_upgrade: boolean;
  friend: boolean;
  friend_auto_accept: boolean;
  friend_help_exp_limit: boolean;
  friend_steal: boolean;
  friend_help: boolean;
  friend_bad: boolean;
  friend_help_protect_dog_ignore_exp_limit: boolean;
  task: boolean;
  fertilizer_gift: boolean;
  fertilizer_buy_organic: boolean;
  fertilizer_buy_normal: boolean;
  mystery_shop_auto_buy: boolean;
  mystery_shop_allow_gold: boolean;
  mystery_shop_allow_coupon: boolean;
  mystery_shop_allow_gold_bean: boolean;
  mystery_shop_allow_diamond: boolean;
  mystery_shop_arrival_notify: boolean;
  mystery_shop_purchase_notify: boolean;
  rare_shop_auto_refresh: boolean;
  rare_shop_allow_gold: boolean;
  rare_shop_allow_diamond: boolean;
  rare_shop_purchase_notify: boolean;
  /** 每日执行时刻 "HH:MM"，空串表示随轮询立即执行。 */
  rare_shop_execute_time: string;
  /** 错峰分钟数：实际执行时间 = 时刻 + 按账号派生的 0..N 分钟偏移。 */
  rare_shop_stagger_minutes: number;
  /** 只买图鉴未解锁的种子。 */
  rare_shop_only_missing_illustrated: boolean;
  sell: boolean;
  fertilizer: FertilizerMode;
  fertilizer_multi_season: boolean;
  fertilizer_land_types: FertilizerLandType[];
  fertilizer_smart_seconds: number;
  skip_own_weed_bug: boolean;
  /**
   * 巡田自动务农时跳过清理农场里已放置的互动道具（烟花 / 小兔子 / 大葱 / 青蛙）。
   * 关掉自动清理后，这些道具会留在场上等农场主手动点燃，方便和朋友互动；
   * 但同种道具同时在场上限为 1，不清理就无法继续放置。
   */
  skip_auto_social_cleanup: boolean;
  /** 巡田自动清理自家放置道具（小兔子/发疯大葱/青蛙等）。默认开启以保持既有行为。 */
  farm_clear_props: boolean;
  /** 巡田自动点燃自家烟花（点燃后移除，可拿经验）。默认开启以保持既有行为。 */
  farm_light_fireworks: boolean;
  show_manual_fertilizer: boolean;
  // 以薯换福：领种子 / 分享 / 自动按好友收购价卖薯，数值项控制比价频率与分摊风险。
  // 开关只为对齐上游：上游只有这 4 个子开关（任一为真即视为启用），没有总开关、
  // 没有「定时比价」开关、没有「高价立即卖出」—— 本地 v3.39.11 / v3.39.26 加过这三项，
  // 已按「完全对齐上游」的决定删除，`isYishuAutomationEnabled` 也回到上游的语义。
  yishu_claim_seed: boolean;
  yishu_share: boolean;
  yishu_auto_sell: boolean;
  /** 小铺收购提成（好友把蜜薯卖进你的铺子产生）到账后自动领。 */
  yishu_claim_commission: boolean;
  /** 两次领取提成之间的最小间隔（小时）：提成是累计的，不必每 10 分钟看一次。 */
  yishu_commission_interval_hours: number;
  /** 好友铺子当天都收满时，把剩下的卖给自己铺子（不浪费已收获的蜜薯）。 */
  yishu_sell_fallback_own: boolean;
  /** 每次比价扫描的好友数量上限，好友越多单轮读请求越多。 */
  yishu_scan_friend_limit: number;
  /**
   * 一次性迁移标记：老版本默认 20，升级后存量配置抬到 50。
   * 有了这个标记，用户之后显式改回 20 不会再被迁移逻辑覆盖。
   */
  yishu_scan_limit_migrated?: boolean;
  /** 两次比价之间的最小间隔（分钟），间隔内复用上一轮结果。对齐上游字段。 */
  yishu_scan_interval_minutes: number;
  /** 背包蜜薯达到这个数量才自动卖出。 */
  yishu_sell_min_count: number;
  /** 好友的价格至少要自家铺子高这么多（福气币/个）才卖给他，避免廉价出手。 */
  yishu_sell_min_gain: number;
  /** 卖薯时留在背包里的数量，0 = 全卖。 */
  yishu_sell_keep_count: number;
  /**
   * 到点之后才开始卖薯（"HH:MM"，空串 = 不限）。
   * 不做精准卡点：过了这个时刻，之后每一轮自动任务（10 分钟）都会按原逻辑卖。
   * 卖太早好友还没暴击、价格排后面；卖太晚高价铺子的额度又可能被别人吃满。
   */
  yishu_sell_after_time: string;

  // ---- 好友互动 / 密友自动化 ----
  /** 总开关：默认关闭；开启后也只对用户显式选定的好友放道具。 */
  solar_calendar_claim_events: boolean;
  solar_calendar_claim_seasons: boolean;
  solar_calendar_answer_quiz: boolean;
  /** 琼酿换万金：每天自动领取黑布林种子 */
  qingmei_auto_claim_seed: boolean;
  /** 琼酿换万金：有黑布林时自动三轮酿造，分享后按 1.5 倍出售 */
  qingmei_auto_brew_sell: boolean;
  /** 琼酿换万金：把黑布林种子种到空地（默认关闭，需在面板显式开启） */
  qingmei_auto_plant: boolean;
  // 密友自动化：对选定密友放农场级互动道具、领取互动/等级奖励；间隔由用户自定。
  close_friend_auto_enabled: boolean;
  /** 执行间隔（分钟），5 ~ 1440，默认 30。 */
  close_friend_auto_interval_minutes: number;
  /** 选定好友 GID；留空表示只领奖、不对任何好友放道具。 */
  close_friend_auto_gids: string[];
  close_friend_auto_place_item: boolean;
  close_friend_auto_claim_reward: boolean;
  /** 宠物旅行自动化：领奖 / 出游 / 买食物 / 看护换岗，默认全开 */
  travel_auto_enabled: boolean;
  travel_auto_claim_letter: boolean;
  travel_auto_claim_settle: boolean;
  /** @deprecated 旧旅行战令字段，仅兼容存档；战令由活动模块独立开关驱动。 */
  travel_auto_claim_pass: boolean;
  /** 川蜀纪行战令独立自动领取，不依赖宠物旅行总开关。 */
  chuanshu_auto_claim_pass: boolean;
  /** 出行初始道具（见面礼）：空请求、服务端幂等，重复调用不会重复发奖。 */
  travel_auto_claim_initial: boolean;
  /** @deprecated 旧的自动出游开关，已合并进 travel_auto_enabled；保留字段只为兼容旧配置。 */
  travel_auto_start_trip: boolean;
  travel_auto_buy_food: boolean;
  /** 库存为 0 时允许用来买食物的货币：默认只开金币 */
  travel_auto_buy_allow_gold: boolean;
  travel_auto_buy_allow_coupon: boolean;
  travel_auto_buy_allow_diamond: boolean;
  travel_auto_guard_swap: boolean;

  // ---- 宠物（自动喂狗粮） ----
  pet_feed_dog_food: boolean;
  pet_feed_dog_food_auto_buy: boolean;

  // ---- 收藏图鉴（每天检查一次） ----
  illustrated_auto_claim_rewards: boolean;
  illustrated_auto_buy_missing_seeds: boolean;
  illustrated_buy_skip_bag: boolean;

  // ---- 活动自动化（旧版功能模块「日常与活动」） ----
  task_after_farm: boolean;
  fertilizer_2x2_ripen: boolean;
  friend_golden_bug: boolean;
  golden_bug_clear: boolean;
  mall_coupon_gift_buy: boolean;

  // 观星 / 星砂集市 / 节气
  star_passport_claim: boolean;
  star_solar_claim: boolean;
  star_solar_quiz_claim: boolean;
  star_record_claim: boolean;
  // 青莓酒馆
  qingmei_seed_claim: boolean;
  qingmei_wine_brew: boolean;
  // 七夕
  qixi_dew_use: boolean;
  qixi_bridge_build: boolean;
  qixi_sachet_gift: boolean;
  qixi_friend_priority: number[];
  // 雨落成诗
  rain_poem_bottle_buy: boolean;
  rain_poem_weather_collect: boolean;
  rain_poem_summon_use: boolean;
  rain_poem_prank_use: boolean;
  rain_poem_research_unlock: boolean;
  // 公益红花
  charity_flower_share_claim: boolean;
  charity_flower_donate: boolean;
  charity_flower_reward_claim: boolean;
  charity_flower_public_fund_claim: boolean;
  // 许愿签
  wish_sign_draw: boolean;
  wish_sign_choice: number;
  wish_sign_claim: boolean;
  // 分享奖励
  share_reward_share: boolean;
  share_reward_daily: boolean;
  share_reward_milestones: boolean;
  // 萌宠成长日记
  pet_diary_adopt: boolean;
  pet_diary_feed: boolean;
  pet_diary_draw: boolean;
  pet_diary_story_claim: boolean;
  pet_diary_seed_claim: boolean;
  pet_diary_solar_claim: boolean;
  pet_diary_treasure_open: boolean;
  pet_diary_compensation_claim: boolean;
  pet_diary_charm_equip: boolean;
  pet_diary_battle: boolean;
  // 奶茶店
  milk_tea_share: boolean;
  milk_tea_share_daily: boolean;
  milk_tea_share_rewards: boolean;
  milk_tea_fund_rewards: boolean;
  milk_tea_cashier: boolean;
  milk_tea_wages: boolean;
  milk_tea_upgrade: boolean;
  milk_tea_craft: boolean;
  milk_tea_boost: boolean;
  milk_tea_interact: boolean;
  milk_tea_interaction_type: number;
  milk_tea_hire: boolean;
  milk_tea_hire_duration: number;
  milk_tea_hire_talent: number;
  milk_tea_hire_primary_talent: number;
  milk_tea_hire_backup_talent: number;
  milk_tea_seed_buy: boolean;
  /** 仅在 milk_tea_seed_buy 开启时生效：默认不买金币果/经验蘑菇种子。 */
  milk_tea_seed_buy_coin: boolean;
  milk_tea_seed_buy_exp: boolean;
  /** 兑换商店化肥：两个独立开关，不受其它开关影响。 */
  milk_tea_fertilizer_buy_normal: boolean;
  milk_tea_fertilizer_buy_organic: boolean;
  milk_tea_auto_open: boolean;
  milk_tea_work_interaction_type: number;
  milk_tea_seed_policy: Record<string, unknown>;
  milk_tea_hire_policy: Record<string, unknown>;
  // 牧歌初启自动化（BUGDey 版六个开关；muge_personality_settle 由自动答题流程内部驱动，无 UI 开关）。
  muge_task_claim: boolean;
  muge_celebration_claim: boolean;
  muge_friend_claim: boolean;
  muge_handbook_claim: boolean;
  muge_personality_settle: boolean;
  muge_auto_answer: boolean;
  /** 自动收取好友赠来的明信片（重复卡会由服务端折成碎片，一并收下） */
  travel_auto_claim_card: boolean;
  /** 自动领取四川图鉴（卡册）进度达标但还没领的档位奖励 */
  travel_auto_claim_book_progress: boolean;
  /** 自动激活文创藏品（0→1 星，只激活不升星） */
  travel_auto_activate_collection: boolean;
  /** 藏品总评分达标后自动领取对应档位的评分奖励（一次打包领取所有达标档） */
  travel_auto_claim_collection_score: boolean;
  /** 自动邀请同游：只在出发后 60 分钟窗口内、且只邀请白名单里的好友 */
  travel_auto_invite: boolean;
  /** 自动接受同游邀请：只接受白名单里的好友，自己已在旅行中时不接受 */
  travel_auto_accept_invite: boolean;
  /** 宠物看护自动化：剩余时长低于目标时自动补狗粮（背包优先，不足时按允许的币种买） */
  pet_auto_feed: boolean;
  /** 目标看护时长（天，1~30，默认 3）：低于该值才补，不会一路堆到 30 天上限 */
  pet_auto_feed_target_days: number;
  /** 允许用点券(1002)买狗粮；默认关，关闭时只认金币(1001)，钻石永不自动花 */
  pet_auto_feed_use_coupon: boolean;
  /** 自动邀请白名单（好友 uid；空列表=一个都不邀请，不是「全部」） */
  travel_auto_invite_uids: string[];
  /** 自动接受白名单（好友 uid；空列表=一个都不接受） */
  travel_auto_accept_uids: string[];
}

export interface IntervalConfig {
  farm: number;
  farmMin: number;
  farmMax: number;
  friendMin: number;
  friendMax: number;
  helpMin: number;
  helpMax: number;
  stealMin: number;
  stealMax: number;
  [key: string]: number;
}

export interface QuietHoursConfig {
  enabled: boolean;
  start: string;
  end: string;
  continueFarm: boolean;
  /** 静默时只抢收成熟作物（防偷），不做种植/施肥等其它动作。 */
  harvestOnly: boolean;
}

/** 宠物资本模式：成熟前 leadSeconds 秒自动派出守护宠物，收获 5 秒后召回。 */
export interface CapitalModeConfig {
  enabled: boolean;
  dogId: number;
  leadSeconds: number;
}

export interface AccountConfig {
  automation: AutomationConfig;
  /**
   * 牧场托管策略（evolution 的槽位式策略编辑器）。
   * 与扁平 `automation` 开关组分开存：策略原文需要整体保存（字段多且有跨字段约束），
   * 执行侧再由 `services/ranch/policy.ts` 的投影器落到本地开关上。
   */
  ranchPolicy: RanchPolicyState;
  /** 宠物游历托管策略（evolution `pet-travel.js` 的 policy / revision / 账本）。 */
  petTravelPolicy: PetTravelPolicyState;
  plantingStrategy: PlantingStrategy;
  preferredSeedId: number;
  /** 宠物资本模式：按作物成熟时间自动派出守护宠物。 */
  capitalMode: CapitalModeConfig;
  intervals: IntervalConfig;
  friendQuietHours: QuietHoursConfig;
  knownFriendGids: number[];
  /** 重点监控好友 GID；名单按账号隔离。 */
  watchlistFriendGids: number[];
  /** 用户显式恢复意图序号，用于 Worker 消费时避免旧状态回写。 */
  watchlistResetMeta: { opSeq: number; intents: Record<string, number> };
  /** 重点目标成熟前进入观察与提前唤醒的窗口分钟数。 */
  watchlistWakeBeforeMinutes: number;
  knownFriendGidSyncCooldownSec: number;
  friendsListCacheTtlSec: number;
  friendBlacklist: number[];
  ranchFriendBlacklist: number[];
  plantBlacklist: number[];
  stealDelaySeconds: number;
  plantOrderRandom: boolean;
  plantDelaySeconds: number;
  fertilizerBuyOrganicCount: number;
  fertilizerBuyOrganicThresholdHours: number;
  fertilizerBuyNormalCount: number;
  fertilizerBuyNormalThresholdHours: number;
  fertilizerBuyCheckIntervalMinutes: number;
  /** 每天检查邮箱奖励的时间（0-23 点，默认 10 点）；到点后每天只触发一次。 */
  emailClaimHour: number;
  /** 放黄金虫时背包里保留不投放的数量。 */
  goldenBugKeepCount: number;
  /** 放黄金虫单轮最多投放个数（1-100）。 */
  goldenBugRoundLimit: number;
  bagSeedPriority: number[];
  /** 是否为明确排在前面的多格背包种子保留尚未连成布局的空地。 */
  bagSeedMultiLandReservationEnabled: boolean;
  /** seedId -> 允许种植的土地类型。缺 key 视为不限制。 */
  bagSeedLandTypes: Record<string, FertilizerLandType[]>;
  bagSeedFallbackStrategy: BagSeedFallbackStrategy;
  /** 选种时把多格（2×2）作物排在单格作物前面。 */
  prioritize2x2Crops: boolean;
  autoAcceptFriendMinLevel: number;
  autoAcceptRequireOwnLevel: boolean;
  autoAcceptHarvestStealEnabled: boolean;
  autoAcceptHarvestStealHarvest: number;
  autoAcceptHarvestStealSteal: number;
}

export interface OfflineReminderChannel {
  channel: string;
  enabled: boolean;
  endpoint: string;
  token: string;
  secret: string;
}

export interface OfflineReminder {
  notificationTypes: NotificationTypes;
  channels: OfflineReminderChannel[];
  channel: string;
  endpoint: string;
  token: string;
  secret: string;
  title: string;
  msg: string;
  offlineDeleteSec: number;
}

/** QQ 机器人单聊推送（重要日志）配置 */
export interface QqBotPushUser {
  openid: string;
  nickname: string;
  avatar: string;
  lastSeenAt: number;
}

export interface QqBotPushConfig {
  /** 推送渠道里的总开关：关闭时卡片隐藏、服务不启动（默认关闭） */
  channelEnabled: boolean;
  enabled: boolean;
  appId: string;
  appSecret: string;
  openid: string;
  eventKeys: string[];
  batchWindowSec: number;
  dailyLimit: number;
  minuteLimit: number;
  includeIcons: boolean;
  includeAvatars: boolean;
  showAccount: boolean;
  offlineNotify: boolean;
  reloginEnabled: boolean;
  /** 账号ID -> 接收用户 openid 列表；未配置的账号用默认 openid */
  accountRoutes?: Record<string, string[]>;
  discoveredUsers?: QqBotPushUser[];
}

export interface UIConfig {
  theme: 'light' | 'dark';
}

export interface LoginSettings {
  wechatQrLogin: boolean;
  qqQrLogin: boolean;
  napCatEndpoint: string;
  napCatSignature: string;
}

export interface DeviceInfo {
  os: string;
  clientVersion: string;
  sysSoftware: string;
  network: string;
  memory: string;
  deviceId: string;
  userAgent: string;
}

export interface AutoCodeRefreshConfig {
  /** 掉线重登：账号掉线后等待一段时间自动续期并重登。 */
  offlineEnabled: boolean;
  offlineDelaySeconds: number;
}

export interface SystemConfig {
  serverUrl: string;
  clientVersion: string;
  clientVersionUpdatedAt?: number;
  wxClientVersion: string;
  wxClientVersionUpdatedAt?: number;
  platform: string;
  os: string;
  timeZone: string;
  deviceInfo: DeviceInfo;
  autoCodeRefresh?: AutoCodeRefreshConfig;
  /** 服务启动后自动登录已保存的账号（默认开启）。 */
  autoStartAccounts?: boolean;
}

export interface UserDefaultAccountPlan {
  enabled: boolean;
  config: Record<string, any>;
  updatedAt: number;
}

/** 全局发件箱配置：所有「邮箱」推送渠道共用这一份。 */
export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  fromName: string;
}

export interface GlobalConfig {
  accountConfigs: Record<string, AccountConfig>;
  defaultAccountConfig: AccountConfig;
  /** 每用户「默认方案」快照（设为默认方案 → 新号一键应用）。 */
  userDefaultAccountPlans: Record<string, UserDefaultAccountPlan>;
  ui: UIConfig;
  loginSettings: LoginSettings;
  offlineReminder: OfflineReminder;
  smtp: SmtpConfig;
  systemConfig: SystemConfig | null;
  /** QQ 机器人单聊推送（重要日志聚合）。 */
  qqBotPush: QqBotPushConfig;
}
