/**
 * 宠物游历面板的**主进程装配层**单测（`services/activity-center/pet-travel-panel.ts`）。
 *
 * 与 `pet-travel-panel.test.js` 的分工：那个测折叠层本身（假 travel，直接喂 DTO）；
 * 这个测「主进程 → worker 往返」这条装配链 —— 也就是 v3.67.2 P0 事故里真正断掉的那一环：
 *
 *   - 每个 `travel.*` 调用都必须变成一次 `transport(method, ...args)`，方法名与 worker
 *     dispatch 的 `case` 逐字对齐；
 *   - 写操作在服务层的签名是 `(accountId, ...)`，worker 侧用 `undefined` 占位首参，
 *     所以 panel 传出去的 `args` **不能带 accountId**、也不能错位（错位 = 参数进错槽，
 *     界面显示成功、实际发错请求）；
 *   - 账号离线 / 超时 / 未运行时，策略存档仍然可读可改（`setPetTravelPolicy` 不碰 worker）；
 *   - worker 抛出的错误码必须原样到达折叠层（`1000026` → 未开放提示，而不是笼统报错）；
 *   - 本人 GID 与好友安静时段由 worker 的 `getPetTravelContext` 注入，折叠层不再自己
 *     require `utils/network` / `friend/visit-strategy`。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-travel-remote-'));
process.env.FARM_DATA_DIR = tmpDir;

const { createPetTravelPanel, PET_TRAVEL_WORKER_METHODS } = require('../dist/services/activity-center/pet-travel-panel');
const { contactKey } = require('../dist/services/activity-center/pet-travel-policy');
const store = require('../dist/models/store');

const ROOT = path.resolve(__dirname, '..');
const WORKER_SRC = fs.readFileSync(path.join(ROOT, 'src/core/worker.ts'), 'utf8');
const TRAVEL_SRC = fs.readFileSync(path.join(ROOT, 'src/services/activity-center/travel.ts'), 'utf8');

const NOW = 1796970000;
const GID = '1234567890';

function makeDto(over = {}) {
    return {
        serverTime: NOW,
        beginTime: 1796954400,
        endTime: 1799510399,
        level: 3,
        exp: 120,
        nextLevelExp: 500,
        settlePending: false,
        trip: { status: 0, starterPending: false, beginTime: 0, endTime: 0, remaining: [] },
        dogs: [{
            id: '90001', name: '田园犬', skillList: [], skillDesc: '',
            state: 0, busy: false, resting: false, fatigued: false, guarding: false,
            unlocked: true, restEndTime: 0,
        }],
        foods: [{
            id: '8010011', name: '宠物香肠', owned: 3, unlocked: true,
            shop: { goodsId: '30001', price: 10000, currencyId: '1001', oneBuyCount: 99 },
        }],
        toys: [{ id: '70110001', name: '茶杯', count: 2 }],
        cities: [{ id: '4010101', name: '成都', visits: 1, cards: [{ id: '1700001', owned: true }, { id: '1700002', owned: false }] }],
        letters: [],
        collection: {
            total: 40,
            owned: 1,
            cards: [
                { id: '1700001', name: '茶馆', star: 2, cost: 20, canExchange: true, city: '成都', owned: true, count: 2, fresh: false },
                { id: '1700002', name: '变脸', star: 1, cost: 10, canExchange: true, city: '成都', owned: false, count: 0, fresh: true },
            ],
            rewards: [],
        },
        cardInbox: [],
        cardFresh: ['1700002'],
        cardQuota: { giveLeft: 2, askLeft: 3 },
        cardChip: { id: '1010', count: 30 },
        wallet: { gold: 50000, diamond: 0, goldBean: 0 },
        invites: {
            sent: [{ uid: '1006806548', nickname: '风筝有风', level: 30, state: 1, pending: false }],
            received: [],
            degraded: false,
            companions: [],
            inviteCode: '',
            inviteOpen: true,
            inviteDeadline: NOW + 600,
        },
        ...over,
    };
}

/**
 * 假 worker：记录每次 transport 调用，按方法名回放。
 * `handlers[method]` 缺省时按默认 DTO 回；返回 Error 实例则 reject。
 */
function makeTransport(handlers = {}, context = { gid: GID, quiet: false, serverTime: NOW }) {
    const calls = [];
    const transport = async (method, ...args) => {
        calls.push({ method, args });
        if (method === 'getPetTravelContext') {
            if (handlers.getPetTravelContext instanceof Error) throw handlers.getPetTravelContext;
            return context;
        }
        const handler = handlers[method];
        if (handler instanceof Error) throw handler;
        if (typeof handler === 'function') return handler(...args);
        switch (method) {
            case 'getTravelActivity': return makeDto();
            case 'getTravelMemory': return makeDto();
            case 'getTravelPass': return { activityId: 'x', title: '纪行', endTime: String(NOW + 86400), unlocked: false, tiers: [], claimable: [] };
            case 'getTravelDiaries': return [];
            case 'getTravelCardHolders': return [{ uid: '1006806548', count: 2, tradeable: true, name: '风筝有风' }];
            case 'getBookProgress': return { owned: 10, claimed: [], claimable: [5] };
            default: return { ok: true };
        }
    };
    return { transport, calls };
}

