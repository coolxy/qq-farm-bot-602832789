require('./helpers/isolate-data');

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { randomUUID } = require('node:crypto');

const codec = require('../dist/evolution-ranch/ranch-codec');
const { createRanchOperationStore } = require('../dist/evolution-ranch/ranch-operation-store');
const { createRanchService } = require('../dist/evolution-ranch/ranch-service');
const { createGameSceneCoordinator } = require('../dist/runtime/game-scene-coordinator');
const { ranchPriorityReasons } = require('../dist/runtime/ranch-scene-binding');
const utils = require('../dist/utils/utils');

function tempDir(t, prefix) {
    const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), prefix));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 }));
    return dir;
}

test('旧版待核对记录迁入 evolution 账本且核对后双向收口', { skip: 'E HEAD 牧场账本已移除本地旧记录迁移逻辑（本地与上游一比一）' }, t => {
    const dir = tempDir(t, 'ranch-ledger-migrate-');
    const legacyFile = path.join(dir, 'legacy', 'account.json');
    const file = path.join(dir, 'ranch-operations-account.json');
    fs.mkdirSync(path.dirname(legacyFile), { recursive: true });
    const id = randomUUID();
    fs.writeFileSync(legacyFile, JSON.stringify([{
        id, target: 'item:7001', label: '补充牧草', createdAt: 1800000000000,
        costs: [{ resourceKey: 'item:7001', amount: '30' }], message: '操作结果待核对',
    }]));
    const store = createRanchOperationStore({
        file: () => file, legacyFile: () => legacyFile, now: () => 1800000000000,
        owner: () => '42', gifts: { track: () => false }, onSaved: () => {},
    });
    const migrated = store.read();
    assert.equal(migrated.legacyPending.length, 1);
    assert.equal(migrated.legacyPending[0].id, id);
    assert.equal(migrated.lastOperation.id, id);
    assert.equal(migrated.lastOperation.outcome, 'unknown');
    assert.ok(fs.existsSync(file), '迁移结果必须原子写入 evolution 账本');
    assert.equal(JSON.parse(fs.readFileSync(legacyFile, 'utf8')).length, 1, '旧文件在用户核对前保持原样');

    assert.equal(store.acknowledgeLegacy(id), true);
    assert.deepEqual(JSON.parse(fs.readFileSync(legacyFile, 'utf8')), []);
    const synced = store.read();
    assert.equal(synced.legacyPending, undefined);
    assert.equal(synced.lastOperation, null);
});

test('旧版待核对文件损坏时拒绝继续操作，不静默丢记录', { skip: 'E HEAD 牧场账本已移除本地旧 legacyFile 迁移逻辑（本地与上游一比一）' }, t => {
    const dir = tempDir(t, 'ranch-ledger-invalid-');
    const legacyFile = path.join(dir, 'legacy.json');
    const file = path.join(dir, 'current.json');
    fs.writeFileSync(legacyFile, '{"broken":true}');
    const store = createRanchOperationStore({
        file: () => file, legacyFile: () => legacyFile, now: () => 1,
        owner: () => '42', gifts: { track: () => false }, onSaved: () => {},
    });
    assert.throws(() => store.read(), error => error.code === 'RANCH_STORAGE_ERROR');
});

