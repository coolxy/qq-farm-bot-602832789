require('./helpers/isolate-data');

const assert = require('node:assert/strict');
const test = require('node:test');
const { randomUUID } = require('node:crypto');
const { EventEmitter } = require('node:events');

const { mountCommerceRoutes } = require('../dist/controllers/admin/commerce-routes');

function setup(overrides = {}) {
    const routes = new Map();
    const calls = [];
    const app = {
        get(path, handler) { routes.set(`GET ${path}`, handler); },
        post(path, handler) { routes.set(`POST ${path}`, handler); },
    };
    const provider = {
        resolveAccountId: id => id,
        getAccounts: () => ({ accounts: [{ id: 'acc' }] }),
        getRanchAutomation: async id => {
            calls.push(['getRanchAutomation', id]);
            return { ok: true, data: { revision: 3, policy: { enabled: true } } };
        },
        setRanchAutomation: async (id, value) => {
            calls.push(['setRanchAutomation', id, value]);
            return { ok: true, data: { revision: 4, policy: value } };
        },
        getRanchState: async (...args) => {
            calls.push(['getRanchState', ...args]);
            return { ok: true, data: { source: 'evolution', view: args[1], shopId: args[2], manualOpen: args[3] } };
        },
        getLegacyRanchState: async (...args) => {
            calls.push(['getLegacyRanchState', ...args]);
            return { legacy: true, view: args[1], shopId: args[2], hostGid: args[3] };
        },
        prepareRanchAction: async (...args) => {
            calls.push(['prepareRanchAction', ...args]);
            return { ok: true, data: { id: randomUUID(), action: args[1], count: 1, validForMs: 60000 } };
        },
        operateRanch: async (...args) => {
            calls.push(['operateRanch', ...args]);
            return { ok: true, data: { id: args[1], outcome: 'confirmed' } };
        },
        cancelRanchAction: async (...args) => {
            calls.push(['cancelRanchAction', ...args]);
            return { ok: true, data: { cancelled: true } };
        },
        acknowledgeRanch: async (...args) => {
            calls.push(['acknowledgeRanch', ...args]);
            return { ok: true, data: { id: args[1], outcome: 'acknowledged' } };
        },
        reconcileFeedRanch: async (...args) => {
            calls.push(['reconcileFeedRanch', ...args]);
            return { ok: true, data: { id: args[1], outcome: 'replanned' } };
        },
        getRanchFriends: async id => ({ ok: true, data: { friends: [], knownOnly: false, owner: id } }),
        getRanchFriend: async (...args) => {
            calls.push(['getRanchFriend', ...args]);
            return { ok: true, data: { host: args[1], lookup: args[2] } };
        },
        getRanchOperation: async (...args) => ({ ok: true, data: { id: args[1] } }),
        getRanchCleanOperation: async (...args) => ({ ok: true, data: { id: args[1] } }),
        reportRanchFriendPanel: async id => ({ ok: true, data: { completed: true, owner: id } }),
        prepareLegacyRanchAction: async (...args) => {
            calls.push(['prepareLegacyRanchAction', ...args]);
            return { action: args[1], label: '旧版报价', expected: { signature: 'sig' } };
        },
        operateLegacyRanch: async (...args) => {
            calls.push(['operateLegacyRanch', ...args]);
            return { status: 'confirmed', notice: '旧版操作完成' };
        },
        ...overrides,
    };
    mountCommerceRoutes(app, { provider });

    async function request(method, path, { query, body, onRequest } = {}) {
        let handler = routes.get(`${method} ${path}`);
        const params = {};
        if (!handler) {
            const targetParts = path.split('/');
            for (const [key, candidate] of routes) {
                const [candidateMethod, candidatePath] = key.split(' ');
                if (candidateMethod !== method) continue;
                const parts = candidatePath.split('/');
                if (parts.length !== targetParts.length) continue;
                const values = {};
                let matched = true;
                for (let index = 0; index < parts.length; index++) {
                    if (parts[index].startsWith(':')) values[parts[index].slice(1)] = decodeURIComponent(targetParts[index]);
                    else if (parts[index] !== targetParts[index]) { matched = false; break; }
                }
                if (matched) { handler = candidate; Object.assign(params, values); break; }
            }
        }
        assert.ok(handler, `missing route ${method} ${path}`);
        let statusCode = 200;
        let responseBody;
        const req = Object.assign(new EventEmitter(), {
            headers: { 'x-account-id': 'acc' }, params, query: query || {}, body: body || {},
        });
        const res = Object.assign(new EventEmitter(), {
            destroyed: false,
            writableEnded: false,
            status(code) { statusCode = code; return this; },
            json(value) { responseBody = value; this.writableEnded = true; return this; },
        });
        onRequest?.(req, res);
        await handler(req, res);
        return { status: statusCode, body: responseBody };
    }
    return { request, calls };
}

test('evolution 牧场接口直接返回服务端确认链结果，不再包第二层 data', async () => {
    const { request, calls } = setup();
    const automation = await request('GET', '/api/ranch/automation');
    assert.equal(automation.status, 200);
    assert.deepEqual(automation.body, { ok: true, data: { revision: 3, policy: { enabled: true } } });
    assert.equal(automation.body.data.ok, undefined);

    const state = await request('GET', '/api/ranch/state', {
        query: { view: 'overview', shopId: '6', manualOpen: '1' },
    });
    assert.equal(state.status, 200);
    assert.deepEqual(state.body, { ok: true, data: { source: 'evolution', view: 'overview', shopId: 6, manualOpen: true } });
    assert.deepEqual(calls.find(row => row[0] === 'getRanchState').slice(1), ['acc', 'overview', 6, true]);
});

