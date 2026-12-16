'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { parseStealerGids, hasStealer } = require('../dist/services/farm/stealers');
const { cropStamp, isFresh, isCurrentLink } = require('../dist/services/linked-harvest');
const { parseReadyCrops, pickTargetLands, collectHarvested, buildActorMessage } = require('../dist/services/linked-steal');

// ============ 测试夹具 ============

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

/** 服务端格式：field 14 = wire type 2 + packed varint（protobufjs 看到的 bytes）。 */
function packedStealers(gids) {
    return Buffer.concat(gids.map(gid => varint(gid)));
}

/** 备选格式：field 14 = wire type 2 + 拼接的 StealPlayer 子消息。 */
function stealPlayerStealers(gids) {
    const parts = [];
    for (const gid of gids) {
        parts.push(Buffer.from([0x08]), varint(gid), Buffer.from([0x10, 0x01]));
    }
    return Buffer.concat(parts);
}

function maturePlant(plantId, season, started, extra = {}) {
    return {
        id: plantId,
        season,
        phases: [{ phase: 6, begin_time: started }],
        ...extra,
    };
}

// ============ stealers 解析 ============

test('stealers: 服务端 packed varint 格式能还原出 GID', () => {
    const bytes = packedStealers([MAIN_GID, SMALL_GID]);
    assert.deepEqual(parseStealerGids(bytes), [String(MAIN_GID), String(SMALL_GID)]);
});

test('stealers: StealPlayer 子消息格式能还原出 GID', () => {
    const bytes = stealPlayerStealers([MAIN_GID]);
    assert.deepEqual(parseStealerGids(bytes), [String(MAIN_GID)]);
});

test('stealers: 数组形式（repeated int64）能还原出 GID', () => {
    assert.deepEqual(parseStealerGids([MAIN_GID, SMALL_GID]), [String(MAIN_GID), String(SMALL_GID)]);
});

test('stealers: 非法数据必须解析为空（不得凭空造 GID）', () => {
    assert.deepEqual(parseStealerGids(Buffer.from('deadbeefcafe', 'hex')), []);
    assert.deepEqual(parseStealerGids(Buffer.alloc(0)), []);
    assert.deepEqual(parseStealerGids(null), []);
    assert.deepEqual(parseStealerGids(undefined), []);
    // 0 与负数不是合法 GID
    assert.deepEqual(parseStealerGids([0, -5]), []);
});

test('stealers: hasStealer 只认命中的 GID', () => {
    const bytes = packedStealers([MAIN_GID]);
    assert.equal(hasStealer(bytes, MAIN_GID), true);
    assert.equal(hasStealer(bytes, String(MAIN_GID)), true);
    assert.equal(hasStealer(bytes, 999), false);
    assert.equal(hasStealer(bytes, 0), false);
});

// ============ 作物证据 ============

test('crop stamp: 同地块同作物季次一致，重新种植后失效', () => {
    const plant = maturePlant(1001, 2, 1700000000);
    assert.equal(cropStamp(plant), '1001/2/1700000000');
    // 同株但季次变了
    assert.notEqual(cropStamp({ ...plant, season: 3 }), cropStamp(plant));
    // 同株同季但重新种（开始时间变了）
    assert.notEqual(cropStamp({ ...plant, phases: [{ phase: 6, begin_time: 1700009999 }] }), cropStamp(plant));
    // 数据不全时没有证据
    assert.equal(cropStamp({ id: 1001, phases: [] }), '');
});

// ============ 消息新鲜度与关系校验 ============

test('isFresh: 30 秒内的新鲜消息才通过', () => {
    const now = 1_700_000_000_000;
    assert.equal(isFresh({ at: now - 1000 }, now), true);
    assert.equal(isFresh({ at: now - 29_000 }, now), true);
    assert.equal(isFresh({ at: now - 31_000 }, now), false);
    assert.equal(isFresh({ at: now + 5000 }, now), false);
    assert.equal(isFresh({}, now), false);
});

test('isCurrentLink: 关系被改（linkId 变了）后旧关系立刻失效', () => {
    const store = require('../dist/models/store');
    const original = store.getHarvestLink;
    const links = new Map([['2', { mainAccountId: '1', linkId: 'link-A', altAccountIds: [] }]]);
    store.getHarvestLink = id => links.get(String(id)) || { mainAccountId: null, linkId: null, altAccountIds: [] };
    try {
        assert.equal(isCurrentLink('2', '1', 'link-A'), true);
        assert.equal(isCurrentLink('2', '1', 'link-B'), false);
        assert.equal(isCurrentLink('2', '2', 'link-A'), false);
        assert.equal(isCurrentLink('', '1', 'link-A'), false);
        // 重新关联 → linkId 变化 → 旧消息作废
        links.set('2', { mainAccountId: '3', linkId: 'link-B', altAccountIds: [] });
        assert.equal(isCurrentLink('2', '1', 'link-A'), false);
    }
    finally {
        store.getHarvestLink = original;
    }
});

// ============ 通知解析 ============

