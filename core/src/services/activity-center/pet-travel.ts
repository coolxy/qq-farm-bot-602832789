/**
 * 宠物游历面板（evolution `pet-travel.js` 的 view / configure / action 等价物）。
 *
 * 本地旅行走 `activity-center/travel.ts`（直连游戏协议，返回扁平的 `buildTravelActivity`
 * DTO）；evolution 的面板接口是一套折叠过的形态。这里在本地 DTO 之上重建折叠层：
 *
 *   GET  /api/activity/pet-travel            → 面板（policy + travel）
 *   GET  /api/activity/pet-travel/diaries    → 游历日记
 *   GET  /api/activity/pet-travel/friends    → 同游（好友 / 收到的邀请）
 *   GET  /api/activity/pet-travel/cards      → 明信片图册
 *   POST /api/activity/pet-travel/policy     → 保存托管策略
 *   POST /api/activity/pet-travel/action     → 手动动作
 *
 * 策略原文存在账号配置 `AccountConfig.petTravelPolicy`（见 `pet-travel-policy.ts`），
 * 并投影为本地扁平自动化开关 `travel_auto_*` 由 `travel-auto.ts` 继续执行。
 *
 * 本文件是**进程无关的纯折叠层**：只依赖 `models/store`（策略存档）与注入的 `travel`
 * 对象（游戏数据），自己不发任何协议。装配有两个：
 * - 主进程：`activity-center/pet-travel-panel.ts`（`travel.*` 全部走 worker 往返）；
 * - 单测：`core/tests/pet-travel-panel.test.js`（假 travel）。
 *
 * ⚠️ 不要在本文件里直接 `require('../utils/network')` / `require('../utils/proto')`：
 * 主进程那份 `types` 表恒为空、`sendMsgAsync` 绑在 worker 的连接上，静态护栏
 * `core/tests/main-process-service-purity.test.js` 会拦下这种写法。
 */
import catalog from '../../activity-data/travel-2026122501.json';

export {};

const crypto = require('node:crypto');
const store = require('../../models/store');
const { getServerTimeSec } = require('../../utils/utils');
const {
    DEFAULT_PET_TRAVEL_POLICY,
    validPolicy,
    authorize,
    normalizePolicyInput,
    hasAutomation,
    canFundJoin,
    contactKey,
    mergePolicyUids,
    projectPetTravelPolicyToSwitches,
    invalid,
} = require('./pet-travel-policy');

const CATALOG: any = catalog;

const ITEM_NAMES: Record<string, string> = CATALOG.item_names || {};
const CITY_NAME: Record<string, string> = {};
for (const city of CATALOG.cities || []) CITY_NAME[String(city.city_id)] = String(city.name || '');
const CITY_FOOD: Record<string, number> = {};
for (const city of CATALOG.cities || []) CITY_FOOD[String(city.city_id)] = Number((city.food_list || [])[0]) || 0;
/** 食物 → 主要目的地：`effects` 里权重最高的城市，与界面「优先探索」文案一致。 */
const FOOD_DESTINATION: Record<string, string> = {};
for (const food of CATALOG.foods || []) {
    let best = '';
    let bestWeight = -1;
    for (const part of String(food.effects || '').split(';')) {
        const matched = part.match(/城市加权:(\d+):(\d+)/);
        if (!matched) continue;
        if (Number(matched[2]) > bestWeight) {
            bestWeight = Number(matched[2]);
            best = CITY_NAME[matched[1]] || '';
        }
    }
    FOOD_DESTINATION[String(food.food_id)] = best || String(food.desc || '');
}
const SKILL_BY_ID = new Map((CATALOG.skills || []).map((skill: any) => [String(skill.skill_id), skill]));
const SKILL_LEVELS = (CATALOG.levels || [])
    .filter((row: any) => row && row.unlock_skill_ids != null)
    .map((row: any) => ({ level: Number(row.level) || 0, skillId: String(row.unlock_skill_ids) }));
const KEEPSAKES = (CATALOG.collections || [])
    .filter((row: any) => String(row.city || '') === '熊猫基地')
    .map((row: any) => ({ id: Number(row.id) || 0, name: String(row.name || '') }));
const CARD_IDS = new Set((CATALOG.cards || []).map((row: any) => String(row.id)));

const CARD_ACTIONS = new Set(['claimCard', 'agreeCard', 'declineCard', 'askCard', 'giftCard', 'unlockCard', 'markCards']);
const UNLOCK_REJECTED = '明信片、好友、消息或剩余额度已变化，请重新查看';

