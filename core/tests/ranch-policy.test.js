const test = require('node:test');
const assert = require('node:assert/strict');

const policy = require('../dist/services/ranch/policy');

/**
 * 牧场托管策略（移植自 evolution ranch-policy）：
 * - 默认值、槽位与校验规则逐字对齐；
 * - 策略 → 扁平开关的投影决定本地执行器实际会做什么；
 * - 元数据从本地游戏配置派生（动物 / 设施 / 商品）。
 */

test('策略默认关闭，槽位数量与 evolution 一致（18 个）', () => {
    assert.equal(policy.DEFAULT_POLICY.enabled, false);
    assert.equal(policy.DEFAULT_POLICY.harvest, true);
    assert.equal(policy.SLOTS.length, 18);
});

test('元数据从本地游戏配置派生：幼崽栏舍类型与升级上限', () => {
    assert.ok(Object.keys(policy.cubTypes).length > 0, 'cubTypes 不能为空');
    assert.ok(['1', '2'].includes(String(Object.values(policy.cubTypes)[0])), '栏舍类型只能是 1 或 2');
    // 窝 / 棚 / 喂食机配置最大等级都是 10（上游 2026-12-18 补齐 9、10 级），
    // 动物培育所只有 1 级 —— 本地没有喂食机设施类型，取各类型最大值。
    assert.equal(policy.maxUpgradeLevel, 10);
    assert.ok(Object.keys(policy.targetTypes.cubs).length > 0);
});

test('投影：关闭总闸时所有受管开关一律关闭', () => {
    const switches = policy.projectPolicyToSwitches({ ...policy.DEFAULT_POLICY, enabled: false, harvest: true, clean: true });
    for (const key of ['ranch_harvest', 'ranch_buy', 'ranch_clean', 'ranch_task', 'ranch_sell', 'ranch_upgrade', 'ranch_grass', 'ranch_friend_steal']) {
        assert.equal(switches[key], false, `${key} 应关闭`);
    }
});

test('投影：开启后按槽位落到对应本地开关，且不发明不存在的键', () => {
    const switches = policy.projectPolicyToSwitches({
        ...policy.DEFAULT_POLICY,
        enabled: true,
        harvest: true,
        produce: true,
        clean: true,
        tasks: true,
        placeEnabled: true,
        cubId: '100001',
        ranchId: '6001001',
        cubDailyLimit: 10,
        friendSteal: true,
        friendClean: true,
        eggSale: true,
    });
    assert.equal(switches.ranch_harvest, true);
    assert.equal(switches.ranch_clean, true);
    assert.equal(switches.ranch_task, true);
    assert.equal(switches.ranch_buy, true, '放养规则要打开 ranch_buy');
    assert.equal(switches.ranch_sell, true, '出售规则要打开 ranch_sell');
    assert.equal(switches.ranch_friend_steal, true);
    assert.equal(switches.ranch_friend_clean, true);
    // 不存在的键不能被发明出来
    assert.equal(switches.ranch_shield, undefined);
    assert.equal(switches.ranch_produce, undefined, '本地没有 ranch_produce 开关');
});

test('投影：集市按货币拆开关，只有设了每日上限的货币才打开', () => {
    const switches = policy.projectPolicyToSwitches({
        ...policy.DEFAULT_POLICY,
        enabled: true,
        marketEnabled: true,
        marketItemIds: ['80011'],
        marketDungLimit: 0,
        marketTicketLimit: 100,
        marketPineLimit: 0,
    });
    assert.equal(switches.ranch_market_organic, true, '任一货币有上限即视为集市开启');
    assert.equal(switches.ranch_market_organic_poop, false);
    assert.equal(switches.ranch_market_organic_pinecone, false);
});

test('normalizePolicy：读档放宽额度校验，保存时严格校验', () => {
    // 存档里 quota 未配好，fromStorage 不阻断
    const stored = policy.normalizePolicy({ ...policy.DEFAULT_POLICY, enabled: true, placeEnabled: true }, { fromStorage: true });
    assert.equal(stored.placeEnabled, true);
    // 保存时同样的策略必须报错
    assert.throws(() => policy.normalizePolicy({ ...policy.DEFAULT_POLICY, enabled: true, placeEnabled: true }), /放养目标/);
});

