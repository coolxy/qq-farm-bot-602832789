'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const linked = require('../dist/services/linked-harvest');
const store = require('../dist/models/store');

// ============ 测试夹具 ============

const MAIN_ID = '1';
const SMALL_ID = '2';
const LINK_ID = 'link-A';
const MAIN_GID = 12345678901234;
const SMALL_GID = 98765432109876;
/** 固定基准时刻：消息新鲜度是相对当前时间的，用真实 Date.now() 才有意义。 */
const NOW = Date.now();

function stubStore({ link, accounts } = {}) {
    const original = {
        getHarvestLink: store.getHarvestLink,
        getAccounts: store.getAccounts,
    };
    store.getHarvestLink = id => {
        if (String(id) === SMALL_ID) {
            return link || { mainAccountId: MAIN_ID, linkId: LINK_ID, altAccountIds: [] };
        }
        return { mainAccountId: null, linkId: null, altAccountIds: [] };
    };
    store.getAccounts = () => ({
        accounts: accounts || [
            { id: MAIN_ID, sessionGeneration: 'gen-main' },
            { id: SMALL_ID, sessionGeneration: 'gen-small' },
        ],
        nextId: 3,
    });
    return () => {
        store.getHarvestLink = original.getHarvestLink;
        store.getAccounts = original.getAccounts;
    };
}

/** 模拟一个活着的 Worker：thread 模式没有 exitCode，fork 模式 exitCode 为 null。 */
function makeWorker(overrides = {}) {
    return {
        process: { send: payload => { overrides.sent = payload; return true; }, connected: true },
        status: { status: { gid: SMALL_GID } },
        startedAt: NOW - 60_000,
        sessionEpoch: 'epoch-small',
        stopping: false,
        terminalHandled: false,
        ...overrides,
    };
}

function readyMessage(overrides = {}) {
    return {
        type: 'linked_harvest_ready',
        mainId: MAIN_ID,
        linkId: LINK_ID,
        at: NOW,
        sourceEpoch: 'epoch-small',
        smallGid: SMALL_GID,
        landIds: [1],
        crops: { 1: 'a/1/1' },
        ...overrides,
    };
}

// ============ relay：消息必须来自当前这一代 Worker ============

test('relay: 关系、epoch、GID 全部匹配才转发', () => {
    const restore = stubStore();
    try {
        const workers = {};
        workers[SMALL_ID] = makeWorker();
        workers[MAIN_ID] = makeWorker({
            status: { status: { gid: MAIN_GID } },
            sessionEpoch: 'epoch-main',
        });
        const sent = {};
        workers[MAIN_ID].process.send = payload => { sent.payload = payload; return true; };

        const ok = linked.relayLinkedHarvest(SMALL_ID, readyMessage(), workers);
        assert.equal(ok, true);
        assert.equal(sent.payload.type, 'linked_harvest_ready');
        assert.equal(sent.payload.targetEpoch, 'epoch-main');
        assert.equal(sent.payload.mainGeneration, 'gen-main');
        assert.equal(sent.payload.smallGeneration, 'gen-small');
    }
    finally {
        restore();
    }
});

test('relay: 旧会话 epoch 的迟到消息被拒绝', () => {
    const restore = stubStore();
    try {
        const workers = {};
        workers[SMALL_ID] = makeWorker();
        workers[MAIN_ID] = makeWorker({ sessionEpoch: 'epoch-main', status: { status: { gid: MAIN_GID } } });
        const ok = linked.relayLinkedHarvest(SMALL_ID, readyMessage({ sourceEpoch: 'epoch-old' }), workers);
        assert.equal(ok, false);
    }
    finally {
        restore();
    }
});

test('relay: 消息早于 Worker 启动时间被拒绝', () => {
    const restore = stubStore();
    try {
        const workers = {};
        workers[SMALL_ID] = makeWorker({ startedAt: NOW + 5_000 });
        workers[MAIN_ID] = makeWorker({ sessionEpoch: 'epoch-main', status: { status: { gid: MAIN_GID } } });
        assert.equal(linked.relayLinkedHarvest(SMALL_ID, readyMessage({ at: NOW - 10_000 }), workers), false);
    }
    finally {
        restore();
    }
});

test('relay: 过期消息（超过 30 秒）被拒绝', () => {
    const restore = stubStore();
    try {
        const workers = {};
        workers[SMALL_ID] = makeWorker();
        workers[MAIN_ID] = makeWorker({ sessionEpoch: 'epoch-main', status: { status: { gid: MAIN_GID } } });
        const stale = readyMessage({ at: Date.now() - 31_000 });
        assert.equal(linked.relayLinkedHarvest(SMALL_ID, stale, workers), false);
    }
    finally {
        restore();
    }
});

test('relay: 实时 GID 与消息里的 GID 不一致被拒绝', () => {
    const restore = stubStore();
    try {
        const workers = {};
        // Worker 实时 GID 与消息声明的小号 GID 不同 → 消息不是本人发的
        workers[SMALL_ID] = makeWorker({ status: { status: { gid: 555 } } });
        workers[MAIN_ID] = makeWorker({ sessionEpoch: 'epoch-main', status: { status: { gid: MAIN_GID } } });
        assert.equal(linked.relayLinkedHarvest(SMALL_ID, readyMessage(), workers), false);
    }
    finally {
        restore();
    }
});