function ranchFixture(options = {}) {
    const now = 1800000000000;
    let writes = 0;
    let sceneCalls = 0;
    const facility = {
        instance_id: '11', facility_id: 6001002, module_type: 6, state: 1, level: 2, capacity: 4,
        upgrade_state: 0, upgrade_end_time: '0',
        ranch: {
            ranch_inst_id: '11', capacity: 4, animal_count: 1, husbandry_type: 1,
            animals: [{ ranch_inst_id: '11', animal_inst_id: 7, animal_id: '60001', can_harvest: true, stage: 5 }],
            shelves: [], hazards: [],
        },
    };
    const cells = { grid_width: 10, grid_height: 10, facilities: [facility] };
    const bag = {
        global_scene_id: 2,
        physical_items: [{ id: '7001', count: '50', uid: '10' }],
        virtual_items: [{ id: '1007', count: '100' }, { id: '1102', count: '0' }],
    };
    const ws = options.ws || {};
    const network = {
        getWs: () => ws, isConnected: () => true, getUserState: () => ({ gid: '42' }),
        withRanchScene: async callback => {
            sceneCalls++;
            const value = await callback({
                initial: codec.encode('SceneData', { homestead_cells: cells }),
                assertCurrent() {},
            });
            return value && typeof value === 'object' ? { ...value, sceneRecoveryRequired: false } : value;
        },
        sendMsgAsync: async (service, method, wire) => {
            const route = Object.values(codec.ROUTES).find(row => row.service === service && row.method === method);
            if (!route) throw new Error(`unexpected route ${service}.${method}`);
            const request = codec.decode(route.request, wire);
            let reply;
            if (method === 'GetBag') reply = bag;
            else if (method === 'AllCells') reply = cells;
            else if (method === 'HarvestRanch') {
                writes++;
                if (options.writeFailure) throw Object.assign(new Error('synthetic timeout'), { code: options.writeFailure });
                reply = {
                    ranches: [],
                    op_results: [{ facility_inst_id: '11', kind: 1, target_id: '7', rewards: [] }],
                };
            } else throw new Error(`unexpected ${method} ${JSON.stringify(request)}`);
            return { body: codec.encode(route.reply, reply) };
        },
    };
    const file = options.file || path.join(os.tmpdir(), `ranch-service-${randomUUID()}.json`);
    const service = createRanchService({
        network, file: () => file, legacyFile: options.legacyFile,
        now: () => now, quoteNow: () => now, wallNow: () => 1800000000000,
        canAutomate: () => true, canVisitFriend: () => false,
        legacyAutomation: options.legacyAutomation || (() => null),
    });
    return { service, get writes() { return writes; }, get sceneCalls() { return sceneCalls; }, file };
}

test('evolution 牧场确认单：准备 → 执行 → 刷新核对，未确认结果仍锁住下一次准备', async t => {
    const dir = tempDir(t, 'ranch-confirm-');
    const failed = ranchFixture({ file: path.join(dir, 'unknown.json'), writeFailure: 'LOCAL_REQUEST_TIMEOUT' });
    const prepared = await failed.service.prepare('harvest', { all: true });
    assert.equal(prepared.ok, true, JSON.stringify(prepared));
    assert.match(prepared.data.id, /^[a-f0-9-]{36}$/);
    assert.equal(prepared.data.action, 'harvest');
    assert.ok(prepared.data.validForMs > 0);

    const operated = await failed.service.execute(prepared.data.id);
    assert.equal(operated.ok, true, JSON.stringify(operated));
    assert.equal(operated.data.outcome, 'unknown');
    assert.equal(operated.data.id, prepared.data.id);
    assert.equal(failed.writes, 1, '结果未知时不得自动重试原请求');

    const blocked = await failed.service.prepare('harvest', { all: true });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.code, 'RANCH_RESULT_UNCONFIRMED');

    const refreshed = await failed.service.getState('animals');
    assert.equal(refreshed.ok, true, JSON.stringify(refreshed));
    assert.equal(refreshed.data.lastOperation.id, prepared.data.id);
    const acknowledged = await failed.service.acknowledge(prepared.data.id);
    assert.equal(acknowledged.ok, true, JSON.stringify(acknowledged));
    assert.equal(acknowledged.data.outcome, 'acknowledged');

    const clean = ranchFixture({ file: path.join(dir, 'confirmed.json') });
    const quote = await clean.service.prepare('harvest', { all: true });
    const result = await clean.service.execute(quote.data.id);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.data.outcome, 'confirmed');
    assert.equal(result.data.completed, 1);
});

test('取消未发送确认单不进入场景', async t => {
    const dir = tempDir(t, 'ranch-cancel-');
    const inner = ranchFixture({ file: path.join(dir, 'ops.json') });
    const original = inner.service;
    const prepared = await original.prepare('harvest', { all: true });
    assert.equal(prepared.ok, true);
    const sceneCallsBeforeCancel = inner.sceneCalls;
    const cancelled = await original.cancel(prepared.data.id);
    assert.equal(cancelled.ok, true, JSON.stringify(cancelled));
    assert.equal(cancelled.data.cancelled, true);
    const second = await original.cancel(prepared.data.id);
    assert.equal(second.ok, true);
    assert.equal(second.data.cancelled, false);
    assert.equal(inner.sceneCalls, sceneCallsBeforeCancel);
});

