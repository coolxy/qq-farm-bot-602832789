/**
 * 外部输入面清单闸门。
 *
 * 为什么单独一组：前几轮的复查都是「读代码找坏味道」，捞回来的永远是同一批；
 * 这一轮换成把「进程外能写进来的每一个字段」列成清单，再让清单本身受测试约束。
 *
 * 清单要解决的三个问题：
 *   1. 新加的路由字段如果不登记，测试直接红 —— 逼着作者当场分类（数值 / 枚举 / 文本 / 布尔）；
 *   2. 危险的强制转换写法（`Number(x) || 0`、`toNum(req...)`）在控制器与 worker 层被禁止；
 *   3. 已修的具体漏洞（地块编号、狗粮 itemId、背包道具、化肥数量）逐个钉死，防止回潮。
 *
 * 这套闸门能证明什么、不能证明什么：
 *   能 —— 清单与源码一致；没有任何一条路径把未经整数性检查的请求值当作数值使用；
 *        极端值（1e400 → Infinity、'1e400' 文本、NaN、负数、小数、布尔、数组）会被拒绝。
 *   不能 —— 每个转发点都在本地校验。本仓库的约定是「路由转发、服务层校验」，
 *          大量数值在下游由 positiveDecimal / positiveInteger / safePositiveNumber 拦，
 *          清单里把这类标成 service 并钉住校验器仍在，但不能证明是逐字段覆盖的。
 *          真正的逐字段证明只能靠服务层自己的测试。
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const guards = require('../dist/utils/input-guards');

const ROOT = path.resolve(__dirname, '..');
const ADMIN_DIR = path.join(ROOT, 'src/controllers/admin');
const ADMIN_REL = 'src/controllers/admin';
/** 用字符串构造：字面量 1e400 会让 ESLint 报 no-loss-of-precision。 */
const OVERFLOW = Number('1e400');

function readSource(rel) {
    return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

/** 注释里出现的示例代码不该被当成违规写法。 */
function isCommentLine(line) {
    const trimmed = line.trim();
    return trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*');
}

function listAdminFiles() {
    const out = [];
    const walk = (dir, prefix) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
            const full = path.join(dir, entry.name);
            const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
            if (entry.isDirectory()) walk(full, rel);
            else if (entry.name.endsWith('.ts')) out.push(rel);
        }
    };
    walk(ADMIN_DIR, '');
    return out;
}

/** 路由层算作「已校验」的标记：统一的 read* 守卫，以及历史遗留但仍严格的若干校验器。 */
const ROUTE_VALIDATOR_MARKERS = [
    'readId(', 'readIdOr(', 'readIdList(', 'readInt(', 'readIntOr(',
    'readCount(', 'readCountOr(', 'readNonNegativeInt(', 'readNonNegativeIntOr(',
    'parseLogLimit(', 'positiveInteger(', 'boundedInteger(', 'positiveDecimal(', 'safePositiveNumber(',
    'normalizeLandIds(', 'scanFriendGids(',
    'Number.isInteger(', 'Number.isSafeInteger(', 'Number.isFinite(',
    '/^[1-9]\\d*$/.test(',
];

const ACCESS_PATTERN = /req\.(body|query|params)(?:\?\.|\.)([A-Za-z_$][\w$]*)/g;

/**
 * 输入面清单。每行 = 一个「文件 + 字段 + 来源」的接入点。
 *   kind: int / int-list 需要数值边界；enum 已被白名单收敛；bool 是开关；
 *         text 是文本过滤条件或标识符；object 是结构化快照（只做比对）；
 *         ignored 是路由收了但服务层根本没用到的参数。
 *   guard: route = 路由层当场校验；service = 下游命名校验器（第三个元素给出文件与校验器片段）。
 */
