import type { AccountConfig, AutomationConfig, BagSeedFallbackStrategy, CapitalModeConfig, FertilizerLandType, FertilizerMode, GlobalConfig, IntervalConfig, LoginSettings, OfflineReminder, PetTravelPolicyState, PlantingStrategy, QuietHoursConfig, RanchPolicyState } from '../../types/config';
import { normalizeNotificationTypes } from '../../config/notification-types';
import { PUSHOO_CHANNELS } from '../../config/push-channels';
import { defaultQqBotPushConfig } from '../../config/qq-bot-push';
export {};

const { DEFAULT_TIME_ZONE, normalizeAutoCodeRefresh, normalizeTimeZone, resolveClientVersion } = require('../../config/config');
const { getDataFile, ensureDataDir } = require('../../config/runtime-paths');
const { createConfigStorage } = require('./config-storage');
const { storageError } = require('../../services/json-db');
const { parseHourOfDay } = require('../../utils/hour-of-day');
const { RANCH_AUTOMATION_DEFAULTS, normalizeRanchSetting, migrateRanchMarketAutomation } = require('../../config/ranch-automation');

const STORE_FILE: string = getDataFile('store.json');
const ACCOUNTS_FILE: string = getDataFile('accounts.json');
const configStorage = createConfigStorage(STORE_FILE);
const KNOWN_FRIEND_GIDS_DIR: string = getDataFile('known_friend_gids');
// 以薯换福的「好友铺子分享标识」按 gid 一文件存放：每个账号进程只写自己那一个，
// 别的账号进程只读，避免多进程同时改同一个 JSON 互相覆盖。
const YISHU_SHARE_KEYS_DIR: string = getDataFile('yishu_share_keys');

const ALLOWED_PLANTING_STRATEGIES: PlantingStrategy[] = ['preferred', 'level', 'max_exp', 'max_fert_exp', 'max_profit', 'max_fert_profit', 'bag_priority'];
const ALLOWED_BAG_SEED_FALLBACK_STRATEGIES: BagSeedFallbackStrategy[] = ALLOWED_PLANTING_STRATEGIES.filter((s): s is BagSeedFallbackStrategy => s !== 'bag_priority');
const DEFAULT_FERTILIZER_LAND_TYPES: FertilizerLandType[] = ['purple-gold', 'gold', 'black', 'red', 'normal'];
const ALL_FERTILIZER_LAND_TYPES: FertilizerLandType[] = ['blue-crystal', ...DEFAULT_FERTILIZER_LAND_TYPES];
const FERTILIZER_LAND_TYPE_SET: Set<string> = new Set(ALL_FERTILIZER_LAND_TYPES);
const INTERVAL_MAX_SEC: number = 86400;
const DEFAULT_KNOWN_FRIEND_GID_SYNC_COOLDOWN_SEC: number = 300;
const DEFAULT_FRIENDS_LIST_CACHE_TTL_SEC: number = 60;
let systemConfigMigrated: boolean = false;
let accountFallbackConfig: AccountConfig;

const DEFAULT_OFFLINE_REMINDER: OfflineReminder = {
    notificationTypes: normalizeNotificationTypes(),
    channels: [],
    channel: 'webhook',
    endpoint: '',
    token: '',
    secret: '',
    title: '账号下线提醒',
    msg: '账号下线',
    offlineDeleteSec: 0,
};

const DEFAULT_LOGIN_SETTINGS: LoginSettings = {
    wechatQrLogin: true,
    qqQrLogin: false,
    napCatEndpoint: '',
    napCatSignature: '',
};

/**
 * 收敛成「有限整数」。
 * `Number(x) || fallback` 会把 Infinity 当成合法值放行（JSON 里的 `1e400` 解析出来就是
 * Infinity），这类值进到等于比较 / 位运算里不会报错，只会静默失效。
 */
function toFiniteInt(input: unknown, fallback: unknown, minFallback: number = 0): number {
    const value = Number(input);
    if (Number.isFinite(value)) return Math.max(minFallback, Math.trunc(value));
    const fb = Number(fallback);
    return Number.isFinite(fb) ? Math.max(minFallback, Math.trunc(fb)) : minFallback;
}

const DEFAULT_CAPITAL_MODE: CapitalModeConfig = { enabled: false, dogId: 0, leadSeconds: 10 };

/**
 * 牧场托管策略存档的默认值。
 * 策略本身由 `services/ranch/policy.ts` 的 `normalizePolicy` 补齐字段，
 * 这里只保证「形状」正确，避免旧账号读到 undefined。
 */
const DEFAULT_RANCH_POLICY_STATE: RanchPolicyState = {
    policy: {},
    revision: 0,
    cursor: 0,
    day: '',
    usage: {},
};

function normalizeRanchPolicyState(input: unknown, fallback: RanchPolicyState = DEFAULT_RANCH_POLICY_STATE): RanchPolicyState {
    const src = (input && typeof input === 'object') ? input as Record<string, any> : {};
    const policy = (src.policy && typeof src.policy === 'object' && !Array.isArray(src.policy))
        ? { ...src.policy }
        : { ...fallback.policy };
    const usage = (src.usage && typeof src.usage === 'object' && !Array.isArray(src.usage))
        ? Object.fromEntries(Object.entries(src.usage).filter(([, value]) => /^\d{1,19}$/.test(String(value)))) as Record<string, string>
        : {};
    return {
        policy,
        revision: Math.max(0, Math.trunc(Number(src.revision) || 0)),
        cursor: Math.max(0, Math.trunc(Number(src.cursor) || 0)),
        day: typeof src.day === 'string' ? src.day : '',
        usage,
    };
}

function normalizeCapitalMode(value: unknown, fallback: CapitalModeConfig = DEFAULT_CAPITAL_MODE): CapitalModeConfig {
    const input = (value && typeof value === 'object') ? value as Record<string, any> : {};
    const base = (fallback && typeof fallback === 'object') ? fallback : DEFAULT_CAPITAL_MODE;
    return {
        enabled: input.enabled !== undefined ? input.enabled === true : base.enabled === true,
        // `Number(x) || 0` 会原样放行 Infinity（JSON 里写 1e400 就是 Infinity），
        // 之后 `dog.id === dogId` 永远不成立，资本模式静默变成「从不派狗」。
        dogId: toFiniteInt(input.dogId ?? input.selectedDogId, base.dogId, 0),
        leadSeconds: Math.max(5, Math.min(300, toFiniteInt(input.leadSeconds ?? input.secondsBeforeMature, base.leadSeconds, 10))),
    };
}

const DEFAULT_PET_TRAVEL_POLICY_STATE: PetTravelPolicyState = {
    policy: {},
    revision: 0,
    seq: 0,
    day: '',
    spent: 0,
    fragmentsSpent: 0,
    seenLetters: [],
    uids: {},
    recent: null,
};

function normalizePetTravelPolicyState(input: unknown, fallback: PetTravelPolicyState = DEFAULT_PET_TRAVEL_POLICY_STATE): PetTravelPolicyState {
    const src = (input && typeof input === 'object') ? input as Record<string, any> : {};
    const fb = fallback && typeof fallback === 'object' ? fallback : DEFAULT_PET_TRAVEL_POLICY_STATE;
    const policy = (src.policy && typeof src.policy === 'object' && !Array.isArray(src.policy))
        ? { ...src.policy }
        : { ...fb.policy };
    const rawUids = (src.uids && typeof src.uids === 'object' && !Array.isArray(src.uids)) ? src.uids : {};
    const uids: Record<string, string> = {};
    for (const [key, value] of Object.entries(rawUids)) {
        if (!/^[a-f0-9]{64}$/.test(key)) continue;
        const uid = String(value ?? '').trim();
        if (/^[1-9]\d{4,19}$/.test(uid)) uids[key] = uid;
    }
    const rawRecent = src.recent;
    const recent = rawRecent && typeof rawRecent === 'object' && typeof rawRecent.message === 'string'
        ? {
            message: rawRecent.message,
            ...(rawRecent.source === 'auto' || rawRecent.source === 'manual' ? { source: rawRecent.source } : {}),
            ...(Number.isFinite(Number(rawRecent.at)) ? { at: Math.trunc(Number(rawRecent.at)) } : {}),
        }
        : null;
    return {
        policy,
        revision: Math.max(0, Math.trunc(Number(src.revision) || 0)),
        seq: Math.max(0, Math.trunc(Number(src.seq) || 0)),
        day: typeof src.day === 'string' ? src.day : '',
        spent: Math.max(0, Math.trunc(Number(src.spent) || 0)),
        fragmentsSpent: Math.max(0, Math.trunc(Number(src.fragmentsSpent) || 0)),
        seenLetters: Array.isArray(src.seenLetters)
            ? src.seenLetters.map((item: any) => String(item || '')).filter(Boolean).slice(-200)
            : [],
        uids,
        recent,
    };
}