test('relay: linkId 与当前关系不符被拒绝', () => {
    const restore = stubStore();
    try {
        const workers = {};
        workers[SMALL_ID] = makeWorker();
        workers[MAIN_ID] = makeWorker({ sessionEpoch: 'epoch-main', status: { status: { gid: MAIN_GID } } });
        assert.equal(linked.relayLinkedHarvest(SMALL_ID, readyMessage({ linkId: 'link-OLD' }), workers), false);
    }
    finally {
        restore();
    }
});

test('relay: 目标 Worker 不存在或正在停止时不转发', () => {
    const restore = stubStore();
    try {
        const workers = {};
        workers[SMALL_ID] = makeWorker();
        assert.equal(linked.relayLinkedHarvest(SMALL_ID, readyMessage(), workers), false);

        workers[MAIN_ID] = makeWorker({ stopping: true, sessionEpoch: 'epoch-main', status: { status: { gid: MAIN_GID } } });
        assert.equal(linked.relayLinkedHarvest(SMALL_ID, readyMessage(), workers), false);
    }
    finally {
        restore();
    }
});

test('relay: Worker 已退出（exitCode 非空）时不转发', () => {
    const restore = stubStore();
    try {
        const workers = {};
        workers[SMALL_ID] = makeWorker({ process: { exitCode: 1, send: () => true } });
        workers[MAIN_ID] = makeWorker({ sessionEpoch: 'epoch-main', status: { status: { gid: MAIN_GID } } });
        assert.equal(linked.relayLinkedHarvest(SMALL_ID, readyMessage(), workers), false);
    }
    finally {
        restore();
    }
});

test('relay: thread 模式 Worker 没有 exitCode 时必须视为存活', () => {
    const restore = stubStore();
    try {
        const workers = {};
        // thread 模式：exitCode 是 undefined，不是 null —— 早前写反会把正常 Worker 全判死
        workers[SMALL_ID] = makeWorker({ process: { exitCode: undefined, connected: true, send: () => true } });
        workers[MAIN_ID] = makeWorker({
            sessionEpoch: 'epoch-main',
            status: { status: { gid: MAIN_GID } },
            process: { exitCode: undefined, connected: true, send: () => true },
        });
        assert.equal(linked.relayLinkedHarvest(SMALL_ID, readyMessage(), workers), true);
    }
    finally {
        restore();
    }
});

test('relay: Actor 回执按同样规则反向转发给小号', () => {
    const restore = stubStore();
    try {
        const workers = {};
        workers[SMALL_ID] = makeWorker();
        workers[MAIN_ID] = makeWorker({
            sessionEpoch: 'epoch-main',
            status: { status: { gid: MAIN_GID } },
        });
        const sent = {};
        workers[SMALL_ID].process.send = payload => { sent.payload = payload; return true; };

        const actorMessage = {
            type: 'linked_harvest_actor',
            smallId: SMALL_ID,
            mainId: MAIN_ID,
            linkId: LINK_ID,
            at: Date.now(),
            sourceEpoch: 'epoch-main',
            mainGid: MAIN_GID,
            smallGid: SMALL_GID,
            landIds: [1],
            crops: { 1: 'a/1/1' },
        };
        assert.equal(linked.relayLinkedHarvest(MAIN_ID, actorMessage, workers), true);
        assert.equal(sent.payload.type, 'linked_harvest_actor');
        assert.equal(sent.payload.targetEpoch, 'epoch-small');
    }
    finally {
        restore();
    }
});

// ============ 接收侧：只认发给当前这一代 Worker 的消息 ============

test('currentDelivery: targetEpoch 对不上就拒收', () => {
    const restore = stubStore();
    const originalEpoch = process.env.FARM_SESSION_EPOCH;
    try {
        process.env.FARM_SESSION_EPOCH = 'epoch-small';
        const message = {
            targetEpoch: 'epoch-small',
            at: Date.now(),
            smallId: SMALL_ID,
            mainId: MAIN_ID,
            linkId: LINK_ID,
            smallGeneration: 'gen-small',
            mainGeneration: 'gen-main',
        };
        assert.equal(linked.currentDelivery(message, SMALL_ID), true);

        // 旧一代 Worker 的消息
        assert.equal(linked.currentDelivery({ ...message, targetEpoch: 'epoch-old' }, SMALL_ID), false);
        // 发给别的账号
        assert.equal(linked.currentDelivery(message, MAIN_ID), false);
    }
    finally {
        if (originalEpoch === undefined) delete process.env.FARM_SESSION_EPOCH;
        else process.env.FARM_SESSION_EPOCH = originalEpoch;
        restore();
    }
});

test('currentDelivery: 账号会话代号变化后旧回执失效', () => {
    const restore = stubStore({
        accounts: [
            { id: MAIN_ID, sessionGeneration: 'gen-main-2' },
            { id: SMALL_ID, sessionGeneration: 'gen-small-2' },
        ],
    });
    const originalEpoch = process.env.FARM_SESSION_EPOCH;
    try {
        process.env.FARM_SESSION_EPOCH = 'epoch-small';
        const message = {
            targetEpoch: 'epoch-small',
            at: Date.now(),
            smallId: SMALL_ID,
            mainId: MAIN_ID,
            linkId: LINK_ID,
            smallGeneration: 'gen-small',
            mainGeneration: 'gen-main',
        };
        assert.equal(linked.currentDelivery(message, SMALL_ID), false);
    }
    finally {
        if (originalEpoch === undefined) delete process.env.FARM_SESSION_EPOCH;
        else process.env.FARM_SESSION_EPOCH = originalEpoch;
        restore();
    }
});