const INPUT_SURFACE = [
    // 活动兼容层（E 面板契约）：操作名 / 数量 / 原料 / 结构化快照 / 道具 ID。
    ['activity-compat-routes.ts', 'action', 'body', 'text', 'route'],
    ['activity-compat-routes.ts', 'count', 'body', 'int', 'route'],
    ['activity-compat-routes.ts', 'ingredients', 'body', 'object', 'route'],
    ['activity-compat-routes.ts', 'input', 'body', 'object', 'route'],
    ['activity-compat-routes.ts', 'itemId', 'body', 'int', 'route'],
    // 账号与日志查询：全是文本过滤条件、账号引用或布尔开关。
    ['account-routes.ts', 'accountId', 'query', 'text', 'route'],
    ['account-routes.ts', 'event', 'query', 'text', 'route'],
    ['account-routes.ts', 'id', 'params', 'text', 'route'],
    ['account-routes.ts', 'isWarn', 'query', 'bool', 'route'],
    ['account-routes.ts', 'keyword', 'query', 'text', 'route'],
    ['account-routes.ts', 'limit', 'query', 'int', 'route'],
    ['account-routes.ts', 'module', 'query', 'text', 'route'],
    ['account-routes.ts', 'tag', 'query', 'text', 'route'],
    ['account-routes.ts', 'timeFrom', 'query', 'text', 'route'],
    ['account-routes.ts', 'timeTo', 'query', 'text', 'route'],
    // 流水查询：天数走 readCountOr 收敛到 1..30，场景是白名单枚举，游标 / 货币 / 动作是文本过滤条件（服务层再校验）。
    ['account-routes.ts', 'before', 'query', 'text', 'route'],
    ['account-routes.ts', 'currency', 'query', 'text', 'route'],
    ['account-routes.ts', 'days', 'query', 'int', 'route'],
    ['account-routes.ts', 'op', 'query', 'text', 'route'],
    ['account-routes.ts', 'scene', 'query', 'enum', 'route'],

    // 商城 / 活动：数量与商品 ID 由 services/commerce.ts 的 positiveInteger 拦，
    // 分页由 boundedInteger 收敛，其余是活动操作名与价格快照。
    ['commerce-routes.ts', 'action', 'body', 'enum', 'service', ['src/services/milk-tea-legacy.ts', 'if (!ACTIONS[action]']],
    ['commerce-routes.ts', 'action', 'params', 'text', 'route'],
    ['commerce-routes.ts', 'activityId', 'params', 'text', 'route'],
    ['commerce-routes.ts', 'count', 'body', 'int', 'service', ['src/services/commerce.ts', 'positiveInteger(countInput']],
    ['commerce-routes.ts', 'expectedOffer', 'body', 'object', 'route'],
    ['commerce-routes.ts', 'expectedPrice', 'body', 'object', 'route'],
    ['commerce-routes.ts', 'goodsId', 'body', 'int', 'service', ['src/services/commerce.ts', 'positiveInteger(goodsIdInput']],
    ['commerce-routes.ts', 'hostGid', 'query', 'text', 'route'],
    // 稀有商店：货架位由 positiveInteger + INVALID_RARE_SHOP_SLOT 拦，
    // 数量同 count（另加 999 上限），expected 只是价格快照（下单前比对防改价）。
    ['commerce-routes.ts', 'index', 'body', 'int', 'service', ['src/services/commerce.ts', 'positiveInteger(indexInput']],
    ['commerce-routes.ts', 'expected', 'body', 'object', 'route'],
    ['commerce-routes.ts', 'fruitIds', 'body', 'int-list', 'service', ['src/services/illustrated.ts', 'filter((id: number) => id > 0)']],
    ['commerce-routes.ts', 'key', 'params', 'text', 'route'],
    ['commerce-routes.ts', 'kind', 'body', 'text', 'route'],
    ['commerce-routes.ts', 'npcId', 'body', 'int', 'service', ['src/services/commerce.ts', 'positiveInteger(npcIdInput']],
    // 奶茶活动的 page 是页签名（'shop' / 'sales'），不是页码。
    ['commerce-routes.ts', 'page', 'query', 'text', 'route'],
    ['commerce-routes.ts', 'params', 'body', 'object', 'route'],
    // 牧场商店只认 5/6，越界由 ranch/state 的 catalog 拒绝。
    ['commerce-routes.ts', 'shopId', 'query', 'int', 'service', ['src/services/ranch/state.ts', '不支持的牧场商店']],
    ['commerce-routes.ts', 'shopId', 'body', 'int', 'route'],
    ['commerce-routes.ts', 'slotType', 'body', 'enum', 'service', ['src/services/commerce.ts', "INVALID_MALL_SLOT"]],
    ['commerce-routes.ts', 'skinId', 'body', 'int', 'route'],
    ['commerce-routes.ts', 'price', 'body', 'int', 'route'],
    ['commerce-routes.ts', 'slotType', 'query', 'int', 'service', ['src/services/commerce.ts', 'boundedInteger(slotTypeInput']],
    ['commerce-routes.ts', 'subSlotType', 'query', 'int', 'service', ['src/services/commerce.ts', 'boundedInteger(subSlotTypeInput']],
    ['commerce-routes.ts', 'type', 'body', 'text', 'route'],
    ['commerce-routes.ts', 'view', 'query', 'text', 'route'],

    // 农场：本轮修复的重点。地块 / 物品 / 数量全部走 read*。
    ['farm-routes.ts', 'action', 'params', 'text', 'route'],
    ['farm-routes.ts', 'buyNormal', 'body', 'bool', 'route'],
    ['farm-routes.ts', 'buyOrganic', 'body', 'bool', 'route'],
    ['farm-routes.ts', 'count', 'body', 'int', 'route'],
    ['farm-routes.ts', 'cursor', 'body', 'int', 'service', ['src/services/farm/ripen-all.ts', 'cursor !== current.cursor']],
    ['farm-routes.ts', 'dogId', 'body', 'int', 'route'],
    ['farm-routes.ts', 'fertilizerType', 'body', 'enum', 'service', ['src/services/farm/planting.ts', '化肥类型必须是 normal 或 organic']],
    ['farm-routes.ts', 'goodsId', 'body', 'int', 'route'],
    ['farm-routes.ts', 'id', 'params', 'text', 'route'],
    // itemId 在多个路由里分别用 readId / readNonNegativeIntOr 收敛；按 service 记录（多处接入点）。
    ['farm-routes.ts', 'itemId', 'body', 'int', 'service', ['src/services/friend-interaction-items.ts', 'safePositiveNumber(itemIdInput']],
    ['farm-routes.ts', 'landId', 'body', 'int', 'route'],
    ['farm-routes.ts', 'landIds', 'body', 'int-list', 'route'],
    ['farm-routes.ts', 'normalCount', 'body', 'int', 'route'],
    ['farm-routes.ts', 'normalThresholdHours', 'body', 'int', 'route'],
    ['farm-routes.ts', 'organicCount', 'body', 'int', 'route'],
    ['farm-routes.ts', 'organicThresholdHours', 'body', 'int', 'route'],
    ['farm-routes.ts', 'seedId', 'params', 'int', 'route'],
    ['farm-routes.ts', 'sort', 'query', 'text', 'route'],
    ['farm-routes.ts', 'token', 'body', 'text', 'route'],
    ['farm-routes.ts', 'type', 'body', 'enum', 'route'],
    ['farm-routes.ts', 'type', 'query', 'text', 'route'],
    ['farm-routes.ts', 'uid', 'body', 'int', 'route'],
    // 农场级互动道具：itemId 在 friend-interaction-items 的 safePositiveNumber 收敛；
    // cleanExisting / autoRetryAfterClean 是布尔开关（先清理再放置 / 撞上限后自动清理重试）。
    ['farm-routes.ts', 'autoRetryAfterClean', 'body', 'bool', 'route'],
    ['farm-routes.ts', 'cleanExisting', 'body', 'bool', 'route'],

    // 密友：gid 是目标玩家的十进制 ID（服务层按字符串/数值透传给协议，不做本地整数换算）；
    // relationType / eventType / page 在 close-friend.ts 里用 Number(x)||默认 收敛；remark 是文本；gids 是批量 gid 列表。
    ['close-friend-routes.ts', 'gid', 'body', 'text', 'service', ['src/services/close-friend.ts', '/^[1-9]\\d*$/.test(text']],
    ['close-friend-routes.ts', 'gids', 'body', 'text', 'route'],
    ['close-friend-routes.ts', 'relationType', 'body', 'int', 'service', ['src/services/close-friend.ts', 'Number(relationTypeInput']],
    // eventType 是旧字段名，现在只作为 level 的兜底别名透传（不参与校验，校验落在 level 上）。
    ['close-friend-routes.ts', 'eventType', 'body', 'text', 'route'],
    // 领奖等级：服务端按 (已领等级, 目标等级) 校验，两个值都在 service 里 Math.max 收敛。
    ['close-friend-routes.ts', 'level', 'body', 'int', 'service', ['src/services/close-friend.ts', 'Number(targetLevelInput']],
    ['close-friend-routes.ts', 'targetLevel', 'body', 'int', 'service', ['src/services/close-friend.ts', 'Number(targetLevelInput']],
    ['close-friend-routes.ts', 'claimedLevel', 'body', 'int', 'service', ['src/services/close-friend.ts', 'Number(claimedLevelInput']],
    ['close-friend-routes.ts', 'page', 'body', 'int', 'service', ['src/services/close-friend.ts', 'Number(pageInput']],
    ['close-friend-routes.ts', 'remark', 'body', 'text', 'route'],
    ['close-friend-routes.ts', 'refresh', 'query', 'bool', 'route'],

    // 好友：gid 在 friend-interaction-items 里由 positiveDecimal 收敛，道具与地块有专用校验器。
    ['friend-routes.ts', 'forceSync', 'query', 'bool', 'route'],
    ['friend-routes.ts', 'gid', 'body', 'int', 'route'],
    ['friend-routes.ts', 'gid', 'params', 'int', 'service', ['src/services/friend-interaction-items.ts', 'positiveDecimal(friendGidInput']],
    ['friend-routes.ts', 'itemId', 'body', 'int', 'service', ['src/services/friend-interaction-items.ts', 'safePositiveNumber(itemIdInput']],
    // 号池删除用 uid 作为字符串键（可能是 openid 派生 id），不做数值转换。
    ['friend-routes.ts', 'uid', 'params', 'text', 'route'],
    ['friend-routes.ts', 'landIds', 'body', 'int-list', 'service', ['src/services/friend-interaction-items.ts', 'normalizeLandIds(landIdsInput']],

    // 登录任务：taskId 是内存表的键，不是数值。
    ['qq-login-routes.ts', 'taskId', 'params', 'text', 'route'],

    // 在线更新：旧的作业视角路由（system-update-routes.ts）已经退役，
    // 输入面只剩程序更新阶段接口的只读查询，没有需要收敛的数值入参。

    ['wx-login-routes.ts', 'app_id', 'body', 'text', 'route'],
    // 扫码渠道 id（gameassist / ldplayer / appstore）。不是数值：路由层先按
    // registry 的渠道表做白名单校验，未登记或已停用一律 400，不会进入下游。
    ['wx-login-routes.ts', 'channel', 'body', 'text', 'route'],
    ['wx-login-routes.ts', 'taskId', 'params', 'text', 'route'],

    // 活动中心：统一走 positiveDecimal / scanFriendGids / 动作白名单。
    ['activity-center/charity-routes.ts', 'target', 'body', 'int', 'service', ['src/services/activity-center/charity.ts', 'positiveDecimal(input, \'INVALID_CHARITY_PROGRESS_TARGET\'']],
    ['activity-center/pet-diary-routes.ts', 'action', 'body', 'enum', 'service', ['src/services/activity-center/pet-diary.ts', 'Object.hasOwn(OPERATIONS, actionInput)']],
    ['activity-center/pet-diary-routes.ts', 'gid', 'query', 'int', 'service', ['src/services/activity-center/pet-diary.ts', 'positiveDecimal(']],
    ['activity-center/pet-diary-routes.ts', 'kind', 'query', 'text', 'route'],
    ['activity-center/pet-diary-routes.ts', 'params', 'body', 'object', 'route'],
    // 以薯换福：路由只转发，数值全部由 services/activity-center/yishuhuanfu.ts 的
    // positiveDecimal 收敛（friendGid / count / index），limit 由 FRIEND_SCAN_MAX_LIMIT 夹取。
    ['activity-center/yishuhuanfu-routes.ts', 'friendGid', 'query', 'int', 'service', ['src/services/activity-center/yishuhuanfu.ts', 'INVALID_YSHF_SHOP_GID']],
    ['activity-center/yishuhuanfu-routes.ts', 'friendGid', 'body', 'int', 'service', ['src/services/activity-center/yishuhuanfu.ts', 'INVALID_YSHF_FRIEND_GID']],
    // /sell 与 /exchange 都用 body.count：两个入口共用同一份正数校验。
    ['activity-center/yishuhuanfu-routes.ts', 'count', 'body', 'int', 'service', ['src/services/activity-center/yishuhuanfu.ts', 'INVALID_YSHF_SELL_COUNT']],
    ['activity-center/yishuhuanfu-routes.ts', 'index', 'body', 'int', 'service', ['src/services/activity-center/yishuhuanfu.ts', 'INVALID_YSHF_CATALOG_INDEX']],
    ['activity-center/yishuhuanfu-routes.ts', 'limit', 'query', 'int', 'service', ['src/services/activity-center/yishuhuanfu.ts', 'FRIEND_SCAN_MAX_LIMIT']],
    // force 只认 true / '1'，其余一律当 false，服务层用 FRIEND_SCAN_TTL_MS 决定要不要走缓存。
    ['activity-center/yishuhuanfu-routes.ts', 'force', 'query', 'text', 'service', ['src/services/activity-center/yishuhuanfu.ts', 'FRIEND_SCAN_TTL_MS']],
    ['activity-center/yishuhuanfu-routes.ts', 'gid', 'body', 'int', 'service', ['src/services/activity-center/yishuhuanfu.ts', 'INVALID_YSHF_SHOP_GID']],
    ['activity-center/yishuhuanfu-routes.ts', 'text', 'body', 'text', 'service', ['src/services/activity-center/yishuhuanfu.ts', 'INVALID_YSHF_SHARE_KEY']],
    ['activity-center/qingmei-routes.ts', 'count', 'body', 'int', 'service', ['src/services/activity-center/qingmei.ts', 'positiveDecimal(input, \'INVALID_QINGMEI_COUNT\'']],
    ['activity-center/qingmei-routes.ts', 'ingredients', 'body', 'int-list', 'service', ['src/services/activity-center/qingmei.ts', 'positiveDecimal(entry?.uid']],
    ['activity-center/qixi-routes.ts', 'friendGid', 'body', 'int', 'service', ['src/services/activity-center/qixi.ts', 'positiveDecimal(friendGidInput']],
    ['activity-center/qixi-routes.ts', 'messageTextId', 'body', 'int', 'service', ['src/services/activity-center/qixi.ts', 'positiveDecimal(']],
    ['activity-center/stellar-routes.ts', 'count', 'body', 'int', 'service', ['src/services/activity-center/stellar.ts', 'positiveDecimal(countInput']],
    ['activity-center/stellar-routes.ts', 'goodsId', 'body', 'int', 'service', ['src/services/activity-center/stellar.ts', 'positiveDecimal(goodsIdInput']],
    ['activity-center/stellar-routes.ts', 'termId', 'params', 'text', 'route'],
    // 川蜀纪行 · 宠物旅行：路由只转发，全部字段在 services/activity-center/travel.ts 收敛。
    // 食物/玩具/宠物犬 id 走白名单（foodById / toyById / dogById 的 has() 判定），
    // 数量走 Math.max(1, ...) 夹取，uid 与 inviteCode 走 5~20 位数字串正则。
    ['activity-center/travel-routes.ts', 'foodId', 'body', 'text', 'service', ['src/services/activity-center/travel.ts', 'foodById.has(foodId)']],
    ['activity-center/travel-routes.ts', 'toyId', 'body', 'text', 'service', ['src/services/activity-center/travel.ts', 'toyById.has(toyId)']],
    ['activity-center/travel-routes.ts', 'dogId', 'body', 'text', 'service', ['src/services/activity-center/travel.ts', 'dogById.has(dogId)']],
    ['activity-center/travel-routes.ts', 'foodCount', 'body', 'int', 'service', ['src/services/activity-center/travel.ts', 'num(input?.foodCount)']],
    ['activity-center/travel-routes.ts', 'toyCount', 'body', 'int', 'service', ['src/services/activity-center/travel.ts', 'num(input?.toyCount)']],
    // 图鉴进度档位：服务层按 catalog.collection_rewards 的 target 白名单校验
    ['activity-center/travel-routes.ts', 'target', 'body', 'int', 'service', ['src/services/activity-center/travel.ts', 'validTargets.has(target)']],
    ['activity-center/travel-routes.ts', 'companionUid', 'body', 'text', 'service', ['src/services/activity-center/travel.ts', '同游好友 uid 无效']],
    ['activity-center/travel-routes.ts', 'inviteCode', 'body', 'text', 'service', ['src/services/activity-center/travel.ts', '同游出发缺少邀请码']],
    ['activity-center/travel-routes.ts', 'uid', 'body', 'text', 'service', ['src/services/activity-center/travel.ts', '好友 uid 无效']],
    // 明信片卡册（CardBookService）：card_id 先查 cardById 白名单，再按 Number 发协议；
    // 好友持卡查询只读，用的是 has() 判定，解锁用的是 get() 拿整条卡定义。
    ['activity-center/travel-routes.ts', 'cardId', 'body', 'text', 'service', ['src/services/activity-center/travel.ts', 'cardById.get(cardId)']],
    ['activity-center/travel-routes.ts', 'cardId', 'query', 'text', 'service', ['src/services/activity-center/travel.ts', 'cardById.has(cardId)']],
    // 明信片社交：message 是收件箱消息 id（uuid），cardMessageId 用 8~192 位 [\w-] 正则收敛；
    // ids 是「标已读」的 card_id 列表，service 里逐项过 cardById.has() 白名单。
    ['activity-center/travel-routes.ts', 'message', 'body', 'text', 'service', ['src/services/activity-center/travel.ts', 'cardMessageId(messageInput)']],
    ['activity-center/travel-routes.ts', 'ids', 'body', 'text-list', 'service', ['src/services/activity-center/travel.ts', 'cardById.has(id)']],
    // 食物购买：goodsId 必须是某条食物配置里真实存在的 shop.goods_id（找不到直接拒），
    // count 走 Math.floor + 1~one_buy_count 区间校验，所以按 int 登记。
    ['activity-center/travel-routes.ts', 'goodsId', 'body', 'text', 'service', ['src/services/activity-center/travel.ts', '商品不存在或已下架']],
    ['activity-center/travel-routes.ts', 'count', 'body', 'int', 'service', ['src/services/activity-center/travel.ts', '购买数量需在']],
    // 宠物游历面板（evolution 契约）：cursor 是纯数字页码，card 必须落在本期图册白名单内；
    // policy / action 的整个请求体原样交给 pet-travel.ts 逐项校验（不是逐字段读取，不产生接入点）。
    ['activity-center/pet-travel-routes.ts', 'cursor', 'query', 'int', 'service', ['src/services/activity-center/pet-travel.ts', '日记页码无效']],
    ['activity-center/pet-travel-routes.ts', 'card', 'query', 'int', 'service', ['src/services/activity-center/pet-travel.ts', '请选择本期图册中的明信片']],
    ['activity-center/weather-routes.ts', 'count', 'body', 'ignored', 'route'],
    ['activity-center/weather-routes.ts', 'friendGid', 'body', 'int', 'service', ['src/services/weather-activity.ts', 'positiveDecimal(friendGidInput']],
    ['activity-center/weather-routes.ts', 'friendGids', 'body', 'int-list', 'service', ['src/services/weather-activity.ts', 'scanFriendGids(friendGidsInput']],
    ['activity-center/weather-routes.ts', 'friend_gids', 'body', 'int-list', 'service', ['src/services/weather-activity.ts', 'scanFriendGids(friendGidsInput']],
    ['activity-center/weather-routes.ts', 'gids', 'body', 'int-list', 'service', ['src/services/weather-activity.ts', 'scanFriendGids(friendGidsInput']],
    ['activity-center/weather-routes.ts', 'landId', 'body', 'int', 'service', ['src/services/weather-activity.ts', "positiveDecimal(landIdInput, 'INVALID_WEATHER_LAND_ID'"]],
    ['activity-center/weather-routes.ts', 'nodeId', 'body', 'int', 'service', ['src/services/weather-activity.ts', 'positiveDecimal(nodeIdInput']],
    ['activity-center/weather-routes.ts', 'nodeId', 'params', 'int', 'route'],
    ['activity-center/weather-routes.ts', 'node_id', 'body', 'int', 'service', ['src/services/weather-activity.ts', 'positiveDecimal(nodeIdInput']],
    ['activity-center/weather-routes.ts', 'targetGid', 'body', 'int', 'service', ['src/services/weather-activity.ts', 'positiveDecimal(friendGidInput']],
    ['activity-center/weather-routes.ts', 'target_gid', 'body', 'int', 'service', ['src/services/weather-activity.ts', 'positiveDecimal(friendGidInput']],
    // 牧场：evolution 的完整确认单/回执链。ID 在路由先过 UUID/好友数字正则，
    // action/input 由迁入的 ranch-service 校验，manualOpen/lookup 只做严格 '1' 比较。
    ['commerce-routes.ts', 'gid', 'query', 'text', 'route'],
    ['commerce-routes.ts', 'lookup', 'query', 'bool', 'route'],
    ['commerce-routes.ts', 'manualOpen', 'query', 'bool', 'route'],
    ['commerce-routes.ts', 'operationId', 'query', 'text', 'route'],
    ['commerce-routes.ts', 'operationId', 'body', 'text', 'route'],
    ['commerce-routes.ts', 'quoteId', 'body', 'text', 'route'],
    ['commerce-routes.ts', 'action', 'body', 'enum', 'service', ['src/evolution-ranch/ranch-service.js', 'codec.ROUTES[routeName]']],
    ['commerce-routes.ts', 'input', 'body', 'object', 'service', ['src/evolution-ranch/ranch-service.js', 'JSON.stringify(input).length > 6000']],

    // 口令码兑换：code 是口令文本（service 的 normalizeCode 去首尾/全角空格并限长 64），
    // accountIds 只是账号引用列表（路由层串行调度，不做数值运算，空列表当场拒绝）。
    ['giftcode-routes.ts', 'accountIds', 'body', 'text', 'route'],
    ['giftcode-routes.ts', 'code', 'body', 'text', 'route'],

    // 官方资源热同步：sourceMode 是枚举（auto/qq/wx/settings，服务层白名单校验），
    // settingsJson 是手动粘贴的 settings.json 原文（parseSettingsPayload 解析并校验），
    // forceAllImages 只与 true 比较后当布尔用，三个字段都不参与数值运算。
    ['game-resource-sync-routes.ts', 'sourceMode', 'body', 'text', 'service', ['src/services/game-resource-sync.ts', "String(options.sourceMode || 'auto')"]],
    ['game-resource-sync-routes.ts', 'settingsJson', 'body', 'text', 'service', ['src/services/game-resource-sync.ts', 'parseSettingsPayload(options.settingsJson)']],
    ['game-resource-sync-routes.ts', 'forceAllImages', 'body', 'bool', 'route'],
];