const stripTags = (value: unknown): string => String(value || '').replace(/<[^>]+>/g, '');
const itemName = (id: unknown, fallback = '未知物品'): string => String(ITEM_NAMES[String(id ?? '')] || fallback);
const digest = (value: unknown): string => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const cleanName = (raw: unknown): string => String(raw ?? '')
    .replace(/[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu, '')
    .trim()
    .slice(0, 32) || '农场好友';
const isInt = (value: unknown, min: number = -Number.MAX_SAFE_INTEGER, max: number = Number.MAX_SAFE_INTEGER): boolean =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;

const dayKey = (sec: number): string => new Date(sec * 1000 + 28800000).toISOString().slice(0, 10);

function errCode(error: any): string {
    const direct = error?.code;
    if (typeof direct === 'number' || /^\d+$/.test(String(direct || ''))) return String(direct);
    const matched = String(error?.message || '').match(/\bcode=(\d+)\b/);
    return matched ? matched[1] : '';
}

/**
 * 本人 GID 与好友安静时段都**只能由装配层注入**，本文件不再自己去 require
 * `utils/network` / `friend/visit-strategy`：
 *
 * - 主进程那份 `utils/network` 的 userState 恒为空，`visit-strategy` 顶层还会连带
 *   拉进 farm / career / warehouse / network 一整串模块，主进程加载既有副作用又没数据；
 * - 折叠层只需要「当前是谁」与「现在是不是安静时段」两个标量，由
 *   `pet-travel-panel.ts` 从 worker 的 `getPetTravelContext` 一次带回。
 *
 * 缺省（未注入）一律按「未知」处理：owner='' 、quiet=false，与旧版 try/catch 兜底等价。
 */

function buildSettings(state: any) {
    return {
        revision: String(state.revision),
        policy: { ...DEFAULT_PET_TRAVEL_POLICY, ...state.policy },
        spent: Number(state.spent) || 0,
        fragmentsSpent: Number(state.fragmentsSpent) || 0,
    };
}

/** 今日额度按北京时间零点重置（写回时才落，读面板不动存档）。 */
function withDay(state: any, now: number) {
    const day = dayKey(now);
    if (state.day === day) return state;
    return { ...state, day, spent: 0, fragmentsSpent: 0 };
}

const staleError = () => Object.assign(new Error('行程、行囊或账号已变化，请刷新后重新确认'), { code: 'TRAVEL_STALE' });

/* ────────────────────────────── stamp ────────────────────────────── */

/** 面板指纹：行程、行囊、来信、图册或账号任一变化都会让旧面板的 stamp 失效。 */
function travelStamp(dto: any, state: any, owner: string, passDto: any): string {
    return digest([
        owner,
        state.seq,
        state.revision,
        dto.trip?.starterPending,
        dto.settlePending,
        (dto.dogs || []).map((dog: any) => [dog.id, dog.state, dog.resting, dog.busy, dog.fatigued, dog.guarding, dog.unlocked, dog.restEndTime]),
        (dto.foods || []).map((food: any) => [food.id, food.owned, food.unlocked]),
        (dto.toys || []).map((toy: any) => [toy.id, toy.count]),
        (dto.letters || []).map((letter: any) => [letter.letterId, letter.state, letter.createdAt]),
        dto.collection?.owned,
        (dto.collection?.rewards || []).map((row: any) => row.state),
        (dto.invites?.sent || []).map((row: any) => [row.uid, row.state, row.pending]),
        (dto.cardInbox || []).map((row: any) => [row.message, row.kind]),
        dto.cardChip?.count,
        (passDto?.tiers || []).map((tier: any) => [tier.id, tier.state]),
        dto.level,
        dto.exp,
        dto.trip?.beginTime,
        dto.trip?.endTime,
        dto.trip?.status,
    ]);
}

/* ───────────────────────────── progress ───────────────────────────── */

function buildProgress(dto: any, now: number, passDto: any, starter: boolean) {
    const cities = (dto.cities || []) as any[];
    const atlas = cities.map((city: any) => {
        const cards = (city.cards || []) as any[];
        return {
            id: Number(city.id) || 0,
            name: String(city.name || ''),
            image: String(city.image || ''),
            visits: Number(city.visits) || 0,
            collected: cards.filter((card: any) => card.owned).length,
            total: cards.length,
            food: CITY_FOOD[String(city.id)] || 0,
        };
    });
    const skills = SKILL_LEVELS.map((level: any) => {
        const skill: any = SKILL_BY_ID.get(level.skillId);
        return {
            level: level.level,
            name: String(skill?.name || level.skillId),
            effect: stripTags(skill?.desc || ''),
        };
    });
    const keepsakes = KEEPSAKES.map((row: any) => ({ ...row }));
    const cardsOwned = Number(dto.collection?.owned) || 0;
    const rawRewards = (dto.collection?.rewards || []) as any[];
    const albumTiers = rawRewards.map((row: any, index: number) => {
        const state = row.state === 'claimable' ? 'ready' : row.state === 'claimed' ? 'claimed' : 'locked';
        return {
            id: index + 1,
            target: Number(row.target) || 0,
            status: state,
            rewards: [{
                name: String(row.item?.name || itemName(row.item?.id)),
                count: String(row.item?.count ?? '0'),
            }],
        };
    });
    const album = {
        status: starter ? 'starter' : 'available',
        tiers: starter ? [] : albumTiers,
    };

    let pass: any;
    if (!passDto) {
        pass = { status: 'unavailable', unlocked: false, bonusReady: 0, starts: 0, ends: 0, level: null, score: null, tiers: [] };
    }
    else {
        const ends = Number(passDto.endTime) || Number(dto.endTime) || 0;
        const starts = Number(dto.beginTime) || (ends > 0 ? ends - 1 : 0);
        const expired = ends > 0 && ends <= now;
        const available = !expired && starts <= now;
        const tiers = (passDto.tiers || []).map((tier: any) => {
            const status = Number(tier.state) === 3 ? 'claimed' : Number(tier.state) === 2 ? 'ready' : 'locked';
            return {
                id: Number(tier.id) || 0,
                status,
                freeStatus: status,
                conditions: (tier.conditions || []).map((condition: any) => ({
                    current: String(condition.current ?? '0'),
                    target: String(condition.target ?? '0'),
                    reached: !!condition.reached,
                })),
                rewards: (tier.rewards || []).map((item: any) => ({
                    name: String(item.name || itemName(item.id)),
                    count: String(item.count ?? '0'),
                    image: String(item.image || ''),
                })),
            };
        });
        pass = {
            status: expired ? 'ended' : 'available',
            unlocked: passDto.unlocked === true,
            bonusReady: 0,
            starts: available ? starts : starts,
            ends,
            level: Math.max(1, Number(dto.level) || 1),
            score: null,
            tiers,
        };
    }

    const bookReady = album.tiers.filter((tier: any) => tier.status === 'ready').length;
    const passReady = (pass.tiers || []).filter((tier: any) => tier.status === 'ready').length;
    return {
        atlas,
        skills,
        keepsakes,
        nextExp: Number(dto.nextLevelExp) === -1 ? -1 : (Number(dto.nextLevelExp) || null),
        cities: atlas.filter((city: any) => city.visits > 0).length,
        cards: cardsOwned,
        bookReady,
        passReady,
        nextRewardAt: now + 60,
        level: pass.level,
        album,
        pass,
    };
}

/* ───────────────────────────── travel ───────────────────────────── */

function buildTravel(dto: any, state: any, owner: string, now: number, passDto: any) {
    const trip = dto.trip || {};
    const dogs = (dto.dogs || []) as any[];
    const travelingDog = dogs.find((dog: any) => dog.busy || Number(dog.state) === 2);
    const end = Number(trip.endTime) || 0;
    const start = Number(trip.beginTime) || 0;
    const starter = trip.starterPending === true;
    const stage = travelingDog
        ? (end > now ? 'traveling' : 'returning')
        : (dto.settlePending ? 'settle' : 'home');

    const mappedDogs = dogs.map((dog: any) => {
        const code = Number(dog.state) || 0;
        const rest = Number(dog.restEndTime) || 0;
        const stateName = dog.guarding ? 'guard'
            : (dog.busy || code === 2) ? 'away'
                : (dog.resting || code === 3 || dog.fatigued || code === 4 || rest > now) ? 'rest'
                    : !dog.unlocked ? 'unknown' : code === 0 ? 'idle' : 'unknown';
        return {
            id: Number(dog.id) || 0,
            name: String(dog.name || ''),
            image: String(dog.image || ''),
            skill: (dog.skillList || []).map((row: any) => String(row.name || '')).filter(Boolean).join(' · ') || String(dog.skillDesc || ''),
            state: stateName,
            rest,
        };
    });

    const foods = (dto.foods || []).map((food: any) => {
        const order = food.shop && String(food.shop.currencyId || '') === '1001'
            ? {
                goods: Number(food.shop.goodsId) || 0,
                price: Number(food.shop.price) || 0,
                remaining: Number(food.shop.oneBuyCount) || 99,
            }
            : undefined;
        return {
            id: Number(food.id) || 0,
            name: String(food.name || ''),
            image: String(food.image || ''),
            count: Number(food.owned ?? food.count) || 0,
            destination: FOOD_DESTINATION[String(food.id)] || '',
            unlocked: food.unlocked === true,
            ...(order ? { order } : {}),
        };
    });

    const toys = (dto.toys || []).map((toy: any) => ({
        id: Number(toy.id) || 0,
        name: String(toy.name || ''),
        image: String(toy.image || ''),
        count: Number(toy.count) || 0,
    }));

    const letters = (dto.letters || []).map((letter: any) => {
        const key = `${String(letter.letterId)}:${Number(letter.createdAt) || 0}`;
        return {
            key,
            created: Number(letter.createdAt) || 0,
            ready: Number(letter.state) === 1 && !state.seenLetters.includes(key),
            dog: String(letter.dogName || ''),
            rewards: (letter.rewards || []).map((row: any) => ({
                name: String(row.name || itemName(row.id)),
                count: String(row.count ?? '0'),
            })),
        };
    });

    const luggage = (trip.remaining || []).map((row: any) => ({
        name: String(row.name || itemName(row.id)),
        count: String(row.count ?? '0'),
    }));

    const companions = (dto.invites?.companions || []).map((row: any) => String(row.nickname || '同行好友'));
    const progress = buildProgress(dto, now, passDto, starter);

    const canStart = !starter && stage === 'home' && !dogs.some((dog: any) => dog.guarding);
    const canBuy = !starter && foods.some((food: any) => food.unlocked && !!food.order);
    const canSettle = dto.settlePending === true;
    const canClaim = letters.some((letter: any) => letter.ready);
    const canInitial = starter;

    return {
        stage,
        preparedAt: 0,
        pendingRewards: [] as any[],
        plan: { reason: '' },
        progress,
        pendingTrip: false,
        unread: {
            diary: false,
            party: false,
            atlas: false,
            trip: letters.some((letter: any) => letter.ready),
        },
        start,
        end,
        now,
        stamp: travelStamp(dto, state, owner, passDto),
        level: Math.max(1, Number(dto.level) || 1),
        exp: String(dto.exp ?? '0'),
        travelingName: travelingDog ? String(travelingDog.name || '') : '',
        dogs: mappedDogs,
        foods,
        toys,
        companions,
        luggage,
        stops: [] as any[],
        letters,
        reviews: [] as string[],
        recent: state.recent
            ? {
                message: String(state.recent.message || ''),
                rewards: [] as any[],
                source: state.recent.source === 'auto' ? 'auto' : 'manual',
            }
            : null,
        canClaim,
        canStart,
        starter,
        starterItems: [] as any[],
        canInitial,
        canBuy,
        canSettle,
        guardKnown: true,
    };
}

/* ───────────────────────────── social ───────────────────────────── */

function buildSocial(dto: any, state: any, owner: string, now: number, quietHours: boolean) {
    const invites = dto.invites || {};
    const sent = Array.isArray(invites.sent) ? invites.sent : [];
    const received = Array.isArray(invites.received) ? invites.received : [];
    const failed = invites.degraded === true;
    const pending = sent.some((row: any) => row.pending === true);
    const companions = (invites.companions || []).length;
    const until = Number(invites.inviteDeadline) || 0;
    const inviteOpen = invites.inviteOpen === true;
    const quiet = quietHours;
    const stage = (dto.dogs || []).some((dog: any) => dog.busy || Number(dog.state) === 2)
        ? 'traveling'
        : (dto.settlePending ? 'settle' : 'home');
    const phase = companions ? 'together'
        : pending ? 'checking'
            : !inviteOpen ? 'closed'
                : sent.length ? 'waiting' : 'open';

    const canStart = !(dto.trip?.starterPending === true) && stage === 'home';

    const incoming = quiet ? [] : received.map((row: any) => {
        const durationSec = Number(row.durationSec) || 0;
        const count = Math.max(1, Math.min(9, Math.floor((Number(row.durationMin) || (durationSec / 60) || 0) / 240) || 1));
        const ends = now + Math.min(3600, durationSec || 3600);
        const reason = !canStart ? '正在游历或核对行程与行囊' : '';
        return {
            ref: `join:${String(row.uid)}`,
            name: cleanName(row.nickname),
            avatar: String(row.avatar || ''),
            count,
            ends,
            available: !reason,
            reason,
        };
    }).filter((row: any) => row.ends > now + 15);

    const friends = quiet ? [] : sent.map((row: any) => {
        const uid = String(row.uid || '');
        const stateName = row.pending
            ? '已邀请'
            : ({ 1: '空闲', 3: '游历中', 4: '休息中', 6: '已结伴' } as Record<number, string>)[Number(row.state)] || '不可邀请';
        return {
            key: contactKey(owner, uid),
            ref: uid,
            name: cleanName(row.nickname),
            avatar: String(row.avatar || ''),
            level: Number(row.level) || 0,
            stateName,
            available: Number(row.state) === 1 && row.pending !== true && inviteOpen && until > now + 15,
        };
    }).sort((a: any, b: any) => Number(b.available) - Number(a.available) || b.level - a.level);

    return {
        now,
        quiet,
        failed,
        pending,
        phase,
        until,
        incoming,
        friends,
    };
}

/* ───────────────────────────── cards ───────────────────────────── */

function buildBook(dto: any, holders: any[] | null, selected: unknown, settings: any, quiet: boolean) {
    const selectedId = Number(selected) || 0;
    const quota = dto.cardQuota;
    const funds = Number(dto.cardChip?.count) || 0;
    const remaining = quota
        ? { gifts: Number(quota.giveLeft) || 0, requests: Number(quota.askLeft) || 0 }
        : null;
    const cards = (dto.collection?.cards || []) as any[];

    const inventory = cards.map((card: any) => {
        const owned = card.owned === true;
        const cost = Number(card.cost) || 0;
        const unlock = !owned && !quiet && funds >= cost && cost > 0
            ? `unlock:${Number(card.id)}:${cost}:${funds}`
            : '';
        return {
            id: Number(card.id) || 0,
            name: String(card.name || String(card.id)),
            image: String(card.image || ''),
            stars: Number(card.star) || 1,
            cost,
            exchange: card.canExchange !== false,
            cities: card.city ? [String(card.city)] : [],
            fresh: card.fresh === true,
            count: Number(card.count) || 0,
            owned,
            unlock,
        };
    });

    const selectedCard = cards.find((card: any) => Number(card.id) === selectedId);

    const mail = quiet ? [] : (dto.cardInbox || []).map((row: any) => {
        const card = cards.find((item: any) => Number(item.id) === Number(row.cardId));
        const kind = Number(row.kind) === 1 ? 1 : 2;
        const agree = kind === 2 && card?.canExchange !== false && Number(card?.count || 0) > 1 && Number(quota?.giveLeft || 0) > 0;
        return {
            ref: String(row.message || ''),
            id: Number(row.cardId) || 0,
            name: cleanName(row.nickname),
            kind,
            claim: kind === 1,
            decline: kind === 2,
            agree,
        };
    }).filter((row: any) => row.ref && row.id);

    const peers = (quiet || !Array.isArray(holders)) ? [] : holders.map((row: any) => ({
        ref: String(row.uid),
        name: cleanName(row.name),
        count: Number(row.count) > 0 ? Number(row.count) : 0,
        ask: !!selectedCard && !selectedCard.owned && Number(row.count) > 1 && Number(quota?.askLeft || 0) > 0,
        give: !!selectedCard && Number(selectedCard.count) > 1 && Number(row.count || 0) === 0 && Number(quota?.giveLeft || 0) > 0,
    })).sort((a: any, b: any) => Number(b.ask || b.give) - Number(a.ask || a.give));

    const fresh = (dto.cardFresh || []).map((id: any) => Number(id)).filter((id: number) => Number.isFinite(id));
    const mark = fresh.length ? `seen:${fresh.join(',')}` : '';

    return {
        inventory,
        mail,
        peers,
        mark,
        fresh,
        quiet,
        remaining,
        selected: selectedId,
        inboxKnown: true,
        countsKnown: Array.isArray(holders),
        spent: Number(settings.fragmentsSpent) || 0,
        total: Number(dto.collection?.total) || cards.length,
        funds,
    };
}

/* ───────────────────────────── service ───────────────────────────── */

function createPetTravelService(travel: any, deps: any = {}) {
    const nowSec = () => (typeof deps.now === 'function' ? Number(deps.now()) : getServerTimeSec()) | 0;
    const quietOf = () => (typeof deps.quiet === 'function' ? deps.quiet() === true : false);
    /**
     * 本人 GID：同游联系人键 `contactKey(owner, uid)` 要用它做盐。
     *
     * 主进程没有游戏连接（`utils/network` 的 userState 在主进程恒为空），所以由装配层
     * 注入 —— 主进程面板走 `pet-travel-panel.ts`，GID 由 worker 侧
     * `getPetTravelContext` 带回。未注入时按「未知」处理（空串），不自己去 require network。
     */
    const ownerOf = () => (typeof deps.owner === 'function' ? String(deps.owner() || '') : '');

    async function getPetTravel(accountId: unknown) {
        const state = store.getPetTravelPolicyState(accountId);
        const settings = buildSettings(state);
        try {
            const [dto, passDto] = await Promise.all([
                travel.getTravelActivity(accountId),
                Promise.resolve().then(() => travel.getTravelPass(accountId)).catch(() => null),
            ]);
            const owner = ownerOf();
            const now = Math.max(1, Math.floor(Number(dto?.serverTime) || nowSec()));
            return { ...settings, travel: buildTravel(dto, state, owner, now, passDto) };
        }
        catch (error) {
            const code = errCode(error);
            if (code === '1000026') {
                return {
                    ...settings,
                    unavailable: true,
                    notice: hasAutomation(state.policy)
                        ? '该账号暂未开放游历，将每 30 分钟自动检查，开放后按已保存设置执行。'
                        : '该账号暂未开放游历。可以预先设置托管，开放前不会消耗道具或金币。',
                };
            }
            return {
                ...settings,
                notice: code ? `暂时无法读取行程（${code}），稍后自动重查。` : '暂时无法读取行程，稍后自动重查。',
            };
        }
    }

    async function getPetDiaries(accountId: unknown, cursor?: unknown) {
        const text = String(cursor ?? '0');
        if (text !== '0' && !/^\d+$/.test(text)) throw invalid('日记页码无效');
        try {
            const rows = await travel.getTravelDiaries(accountId);
            const entries = (Array.isArray(rows) ? rows : []).slice(0, 50).map((row: any) => {
                const body = String(row?.text || '');
                const title = body.split(/\r?\n/)[0].trim().slice(0, 30) || String(row?.city || '') || '旅途手记';
                return {
                    title,
                    body,
                    place: String(row?.city || ''),
                    dog: String(row?.dogName || ''),
                    companion: String(row?.companionName || ''),
                    companionPlace: String(row?.city || ''),
                    events: [] as string[],
                    weather: String(row?.weather || ''),
                    date: String(row?.dateText || ''),
                    created: Number(row?.createdAt) || 0,
                    rewards: (row?.rewards || []).map((item: any) => ({
                        name: String(item?.name || itemName(item?.id)),
                        count: String(item?.count ?? '0'),
                    })),
                };
            });
            return { entries, next: null };
        }
        catch (error) {
            const code = errCode(error);
            if (code === '1049016') return { entries: [], notice: '领取免费初始行囊后即可查看游历日记' };
            if (code === '1000026') return { entries: [], notice: '当前账号尚未开放游历日记' };
            return { entries: [], notice: '暂时无法读取日记，稍后重试。' };
        }
    }

    async function getTravelFriends(accountId: unknown) {
        const state = store.getPetTravelPolicyState(accountId);
        const owner = ownerOf();
        const dto = await travel.getTravelActivity(accountId);
        const now = Math.max(1, Math.floor(Number(dto?.serverTime) || nowSec()));
        const quiet = quietOf();
        const social = buildSocial(dto, state, owner, now, quiet);
        // 面板的名单以 contactKey（sha256）保存；这里把「键 → uid」记进存档，
        // 保存托管策略时才能把名单投影成本地自动化开关的白名单 uid。
        if (!quiet && social.friends.length) {
            const uids = { ...(state.uids || {}) };
            let changed = false;
            for (const friend of social.friends) {
                if (!friend.key || !/^[1-9]\d{4,19}$/.test(friend.ref)) continue;
                if (uids[friend.key] !== friend.ref) {
                    uids[friend.key] = friend.ref;
                    changed = true;
                }
            }
            if (changed) store.setPetTravelPolicyState(accountId, { ...state, uids });
        }
        return social;
    }

    async function getTravelCards(accountId: unknown, query?: unknown) {
        const card = Number(query) || 0;
        if (card > 0 && !CARD_IDS.has(String(card))) throw invalid('请选择本期图册中的明信片');
        const state = store.getPetTravelPolicyState(accountId);
        const settings = buildSettings(state);
        const dto = await travel.getTravelMemory(accountId);
        const holders = card > 0
            ? await Promise.resolve().then(() => travel.getTravelCardHolders(String(card))).catch(() => null)
            : [];
        const quiet = quietOf();
        return buildBook(dto, holders as any, card, settings, quiet);
    }

    function setPetTravelPolicy(accountId: unknown, request: any) {
        const state = store.getPetTravelPolicyState(accountId);
        if (String(state.revision) !== String(request?.revision)) {
            throw Object.assign(new Error('账号或设置已变化，请刷新后再保存'), { code: 'PET_TRAVEL_STALE' });
        }
        const input = request?.policy;
        if (!validPolicy(input, CATALOG)) throw invalid('请检查自动游历的出发、行囊和补给上限');
        const prev = { ...DEFAULT_PET_TRAVEL_POLICY, ...state.policy };
        const newBudget = Number(input.dailyGold) > Number(prev.dailyGold);
        const enableSmart = Boolean(input.smart) && Number(input.dailyGold) > 0 && (!prev.smart || newBudget);
        const enableJoin = !input.smart && canFundJoin(input) && (prev.smart || !canFundJoin(prev) || newBudget);
        if ((enableSmart || enableJoin) && request?.acceptGold !== true) {
            throw invalid('开启托管前请确认每日金币补给上限');
        }
        authorize(prev, input, request);
        const policy = normalizePolicyInput(input, prev);
        const uids = { ...(state.uids || {}), ...mergePolicyUids(policy, state.uids, state.uids) };
        const now = nowSec();
        const base = withDay(state, now);
        const next = {
            ...base,
            policy,
            uids,
            revision: Number(state.revision) + 1,
            day: dayKey(now),
            spent: base.spent,
            fragmentsSpent: base.fragmentsSpent,
        };
        const saved = store.setPetTravelPolicyState(accountId, next);
        const switches = projectPetTravelPolicyToSwitches(policy, uids);
        if (switches && Object.keys(switches).length) {
            store.applyConfigSnapshot({ automation: switches }, { accountId });
        }
        return buildSettings(saved);
    }

    async function runPetTravelAction(accountId: unknown, request: any) {
        const rawState = store.getPetTravelPolicyState(accountId);
        const owner = ownerOf();
        const prevPolicy = { ...DEFAULT_PET_TRAVEL_POLICY, ...rawState.policy };
        let dto: any;
        let passDto: any = null;
        try {
            [dto, passDto] = await Promise.all([
                travel.getTravelActivity(accountId),
                Promise.resolve().then(() => travel.getTravelPass(accountId)).catch(() => null),
            ]);
        }
        catch (error) {
            const code = errCode(error);
            if (code === '1000026') {
                return {
                    ...buildSettings(rawState),
                    unavailable: true,
                    notice: hasAutomation(prevPolicy)
                        ? '该账号暂未开放游历，将每 30 分钟自动检查，开放后按已保存设置执行。'
                        : '该账号暂未开放游历。可以预先设置托管，开放前不会消耗道具或金币。',
                    failed: true,
                    attempted: true,
                    message: '当前账号尚未开放游历，本次未提交',
                };
            }
            throw Object.assign(new Error('无法核对当前行程，本次未提交'), { code: 'PET_TRAVEL_UNAVAILABLE' });
        }

        const now = Math.max(1, Math.floor(Number(dto?.serverTime) || nowSec()));
        const baseState = withDay(rawState, now);
        const currentTravel = buildTravel(dto, baseState, owner, now, passDto);
        const action = String(request?.action || '');

        const fail = (message: string, extra: Record<string, any> = {}) => ({
            ...buildSettings(baseState),
            travel: currentTravel,
            failed: true,
            attempted: true,
            message,
            ...extra,
        });

        if (request?.stamp !== currentTravel.stamp) throw staleError();
        if (currentTravel.starter && CARD_ACTIONS.has(action)) {
            throw invalid('请先领取初始行囊');
        }
        if (['album', 'pass'].includes(action)) {
            const extraKeys = Object.keys(request || {}).filter(key => key !== 'stamp' && key !== 'action');
            if (extraKeys.length) throw invalid('请使用当前页面的免费领奖入口');
        }

        const settle = async (message: string, extraState: Record<string, any> = {}) => {
            const nextState = {
                ...baseState,
                seq: Number(baseState.seq) + 1,
                recent: { message, source: 'manual', at: nowSec() },
                ...extraState,
            };
            const saved = store.setPetTravelPolicyState(accountId, nextState);
            let nextTravel = currentTravel;
            try {
                const [nextDto, nextPass] = await Promise.all([
                    travel.getTravelActivity(accountId),
                    Promise.resolve().then(() => travel.getTravelPass(accountId)).catch(() => null),
                ]);
                const nextNow = Math.max(1, Math.floor(Number(nextDto?.serverTime) || nowSec()));
                nextTravel = buildTravel(nextDto, { ...saved, ...withDay(saved, nextNow) }, owner, nextNow, nextPass);
            }
            catch {
                nextTravel = buildTravel(dto, saved, owner, now, passDto);
            }
            return { ...buildSettings(saved), travel: nextTravel, message, attempted: true };
        };

        try {
            if (action === 'invite') {
                const ref = String(request?.ref || '');
                if (!/^[1-9]\d{4,19}$/.test(ref)) return fail('邀请窗口、好友状态或同行人已变化，本次没有发送', { changed: true });
                const social = buildSocial(dto, baseState, owner, now, quietOf());
                const friend = social.friends.find((row: any) => row.ref === ref);
                if (!friend || !friend.available) {
                    return fail('邀请窗口、好友状态或同行人已变化，本次没有发送', { changed: true });
                }
                const out = await travel.sendTravelInvite(accountId, ref);
                return settle(String(out?.note || '同游邀请已发出，等待好友回应'));
            }

            if (action === 'start') {
                const foodId = Number(request?.foodId) || 0;
                const count = Number(request?.count) || 0;
                const dogId = Number(request?.dogId) || 0;
                const toyId = Number(request?.toyId) || 0;
                let partner = String(request?.partner ?? '').trim();
                if (partner === '0') partner = '';
                if (currentTravel.stage !== 'home') return fail('请先等待宠物归家并完成结算');
                const dog = currentTravel.dogs.find((row: any) => row.id === dogId);
                if (!dog || dog.state !== 'idle') return fail('这只宠物正在守卫、游历或休息，请选择空闲宠物');
                const food = currentTravel.foods.find((row: any) => row.id === foodId);
                if (!food || !food.unlocked || count < 1 || count > 9 || count > food.count) {
                    return fail('请选择行囊中已有的食物，每次可带 1 至 9 份');
                }
                if (toyId && !(currentTravel.toys.find((row: any) => row.id === toyId)?.count > 0)) {
                    return fail('玩具数量不足，请重新选择');
                }
                let inviteCode = '';
                let companionUid = '';
                if (partner) {
                    const matched = partner.match(/^join:([1-9]\d{4,19})$/);
                    if (!matched) return fail('邀请已变化，本次没有派出宠物');
                    const invites = dto.invites || {};
                    const row = (invites.received || []).find((item: any) => String(item.uid) === matched[1]);
                    if (!row || !row.inviteCode) return fail('邀请已变化，本次没有派出宠物');
                    const durationSec = Number(row.durationSec) || 0;
                    const ends = now + Math.min(3600, durationSec || 3600);
                    if (ends <= now + 15) return fail('邀请已变化，本次没有派出宠物');
                    const inviteCount = Math.max(1, Math.min(9, Math.floor((Number(row.durationMin) || (durationSec / 60) || 0) / 240) || 1));
                    if (inviteCount !== count) return fail('邀请已变化，本次没有派出宠物');
                    companionUid = String(row.uid);
                    inviteCode = String(row.inviteCode);
                }
                await travel.placeTravelItem(accountId, {
                    foodId: String(food.id),
                    foodCount: count,
                    toyId: toyId ? String(toyId) : '',
                    toyCount: toyId ? 1 : 0,
                    dogId: String(dog.id),
                    companionUid,
                    inviteCode,
                });
                return settle(companionUid ? '已接受邀请并出发，等待宠物归来' : '已出发，等待宠物归来');
            }

            if (action === 'buy') {
                const foodId = Number(request?.foodId) || 0;
                const count = Number(request?.count) || 0;
                const cost = Number(request?.cost) || 0;
                const food = currentTravel.foods.find((row: any) => row.id === foodId);
                if (!food || !food.unlocked || !food.order || !isInt(count, 1, 9)
                    || count > Number(food.order.remaining) || cost !== Number(food.order.price) * count) {
                    return fail('食物数量、价格或解锁条件已变化，请重新核对');
                }
                const gold = Number(dto?.wallet?.gold) || 0;
                if (gold < cost) return fail('金币不足或无法读取余额');
                await travel.buyTravelFood(accountId, String(food.order.goods), count);
                return settle(`已购买 ${food.name} × ${count}`, { spent: Number(baseState.spent) + cost });
            }

            if (action === 'initial') {
                const out = await travel.claimTravelInitialItem(accountId);
                return settle(out?.alreadyClaimed ? '初始行囊已领取' : '已领取初始行囊');
            }

            if (action === 'letter') {
                const readyKeys = currentTravel.letters.filter((row: any) => row.ready).map((row: any) => row.key);
                if (!readyKeys.length) return fail('当前没有可领取的来信');
                await travel.claimTravelLetter(accountId);
                const seenLetters = [...baseState.seenLetters, ...readyKeys].slice(-200);
                return settle('已领取来信奖励', { seenLetters });
            }

            if (action === 'settle') {
                if (!currentTravel.canSettle) return fail('当前没有可领取的归家结算');
                const out = await travel.claimTravelSettle(accountId);
                return settle(out?.alreadyClaimed ? '当前行程已无可领结算' : '已领取归家奖励');
            }

            if (action === 'album') {
                const progress = await travel.getBookProgress();
                const target = (progress?.claimable || []).slice().sort((a: number, b: number) => a - b)[0];
                if (target == null) return fail('当前没有可领取的图册奖励');
                await travel.claimBookProgressReward(accountId, target);
                return settle('已领取图册奖励');
            }

            if (action === 'pass') {
                await travel.claimTravelPass(accountId);
                return settle('已领取纪行奖励');
            }

            if (action === 'claimCard' || action === 'agreeCard' || action === 'declineCard') {
                const ref = String(request?.ref || '');
                const row = (dto.cardInbox || []).find((item: any) => String(item.message) === ref);
                const kind = Number(row?.kind) === 1 ? 1 : 2;
                if (!row) return fail(UNLOCK_REJECTED);
                if (action === 'claimCard' && kind !== 1) return fail(UNLOCK_REJECTED);
                if (action !== 'claimCard' && kind !== 2) return fail(UNLOCK_REJECTED);
                if (action === 'claimCard') {
                    await travel.claimTravelCardGift(accountId, ref);
                    return settle('已收下好友赠送的明信片');
                }
                if (action === 'agreeCard') {
                    await travel.agreeTravelCardRequest(accountId, ref);
                    return settle('已同意并送出明信片');
                }
                await travel.declineTravelCardRequest(accountId, ref);
                return settle('已谢绝好友的求卡');
            }

            if (action === 'askCard' || action === 'giftCard') {
                const card = Number(request?.card) || 0;
                const uid = String(request?.ref || '');
                if (!CARD_IDS.has(String(card)) || !/^[1-9]\d{4,19}$/.test(uid)) return fail(UNLOCK_REJECTED);
                const selected = (dto.collection?.cards || []).find((item: any) => Number(item.id) === card);
                if (action === 'askCard') {
                    if (!selected || selected.owned || selected.canExchange === false || Number(dto.cardQuota?.askLeft || 0) <= 0) {
                        return fail(UNLOCK_REJECTED);
                    }
                    await travel.requestTravelCard(accountId, uid, String(card));
                    return settle('已发出求卡请求');
                }
                if (!selected || Number(selected.count) <= 1 || Number(dto.cardQuota?.giveLeft || 0) <= 0) {
                    return fail(UNLOCK_REJECTED);
                }
                await travel.giftTravelCard(accountId, uid, String(card));
                return settle('已赠送明信片');
            }

            if (action === 'unlockCard') {
                const card = Number(request?.card) || 0;
                const ref = String(request?.ref || '');
                const selected = (dto.collection?.cards || []).find((item: any) => Number(item.id) === card);
                const funds = Number(dto.cardChip?.count) || 0;
                const expected = selected && !selected.owned && Number(request?.cost) === Number(selected.cost) && Number(selected.cost) > 0
                    ? `unlock:${Number(selected.id)}:${Number(selected.cost)}:${funds}`
                    : '';
                if (!expected || ref !== expected) return fail(UNLOCK_REJECTED);
                try {
                    await travel.unlockTravelCard(accountId, String(card));
                }
                catch (error) {
                    const text = String((error as any)?.message || error || '');
                    if (/1000019|碎片|不足/.test(text)) return fail('卡牌碎片不足，无法解锁明信片');
                    return fail('暂时无法解锁明信片，请稍后重试');
                }
                return settle('已解锁明信片', { fragmentsSpent: Number(baseState.fragmentsSpent) + (Number(selected.cost) || 0) });
            }

            if (action === 'markCards') {
                const ref = String(request?.ref || '');
                const ids = ref.startsWith('seen:') ? ref.slice(5).split(',').filter(Boolean) : [];
                if (!ids.length || ids.some(id => !CARD_IDS.has(id))) return fail(UNLOCK_REJECTED);
                await travel.markTravelCardsRead(accountId, ids.map(id => Number(id)));
                return settle('已标为已读');
            }

            return fail('当前无法执行该操作，请刷新行程');
        }
        catch (error) {
            const text = String((error as any)?.message || '').replace(/code=\d+\s*/g, '').trim();
            return fail(text || '当前无法执行该操作，请刷新行程');
        }
    }

    return {
        getPetTravel,
        getPetDiaries,
        getTravelFriends,
        getTravelCards,
        setPetTravelPolicy,
        runPetTravelAction,
    };
}

module.exports = { createPetTravelService };