function basePolicy(over = {}) {
    return {
        autoInvite: false, autoJoin: false, buyJoinFood: false, autoReceive: false,
        autoGive: false, autoAsk: false, autoDecline: false, autoMark: false,
        dailyFragments: 0, smart: false, dailyGold: 60000, autoClaim: false,
        autoRewards: false, autoDepart: false, dogId: 0, foodId: 0, toyId: 0, count: 1,
        ...over,
    };
}

/** 从 worker.ts 里抠出某个 case 的方法体，用来断言参数槽位。 */
function workerCaseBody(name) {
    const start = WORKER_SRC.indexOf(`case '${name}':`);
    assert.ok(start >= 0, `worker.ts 里没有 case '${name}':`);
    const rest = WORKER_SRC.slice(start);
    const nextCase = rest.slice(1).search(/\n\s*(?:case '[^']+':|default:)/);
    return nextCase >= 0 ? rest.slice(0, nextCase + 1) : rest;
}

/** travel.ts 导出对象里某个方法的形参列表（用来判断它要不要 accountId 占位）。 */
function travelExportParams(name) {
    const match = TRAVEL_SRC.match(new RegExp(`\\b${name}:\\s*\\(([^)]*)\\)\\s*=>`));
    assert.ok(match, `travel.ts 的导出里找不到 ${name}`);
    return match[1]
        .split(',')
        .map(part => part.trim())
        .filter(Boolean)
        .map(part => part.split(':')[0].trim());
}

test('读接口：每个 travel.* 都变成一次 worker 往返，且先刷一次上下文', async () => {
    const { transport, calls } = makeTransport();
    const panel = createPetTravelPanel(transport);

    const result = await panel.getPetTravel('acc-read');
    assert.ok(result.travel, '应拿到 travel 段');
    assert.equal(typeof result.revision, 'string');
    assert.equal(calls[0].method, 'getPetTravelContext', '第一次调用必须是刷上下文');

    const methods = calls.map(call => call.method);
    assert.ok(methods.includes('getTravelActivity'));
    assert.ok(methods.includes('getTravelPass'));
    // 只读调用不带任何 accountId 参数
    for (const call of calls) assert.deepEqual(call.args, [], `${call.method} 不该带参数`);
});

test('本人 GID 由 worker 上下文注入：同游联系人键以 gid 做盐', async () => {
    const { transport } = makeTransport({}, { gid: GID, quiet: false, serverTime: NOW });
    const panel = createPetTravelPanel(transport);

    const party = await panel.getTravelFriends('acc-gid');
    assert.equal(party.friends.length, 1);
    assert.equal(party.friends[0].ref, '1006806548');
    assert.equal(
        party.friends[0].key,
        contactKey(GID, '1006806548'),
        'contactKey 必须用 worker 带回的本人 GID 做盐；主进程那份 userState 恒为空',
    );
    assert.notEqual(party.friends[0].key, contactKey('', '1006806548'), '空 owner 会让所有账号的联系人键撞在一起');
});

test('安静时段由 worker 上下文注入：quiet=true 时好友与明信片社交整段收起', async () => {
    const { transport } = makeTransport({}, { gid: GID, quiet: true, serverTime: NOW });
    const panel = createPetTravelPanel(transport);

    const party = await panel.getTravelFriends('acc-quiet');
    assert.equal(party.quiet, true);
    assert.deepEqual(party.friends, []);
    assert.deepEqual(party.incoming, []);

    const book = await panel.getTravelCards('acc-quiet', '1700002');
    assert.equal(book.quiet, true);
    assert.deepEqual(book.mail, []);
    assert.deepEqual(book.peers, []);
});

test('上下文刷新失败时沿用上一次上下文，不让整页 500', async () => {
    let failContext = false;
    const calls = [];
    const transport = async (method, ...args) => {
        calls.push({ method, args });
        if (method === 'getPetTravelContext') {
            if (failContext) throw new Error('账号未运行');
            return { gid: GID, quiet: false, serverTime: NOW };
        }
        if (method === 'getTravelActivity') return makeDto();
        if (method === 'getTravelPass') return null;
        return { ok: true };
    };
    const panel = createPetTravelPanel(transport);

    const first = await panel.getPetTravel('acc-ctx');
    assert.equal(first.travel.companions !== undefined || first.travel.dogs !== undefined, true);

    failContext = true;
    const second = await panel.getPetTravel('acc-ctx');
    assert.ok(second.travel, '上下文刷新失败不该让面板整页失败');
    // 仍然发起了 getPetTravelContext（失败被吞），且 owner 没退化成空串
    assert.equal(calls.filter(call => call.method === 'getPetTravelContext').length, 2);
});

test('账号离线：策略存档仍可读可改，setPetTravelPolicy 不碰 worker', async () => {
    const { transport, calls } = makeTransport({
        getTravelActivity: new Error('账号未运行'),
    });
    const panel = createPetTravelPanel(transport);

    const before = await panel.getPetTravel('acc-offline');
    assert.equal(before.travel, undefined, '读不到游戏数据时不下发 travel');
    assert.match(before.notice, /暂时无法读取行程/, '策略段仍然返回，前端能显示托管设置');
    assert.equal(typeof before.policy.smart, 'boolean');

    const callsBeforeSave = calls.length;
    const saved = panel.setPetTravelPolicy('acc-offline', {
        revision: before.revision,
        policy: basePolicy({ smart: true, dailyGold: 60000 }),
        acceptGold: true,
    });
    assert.equal(String(saved.revision), String(Number(before.revision) + 1), '离线也能保存托管设置');
    assert.equal(calls.length, callsBeforeSave, '保存策略是纯存档读写，不该产生任何 worker 往返');

    const automation = store.getAutomation('acc-offline');
    assert.equal(automation.travel_auto_enabled, true, '策略投影到扁平开关');
});

test('worker 错误码跨 IPC 原样到达折叠层：1000026 走未开放分支', async () => {
    const closed = makeTransport({
        getTravelActivity: Object.assign(new Error('activity closed'), { code: '1000026' }),
    });
    const panel = createPetTravelPanel(closed.transport);
    const result = await panel.getPetTravel('acc-closed');
    assert.equal(result.unavailable, true);
    assert.match(result.notice, /暂未开放游历/);
    assert.equal(result.travel, undefined);

    // 数字码同样要认（worker 侧 code 可能是 number）
    const numeric = makeTransport({
        getTravelActivity: Object.assign(new Error('closed'), { code: 1000026 }),
    });
    const numericResult = await createPetTravelPanel(numeric.transport).getPetTravel('acc-closed-num');
    assert.equal(numericResult.unavailable, true);

    // 其它错误：不能被误判成「未开放」
    const broken = makeTransport({ getTravelActivity: new Error('boom') });
    const brokenResult = await createPetTravelPanel(broken.transport).getPetTravel('acc-broken');
    assert.equal(brokenResult.unavailable, undefined);
    assert.match(brokenResult.notice, /暂时无法读取行程，稍后自动重查/);
});

test('写操作：panel 传出的参数与 worker case 的 args 槽位逐个对齐', async () => {
    const { transport, calls } = makeTransport();
    const panel = createPetTravelPanel(transport);

    const first = await panel.getPetTravel('acc-write');
    let stamp = first.travel.stamp;
    // 图册页会额外发一次持卡查询，一并纳入槽位对齐检查
    await panel.getTravelCards('acc-write', '1700002');
    const run = async (request) => {
        const out = await panel.runPetTravelAction('acc-write', { stamp, ...request });
        assert.ok(!out.failed, out.message || '动作不应失败');
        stamp = out.travel.stamp;
        return out;
    };

    await run({ action: 'invite', ref: '1006806548' });
    await run({ action: 'start', dogId: 90001, foodId: 8010011, count: 2, toyId: 0 });
    await run({ action: 'buy', foodId: 8010011, count: 2, cost: 20000 });
    await run({ action: 'initial' });
    await run({ action: 'album' });
    await run({ action: 'pass' });

    const sent = new Map();
    for (const call of calls) if (!sent.has(call.method)) sent.set(call.method, call.args);

    // 写操作一律不带 accountId：服务层签名首参是 accountId（无参方法除外），
    // worker 用 undefined 占位，panel 多传一个就会把业务参数挤进 accountId 槽
    // （v3.67.2 之外最容易犯的错）。这里按「worker 实际用到几个 args」精确对齐，
    // 少传 = undefined 进业务槽，多传 = 参数错位。
    for (const method of [
        'sendTravelInvite', 'placeTravelItem', 'buyTravelFood', 'claimTravelInitialItem',
        'claimBookProgressReward', 'claimTravelPass', 'getTravelCardHolders',
    ]) {
        assert.ok(sent.has(method), `应发出 ${method}`);
        const body = workerCaseBody(method);
        const used = [...body.matchAll(/args\[(\d+)\]/g)].map(m => Number(m[1]));
        const maxIndex = used.length ? Math.max(...used) : -1;
        assert.equal(
            sent.get(method).length,
            maxIndex + 1,
            `${method}：panel 传了 ${sent.get(method).length} 个参数，worker 用到 args[0..${maxIndex}]，`
            + '数量不一致 = 槽位错位或参数变 undefined',
        );

        // 服务层签名首参是 accountId（`_accountId` / `accountId`）时，worker 必须显式用
        // undefined 占位，否则第一个业务参数会被塞进 accountId 槽；没有 accountId 形参的
        // 方法（如 getTravelCardHolders / claimTravelInitialItem）则一个都不能多塞。
        const params = travelExportParams(method);
        const wantsAccountId = params.length > 0 && /^_?accountId$/.test(params[0]);
        const businessParams = params.length - (wantsAccountId ? 1 : 0);
        assert.equal(
            maxIndex + 1,
            businessParams,
            `${method}：服务层要 ${businessParams} 个业务参数，worker 只取了 ${maxIndex + 1} 个 args`,
        );
        const hasPlaceholder = body.includes(`require('../services/activity-center').${method}(undefined,`);
        if (businessParams === 0) {
            // 无业务参数时省略实参等价于 accountId=undefined，不强制写占位
            assert.equal(hasPlaceholder, false, `${method} 没有业务参数，worker 不该多塞 undefined`);
        }
        else {
            assert.equal(
                hasPlaceholder,
                wantsAccountId,
                wantsAccountId
                    ? `${method}：服务层首参是 accountId，worker 必须显式 undefined 占位`
                    : `${method}：服务层没有 accountId 形参，worker 多塞 undefined 会把 args 整体错位`,
            );
        }
    }

    assert.equal(sent.get('sendTravelInvite')[0], '1006806548');
    assert.equal(typeof sent.get('placeTravelItem')[0], 'object');
    assert.equal(sent.get('placeTravelItem')[0].foodId, '8010011');
    assert.equal(sent.get('placeTravelItem')[0].foodCount, 2);
    assert.equal(sent.get('buyTravelFood')[0], '30001');
    assert.equal(sent.get('buyTravelFood')[1], 2);
    assert.equal(sent.get('claimBookProgressReward')[0], 5, '图册奖励取可领档位里最小门槛');
    assert.equal(sent.get('getTravelCardHolders')[0], '1700002');
});

test('panel 的 travel 适配层不把 accountId 透传给 worker', () => {
    const panelSrc = fs.readFileSync(
        path.join(ROOT, 'src/services/activity-center/pet-travel-panel.ts'),
        'utf8',
    );
    // 形如 `(_accountId: unknown, uid: unknown) => transport('sendTravelInvite', uid)`
    // 的写法里，accountId 只能当占位形参，不能出现在 transport 的实参列表中。
    const offenders = [];
    for (const line of panelSrc.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed.startsWith('*') || trimmed.startsWith('//')) continue;
        const match = trimmed.match(/=>\s*transport\(([^)]*)\)/);
        if (!match) continue;
        if (/_accountId|accountId/.test(match[1])) offenders.push(trimmed);
    }
    assert.deepEqual(
        offenders,
        [],
        'transport 的实参里出现了 accountId：worker 的 args 不带它，传过去会把业务参数挤错槽',
    );
});