function collectAccessSites() {
    const sites = new Map();
    for (const file of listAdminFiles()) {
        const source = readSource(`${ADMIN_REL}/${file}`);
        const lines = source.split('\n');
        ACCESS_PATTERN.lastIndex = 0;
        for (let i = 0; i < lines.length; i += 1) {
            ACCESS_PATTERN.lastIndex = 0;
            let match = ACCESS_PATTERN.exec(lines[i]);
            while (match) {
                const key = `${file}|${match[2]}|${match[1]}`;
                const window = lines.slice(Math.max(0, i - 3), i + 4).join('\n');
                const entry = sites.get(key) || { file, field: match[2], source: match[1], lines: [], unguardedLines: [] };
                entry.lines.push(i + 1);
                const hasValidator = ROUTE_VALIDATOR_MARKERS.some(marker => window.includes(marker));
                if (!hasValidator) entry.unguardedLines.push(i + 1);
                sites.set(key, entry);
                match = ACCESS_PATTERN.exec(lines[i]);
            }
        }
    }
    return sites;
}

test('输入面清单与源码完全一致（新增字段必须先登记分类）', () => {
    const declared = new Set(INPUT_SURFACE.map(([file, field, source]) => `${file}|${field}|${source}`));
    const sites = collectAccessSites();

    const missing = [...sites.keys()].filter(key => !declared.has(key)).sort();
    assert.deepEqual(missing, [], `以下请求字段没有登记到 INPUT_SURFACE，先判断它是数值还是文本：\n${missing.join('\n')}`);

    const stale = [...declared].filter(key => !sites.has(key)).sort();
    assert.deepEqual(stale, [], `INPUT_SURFACE 里有已经不存在的字段，删掉它们：\n${stale.join('\n')}`);
});

