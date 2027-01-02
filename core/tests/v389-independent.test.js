const test = require('node:test');
const assert = require('node:assert/strict');

const store = require('../dist/models/store');
const { loadProto, types } = require('../dist/utils/proto');

test('雇佣班次与无增益/替换配置项可归一化并进入白名单', async () => {
    await loadProto();
    const cfg = require('../dist/config/restaurant-automation');
    const { ALLOWED_AUTOMATION_KEYS } = require('../dist/models/store/shared-state');

    assert.equal(cfg.normalizeRestaurantSetting('restaurant_hire_shift_hours', '12'), '12');
    assert.equal(cfg.normalizeRestaurantSetting('restaurant_hire_shift_hours', ''), 'auto');
    assert.throws(() => cfg.normalizeRestaurantSetting('restaurant_hire_shift_hours', '8'), /班次时长/);
    assert.equal(cfg.normalizeRestaurantSetting('restaurant_hire_replace_below_grade', 2), 2);
    assert.throws(() => cfg.normalizeRestaurantSetting('restaurant_hire_replace_below_grade', 1), /替换品阶阈值/);
    assert.equal(cfg.normalizeRestaurantSetting('restaurant_research_order', 'level_asc'), 'level_asc');
    assert.throws(() => cfg.normalizeRestaurantSetting('restaurant_research_order', 'random'), /研发顺序/);
    assert.equal(cfg.normalizeRestaurantSetting('restaurant_hire_allow_no_buff', true), true);

    for (const key of ['restaurant_hire_shift_hours', 'restaurant_hire_allow_no_buff',
        'restaurant_hire_replace_below_grade', 'restaurant_research_order']) {
        assert.ok(ALLOWED_AUTOMATION_KEYS.has(key), '白名单缺 ' + key);
    }
});

test('雇佣班次选档：auto 按品阶匹配时长，指定时长优先精确档，付不起退回最便宜可负担档', () => {
    const { pickHireTierForShift } = require('../dist/services/restaurant/automation');
    const candidate = {
        hire_costs: [
            { tier_id: 1, wage: 100, hire_sec: 21600 },
            { tier_id: 2, wage: 200, hire_sec: 43200 },
            { tier_id: 3, wage: 400, hire_sec: 86400 },
        ],
    };

    // auto：品阶 4 → 24h 档
    assert.equal(pickHireTierForShift(candidate, 1000, 'auto', 4).tier_id, 3);
    // auto：品阶 2 → 12h 档
    assert.equal(pickHireTierForShift(candidate, 1000, 'auto', 2).tier_id, 2);
    // auto：品阶 1 → 6h 档
    assert.equal(pickHireTierForShift(candidate, 1000, 'auto', 1).tier_id, 1);
    // 指定 24h
    assert.equal(pickHireTierForShift(candidate, 1000, '24', 1).tier_id, 3);
    // 指定 24h 但余额不足 → 退回最便宜可负担档
    assert.equal(pickHireTierForShift(candidate, 150, '24', 5).tier_id, 1);
    // 全部不可负担 → null
    assert.equal(pickHireTierForShift(candidate, 50, 'auto', 3), null);
});

test('研发顺序策略：高等级优先（默认）与低等级优先均按解锁等级排序', () => {
    const { orderRecipesForResearch } = require('../dist/services/restaurant/automation');
    const cfg = require('../dist/config/restaurantConfig');
    const dishes = [
        { dish_id: 101, cond: '餐厅等级:9' },
        { dish_id: 102, cond: '餐厅等级:3' },
        { dish_id: 103, cond: '餐厅等级:5' },
    ];
    const byId = new Map(dishes.map(d => [Number(d.dish_id), d]));
    const getRestaurantDish = cfg.getRestaurantDish;
    cfg.getRestaurantDish = id => byId.get(Number(id));
    try {
        const desc = orderRecipesForResearch(dishes.map(d => ({ dish_id: d.dish_id })), 'level_desc');
        assert.deepEqual(desc.map(r => Number(r.dish_id)), [101, 103, 102]);
        const asc = orderRecipesForResearch(dishes.map(d => ({ dish_id: d.dish_id })), 'level_asc');
        assert.deepEqual(asc.map(r => Number(r.dish_id)), [102, 103, 101]);
    } finally {
        cfg.getRestaurantDish = getRestaurantDish;
    }
});

test('全局受保护 GID：普通用户账号拦截偷取目标，管理员账号豁免', async t => {
    await loadProto();
    const tmpStore = require('../dist/models/store');
    const protectedTargets = require('../dist/services/protected-targets');

    const prevEnv = process.env.FARM_ACCOUNT_ID;
    const prevAccounts = tmpStore.getAccounts;
    try {
        tmpStore.setProtectedGids('50001, 50002,；50001');
        assert.deepEqual(tmpStore.getProtectedGids(), [50001, 50002]);

        tmpStore.getAccounts = () => ({
            accounts: [
                { id: 'acc-admin', ownerId: 'admin' },
                { id: 'acc-user', ownerId: 'user-a' },
            ],
        });

        process.env.FARM_ACCOUNT_ID = 'acc-admin';
        assert.equal(protectedTargets.isProtectedTarget(50001), false, '管理员名下账号豁免');

        process.env.FARM_ACCOUNT_ID = 'acc-user';
        assert.equal(protectedTargets.isProtectedTarget(50001), true);
        assert.equal(protectedTargets.isProtectedTarget(50002), true);
        assert.equal(protectedTargets.isProtectedTarget(60001), false, '未列入名单的目标不拦截');

        const error = protectedTargets.protectedTargetError('偷取');
        assert.equal(error.code, 'PROTECTED_TARGET');
        assert.match(error.message, /受保护/);
    } finally {
        process.env.FARM_ACCOUNT_ID = prevEnv;
        tmpStore.getAccounts = prevAccounts;
        tmpStore.setProtectedGids([]);
    }
});