const DEFAULT_ACCOUNT_CONFIG: AccountConfig = {
    automation: {
        ...RANCH_AUTOMATION_DEFAULTS,
        // 默认只做「领种子 + 分享」这两件零风险的事；自动卖薯要动别人的铺子额度，
        // 默认也开，但好友都收满时默认兜底卖给自己，避免一批蜜薯烂在背包里。
        yishu_claim_seed: true,
        yishu_share: true,
        yishu_auto_sell: true,
        yishu_claim_commission: true,
        // 提成是累计金额，6 小时看一次足够；每 10 分钟查一次只是白花读请求。
        yishu_commission_interval_hours: 6,
        yishu_sell_fallback_own: true,
        // 每轮比价窗口 50 家（对齐上游）：一轮 15~25 秒（并发 2 + 批间隔 250ms），
        // 好友更多的账号由 cursor 轮换，分几次覆盖完。
        yishu_scan_friend_limit: 50,
        // 存量迁移标记：老版本默认 20，升级时一次性抬到 50；
        // 之后用户显式改回 20 不会再被覆盖（见 migrateYishuScanFriendLimit）。
        yishu_scan_limit_migrated: false,
        // 比价按分钟节流（对齐上游字段）：一轮扫描就要遍历几十家铺子，2 小时内复用结果。
        yishu_scan_interval_minutes: 120,
        yishu_sell_min_count: 1,
        // 好友只比自己高 0~1 个福气币时不值得换铺子，默认要求至少高 1。
        yishu_sell_min_gain: 1,
        yishu_sell_keep_count: 0,
        // 默认等到 23:00 再卖：此时好友当天基本都分享过、暴击加成已经加上。
        // 留空表示不限时段（旧行为），填 "HH:MM" 就是过了这个点才卖。
        yishu_sell_after_time: '23:00',
        farm: true,
        farm_harvest_tiangong: true,
        farm_push: true,
        farm_illustrated: true,
        land_upgrade: true,
        friend: true,
        friend_auto_accept: true,
        friend_help_exp_limit: true,
        friend_steal: true,
        friend_help: true,
        friend_bad: true,
        friend_help_protect_dog_ignore_exp_limit: true,
        task: true,
        fertilizer_gift: false,
        fertilizer_buy_organic: false,
        fertilizer_buy_normal: false,
        mystery_shop_auto_buy: false,
        mystery_shop_allow_gold: true,
        mystery_shop_allow_coupon: false,
        mystery_shop_allow_gold_bean: false,
        mystery_shop_allow_diamond: false,
        mystery_shop_arrival_notify: false,
        mystery_shop_purchase_notify: false,
        // 稀有商店：每天自动看一次广告换架，默认只花金币，钻石位需要单独开启。
        rare_shop_auto_refresh: false,
        rare_shop_allow_gold: true,
        rare_shop_allow_diamond: false,
        rare_shop_purchase_notify: false,
        rare_shop_execute_time: '',
        rare_shop_stagger_minutes: 0,
        rare_shop_only_missing_illustrated: false,
        sell: true,
        fertilizer: 'smart',
        fertilizer_multi_season: true,
        fertilizer_land_types: [...DEFAULT_FERTILIZER_LAND_TYPES],
        fertilizer_smart_seconds: 300,
        skip_own_weed_bug: true,
        // 默认跟随一键务农清理别人放置的道具（点燃烟花还能拿经验）；
        // 想留着自己点掉或录屏时再打开这个跳过开关。
        skip_auto_social_cleanup: false,
        // 「分开授权」（对齐 evolution v2.9.16）：清理道具与点燃烟花是两个独立开关。
        // 为不改变本地既有默认行为（巡田会清理道具并点燃烟花拿经验），两者默认开启；
        // 若不想自动点燃烟花，单独关闭 farm_light_fireworks 即可。
        farm_clear_props: true,
        farm_light_fireworks: true,
        show_manual_fertilizer: true,

        // ---- 宠物（自动喂狗粮，默认开启） ----
        pet_feed_dog_food: true,
        pet_feed_dog_food_auto_buy: true,

        // ---- 收藏图鉴（每天检查一次；自动领奖/补种默认关闭，一键购买跳过背包已有种子默认开启） ----
        illustrated_auto_claim_rewards: false,
        illustrated_auto_buy_missing_seeds: false,
        illustrated_buy_skip_bag: true,

        // ---- 活动自动化（旧版功能模块「日常与活动」，默认关闭） ----
        task_after_farm: false,
        fertilizer_2x2_ripen: false,
        friend_golden_bug: false,
        golden_bug_clear: true,
        mall_coupon_gift_buy: false,

        star_passport_claim: false,
        star_solar_claim: false,
        star_solar_quiz_claim: false,
        star_record_claim: false,
        qingmei_seed_claim: false,
        qingmei_wine_brew: false,
        qixi_dew_use: false,
        qixi_bridge_build: false,
        qixi_sachet_gift: false,
        qixi_friend_priority: [],
        rain_poem_bottle_buy: false,
        rain_poem_weather_collect: false,
        rain_poem_summon_use: false,
        rain_poem_prank_use: false,
        rain_poem_research_unlock: false,
        charity_flower_share_claim: false,
        charity_flower_donate: false,
        charity_flower_reward_claim: false,
        charity_flower_public_fund_claim: false,
        wish_sign_draw: false,
        wish_sign_choice: 1,
        wish_sign_claim: false,
        share_reward_share: false,
        share_reward_daily: false,
        share_reward_milestones: false,
        pet_diary_adopt: false,
        pet_diary_feed: false,
        pet_diary_draw: false,
        pet_diary_story_claim: false,
        pet_diary_seed_claim: false,
        pet_diary_solar_claim: false,
        pet_diary_treasure_open: false,
        pet_diary_compensation_claim: false,
        pet_diary_charm_equip: false,
        pet_diary_battle: false,
        milk_tea_share: false,
        milk_tea_share_daily: false,
        milk_tea_share_rewards: false,
        milk_tea_fund_rewards: false,
        milk_tea_cashier: false,
        milk_tea_wages: false,
        milk_tea_upgrade: false,
        milk_tea_craft: false,
        milk_tea_boost: false,
        milk_tea_interact: false,
        milk_tea_interaction_type: 1,
        milk_tea_hire: false,
        milk_tea_hire_duration: 1,
        milk_tea_hire_talent: 0,
        milk_tea_hire_primary_talent: 0,
        milk_tea_hire_backup_talent: 0,
        milk_tea_seed_buy: false,
        // 「同时购买金币果/经验蘑菇种子」默认不买，且只有主开关开启时才生效。
        milk_tea_seed_buy_coin: false,
        milk_tea_seed_buy_exp: false,
        // 化肥购买相互独立，默认关闭。
        milk_tea_fertilizer_buy_normal: false,
        milk_tea_fertilizer_buy_organic: false,
        milk_tea_auto_open: false,
        milk_tea_work_interaction_type: 1,
        milk_tea_seed_policy: {},
        milk_tea_hire_policy: {},
        // 牧歌初启自动化：默认全部关闭；只允许领取已达成且服务端确认的档位与任务。
        muge_task_claim: false,
        muge_celebration_claim: false,
        muge_friend_claim: false,
        muge_handbook_claim: false,
        muge_personality_settle: false,
        muge_auto_answer: false,
        solar_calendar_claim_events: true,
        solar_calendar_claim_seasons: true,
        solar_calendar_answer_quiz: true,
        qingmei_auto_claim_seed: true,
        qingmei_auto_brew_sell: true,
        qingmei_auto_plant: false,
        // 密友自动化默认关闭；开启后也只对用户显式选定的密友放道具。
        close_friend_auto_enabled: false,
        close_friend_auto_interval_minutes: 30,
        close_friend_auto_gids: [],
        close_friend_auto_place_item: true,
        close_friend_auto_claim_reward: true,
        // 宠物旅行自动化：常驻玩法，功能开关默认全开；
        // 买食物默认只花金币，点券 / 钻石要用户显式打开（1001/1002/1004）。
        travel_auto_enabled: true,
        travel_auto_claim_letter: true,
        travel_auto_claim_settle: true,
        travel_auto_claim_pass: true,
        chuanshu_auto_claim_pass: true,
        // 出行初始道具（见面礼）：幂等领取，默认开
        travel_auto_claim_initial: true,
        // 旧字段保留给已有配置；自动出游现在只由 travel_auto_enabled 控制
        travel_auto_start_trip: true,
        travel_auto_buy_food: true,
        travel_auto_buy_allow_gold: true,
        travel_auto_buy_allow_coupon: false,
        travel_auto_buy_allow_diamond: false,
        /** 高加点狗在看守时先收回，出发后让另一条狗接替看护 */
        travel_auto_guard_swap: true,
        /** 收件箱里的好友赠卡（含重复卡折成的碎片）默认自动收下 */
        travel_auto_claim_card: true,
        /** 图鉴进度达标就自动领取对应档位奖励（幂等，已领的不会重复发） */
        travel_auto_claim_book_progress: true,
        /** 文创藏品收集到后自动激活（0→1 星，只激活不额外升星） */
        travel_auto_activate_collection: true,
        /** 藏品评分达标后自动领取档位奖励（一次打包领所有达标档） */
        travel_auto_claim_collection_score: true,
        /** 看护剩余不足目标天数时自动补狗粮；30 分钟检查一次 */
        pet_auto_feed: true,
        pet_auto_feed_target_days: 3,
        /** 允许用点券买狗粮：默认关，只花金币；钻石永不自动花 */
        pet_auto_feed_use_coupon: false,
        /** 同游邀请 / 接受默认关：必须先勾白名单，否则等于给全部好友发邀请 */
        travel_auto_invite: false,
        travel_auto_accept_invite: false,
        travel_auto_invite_uids: [],
        travel_auto_accept_uids: [],
    },
    plantingStrategy: 'max_exp',
    preferredSeedId: 0,
    capitalMode: { ...DEFAULT_CAPITAL_MODE },
    // 农场巡查 20-25 秒、好友任务 30-35 秒。2-5 秒一轮会把网关打满（每次轮询都要
    // AllLands + 一批操作请求），这里回到更早的 20-25 秒方案；好友任务保持 30-35 秒。
    intervals: {
        farm: 20,
        farmMin: 20,
        farmMax: 25,
        friendMin: 30,
        friendMax: 35,
        helpMin: 30,
        helpMax: 35,
        stealMin: 30,
        stealMax: 35,
    },
    friendQuietHours: {
        enabled: false,
        start: '01:00',
        end: '07:30',
        continueFarm: true,
        // 静默时段仍抢收成熟作物：夜里有作物挂着不收最容易被偷。
        harvestOnly: true,
    },
    knownFriendGids: [],
    watchlistFriendGids: [],
    watchlistResetMeta: { opSeq: 0, intents: {} },
    watchlistWakeBeforeMinutes: 122,
    knownFriendGidSyncCooldownSec: DEFAULT_KNOWN_FRIEND_GID_SYNC_COOLDOWN_SEC,
    friendsListCacheTtlSec: DEFAULT_FRIENDS_LIST_CACHE_TTL_SEC,
    friendBlacklist: [],
    ranchFriendBlacklist: [],
    plantBlacklist: [
        20002,
        20003,
        20059,
        20065,
        20064,
        20060,
        20061,
    ],
    stealDelaySeconds: 1,
    plantOrderRandom: true,
    plantDelaySeconds: 2,
    fertilizerBuyOrganicCount: 1,
    fertilizerBuyOrganicThresholdHours: 10,
    fertilizerBuyNormalCount: 1,
    fertilizerBuyNormalThresholdHours: 10,
    fertilizerBuyCheckIntervalMinutes: 60,
    emailClaimHour: 10,
    goldenBugKeepCount: 0,
    goldenBugRoundLimit: 24,
    bagSeedPriority: [],
    bagSeedMultiLandReservationEnabled: false,
    bagSeedLandTypes: {},
    bagSeedFallbackStrategy: 'level',
    prioritize2x2Crops: true,
    autoAcceptFriendMinLevel: 0,
    autoAcceptRequireOwnLevel: false,
    autoAcceptHarvestStealEnabled: true,
    autoAcceptHarvestStealHarvest: 8,
    autoAcceptHarvestStealSteal: 1,
    ranchPolicy: { ...DEFAULT_RANCH_POLICY_STATE },
    petTravelPolicy: { ...DEFAULT_PET_TRAVEL_POLICY_STATE },
};