test('getTravelCardHolders 把 cardId 收敛成字符串再下发（worker 侧按字符串查白名单）', async () => {
    const { transport, calls } = makeTransport();
    const panel = createPetTravelPanel(transport);
    await panel.getTravelCards('acc-card', '1700002');
    const holders = calls.find(call => call.method === 'getTravelCardHolders');
    assert.ok(holders, '选中明信片后应查好友持卡');
    assert.equal(holders.args.length, 1);
    assert.equal(holders.args[0], '1700002');
    assert.equal(typeof holders.args[0], 'string');

    // 没选中明信片时不查持卡人
    const { transport: plain, calls: plainCalls } = makeTransport();
    await createPetTravelPanel(plain).getTravelCards('acc-card-none', undefined);
    assert.equal(plainCalls.some(call => call.method === 'getTravelCardHolders'), false);
});

test('面板声明的全部 worker 方法都在 worker.ts 有实现，且无重复登记', () => {
    const names = new Set(PET_TRAVEL_WORKER_METHODS);
    assert.equal(names.size, PET_TRAVEL_WORKER_METHODS.length, 'PET_TRAVEL_WORKER_METHODS 有重复项');
    const missing = PET_TRAVEL_WORKER_METHODS.filter(name => !WORKER_SRC.includes(`case '${name}':`));
    assert.deepEqual(missing, [], `worker.ts 缺这些 case：${missing.join('、')}`);
});

test.after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
});