test('parseReadyCrops: 只有同时给出地块与作物证据才有效', () => {
    const parsed = parseReadyCrops({
        landIds: [1, 2, 3],
        crops: { 1: 'a/1/100', 3: 'c/1/300' },
    });
    assert.equal(parsed.size, 2);
    assert.equal(parsed.get(1), 'a/1/100');
    assert.equal(parsed.get(3), 'c/1/300');
    assert.equal(parsed.has(2), false);
    // 空通知
    assert.equal(parseReadyCrops({ landIds: [], crops: {} }).size, 0);
    assert.equal(parseReadyCrops(null).size, 0);
});

// ============ 定向偷取：只偷点名且季次一致的地块 ============

test('pickTargetLands: 只选通知点名、季次一致、还没被偷过的地块', () => {
    const wanted = parseReadyCrops({
        landIds: [1, 2, 3, 4],
        crops: { 1: '1001/2/1700000000', 2: '1002/2/1700000000', 3: '1003/2/1700000000', 4: '1004/2/1700000000' },
    });
    const lands = [
        // 1：正常可偷
        { id: 1, plant: { ...maturePlant(1001, 2, 1700000000), stealable: true } },
        // 2：作物季次对不上（已经换季）→ 不偷
        { id: 2, plant: { ...maturePlant(1002, 5, 1700000000), stealable: true } },
        // 3：服务端已经记着我偷过 → 不偷
        { id: 3, plant: { ...maturePlant(1003, 2, 1700000000), stealable: true, stealers: packedStealers([MAIN_GID]) } },
        // 4：服务端说不能偷 → 不偷
        { id: 4, plant: { ...maturePlant(1004, 2, 1700000000), stealable: false } },
        // 5：不在通知里 → 一律不偷
        { id: 5, plant: { ...maturePlant(1005, 2, 1700000000), stealable: true } },
    ];
    assert.deepEqual(pickTargetLands(lands, wanted, MAIN_GID), [1]);
});

test('pickTargetLands: 空地块、无作物、无效 id 一律跳过', () => {
    const wanted = parseReadyCrops({ landIds: [1, 2], crops: { 1: 'a/1/1', 2: 'b/1/2' } });
    const lands = [
        { id: 1 },
        { id: 2, plant: null },
        { id: 0, plant: maturePlant(9, 1, 100) },
    ];
    assert.deepEqual(pickTargetLands(lands, wanted, MAIN_GID), []);
});

// ============ 回执：只把真偷到的地块算进去 ============

test('collectHarvested: 只统计服务端确认偷到的地块', () => {
    const wanted = parseReadyCrops({
        landIds: [1, 2],
        crops: { 1: 'a/1/1', 2: 'b/1/2' },
    });
    const reply = {
        land: [
            // 1：偷完地块空了 → 算偷到
            { id: 1 },
            // 2：回包里作物还在、也没记录我 → 没偷到
            { id: 2, plant: { ...maturePlant(2002, 1, 20), stealable: true } },
        ],
    };
    assert.deepEqual(collectHarvested([1, 2], reply, wanted, MAIN_GID), [1]);
});

test('collectHarvested: 回包里记录了我偷过也算偷到', () => {
    const wanted = parseReadyCrops({ landIds: [7], crops: { 7: 'a/1/1' } });
    const reply = {
        land: [{ id: 7, plant: { ...maturePlant(2007, 1, 10), stealable: true, stealers: packedStealers([MAIN_GID]) } }],
    };
    assert.deepEqual(collectHarvested([7], reply, wanted, MAIN_GID), [7]);
});

test('collectHarvested: 回包缺失的地块不算偷到', () => {
    const wanted = parseReadyCrops({ landIds: [1, 2], crops: { 1: 'a/1/1', 2: 'b/1/2' } });
    assert.deepEqual(collectHarvested([1, 2], { land: [{ id: 1 }] }, wanted, MAIN_GID), [1]);
    assert.deepEqual(collectHarvested([1, 2], {}, wanted, MAIN_GID), []);
});

// ============ Actor 回执 ============

test('buildActorMessage: 回执必须带上地块与对应作物证据', () => {
    const crops = new Map([[1, 'a/1/1'], [2, 'b/1/2']]);
    const message = buildActorMessage({
        smallId: '2',
        smallGid: SMALL_GID,
        mainGid: MAIN_GID,
        linkId: 'link-A',
        landIds: [1, 2],
        crops,
        at: 1_700_000_000_000,
        sourceEpoch: 'epoch-1',
    });
    assert.equal(message.type, 'linked_harvest_actor');
    assert.equal(message.linkId, 'link-A');
    assert.equal(message.smallId, '2');
    assert.equal(message.mainGid, MAIN_GID);
    assert.equal(message.smallGid, SMALL_GID);
    assert.equal(message.sourceEpoch, 'epoch-1');
    assert.deepEqual(message.landIds, [1, 2]);
    assert.deepEqual(message.crops, { 1: 'a/1/1', 2: 'b/1/2' });
});