test('normalizePolicy：越界与非法值逐条拒绝', () => {
    assert.throws(() => policy.normalizePolicy({ ...policy.DEFAULT_POLICY, purchaseCount: 0 }), /购买数量/);
    assert.throws(() => policy.normalizePolicy({ ...policy.DEFAULT_POLICY, marketDiscount: 0 }), /集市折扣/);
    assert.throws(() => policy.normalizePolicy({ ...policy.DEFAULT_POLICY, friendMosquito: true, mosquitoTarget: '1', mosquitoDailyLimit: 9 }), /蚊子/);
    assert.equal(policy.normalizePolicy({ ...policy.DEFAULT_POLICY, purchaseCount: 3 }).purchaseCount, 3);
});

test('remainingBudget：放养额度按所有 place 记录汇总', () => {
    const state = { ...policy.DEFAULT_POLICY, stockCoop: true, cubDailyLimit: 10 };
    const usage = { 'place:1001': '3', 'place:1002': '2' };
    assert.equal(policy.remainingBudget(state, usage, 'place', '1001'), 5n);
    assert.equal(policy.remainingBudget(state, {}, 'buy', '101'), 0n);
});

test('remainingBudget：升级 / 蚊子 / 集市兑换各有自己的日额度', () => {
    const state = { ...policy.DEFAULT_POLICY, upgradeDailyLimit: 3, mosquitoDailyLimit: 1, marketTicketLimit: 500 };
    assert.equal(policy.remainingBudget(state, {}, 'upgrade', '1007'), 1n, '有余额时放行一次升级');
    assert.equal(policy.remainingBudget(state, { 'upgrade:1007': '3' }, 'upgrade', '1007'), 0n, '用满即拒');
    assert.equal(policy.remainingBudget(state, { mosquito: '1' }, 'placeMosquito', ''), 0n);
    assert.equal(policy.remainingBudget(state, { 'exchange:1007': '200' }, 'exchange', '1007'), 300n);
    assert.equal(policy.remainingBudget(state, {}, 'exchange', '7002'), 0n, '未设便便上限即 0');
    assert.equal(policy.remainingBudget(state, {}, 'harvest', ''), 0n, '未记账动作一律 0');
});

test('usageKey：喂养槽位带 smartFeed: 前缀，其余按 action:costId', () => {
    assert.equal(policy.usageKey('buy', '1007'), 'buy:1007');
    assert.equal(policy.usageKey('addGrass', '7001', true), 'smartFeed:addGrass:7001');
    assert.equal(policy.usageKey('place', '100001'), 'place:100001');
});

test('applySwitchesToPolicy：设置页扁平开关回写槽位策略且保留额度参数', () => {
    const cur = { enabled: false, harvest: false, clean: false, growGrass: false, grassEnabled: false, grassDailyLimit: 50 };
    const next = policy.applySwitchesToPolicy({ ranch_harvest: true, ranch_clean: true, ranch_grass: true, ranch_grass_buy: true }, cur);
    assert.equal(next.enabled, true, '任一受管开关打开即启用');
    assert.equal(next.harvest, true);
    assert.equal(next.clean, true);
    assert.equal(next.grassEnabled, true, '牧草开关打开会补齐牧草来源');
    assert.equal(next.grassDailyLimit, 50, '额度参数不能被覆盖');
    // 非牧场键不写回
    assert.equal(policy.applySwitchesToPolicy({ farm: true, friend: true }, cur), null);
    // 全部关闭 -> 总闸关闭
    const off = policy.applySwitchesToPolicy({ ranch_harvest: false, ranch_clean: false, ranch_grass: false }, next);
    assert.equal(off.enabled, false);
    assert.equal(off.harvest, false);
    assert.equal(off.clean, false);
});