test('收支流水按间隔合并推送，间隔内新流水进入缓冲不丢失', async t => {
    await loadProto();
    const fs = require('node:fs');
    const os = require('node:os');
    const path = require('node:path');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-ledger-interval-'));
    t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
    const stateFile = path.join(tmpDir, 'ledger-push-state.json');
    const { createLedgerPushService } = require('../dist/services/ledger-push');
    const { accountSessionKey } = require('../dist/session/ipc');

    const account = { id: '9', name: '用户号', ownerId: 'user-b', createdAt: 1000 };
    let entries = [];
    const setEntries = rows => { entries = rows; };

    let clock = Date.parse('2026-12-30T02:00:00.000Z');
    const sent = [];
    const service = createLedgerPushService({
        stateFile,
        now: () => clock,
        store: {
            getAccounts: () => ({ accounts: [account] }),
            getOfflineReminder: () => ({ notificationTypes: { ledger: true }, ledgerPushIntervalMin: 30 }),
        },
        inbox: {
            inbox: () => ({ preferences: { notificationTypes: { ledger: true } } }),
        },
        readLedger: key => ({ day: '2026-12-30', entries: [...entries], truncated: false, incomplete: false }),
        sendConfiguredPush: async payload => { sent.push(payload); },
    });
    void accountSessionKey;

    // 首次建立水位线不补推
    setEntries([
        { time: '2026-12-30T01:00:00.000Z', action: '历史', income: [{ id: 1001, count: '100' }], expense: [] },
    ]);
    assert.equal(await service.flushOnce(), 0);
    assert.equal(sent.length, 0);

    // 第 1 批新流水：ownerPushAt 为 0，立即推送一次
    clock = Date.parse('2026-12-30T02:10:00.000Z');
    setEntries([
        { time: '2026-12-30T02:10:00.000Z', action: '农场 · 出售果实', income: [{ id: 1001, count: '1000' }], expense: [] },
        { time: '2026-12-30T01:00:00.000Z', action: '历史', income: [{ id: 1001, count: '100' }], expense: [] },
    ]);
    assert.equal(await service.flushOnce(), 1);
    assert.equal(sent.length, 1);
    assert.match(sent[0].candidates[0].content, /\+1,000/);

    // 间隔内第 2 批：只入缓冲，不推送
    clock = Date.parse('2026-12-30T02:20:00.000Z');
    setEntries([
        { time: '2026-12-30T02:20:00.000Z', action: '牧场 · 出售', income: [{ id: 1001, count: '500' }], expense: [] },
        { time: '2026-12-30T02:10:00.000Z', action: '农场 · 出售果实', income: [{ id: 1001, count: '1000' }], expense: [] },
        { time: '2026-12-30T01:00:00.000Z', action: '历史', income: [{ id: 1001, count: '100' }], expense: [] },
    ]);
    assert.equal(await service.flushOnce(), 0);
    assert.equal(sent.length, 1);

    // 超过 30 分钟间隔：第 2+3 批合并推送
    clock = Date.parse('2026-12-30T02:45:00.000Z');
    setEntries([
        { time: '2026-12-30T02:45:00.000Z', action: '餐厅 · 结账', income: [{ id: 1034, count: '300' }], expense: [] },
        { time: '2026-12-30T02:20:00.000Z', action: '牧场 · 出售', income: [{ id: 1001, count: '500' }], expense: [] },
        { time: '2026-12-30T02:10:00.000Z', action: '农场 · 出售果实', income: [{ id: 1001, count: '1000' }], expense: [] },
        { time: '2026-12-30T01:00:00.000Z', action: '历史', income: [{ id: 1001, count: '100' }], expense: [] },
    ]);
    assert.equal(await service.flushOnce(), 1);
    assert.equal(sent.length, 2);
    const merged = sent[1].candidates[0].content;
    assert.match(merged, /金币：\+500/);
    assert.match(merged, /美食金币：\+300/);
    assert.match(merged, /最近明细（共 2 笔）/, '合并推送应包含缓冲的两笔');
});

test('菜品目录返回 cuisineName 供偷师卡片展示等级与菜系', async () => {
    await loadProto();
    const service = require('../dist/services/restaurant/service');
    const dish = service.decorateDish({ dish_id: 1901002 }, undefined, 10);
    assert.equal(typeof dish.cuisineName, 'string');
    assert.ok(dish.requiredLevel > 0);
});