const ALLOWED_AUTOMATION_KEYS: Set<string> = new Set(Object.keys(DEFAULT_ACCOUNT_CONFIG.automation));

// 化肥模式白名单：必须包含「只催熟」两种（normal_ripen / organic_ripen），
// 否则前端保存这两个模式时会被静默重置回默认值，功能等于不可用。
// 活动自动化里不是布尔的字段：数值、好友优先列表、奶茶策略对象。
// 归一化时必须保留原类型，否则会被 !!v 压成 true/false。
const AUTOMATION_NUMBER_KEYS: Set<string> = new Set([
    'wish_sign_choice',
    'milk_tea_interaction_type',
    'milk_tea_work_interaction_type',
    'milk_tea_hire_duration',
    'milk_tea_hire_talent',
    'milk_tea_hire_primary_talent',
    'milk_tea_hire_backup_talent',
]);

const AUTOMATION_OBJECT_KEYS: Set<string> = new Set([
    'milk_tea_seed_policy',
    'milk_tea_hire_policy',
]);

// ============ Normalization Helpers ============

function normalizeKnownFriendGids(input: unknown, fallback: number[] = []): number[] {
    const source: unknown[] = Array.isArray(input) ? input : fallback;
    const normalized: number[] = [];
    for (const item of source) {
        const value = Number.parseInt(item as string, 10);
        if (!Number.isFinite(value) || value <= 0) continue;
        if (normalized.includes(value)) continue;
        normalized.push(value);
    }
    return normalized;
}

function normalizeWatchlistResetMeta(value: unknown, fallback: AccountConfig['watchlistResetMeta']): AccountConfig['watchlistResetMeta'] {
    const input = value && typeof value === 'object' ? value as Record<string, any> : {};
    const intents: Record<string, number> = {};
    if (input.intents && typeof input.intents === 'object') {
        for (const [rawGid, rawSeq] of Object.entries(input.intents)) {
            const gid = Number(rawGid);
            const seq = Number(rawSeq);
            if (Number.isSafeInteger(gid) && gid > 0 && Number.isSafeInteger(seq) && seq > 0) intents[String(gid)] = seq;
        }
    }
    const opSeq = Number(input.opSeq);
    return {
        opSeq: Number.isSafeInteger(opSeq) && opSeq >= 0 ? opSeq : Math.max(0, Number(fallback?.opSeq) || 0),
        intents,
    };
}

function normalizeKnownFriendGidSyncCooldownSec(input: unknown, fallback: number = DEFAULT_KNOWN_FRIEND_GID_SYNC_COOLDOWN_SEC): number {
    const value = Number.parseInt(input as string, 10);
    const base = Number.isFinite(value) ? value : fallback;
    return Math.max(30, Math.min(INTERVAL_MAX_SEC, base));
}

function normalizeFriendsListCacheTtlSec(input: unknown, fallback: number = DEFAULT_FRIENDS_LIST_CACHE_TTL_SEC): number {
    const value = Number.parseInt(input as string, 10);
    const base = Number.isFinite(value) ? value : fallback;
    return Math.max(10, Math.min(INTERVAL_MAX_SEC, base));
}

function normalizeEmailClaimHour(input: unknown, fallback: number = DEFAULT_ACCOUNT_CONFIG.emailClaimHour): number {
    return parseHourOfDay(input) ?? parseHourOfDay(fallback) ?? DEFAULT_ACCOUNT_CONFIG.emailClaimHour;
}

function normalizeAutoAcceptFriendMinLevel(input: unknown, fallback: number = 0): number {
    const value = Number.parseInt(input as string, 10);
    const base = Number.isFinite(value) ? value : fallback;
    return Math.max(0, Math.min(200, base));
}

function normalizeAutoAcceptHarvestStealHarvest(input: unknown, fallback: number = 8): number {
    const value = Number.parseInt(input as string, 10);
    const base = Number.isFinite(value) ? value : fallback;
    return Math.max(0, Math.min(9999, base));
}

function normalizeAutoAcceptHarvestStealSteal(input: unknown, fallback: number = 1): number {
    const value = Number.parseInt(input as string, 10);
    const base = Number.isFinite(value) ? value : fallback;
    return Math.max(1, Math.min(9999, base));
}

function normalizeBagSeedPriority(input: unknown): number[] {
    if (!Array.isArray(input)) return [];
    const normalized: number[] = [];
    for (const item of input) {
        const value = Number.parseInt(item as string, 10);
        if (!Number.isFinite(value) || value <= 0) continue;
        if (normalized.includes(value)) continue;
        normalized.push(value);
    }
    return normalized;
}

/**
 * seedId -> 允许的土地类型。缺 key、空数组、全类型三者等价于不限制，统一省略该 key。
 */
function normalizeBagSeedLandTypes(input: unknown): Record<string, FertilizerLandType[]> {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
    const normalized: Record<string, FertilizerLandType[]> = {};
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
        const seedId = Number.parseInt(key, 10);
        if (!Number.isFinite(seedId) || seedId <= 0) continue;
        if (!Array.isArray(value)) continue;
        const types: FertilizerLandType[] = [];
        for (const item of value) {
            const type = String(item || '').trim().toLowerCase();
            if (!FERTILIZER_LAND_TYPE_SET.has(type)) continue;
            if (types.includes(type as FertilizerLandType)) continue;
            types.push(type as FertilizerLandType);
        }
        if (types.length === 0 || types.length === ALL_FERTILIZER_LAND_TYPES.length) continue;
        normalized[String(seedId)] = types;
    }
    return normalized;
}

function normalizeBagSeedFallbackStrategy(input: unknown, fallback: BagSeedFallbackStrategy = 'level'): BagSeedFallbackStrategy {
    const strategy = String(input || '').trim();
    if (ALLOWED_BAG_SEED_FALLBACK_STRATEGIES.includes(strategy as BagSeedFallbackStrategy)) return strategy as BagSeedFallbackStrategy;
    return fallback;
}

function normalizeFertilizerLandTypes(input: unknown, fallback: FertilizerLandType[] = DEFAULT_FERTILIZER_LAND_TYPES): FertilizerLandType[] {
    const source: unknown[] = Array.isArray(input) ? input : fallback;
    const normalized: FertilizerLandType[] = [];
    for (const item of source) {
        const value = String(item || '').trim().toLowerCase();
        if (!FERTILIZER_LAND_TYPE_SET.has(value)) continue;
        if (normalized.includes(value as FertilizerLandType)) continue;
        normalized.push(value as FertilizerLandType);
    }
    return normalized;
}