test('标记为 route 的数值字段必须在接入点当场校验', () => {
    const sites = collectAccessSites();
    const failures = [];
    for (const [file, field, source, kind, guard] of INPUT_SURFACE) {
        if (guard !== 'route') continue;
        if (kind !== 'int' && kind !== 'int-list' && kind !== 'enum') continue;
        const entry = sites.get(`${file}|${field}|${source}`);
        assert.ok(entry, `${file} ${field} 的接入点消失了，同步删掉清单条目`);
        if (entry.unguardedLines.length) failures.push(`${file}:${entry.unguardedLines.join(',')} ${source}.${field}`);
    }
    assert.deepEqual(failures, [], `以下数值接入点没有走任何校验器：\n${failures.join('\n')}`);
});

test('标记为 service 的字段，下游校验器仍然存在', () => {
    const failures = [];
    for (const entry of INPUT_SURFACE) {
        const [file, field, source, , guard, target] = entry;
        if (guard !== 'service') continue;
        assert.ok(Array.isArray(target), `${file} ${field} 标了 service 但没给校验器位置`);
        const sourceText = readSource(target[0]);
        if (!sourceText.includes(target[1])) failures.push(`${file}:${source}.${field} -> ${target[0]} 缺少 "${target[1]}"`);
    }
    assert.deepEqual(failures, [], `下游校验器被改动或删除：\n${failures.join('\n')}`);
});

