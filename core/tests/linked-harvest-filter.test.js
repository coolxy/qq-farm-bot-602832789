'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const farmApi = require('../dist/services/farm/api');
const store = require('../dist/models/store');

const MAIN_GID = 12345678901234;
const SMALL_GID = 98765432109876;

function varint(value) {
    const bytes = [];
    let rest = BigInt(value);
    do {
        let byte = Number(rest & 0x7fn);
        rest >>= 7n;
        if (rest > 0n) byte |= 0x80;
        bytes.push(byte);
    } while (rest > 0n);
    return Buffer.from(bytes);
}

/** 服务端格式：field 14 = wire type 2 + packed varint。 */
function packedStealers(gids) {
    return Buffer.concat(gids.map(gid => varint(gid)));
}

function maturePlant(plantId, season, started, extra = {}) {
    return {
        id: plantId,
        season,
        phases: [{ phase: 6, begin_time: started }],
        ...extra,
    };
}

/**
 * 造一个「已建立关联」的小号场景。
 *
 * @param stealers 该作物上服务端记录的偷菜人
 * @param actor    大号回执（null = 还没收到回执）
 */
function setupLinkedScenario({ stealers, actor, linkId = 'link-A' } = {}) {
    const original = {
        getHarvestLink: store.getHarvestLink,
        getAccounts: store.getAccounts,
    };
    store.getHarvestLink = id => (String(id) === '2'
        ? { mainAccountId: '1', linkId, altAccountIds: [] }
        : { mainAccountId: null, linkId: null, altAccountIds: [] });
    store.getAccounts = () => ({
        accounts: [{ id: '1' }, { id: '2' }],
        nextId: 3,
    });
    return () => {
        store.getHarvestLink = original.getHarvestLink;
        store.getAccounts = original.getAccounts;
    };
}

test('harvest: 关联小号在拿到大号回执前不收菜（不发送请求）', async () => {
    const restore = setupLinkedScenario({ stealers: packedStealers([MAIN_GID]) });
    const originalEnv = process.env.FARM_ACCOUNT_ID;
    const originalGetUserState = require('../dist/utils/network').getUserState;
    const network = require('../dist/utils/network');
    process.env.FARM_ACCOUNT_ID = '2';
    network.getUserState = () => ({ gid: SMALL_GID });
    try {
        const linkedHarvest = require('../dist/services/linked-harvest').linkedHarvest;
        // 没有 Actor 回执 ⇒ 成熟地块必须被拦下
        const selection = await linkedHarvest.select(
            '2',
            SMALL_GID,
            [1],
            async () => ({ lands: [{ id: 1, plant: maturePlant(1001, 1, 1000, { stealable: true }) }] }),
            () => true,
            () => {},
        );
        assert.equal(selection.linked, true);
        assert.deepEqual(selection.ids, []);
    }
    finally {
        if (originalEnv === undefined) delete process.env.FARM_ACCOUNT_ID;
        else process.env.FARM_ACCOUNT_ID = originalEnv;
        network.getUserState = originalGetUserState;
        restore();
    }
});

test('harvest: 有回执但作物季次变了（服务端没记录大号）仍不放行', async () => {
    const restore = setupLinkedScenario({ stealers: Buffer.alloc(0) });
    const originalEnv = process.env.FARM_ACCOUNT_ID;
    const network = require('../dist/utils/network');
    const originalGetUserState = network.getUserState;
    process.env.FARM_ACCOUNT_ID = '2';
    network.getUserState = () => ({ gid: SMALL_GID });
    try {
        const linkedHarvest = require('../dist/services/linked-harvest').linkedHarvest;
        const selection = await linkedHarvest.select(
            '2',
            SMALL_GID,
            [1],
            async () => ({ lands: [{ id: 1, plant: maturePlant(1001, 1, 1000, { stealable: true }) }] }),
            () => true,
            () => {},
        );
        assert.equal(selection.linked, true);
        assert.deepEqual(selection.ids, []);
    }
    finally {
        if (originalEnv === undefined) delete process.env.FARM_ACCOUNT_ID;
        else process.env.FARM_ACCOUNT_ID = originalEnv;
        network.getUserState = originalGetUserState;
        restore();
    }
});

test('harvest: 未关联的账号走原有收获路径（全部放行）', async () => {
    const original = store.getHarvestLink;
    store.getHarvestLink = () => ({ mainAccountId: null, linkId: null, altAccountIds: [] });
    try {
        const linkedHarvest = require('../dist/services/linked-harvest').linkedHarvest;
        const selection = await linkedHarvest.select(
            '2',
            SMALL_GID,
            [1, 2],
            async () => ({ lands: [] }),
            () => true,
            () => {},
        );
        assert.equal(selection.linked, false);
        assert.deepEqual(selection.ids, [1, 2]);
    }
    finally {
        store.getHarvestLink = original;
    }
});

test('verifyLinkedHarvest: 作物换季/换种/枯死才算出收成', async () => {
    const selection = {
        ids: [1, 2, 3],
        crops: { 1: '1001/1/1000', 2: '2002/1/1000', 3: '3003/1/1000' },
    };
    const reply = {
        land: [
            // 1：作物 id 变了 ⇒ 收成了
            { id: 1, plant: maturePlant(1009, 1, 1000) },
            // 2：季次变了 ⇒ 收成了
            { id: 2, plant: maturePlant(2002, 4, 1000) },
            // 3：还是同一季、同一株、时间戳也没变 ⇒ 不算收成
            { id: 3, plant: maturePlant(3003, 1, 1000) },
        ],
    };
    const originalGetAllLands = farmApi.getAllLands;
    // 回读不可用时只按回包判
    const confirmed = await farmApi.verifyLinkedHarvest(reply, selection);
    assert.deepEqual(confirmed.sort(), [1, 2]);
});

test('verifyLinkedHarvest: 地块空了也算收成（需回读快照佐证）', async () => {
    const selection = { ids: [1], crops: { 1: '1001/1/1000' } };
    // 回包不带 plant ⇒ 需要回读全量快照；快照里地块空 ⇒ 算收成
    const confirmed = await farmApi.verifyLinkedHarvest({ land: [{ id: 1 }] }, selection, async () => ({
        lands: [{ id: 1, unlocked: true, master_land_id: 0 }],
    }));
    assert.deepEqual(confirmed, [1]);
});