test('旧版页面仍走 3007 原生 /api/ranch 与报价签名接口，兼容 hostGid 与 console 视图', async () => {
    const { request, calls } = setup();
    const legacy = await request('GET', '/api/ranch', {
        query: { view: 'console', shopId: '5', hostGid: '123456' },
    });
    assert.equal(legacy.status, 200);
    assert.deepEqual(legacy.body, {
        ok: true,
        data: { legacy: true, view: 'console', shopId: 5, hostGid: '123456' },
    });

    const quote = await request('POST', '/api/ranch/harvest/quote', {
        body: { ranchId: '11', animalId: '7' },
    });
    assert.equal(quote.status, 200);
    assert.equal(quote.body.ok, true);
    assert.equal(quote.body.data.action, 'harvest');
    assert.equal(quote.body.data.expected.signature, 'sig');
    assert.deepEqual(calls.find(row => row[0] === 'prepareLegacyRanchAction').slice(1), [
        'acc', 'harvest', { ranchId: '11', animalId: '7' },
    ]);

    const operated = await request('POST', '/api/ranch/harvest', {
        body: { ranchId: '11', animalId: '7', expected: { signature: 'sig' } },
    });
    assert.equal(operated.status, 200);
    assert.deepEqual(operated.body, { ok: true, data: { status: 'confirmed', notice: '旧版操作完成' } });
});

test('确认单接口参数逐项转发，服务端业务失败保留状态码与原始错误体', async () => {
    const id = randomUUID();
    const { request, calls } = setup();
    const prepared = await request('POST', '/api/ranch/prepare', {
        body: { action: 'harvest', input: { all: true } },
    });
    assert.equal(prepared.body.ok, true);
    assert.deepEqual(calls.find(row => row[0] === 'prepareRanchAction').slice(1), [
        'acc', 'harvest', { all: true },
    ]);

    await request('POST', '/api/ranch/operate', { body: { quoteId: id } });
    await request('POST', '/api/ranch/cancel', { body: { quoteId: id } });
    await request('POST', '/api/ranch/acknowledge', { body: { operationId: id } });
    await request('POST', '/api/ranch/reconcile-feed', { body: { operationId: id } });
    assert.deepEqual(calls.filter(row => row[0] === 'operateRanch').map(row => row.slice(1)), [['acc', id]]);
    assert.deepEqual(calls.filter(row => row[0] === 'cancelRanchAction').map(row => row.slice(1)), [['acc', id]]);
    assert.deepEqual(calls.filter(row => row[0] === 'acknowledgeRanch').map(row => row.slice(1)), [['acc', id]]);
    assert.deepEqual(calls.filter(row => row[0] === 'reconcileFeedRanch').map(row => row.slice(1)), [['acc', id]]);

    const failed = setup({ getRanchState: async () => ({
        ok: false, code: 'RANCH_SCENE_RECOVERING', error: '正在恢复农场场景，请稍后刷新',
    }) });
    const response = await failed.request('GET', '/api/ranch/state');
    assert.equal(response.status, 409);
    assert.deepEqual(response.body, {
        ok: false, code: 'RANCH_SCENE_RECOVERING', error: '正在恢复农场场景，请稍后刷新',
    });
});

test('好友接口沿用 evolution GID 校验并返回原始好友快照', async () => {
    const { request, calls } = setup();
    const friends = await request('GET', '/api/ranch/friends');
    assert.deepEqual(friends.body, { ok: true, data: { friends: [], knownOnly: false, owner: 'acc' } });
    const detail = await request('GET', '/api/ranch/friend', { query: { gid: '123456', lookup: '1' } });
    assert.deepEqual(detail.body, { ok: true, data: { host: '123456', lookup: true } });
    assert.deepEqual(calls.filter(row => row[0] === 'getRanchFriend').map(row => row.slice(1)), [
        ['acc', '123456', true],
    ]);

    const invalid = await request('GET', '/api/ranch/friend', { query: { gid: '0bad' } });
    assert.equal(invalid.status, 400);
    assert.equal(invalid.body.ok, false);
    assert.equal(invalid.body.code, 'INVALID_ARGUMENT');
});

test('牧场状态接口沿用 evolution 的视图与商店白名单校验', async () => {
    const { request, calls } = setup();
    for (const query of [{ view: 'bad' }, { view: 'animals', shopId: '9' }, { view: 'shop', shopId: 'abc' }]) {
        const response = await request('GET', '/api/ranch/state', { query });
        assert.equal(response.status, 400, JSON.stringify(query));
        assert.equal(response.body.code, 'INVALID_ARGUMENT');
        assert.equal(response.body.error, '牧场页面或商店参数无效');
    }
    assert.equal(calls.some(row => row[0] === 'getRanchState'), false, '非法参数不得进入游戏请求');
});

test('operate 请求在回包前中断时撤销未发送确认单且不再写响应', async () => {
    let release;
    let startedResolve;
    const started = new Promise(resolve => { startedResolve = resolve; });
    const { request, calls } = setup({
        operateRanch: async () => {
            startedResolve();
            await new Promise(resolve => { release = resolve; });
            return { ok: true, data: { outcome: 'confirmed' } };
        },
    });
    let req;
    let res;
    const id = randomUUID();
    const pending = request('POST', '/api/ranch/operate', {
        body: { quoteId: id },
        onRequest(nextReq, nextRes) { req = nextReq; res = nextRes; },
    });
    await started;
    res.destroyed = true;
    req.emit('aborted');
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls.filter(row => row[0] === 'cancelRanchAction').map(row => row.slice(1)), [['acc', id]]);

    release();
    const response = await pending;
    assert.equal(response.body, undefined, '连接已中断时不能再写回包');
    assert.equal(calls.filter(row => row[0] === 'cancelRanchAction').length, 1, 'aborted 与 close 不能重复撤销');
});