function normalizeTimeString(v: unknown, fallback: string): string {
    const s = String(v || '').trim();
    const m = s.match(/^(\d{1,2}):(\d{1,2})$/);
    if (!m) return fallback;
    const hh = Math.max(0, Math.min(23, Number.parseInt(m[1], 10)));
    const mm = Math.max(0, Math.min(59, Number.parseInt(m[2], 10)));
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/**
 * 历史版本落盘过的「没改过」默认组，统一迁移到当前默认（农场 20-25 秒 / 好友 30-35 秒）。
 * - 组 A（b108a3d ~ 289c8d6 的对齐老版方案）：农场 2-5 秒 + 好友 30-35 秒
 * - 组 B（更早的 20-25 秒全组）：农场 20-25 秒 + 好友 20-25 秒
 * 只有整组完全命中才算「用户没改过」；任意一项被改过就原样保留，不覆盖手动配置。
 */
function isStockDefaultIntervals(src: Partial<IntervalConfig>): boolean {
    const actual = src as Record<string, unknown>;
    const eq = (key: string, want: number): boolean => Number.parseInt(actual[key] as string, 10) === want;
    const groupA = eq('farmMin', 2) && eq('farmMax', 5)
        && eq('friendMin', 30) && eq('friendMax', 35)
        && eq('helpMin', 30) && eq('helpMax', 35)
        && eq('stealMin', 30) && eq('stealMax', 35);
    const groupB = eq('farmMin', 20) && eq('farmMax', 25)
        && eq('friendMin', 20) && eq('friendMax', 25)
        && eq('helpMin', 20) && eq('helpMax', 25)
        && eq('stealMin', 20) && eq('stealMax', 25);
    return groupA || groupB;
}

function normalizeIntervals(intervals: Partial<IntervalConfig> | undefined): IntervalConfig {
    const src = (intervals && typeof intervals === 'object') ? intervals : {} as Partial<IntervalConfig>;
    // 旧的默认组合（2-5 秒方案、更早的 20-25 秒全组）一次性收敛到当前默认：
    // 农场 20-25 秒、好友/帮助/偷菜 30-35 秒。
    if (isStockDefaultIntervals(src)) {
        return { farm: 20, farmMin: 20, farmMax: 25, friendMin: 30, friendMax: 35, helpMin: 30, helpMax: 35, stealMin: 30, stealMax: 35 };
    }
    // 上界必须夹到 INTERVAL_MAX_SEC：面板只写了 min="1" 没有 max，`1e15` 这类值会一路
    // 变成 `*1000` 之后交给 setTimeout 的毫秒数，超过 32 位上限时 Node 会折成 1ms。
    const toSec = (v: unknown, d: number): number =>
        Math.max(1, Math.min(INTERVAL_MAX_SEC, Number.parseInt(v as string, 10) || d));
    const farm = toSec(src.farm, 20);

    let farmMin = toSec(src.farmMin, 20);
    let farmMax = toSec(src.farmMax, 25);
    if (farmMin > farmMax) [farmMin, farmMax] = [farmMax, farmMin];

    let helpMin = toSec(src.helpMin, 30);
    let helpMax = toSec(src.helpMax, 35);
    if (helpMin > helpMax) [helpMin, helpMax] = [helpMax, helpMin];

    let stealMin = toSec(src.stealMin, 30);
    let stealMax = toSec(src.stealMax, 35);
    if (stealMin > stealMax) [stealMin, stealMax] = [stealMax, stealMin];

    // 新配置使用统一好友任务间隔；旧账号自动取帮助/偷菜两组间隔中较快的一组。
    let friendMin = toSec(src.friendMin, Math.min(helpMin, stealMin));
    let friendMax = toSec(src.friendMax, Math.min(helpMax, stealMax));
    if (friendMin > friendMax) [friendMin, friendMax] = [friendMax, friendMin];

    return {
        ...src,
        farm,
        farmMin,
        farmMax,
        friendMin,
        friendMax,
        helpMin,
        helpMax,
        stealMin,
        stealMax,
    } as IntervalConfig;
}

/**
 * 以薯换福的可调数值项与安全区间，必须与
 * `services/yishuhuanfu-auto.ts` 里的 toInt() 保持一致。
 *
 * 这几项默认值是**数字**，前端可能传字符串甚至布尔：不显式夹取的话，
 * 「每轮扫几家」退化成 1，或者 5~720 分钟的比价间隔变成 0（等于每轮都全量扫好友）。
 */
const YISHU_NUMERIC_RANGES: Record<string, [number, number]> = {
    yishu_scan_friend_limit: [1, 200],
    yishu_scan_interval_minutes: [5, 720],
    yishu_commission_interval_hours: [1, 48],
    yishu_sell_min_count: [1, 10000],
    yishu_sell_min_gain: [0, 100000],
    yishu_sell_keep_count: [0, 100000],
};


function clampYishuNumber(value: unknown, range: [number, number]): number {
    const parsed = Number.parseInt(String(value), 10);
    if (!Number.isFinite(parsed)) return range[0];
    return Math.max(range[0], Math.min(range[1], parsed));
}

/**
 * 类型化自动化键的统一归一化：数值走区间夹取、时间串走 HH:MM、GID 多选走数组，其余按布尔。
 *
 * 必须共用这一份：`applyConfigSnapshot` 的兜底分支是 `!!v`，会把 "23:00" 存成 true、
 * 把 6 存成 true，导致面板上选的出售时间 / 执行时段保存后消失、错峰 0 变 false。
 * 新增这类键时只要加进 `TYPED_AUTOMATION_KEYS` 与这里的分支，两处保存链路自动同步。
 */
function normalizeYishuAutomationValue(key: string, value: unknown): any {
    const range = YISHU_NUMERIC_RANGES[key];
    if (range) return clampYishuNumber(value, range);
    // "HH:MM" 是字符串项，不夹取就会被折成 true，卖薯 / 稀有商店的时间闸门直接失效。
    if (key === 'yishu_sell_after_time' || key === 'rare_shop_execute_time') return normalizeAutomationTime(value);
    // 稀有商店错峰是数字项，0 不能折成 false；false 读回来会在输入框里显示异常。
    if (key === 'rare_shop_stagger_minutes') return Math.max(0, Math.min(59, Math.floor(Number(value) || 0)));
    // 密友自动化的间隔与多选 GID 同理：不显式归一会被 `!!value` 折成 true。
    if (key === 'close_friend_auto_interval_minutes') return Math.max(5, Math.min(1440, Number.parseInt(String(value), 10) || 30));
    if (key === 'close_friend_auto_gids') {
        return Array.isArray(value)
            ? [...new Set(value.map(gid => String(gid).trim()).filter(gid => /^[1-9]\d*$/.test(gid)))]
            : [];
    }
    return value === true || value === 'true';
}

/** 必须走 `normalizeYishuAutomationValue` 的键：数值 / 时间串 / 数组，绝不能落进 `!!v` 兜底。 */
const TYPED_AUTOMATION_KEYS: Set<string> = new Set([
    'rare_shop_execute_time',
    'rare_shop_stagger_minutes',
    'close_friend_auto_interval_minutes',
    'close_friend_auto_gids',
]);

/** 该键是否需要走类型化归一化（含全部 `yishu_*`）。 */
function isTypedAutomationKey(key: string): boolean {
    return key.startsWith('yishu_') || TYPED_AUTOMATION_KEYS.has(key);
}

/**
 * 单个 automation 键的归一。两处写入路径（`normalizeAccountConfig` 读账号存档、
 * `applyConfigSnapshot` 保存设置页）都走这一份，否则类型化键会被另一处的 `!!v` 布尔化。
 * `current` 是该键归一前的现值；布尔键的非法值回到它而不是硬编码默认。
 */

/** 老版本「参与比价的好友数」默认值：用来识别「没被人动过的存量配置」。 */
const LEGACY_YISHU_SCAN_FRIEND_LIMIT = 20;

/**
 * 存量配置一次性抬升：比价窗口从 20 家改成 50 家（对齐上游的 `AUTO_SCAN_MIN_LIMIT`）。
 *
 * 只看「配置里完全没写过标记」且值仍是老默认 20 的存档——这类账号一定是没动过这一项的。
 * 迁移完写 `yishu_scan_limit_migrated: true`，此后用户主动改成 20 也不会被悄悄改回 50。
 */
function migrateYishuScanFriendLimit(input: Record<string, any>): Record<string, any> {
    if (!input || typeof input !== 'object') return input;
    if (Object.hasOwn(input, 'yishu_scan_limit_migrated')) return input;
    if (Number(input.yishu_scan_friend_limit) !== LEGACY_YISHU_SCAN_FRIEND_LIMIT) return input;
    return {
        ...input,
        yishu_scan_friend_limit: DEFAULT_ACCOUNT_CONFIG.automation.yishu_scan_friend_limit,
        yishu_scan_limit_migrated: true,
    };
}

/**
 * 比价间隔字段对齐：本地曾用 `yishu_scan_interval_hours`（默认 2 小时），
 * 上游只有 `yishu_scan_interval_minutes`（默认 120 分钟）。两者表达同一件事，
 * 但同一份配置传到另一个实例会静默错位：本地读 hours 忽略 minutes，上游反过来。
 *
 * 迁移规则：存档里有 hours 就按 `hours * 60` 折算进 minutes 并删掉 hours。
 * 这样本地「2 小时」的定制在原样保留（→ 120 分钟），用户设的 3 小时也变成 180 分钟，
 * 不会因为删字段被悄悄改回默认。折算结果再走一遍区间夹取（5 ~ 720）。
 */
function migrateYishuScanInterval(input: Record<string, any>): Record<string, any> {
    if (!input || typeof input !== 'object') return input;
    const rawHours = input.yishu_scan_interval_hours;
    if (rawHours === undefined || rawHours === null || String(rawHours).trim() === '') return input;
    const hours = Number.parseInt(String(rawHours), 10);
    if (!Number.isFinite(hours)) return input;
    const { yishu_scan_interval_hours: _dropped, ...rest } = input;
    const range = YISHU_NUMERIC_RANGES.yishu_scan_interval_minutes;
    return {
        ...rest,
        yishu_scan_interval_minutes: clampYishuNumber(hours * 60, range),
    };
}

function cloneAccountConfig(base: Partial<AccountConfig> = DEFAULT_ACCOUNT_CONFIG): AccountConfig {
    const srcAutomation = (base && base.automation && typeof base.automation === 'object')
        ? migrateRanchMarketAutomation(migrateYishuScanInterval(migrateYishuScanFriendLimit(base.automation)))
        : {} as Partial<AutomationConfig>;
    const automation: AutomationConfig = { ...DEFAULT_ACCOUNT_CONFIG.automation };
    for (const key of Object.keys(automation) as Array<keyof AutomationConfig>) {
        if (key === 'fertilizer_land_types') {
            automation[key] = normalizeFertilizerLandTypes(srcAutomation[key], DEFAULT_FERTILIZER_LAND_TYPES);
            continue;
        }
        const yishuRange = YISHU_NUMERIC_RANGES[key as string];
        if (yishuRange) {
            if (srcAutomation[key] !== undefined) {
                (automation as any)[key] = clampYishuNumber(srcAutomation[key], yishuRange);
            }
            continue;
        }
        // "HH:MM" 是字符串项，不显式归一就会被当普通值透传，界面输错就永久不卖。
        if (key === 'yishu_sell_after_time' || key === 'rare_shop_execute_time') {
            // 只有「配置里确实没有这个键」才用默认值；显式存了空串表示「不限时段」，
            // 不能反过来被默认值覆盖——否则用户选了「留空」下次开机会又变回 23:00。
            (automation as any)[key] = srcAutomation[key] === undefined
                ? (DEFAULT_ACCOUNT_CONFIG.automation as any)[key]
                : normalizeAutomationTime(srcAutomation[key]);
            continue;
        }
        if (srcAutomation[key] !== undefined) (automation as any)[key] = (srcAutomation as any)[key];
    }

    const rawBlacklist: number[] = Array.isArray(base.friendBlacklist) ? base.friendBlacklist : [];
    const rawRanchFriendBlacklist: number[] = Array.isArray(base.ranchFriendBlacklist) ? base.ranchFriendBlacklist : [];

    const knownFriendGids = normalizeKnownFriendGids(base.knownFriendGids);
    const knownFriendGidSyncCooldownSec = normalizeKnownFriendGidSyncCooldownSec(base.knownFriendGidSyncCooldownSec);
    const friendsListCacheTtlSec = normalizeFriendsListCacheTtlSec(base.friendsListCacheTtlSec);

    const rawPlantBlacklist: number[] = Array.isArray(base.plantBlacklist) ? base.plantBlacklist : [];

    return {
        ...DEFAULT_ACCOUNT_CONFIG,
        ...base,
        automation,
        intervals: { ...(base.intervals || DEFAULT_ACCOUNT_CONFIG.intervals) },
        friendQuietHours: { ...DEFAULT_ACCOUNT_CONFIG.friendQuietHours, ...(base.friendQuietHours || {}) },
        knownFriendGids,
        watchlistFriendGids: normalizeKnownFriendGids(base.watchlistFriendGids),
        watchlistResetMeta: normalizeWatchlistResetMeta(base.watchlistResetMeta, DEFAULT_ACCOUNT_CONFIG.watchlistResetMeta),
        watchlistWakeBeforeMinutes: Math.max(1, Math.min(240, toFiniteInt(base.watchlistWakeBeforeMinutes, DEFAULT_ACCOUNT_CONFIG.watchlistWakeBeforeMinutes, 1))),
        knownFriendGidSyncCooldownSec,
        friendsListCacheTtlSec,
        friendBlacklist: rawBlacklist.map(Number).filter(n => Number.isFinite(n) && n > 0),
        ranchFriendBlacklist: rawRanchFriendBlacklist.map(Number).filter(n => Number.isFinite(n) && n > 0),
        plantingStrategy: ALLOWED_PLANTING_STRATEGIES.includes(String(base.plantingStrategy || '') as PlantingStrategy)
            ? String(base.plantingStrategy) as PlantingStrategy
            : DEFAULT_ACCOUNT_CONFIG.plantingStrategy,
        capitalMode: normalizeCapitalMode(base.capitalMode),
        ranchPolicy: normalizeRanchPolicyState(base.ranchPolicy),
        petTravelPolicy: normalizePetTravelPolicyState(base.petTravelPolicy),
        preferredSeedId: Math.max(0, Number.parseInt(String(base.preferredSeedId), 10) || 0),
        plantBlacklist: rawPlantBlacklist.map(Number).filter(n => Number.isFinite(n) && n > 0),
        stealDelaySeconds: Math.max(0, Math.min(300, Number(base.stealDelaySeconds) || 0)),
        plantOrderRandom: !!(base.plantOrderRandom),
        plantDelaySeconds: Math.max(0, Math.min(60, Number(base.plantDelaySeconds) || 0)),
        fertilizerBuyOrganicCount: Math.max(0, Math.min(10000, Number(base.fertilizerBuyOrganicCount) || 0)),
        fertilizerBuyOrganicThresholdHours: Math.max(0, Math.min(990, Number(base.fertilizerBuyOrganicThresholdHours) || 0)),
        fertilizerBuyNormalCount: Math.max(0, Math.min(10000, Number(base.fertilizerBuyNormalCount) || 0)),
        fertilizerBuyNormalThresholdHours: Math.max(0, Math.min(990, Number(base.fertilizerBuyNormalThresholdHours) || 0)),
        fertilizerBuyCheckIntervalMinutes: Math.max(1, Math.min(1440, Number(base.fertilizerBuyCheckIntervalMinutes) || 30)),
        emailClaimHour: normalizeEmailClaimHour(base.emailClaimHour, DEFAULT_ACCOUNT_CONFIG.emailClaimHour),
        goldenBugKeepCount: Math.max(0, Math.min(10000, Math.floor(Number(base.goldenBugKeepCount) || 0))),
        goldenBugRoundLimit: Math.max(1, Math.min(100, Math.floor(Number(base.goldenBugRoundLimit) || DEFAULT_ACCOUNT_CONFIG.goldenBugRoundLimit))),
        bagSeedPriority: normalizeBagSeedPriority(base.bagSeedPriority),
        bagSeedMultiLandReservationEnabled: base.bagSeedMultiLandReservationEnabled !== undefined
            ? !!base.bagSeedMultiLandReservationEnabled
            : DEFAULT_ACCOUNT_CONFIG.bagSeedMultiLandReservationEnabled,
        bagSeedLandTypes: normalizeBagSeedLandTypes(base.bagSeedLandTypes),
        bagSeedFallbackStrategy: normalizeBagSeedFallbackStrategy(base.bagSeedFallbackStrategy),
        prioritize2x2Crops: base.prioritize2x2Crops !== undefined
            ? !!base.prioritize2x2Crops
            : DEFAULT_ACCOUNT_CONFIG.prioritize2x2Crops,
        autoAcceptFriendMinLevel: normalizeAutoAcceptFriendMinLevel(base.autoAcceptFriendMinLevel, DEFAULT_ACCOUNT_CONFIG.autoAcceptFriendMinLevel),
        autoAcceptRequireOwnLevel: !!base.autoAcceptRequireOwnLevel,
        autoAcceptHarvestStealEnabled: base.autoAcceptHarvestStealEnabled !== undefined
            ? !!base.autoAcceptHarvestStealEnabled
            : DEFAULT_ACCOUNT_CONFIG.autoAcceptHarvestStealEnabled,
        autoAcceptHarvestStealHarvest: normalizeAutoAcceptHarvestStealHarvest(base.autoAcceptHarvestStealHarvest, DEFAULT_ACCOUNT_CONFIG.autoAcceptHarvestStealHarvest),
        autoAcceptHarvestStealSteal: normalizeAutoAcceptHarvestStealSteal(base.autoAcceptHarvestStealSteal, DEFAULT_ACCOUNT_CONFIG.autoAcceptHarvestStealSteal),
    };
}

const FERTILIZER_MODES = new Set<FertilizerMode>(['both', 'normal', 'organic', 'smart', 'none', 'normal_ripen', 'organic_ripen']);

function normalizeFertilizerMode(value: unknown, fallback: FertilizerMode): FertilizerMode {
    return FERTILIZER_MODES.has(value as FertilizerMode) ? value as FertilizerMode : fallback;
}

/**
 * 自动化里的时间项 "HH:MM"（卖薯开始时间、稀有商店执行时段）。
 * 空串 / 非法值一律当「不限时段」，避免把界面输错的东西变成「永远不做」；
 * 历史存档中被 `!!value` 折成 false 的值也必须还原成空串，否则下拉框会显示 "false"。
 */
function normalizeAutomationTime(value: unknown): string {
    const raw = String(value ?? '').trim();
    if (!raw) return '';
    const match = /^(\d{1,2})\s*[:：]\s*(\d{1,2})$/.exec(raw);
    if (!match) return '';
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    if (!Number.isFinite(hour) || !Number.isFinite(minute)) return '';
    const clampedHour = Math.max(0, Math.min(23, hour));
    const clampedMinute = Math.max(0, Math.min(59, minute));
    return `${String(clampedHour).padStart(2, '0')}:${String(clampedMinute).padStart(2, '0')}`;
}

/**
 * 单个 automation 键的归一。两处写入路径（`normalizeAccountConfig` 读账号存档、
 * `applyConfigSnapshot` 保存设置页）必须共用这一份，否则选法配置会被另一处 `!!v` 布尔化：
 * 2026-10-19 的 bug 就是雇佣班次/特长在保存时被折成 true，再读回来落回默认档。
 * `current` 是该键归一前的现值，非法值一律回到它而不是硬编码默认。
 */
function normalizeAutomationValue(key: string, value: unknown, current: any): any {
    // 本地 yishu_* 数值项有自己的范围表（比上游布尔/字符串闸门更细）。
    if (isTypedAutomationKey(key)) return normalizeYishuAutomationValue(key, value);
    if (key === 'fertilizer') {
        return normalizeFertilizerMode(value, current);
    }
    if (key === 'fertilizer_land_types') {
        return normalizeFertilizerLandTypes(value, current);
    }
    if (key.startsWith('ranch_')) {
        return normalizeRanchSetting(key, value);
    }
    if (key === 'fertilizer_smart_seconds') {
        return Math.max(30, Math.min(3600, Number(value) || 300));
    }
    // "HH:MM" 是字符串项，不夹取就会被折成 true，闸门直接失效。
    if (key === 'rare_shop_execute_time') {
        return normalizeAutomationTime(value);
    }
    // 稀有商店错峰是数字项，0 不能折成 false；false 读回来会在输入框里显示异常。
    if (key === 'rare_shop_stagger_minutes') {
        return Math.max(0, Math.min(59, Math.floor(Number(value) || 0)));
    }
    // 密友自动化的间隔与多选 GID 同理：不显式归一会被下面的 `!!value` 折成 true。
    if (key === 'close_friend_auto_interval_minutes') {
        return Math.max(5, Math.min(1440, Number.parseInt(String(value), 10) || 30));
    }
    // 看护目标天数是数字项：不归一就会被 `!!value` 折成 true（等于 1 天）。
    if (key === 'pet_auto_feed_target_days') {
        return Math.max(1, Math.min(30, Math.floor(Number(value)) || 3));
    }
    if (key === 'close_friend_auto_gids') {
        return Array.isArray(value)
            ? [...new Set(value.map(gid => String(gid).trim()).filter(gid => /^[1-9]\d*$/.test(gid)))]
            : [];
    }
    // 同游邀请 / 接受白名单同理：数组项显式归一，别被末尾的 `!!value` 折成 true。
    if (key === 'travel_auto_invite_uids' || key === 'travel_auto_accept_uids') {
        return Array.isArray(value)
            ? [...new Set(value.map(uid => String(uid).trim()).filter(uid => /^[1-9]\d{4,19}$/.test(uid)))]
            : [];
    }
    return !!value;
}

function normalizeAccountConfig(input: unknown, fallback: AccountConfig = accountFallbackConfig): AccountConfig {
    const src: Record<string, any> = (input && typeof input === 'object') ? input as Record<string, any> : {};
    const cfg = cloneAccountConfig(fallback || DEFAULT_ACCOUNT_CONFIG);

    if (src.automation && typeof src.automation === 'object') {
        // 旧账号同时关闭补栏与金券升级时保留手动解锁（上游 PR #159 迁移逻辑）。
        if (src.automation.ranch_activate_shed === undefined && src.automation.ranch_upgrade === false && src.automation.ranch_buy === false) {
            (cfg.automation as any).ranch_activate_shed = false;
        }
        for (const [k, v] of Object.entries(migrateRanchMarketAutomation(migrateYishuScanInterval(migrateYishuScanFriendLimit(src.automation))))) {
            if (!ALLOWED_AUTOMATION_KEYS.has(k)) continue;
            if (isTypedAutomationKey(k)) {
                (cfg.automation as any)[k] = normalizeYishuAutomationValue(k, v);
            } else if (k === 'fertilizer') {
                (cfg.automation as any)[k] = normalizeFertilizerMode(v, cfg.automation.fertilizer);
            } else if (k === 'fertilizer_land_types') {
                cfg.automation.fertilizer_land_types = normalizeFertilizerLandTypes(v, cfg.automation.fertilizer_land_types);
            } else if (k.startsWith('ranch_')) {
                (cfg.automation as any)[k] = normalizeRanchSetting(k, v);
            } else if (k === 'fertilizer_smart_seconds') {
                cfg.automation.fertilizer_smart_seconds = Math.max(30, Math.min(3600, Number(v) || 300));
            } else if (AUTOMATION_NUMBER_KEYS.has(k)) {
                const n = Number(v);
                if (Number.isFinite(n)) (cfg.automation as any)[k] = Math.max(0, Math.floor(n));
            } else if (k === 'qixi_friend_priority') {
                (cfg.automation as any)[k] = Array.isArray(v)
                    ? v.map(item => Number(item)).filter(item => Number.isFinite(item) && item > 0).slice(0, 50)
                    : cfg.automation.qixi_friend_priority;
            } else if (k === 'travel_auto_invite_uids' || k === 'travel_auto_accept_uids') {
                // 同游白名单是数组项，必须与 normalizeAutomationValue 同步归一，否则被末尾的 !!v 折成 true。
                (cfg.automation as any)[k] = normalizeAutomationValue(k, v, []);
            } else if (AUTOMATION_OBJECT_KEYS.has(k)) {
                if (v && typeof v === 'object' && !Array.isArray(v)) (cfg.automation as any)[k] = { ...v };
            } else {
                (cfg.automation as any)[k] = !!v;
            }
        }
    }

    if (src.plantingStrategy && ALLOWED_PLANTING_STRATEGIES.includes(src.plantingStrategy)) {
        cfg.plantingStrategy = src.plantingStrategy;
    }

    if (src.preferredSeedId !== undefined && src.preferredSeedId !== null) {
        cfg.preferredSeedId = Math.max(0, Number.parseInt(src.preferredSeedId, 10) || 0);
    }

    if (src.capitalMode && typeof src.capitalMode === 'object') {
        cfg.capitalMode = normalizeCapitalMode(src.capitalMode, cfg.capitalMode);
    }

    if (src.ranchPolicy !== undefined)
        cfg.ranchPolicy = normalizeRanchPolicyState(src.ranchPolicy, cfg.ranchPolicy);

    if (src.petTravelPolicy !== undefined)
        cfg.petTravelPolicy = normalizePetTravelPolicyState(src.petTravelPolicy, cfg.petTravelPolicy);

    if (src.intervals && typeof src.intervals === 'object') {
        for (const [type, sec] of Object.entries(src.intervals)) {
            if (cfg.intervals[type] === undefined) continue;
            cfg.intervals[type] = Math.max(1, Number.parseInt(sec as string, 10) || cfg.intervals[type] || 1);
        }
        cfg.intervals = normalizeIntervals(cfg.intervals);
    } else {
        cfg.intervals = normalizeIntervals(cfg.intervals);
    }

    if (src.friendQuietHours && typeof src.friendQuietHours === 'object') {
        const old: Partial<QuietHoursConfig> = cfg.friendQuietHours || {};
        cfg.friendQuietHours = {
            enabled: src.friendQuietHours.enabled !== undefined ? !!src.friendQuietHours.enabled : !!old.enabled,
            start: normalizeTimeString(src.friendQuietHours.start, old.start || '23:00'),
            end: normalizeTimeString(src.friendQuietHours.end, old.end || '07:00'),
            continueFarm: src.friendQuietHours.continueFarm !== undefined
                ? !!src.friendQuietHours.continueFarm
                : (old.continueFarm !== undefined ? !!old.continueFarm : true),
            harvestOnly: src.friendQuietHours.harvestOnly !== undefined
                ? !!src.friendQuietHours.harvestOnly
                : (old.harvestOnly !== undefined ? !!old.harvestOnly : true),
        };
    }

    if (Array.isArray(src.friendBlacklist)) {
        cfg.friendBlacklist = src.friendBlacklist.map(Number).filter((n: number) => Number.isFinite(n) && n > 0);
    }

    if (Array.isArray(src.ranchFriendBlacklist)) {
        cfg.ranchFriendBlacklist = src.ranchFriendBlacklist.map(Number).filter((n: number) => Number.isFinite(n) && n > 0);
    }

    if (src.knownFriendGids !== undefined) {
        cfg.knownFriendGids = normalizeKnownFriendGids(src.knownFriendGids, cfg.knownFriendGids);
    }

    if (src.watchlistFriendGids !== undefined) {
        cfg.watchlistFriendGids = normalizeKnownFriendGids(src.watchlistFriendGids, cfg.watchlistFriendGids);
    }
    if (src.watchlistResetMeta !== undefined) {
        cfg.watchlistResetMeta = normalizeWatchlistResetMeta(src.watchlistResetMeta, cfg.watchlistResetMeta);
    }
    if (src.watchlistWakeBeforeMinutes !== undefined) {
        cfg.watchlistWakeBeforeMinutes = Math.max(1, Math.min(240, toFiniteInt(src.watchlistWakeBeforeMinutes, cfg.watchlistWakeBeforeMinutes, 1)));
    }

    if (src.knownFriendGidSyncCooldownSec !== undefined) {
        cfg.knownFriendGidSyncCooldownSec = normalizeKnownFriendGidSyncCooldownSec(
            src.knownFriendGidSyncCooldownSec,
            cfg.knownFriendGidSyncCooldownSec,
        );
    }

    if (src.friendsListCacheTtlSec !== undefined) {
        cfg.friendsListCacheTtlSec = normalizeFriendsListCacheTtlSec(
            src.friendsListCacheTtlSec,
            cfg.friendsListCacheTtlSec,
        );
    }

    if (Array.isArray(src.plantBlacklist)) {
        cfg.plantBlacklist = src.plantBlacklist.map(Number).filter((n: number) => Number.isFinite(n) && n > 0);
    }

    if (src.stealDelaySeconds !== undefined && src.stealDelaySeconds !== null) {
        cfg.stealDelaySeconds = Math.max(0, Math.min(300, Number(src.stealDelaySeconds) || 0));
    }

    if (src.plantOrderRandom !== undefined && src.plantOrderRandom !== null) {
        cfg.plantOrderRandom = !!src.plantOrderRandom;
    }

    if (src.plantDelaySeconds !== undefined && src.plantDelaySeconds !== null) {
        cfg.plantDelaySeconds = Math.max(0, Math.min(60, Number(src.plantDelaySeconds) || 0));
    }

    if (src.fertilizerBuyOrganicCount !== undefined && src.fertilizerBuyOrganicCount !== null) {
        cfg.fertilizerBuyOrganicCount = Math.max(0, Math.min(10000, Number(src.fertilizerBuyOrganicCount) || 0));
    }

    if (src.fertilizerBuyOrganicThresholdHours !== undefined && src.fertilizerBuyOrganicThresholdHours !== null) {
        cfg.fertilizerBuyOrganicThresholdHours = Math.max(0, Math.min(990, Number(src.fertilizerBuyOrganicThresholdHours) || 0));
    }

    if (src.fertilizerBuyNormalCount !== undefined && src.fertilizerBuyNormalCount !== null) {
        cfg.fertilizerBuyNormalCount = Math.max(0, Math.min(10000, Number(src.fertilizerBuyNormalCount) || 0));
    }

    if (src.fertilizerBuyNormalThresholdHours !== undefined && src.fertilizerBuyNormalThresholdHours !== null) {
        cfg.fertilizerBuyNormalThresholdHours = Math.max(0, Math.min(990, Number(src.fertilizerBuyNormalThresholdHours) || 0));
    }

    if (src.fertilizerBuyCheckIntervalMinutes !== undefined && src.fertilizerBuyCheckIntervalMinutes !== null) {
        cfg.fertilizerBuyCheckIntervalMinutes = Math.max(1, Math.min(1440, Number(src.fertilizerBuyCheckIntervalMinutes) || 30));
    }

    if (src.emailClaimHour !== undefined && src.emailClaimHour !== null) {
        cfg.emailClaimHour = normalizeEmailClaimHour(src.emailClaimHour, cfg.emailClaimHour);
    }

    if (src.goldenBugKeepCount !== undefined && src.goldenBugKeepCount !== null) {
        cfg.goldenBugKeepCount = Math.max(0, Math.min(10000, Math.floor(Number(src.goldenBugKeepCount) || 0)));
    }

    if (src.goldenBugRoundLimit !== undefined && src.goldenBugRoundLimit !== null) {
        cfg.goldenBugRoundLimit = Math.max(1, Math.min(100, Math.floor(Number(src.goldenBugRoundLimit) || DEFAULT_ACCOUNT_CONFIG.goldenBugRoundLimit)));
    }

    if (src.bagSeedPriority !== undefined && src.bagSeedPriority !== null) {
        cfg.bagSeedPriority = normalizeBagSeedPriority(src.bagSeedPriority);
    }

    if (src.bagSeedMultiLandReservationEnabled !== undefined && src.bagSeedMultiLandReservationEnabled !== null) {
        cfg.bagSeedMultiLandReservationEnabled = !!src.bagSeedMultiLandReservationEnabled;
    }

    if (src.bagSeedLandTypes !== undefined && src.bagSeedLandTypes !== null) {
        cfg.bagSeedLandTypes = normalizeBagSeedLandTypes(src.bagSeedLandTypes);
    }

    if (src.bagSeedFallbackStrategy !== undefined && src.bagSeedFallbackStrategy !== null) {
        cfg.bagSeedFallbackStrategy = normalizeBagSeedFallbackStrategy(src.bagSeedFallbackStrategy, cfg.bagSeedFallbackStrategy);
    }

    if (src.prioritize2x2Crops !== undefined && src.prioritize2x2Crops !== null) {
        cfg.prioritize2x2Crops = !!src.prioritize2x2Crops;
    }

    if (src.autoAcceptFriendMinLevel !== undefined && src.autoAcceptFriendMinLevel !== null) {
        cfg.autoAcceptFriendMinLevel = normalizeAutoAcceptFriendMinLevel(src.autoAcceptFriendMinLevel, cfg.autoAcceptFriendMinLevel);
    }

    if (src.autoAcceptRequireOwnLevel !== undefined && src.autoAcceptRequireOwnLevel !== null) {
        cfg.autoAcceptRequireOwnLevel = !!src.autoAcceptRequireOwnLevel;
    }

    if (src.autoAcceptHarvestStealEnabled !== undefined && src.autoAcceptHarvestStealEnabled !== null) {
        cfg.autoAcceptHarvestStealEnabled = !!src.autoAcceptHarvestStealEnabled;
    }

    if (src.autoAcceptHarvestStealHarvest !== undefined && src.autoAcceptHarvestStealHarvest !== null) {
        cfg.autoAcceptHarvestStealHarvest = normalizeAutoAcceptHarvestStealHarvest(src.autoAcceptHarvestStealHarvest, cfg.autoAcceptHarvestStealHarvest);
    }

    if (src.autoAcceptHarvestStealSteal !== undefined && src.autoAcceptHarvestStealSteal !== null) {
        cfg.autoAcceptHarvestStealSteal = normalizeAutoAcceptHarvestStealSteal(src.autoAcceptHarvestStealSteal, cfg.autoAcceptHarvestStealSteal);
    }

    return cfg;
}

// ============ Global Config (mutable shared state) ============

accountFallbackConfig = {
    ...DEFAULT_ACCOUNT_CONFIG,
    automation: { ...DEFAULT_ACCOUNT_CONFIG.automation, fertilizer_land_types: [...DEFAULT_FERTILIZER_LAND_TYPES] },
    intervals: { ...DEFAULT_ACCOUNT_CONFIG.intervals },
    friendQuietHours: { ...DEFAULT_ACCOUNT_CONFIG.friendQuietHours },
    knownFriendGids: [],
    watchlistFriendGids: [],
    watchlistResetMeta: { opSeq: 0, intents: {} },
    watchlistWakeBeforeMinutes: 122,
    knownFriendGidSyncCooldownSec: DEFAULT_KNOWN_FRIEND_GID_SYNC_COOLDOWN_SEC,
    friendsListCacheTtlSec: DEFAULT_FRIENDS_LIST_CACHE_TTL_SEC,
};

const globalConfig: GlobalConfig = {
    accountConfigs: {},
    defaultAccountConfig: cloneAccountConfig(DEFAULT_ACCOUNT_CONFIG),
    userDefaultAccountPlans: Object.create(null),
    ui: {
        theme: 'light',
    },
    loginSettings: { ...DEFAULT_LOGIN_SETTINGS },
    offlineReminder: { ...DEFAULT_OFFLINE_REMINDER },
    // 全局发件箱：默认空凭据，等管理员在面板里配；也可用 BOT_SMTP_* 环境变量预置。
    smtp: {
        host: process.env.BOT_SMTP_HOST || '',
        port: Number.parseInt(process.env.BOT_SMTP_PORT || '465', 10),
        secure: String(process.env.BOT_SMTP_SECURE || 'true') !== 'false',
        user: process.env.BOT_SMTP_USER || '',
        pass: process.env.BOT_SMTP_PASS || '',
        fromName: process.env.BOT_SMTP_FROM_NAME || 'QQ农场 Bot',
    },
    systemConfig: null,
    qqBotPush: defaultQqBotPushConfig(),
};

function resolveAccountId(accountId: unknown): string {
    const direct = (accountId !== undefined && accountId !== null) ? String(accountId).trim() : '';
    if (direct) return direct;
    const envId = String((process as any).env.FARM_ACCOUNT_ID || '').trim();
    return envId;
}

function loadGlobalConfig(): void {
    try {
        ensureDataDir();
        const data: any = configStorage.load({ migrate: !process.env.FARM_ACCOUNT_ID });
        if (data && typeof data === 'object') {
            accountFallbackConfig = cloneAccountConfig(DEFAULT_ACCOUNT_CONFIG);
            globalConfig.defaultAccountConfig = cloneAccountConfig(accountFallbackConfig);

            const cfgMap = (data.accountConfigs && typeof data.accountConfigs === 'object')
                ? data.accountConfigs
                : {};
            globalConfig.accountConfigs = Object.create(null);
            for (const [id, cfg] of Object.entries(cfgMap)) {
                const sid = String(id || '').trim();
                if (!sid) continue;
                globalConfig.accountConfigs[sid] = normalizeAccountConfig(cfg, DEFAULT_ACCOUNT_CONFIG);
            }
            globalConfig.ui = { ...globalConfig.ui, ...(data.ui || {}) };
            const theme = String(globalConfig.ui.theme || '').toLowerCase();
            globalConfig.ui.theme = theme === 'light' ? 'light' : 'dark';

            // 默认方案快照：逐项归一化，坏数据直接丢弃该项。
            globalConfig.userDefaultAccountPlans = Object.create(null);
            const planMap = (data.userDefaultAccountPlans && typeof data.userDefaultAccountPlans === 'object')
                ? data.userDefaultAccountPlans
                : {};
            for (const [user, plan] of Object.entries(planMap)) {
                const key = String(user || '').trim();
                if (!key || !plan || typeof plan !== 'object') continue;
                globalConfig.userDefaultAccountPlans[key] = plan as any;
            }

            // offlineReminder normalization done in global-config
            if (data.offlineReminder && typeof data.offlineReminder === 'object') {
                globalConfig.offlineReminder = data.offlineReminder;
            }
            if (data.smtp && typeof data.smtp === 'object') {
                globalConfig.smtp = {
                    ...globalConfig.smtp,
                    ...data.smtp,
                    port: Number.parseInt(data.smtp.port, 10) || globalConfig.smtp.port,
                    secure: data.smtp.secure !== false,
                };
            }

            if (data.loginSettings && typeof data.loginSettings === 'object') {
                globalConfig.loginSettings = {
                    wechatQrLogin: typeof data.loginSettings.wechatQrLogin === 'boolean'
                        ? data.loginSettings.wechatQrLogin
                        : DEFAULT_LOGIN_SETTINGS.wechatQrLogin,
                    qqQrLogin: typeof data.loginSettings.qqQrLogin === 'boolean'
                        ? data.loginSettings.qqQrLogin
                        : DEFAULT_LOGIN_SETTINGS.qqQrLogin,
                    napCatEndpoint: typeof data.loginSettings.napCatEndpoint === 'string'
                        ? data.loginSettings.napCatEndpoint.trim()
                        : DEFAULT_LOGIN_SETTINGS.napCatEndpoint,
                    napCatSignature: typeof data.loginSettings.napCatSignature === 'string'
                        ? data.loginSettings.napCatSignature.trim()
                        : DEFAULT_LOGIN_SETTINGS.napCatSignature,
                };
            }

            if (data.systemConfig && typeof data.systemConfig === 'object') {
                const srcDevice = (data.systemConfig.deviceInfo && typeof data.systemConfig.deviceInfo === 'object')
                    ? data.systemConfig.deviceInfo : {};
                const deviceOs = String(srcDevice.os || data.systemConfig.os || 'Windows').trim();
                const savedTopVersion = String(data.systemConfig.clientVersion || '').trim();
                const savedDeviceVersion = String(srcDevice.clientVersion || '').trim();
                // 顶层 clientVersion 是权威值：deviceInfo.clientVersion 只是派生缓存。
                // 反过来（device 优先）会让「只改了顶层」的配置被旧 device 值静默覆盖，
                // 表现为改完版本重启又变回去。
                const savedVersion = savedTopVersion || savedDeviceVersion;
                const savedVersionUpdatedAt = Number(data.systemConfig.clientVersionUpdatedAt);
                const {
                    clientVersion: deviceClientVersion,
                    clientVersionUpdatedAt: deviceClientVersionUpdatedAt,
                } = resolveClientVersion(savedVersion, savedVersionUpdatedAt);
                const wxVersion = resolveClientVersion(data.systemConfig.wxClientVersion, data.systemConfig.wxClientVersionUpdatedAt, 'wx');
                const normalizedSystemConfig = {
                    serverUrl: String(data.systemConfig.serverUrl || '').trim(),
                    clientVersion: deviceClientVersion,
                    clientVersionUpdatedAt: deviceClientVersionUpdatedAt,
                    wxClientVersion: wxVersion.clientVersion,
                    wxClientVersionUpdatedAt: wxVersion.clientVersionUpdatedAt,
                    platform: String(data.systemConfig.platform || 'qq').trim(),
                    os: deviceOs,
                    timeZone: normalizeTimeZone(data.systemConfig.timeZone || DEFAULT_TIME_ZONE),
                    // 旧 store.json 没有该字段：默认开启服务启动自动登录。
                    autoStartAccounts: data.systemConfig.autoStartAccounts !== false,
                    // 归一化而不是原样透传：store.json 被手改坏（写成字符串 / 缺 offlineDelaySeconds）
                    // 时，原样带回去会让下游拿到非对象值，掉线重登整条链路静默失效。
                    autoCodeRefresh: normalizeAutoCodeRefresh(data.systemConfig.autoCodeRefresh),
                    deviceInfo: {
                        os: deviceOs,
                        clientVersion: deviceClientVersion,
                        sysSoftware: String(srcDevice.sysSoftware || 'Windows').trim(),
                        network: String(srcDevice.network || 'wifi').trim(),
                        memory: String(srcDevice.memory || '16384').trim(),
                        deviceId: String(srcDevice.deviceId || 'DESKTOP-PC<WPC>').trim(),
                        userAgent: String(srcDevice.userAgent || '').trim(),
                    },
                };
                systemConfigMigrated = savedTopVersion !== deviceClientVersion
                    || savedDeviceVersion !== deviceClientVersion
                    || Number(data.systemConfig.clientVersionUpdatedAt) !== deviceClientVersionUpdatedAt
                    || data.systemConfig.wxClientVersion !== wxVersion.clientVersion
                    || Number(data.systemConfig.wxClientVersionUpdatedAt) !== wxVersion.clientVersionUpdatedAt
                    || data.systemConfig.timeZone !== normalizedSystemConfig.timeZone;
                globalConfig.systemConfig = normalizedSystemConfig;
            }
        }
    } catch (e: any) {
        console.error('加载配置失败:', e.message);
        throw storageError('读取', STORE_FILE, e);
    }
}

module.exports = {
    // File paths
    STORE_FILE,
    configStorage,
    ACCOUNTS_FILE,
    KNOWN_FRIEND_GIDS_DIR,
    YISHU_SHARE_KEYS_DIR,
    // Constants
    ALLOWED_PLANTING_STRATEGIES,
    ALLOWED_BAG_SEED_FALLBACK_STRATEGIES,
    PUSHOO_CHANNELS,
    DEFAULT_FERTILIZER_LAND_TYPES,
    FERTILIZER_LAND_TYPE_SET,
    INTERVAL_MAX_SEC,
    DEFAULT_KNOWN_FRIEND_GID_SYNC_COOLDOWN_SEC,
    DEFAULT_FRIENDS_LIST_CACHE_TTL_SEC,
    DEFAULT_OFFLINE_REMINDER,
    DEFAULT_LOGIN_SETTINGS,
    DEFAULT_ACCOUNT_CONFIG,
    DEFAULT_PET_TRAVEL_POLICY_STATE,
    ALLOWED_AUTOMATION_KEYS,
    // Mutable shared state (by reference)
    globalConfig,
    get accountFallbackConfig() { return accountFallbackConfig; },
    set accountFallbackConfig(v: AccountConfig) { accountFallbackConfig = v; },
    get systemConfigMigrated() { return systemConfigMigrated; },
    set systemConfigMigrated(v: boolean) { systemConfigMigrated = !!v; },
    // Helpers
    normalizeYishuAutomationValue,
    normalizeAutomationValue,
    isTypedAutomationKey,
    TYPED_AUTOMATION_KEYS,
    migrateYishuScanFriendLimit,
    migrateYishuScanInterval,
    normalizeKnownFriendGids,
    normalizeWatchlistResetMeta,
    normalizeKnownFriendGidSyncCooldownSec,
    normalizeFriendsListCacheTtlSec,
    normalizeEmailClaimHour,
    normalizeBagSeedPriority,
    normalizeBagSeedLandTypes,
    normalizeBagSeedFallbackStrategy,
    normalizeFertilizerLandTypes,
    normalizeFertilizerMode,
    normalizeTimeString,
    normalizeIntervals,
    normalizePetTravelPolicyState,
    normalizeAutoAcceptFriendMinLevel,
    normalizeAutoAcceptHarvestStealHarvest,
    normalizeAutoAcceptHarvestStealSteal,
    normalizeCapitalMode,
    DEFAULT_CAPITAL_MODE,
    normalizeAccountConfig,
    cloneAccountConfig,
    resolveAccountId,
    loadGlobalConfig,
};