test('守卫函数拒绝一切非有限整数（含 1e400 解析出的 Infinity）', () => {
    const hostile = [
        ['1e400', '字符串指数'],
        [OVERFLOW, '数值溢出'],
        [Number.POSITIVE_INFINITY, '正无穷'],
        [Number.NEGATIVE_INFINITY, '负无穷'],
        [Number.NaN, 'NaN'],
        [-5, '负数'],
        [1.5, '小数'],
        [true, '布尔'],
        [false, '布尔假'],
        [[1], '数组'],
        [{}, '对象'],
        [null, 'null'],
        [undefined, 'undefined'],
        ['abc', '非数字文本'],
        ['  ', '空白'],
        ['12abc', '尾随字符'],
        ['9007199254740993', '超过安全整数'],
    ];
    for (const [value, label] of hostile) {
        assert.throws(() => guards.readId(value, 'sample'), guards.InputError, `readId 不该接受${label}`);
        assert.throws(() => guards.readCount(value, 'sample'), guards.InputError, `readCount 不该接受${label}`);
        assert.throws(() => guards.readInt(value, { field: 'sample', min: 0, max: 100 }), guards.InputError, `readInt 不该接受${label}`);
    }
    // 零只在 readNonNegativeInt 里合法，readId / readCount 都不该放行。
    assert.equal(guards.readNonNegativeInt(0, 'sample'), 0);
    assert.throws(() => guards.readId(0, 'sample'), guards.InputError);
    assert.throws(() => guards.readCount(0, 'sample'), guards.InputError);
    assert.throws(() => guards.readIdList([1, OVERFLOW], 'list'), guards.InputError, '数组里混入 Infinity 必须拒绝');
    assert.throws(() => guards.readIdList('1,2,3', 'list'), guards.InputError, '字符串不是数组');
    assert.throws(() => guards.readIdList(Array.from({ length: 201 }, (_, i) => i + 1), 'list'), guards.InputError, '超长数组必须拒绝');
});