test('旧版 AccountConfig.ranchPolicy 首次读取自动迁入 evolution 自动化账本', { skip: 'E HEAD 牧场服务无 legacyAutomation 迁移（本地与上游一比一）' }, async t => {
    const dir = tempDir(t, 'ranch-policy-migrate-');
    const file = path.join(dir, 'ops.json');
    const fixture = ranchFixture({
        file,
        legacyAutomation: () => ({
            policy: { enabled: true, harvest: true, produce: false, clean: true, tasks: true },
            revision: 7, cursor: 1, day: require('../dist/evolution-ranch/ranch-model').ranchDay(1800000000000),
            usage: { 'place:60001': '2' },
        }),
    });
    const result = await fixture.service.getAutomation();
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.data.revision, 7);
    assert.equal(result.data.policy.enabled, true);
    assert.equal(result.data.policy.produce, false);
    assert.equal(result.data.usage['place:60001'], '2');
    const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(stored.automation.revision, 7, '迁移后的策略必须落到 evolution 操作账本');
});

test('场景协调器：牧场请求独占场景、恢复农场后才放行后续农场请求', async () => {
    const calls = [];
    const saved = [];
    const identity = { key: 'fixture', connected: true, level: 30, revision: 0 };
    const scene = createGameSceneCoordinator({
        identity: () => identity,
        priority: () => false,
        profile: () => ({ totalLimit: 80, perMethodLimit: 30, windowCount: 0, top: [] }),
        encodeScene: id => codec.encode('PlayerSceneLoginRequest', { global_scene_id: id }),
        decodeScene: body => codec.decode('PlayerSceneLoginReply', body),
        save: value => saved.push(value),
        scheduleRecovery: () => true,
        cancelRecovery: () => {},
        send: async (_service, method, body) => {
            if (method === 'PlayerSceneLogin') {
                const id = codec.decode('PlayerSceneLoginRequest', body).global_scene_id;
                calls.push(id);
                return { body: codec.encode('PlayerSceneLoginReply', {
                    global_scene_id: id,
                    ...(id === 2 ? { big_farm_scene_ext_data: Buffer.from([1]) } : { farm_scene_ext_data: Buffer.from([1]) }),
                }) };
            }
            calls.push(method);
            return { body: Buffer.alloc(0) };
        },
    });
    await scene.send('gamepb.plantpb.PlantService', 'AllLands', Buffer.alloc(0));
    const result = await scene.run(async () => {
        await scene.send('gamepb.itempb.ItemService', 'GetBag', Buffer.alloc(0));
        return { outcome: 'confirmed' };
    });
    assert.equal(result.outcome, 'confirmed');
    assert.equal(result.sceneRecoveryRequired, false);
    assert.deepEqual(calls, ['AllLands', 2, 'GetBag', 1]);
    assert.deepEqual(saved.map(row => row.scene), [0, 1]);
});

test('牧场优先级把自家已到点收获视为必须让路的理由', () => {
    const now = 1_800_000_000_000;
    const reasons = ranchPriorityReasons({
        behavior: { getOwnHarvestDueAt: () => 0, getStealDueAt: () => 0 },
        ownQuietActive: true,
        paused: false,
        stealEnabled: true,
        urgent: false,
        now,
    });
    assert.deepEqual(reasons, ['own_harvest_active']);
});

test('牧场服务默认时钟依赖的 getServerTimeMs 真实存在', () => {
    assert.equal(typeof utils.getServerTimeMs, 'function');
    assert.equal(Math.floor(utils.getServerTimeMs() / 1000), utils.getServerTimeSec());
    const serviceSrc = fs.readFileSync(path.join(__dirname, '../src/evolution-ranch/ranch-service.js'), 'utf8');
    assert.match(serviceSrc, /now: \(\) => require\('\.\.\/utils\/utils'\)\.getServerTimeMs\(\)/);
});