test('守卫函数的静默变体回落到 fallback，而不是把 Infinity 传下去', () => {
    assert.equal(guards.readIdOr(OVERFLOW, 'x', 7), 7);
    assert.equal(guards.readCountOr(OVERFLOW, 3, 'x'), 3);
    assert.equal(guards.readNonNegativeIntOr(Number.POSITIVE_INFINITY, 5, 'x'), 5);
    assert.equal(guards.readIntOr('1e400', 9, { field: 'x', min: 0, max: 10 }), 9);
    assert.equal(guards.readIdOr('12', 'x', 0), 12, '合法数字文本要照常接受');
    assert.equal(guards.readEnumOr('ORGANIC', 'normal', 'type', ['normal', 'organic']), 'organic', '枚举大小写归一');
    assert.equal(guards.readEnumOr('bogus', 'normal', 'type', ['normal', 'organic']), 'normal');
});

test('控制器里不允许再把请求值直接做数值强转', () => {
    const offenders = new Set();
    for (const file of listAdminFiles()) {
        const source = readSource(`${ADMIN_REL}/${file}`);
        const lines = source.split('\n');
        for (let i = 0; i < lines.length; i += 1) {
            const line = lines[i];
            if (isCommentLine(line)) continue;
            if (/Number\(req\.(?:body|query|params)/.test(line) && /\|\|/.test(line)) {
                offenders.add(`${file}:${i + 1} ${line.trim()}`);
            }
            if (/Math\.(?:max|min|trunc|round|floor)\([^)]*Number\(req\./.test(line)) {
                offenders.add(`${file}:${i + 1} ${line.trim()}`);
            }
            if (/toNum\(req\./.test(line)) {
                offenders.add(`${file}:${i + 1} ${line.trim()}`);
            }
        }
    }
    const list = [...offenders].sort();
    assert.deepEqual(list, [], `请求值必须先过 read* 守卫再做运算：\n${list.join('\n')}`);
});

test('worker 分发不再对 IPC 参数做 Number(x) || 0', () => {
    const source = readSource('src/core/worker.ts');
    const offenders = new Set();
    source.split('\n').forEach((line, index) => {
        if (isCommentLine(line)) return;
        if (/Number\(args\[\d*\]?\)\s*\|\|/.test(line)) offenders.add(`src/core/worker.ts:${index + 1} ${line.trim()}`);
        if (/Number\(args\[/.test(line) && !/isFinite|isInteger|isSafeInteger/.test(line)) {
            offenders.add(`src/core/worker.ts:${index + 1} ${line.trim()}`);
        }
    });
    const list = [...offenders].sort();
    assert.deepEqual(list, [], `worker 侧的 IPC 参数也要过 read* 守卫：\n${list.join('\n')}`);
});

test('本轮修掉的四个漏洞各自钉一条断言', () => {
    const farm = readSource(`${ADMIN_REL}/farm-routes.ts`);
    const worker = readSource('src/core/worker.ts');
    const planting = readSource('src/services/farm/planting.ts');
    const warehouse = readSource('src/services/warehouse.ts');

    // 1. 狗粮的 itemId 之前只修了 count / uid，itemId 仍是 Math.max(0, Math.trunc(Number(...))).
    assert.match(farm, /const itemId = readId\(req\.body\?\.itemId, 'itemId'\)/);
    assert.doesNotMatch(farm, /Math\.max\(0, Math\.trunc\(Number\(req\.body\?\.itemId/);

    // 2. 铲除作物在 worker 侧是 removePlant([Number(args[0]) || 0])，Infinity 会直接进 int64。
    assert.match(worker, /removePlant\(\[readId\(args\[0\], 'landId'\)\]\)/);
    assert.doesNotMatch(worker, /removePlant\(\[Number\(args\[0\]\) \|\| 0\]\)/);

    // 3. 施肥走 toNum，`!landId || landId <= 0` 拦不住 Infinity。
    assert.match(planting, /const landId = readIdOr\(landIdInput, 'landId', 0\)/);
    assert.doesNotMatch(planting, /const landId = toNum\(landIdInput\)/);

    // 4. 背包使用 / 出售的 itemId 与数量。
    assert.match(worker, /const itemId = readId\(args\[0\], 'itemId'\)/);
    // 出售条目的字段来自两条路径：内部背包回包（protobuf int64 → Long 对象）与
    // 外部 JSON（number / 纯整数文本）。read* 只认 number / 文本，所以必须先
    // normalizeSellItemInput 归一成 number，再把归一化结果交给 read*。
    // 直接把回包字段喂给 read* 会把合法 Long 判成 0 → 自动出售静默全军覆没。
    assert.match(warehouse, /\(Array\.isArray\(items\) \? items : \[\]\)\.map\(normalizeSellItemInput\)/);
    assert.match(warehouse, /readIdOr\(item\.id, 'id', 0\)/);
    assert.match(warehouse, /readCountOr\(item\.count, 0, 'count'/);
    assert.doesNotMatch(warehouse, /readIdOr\(item && item\.id/);
    assert.doesNotMatch(warehouse, /readCountOr\(item && item\.count/);
});

test('toNum 仍然只用于把 Long 转成 number，不承担校验职责', () => {
    const utils = readSource('src/utils/utils.ts');
    // 保留原有语义：服务端返回的 Long 必须能转；这里锁的是「别把校验塞进 toNum 又指望它」。
    assert.match(utils, /if \(LongModule\.isLong\(val\)\) return \(val as Long\)\.toNumber\(\);/);
    assert.match(utils, /return \(val as number\) \|\| 0;/);
});
