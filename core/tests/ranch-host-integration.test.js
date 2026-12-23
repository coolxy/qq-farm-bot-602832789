require('./helpers/isolate-data');

const assert = require('node:assert/strict');
const test = require('node:test');

const rosterEvents = require('../dist/services/friend/roster-events');
const { createDataProvider } = require('../dist/runtime/data-provider');

test('好友名册快照把大农场摘要和重名过滤搭车送给牧场巡查', () => {
    rosterEvents.resetForTest();
    const snapshots = [];
    const removed = [];
    const stopSnapshot = rosterEvents.onRanchRosterSnapshot(snapshot => snapshots.push(snapshot));
    const stopRemoved = rosterEvents.onFriendRemoved(gid => removed.push(gid));
    try {
        const snapshot = rosterEvents.recordRosterReply({ game_friends: [
            { gid: '10001', name: '阿明', level: '30', big_farm_status: { can_steal: true, can_help: true, steal_lot_count: 2 } },
            { gid: '10002', name: '小小农夫', level: '1' },
            { gid: '10003', remark: '小号', level: '10', big_farm_status: { can_help: true } },
        ] });
        assert.deepEqual(snapshot.gids, [10001, 10002, 10003]);
        assert.deepEqual(snapshot.ranchExcluded, [10002]);
        assert.deepEqual(snapshot.names, { 10001: '阿明', 10002: '小小农夫', 10003: '小号' });
        assert.deepEqual(snapshot.ranchSummaries['10001'], { canSteal: true, canHelp: true, stealLots: 2 });
        assert.deepEqual(snapshot.ranchSummaries['10003'], { canSteal: false, canHelp: true });
        assert.equal(snapshots.length, 1);
        assert.equal(snapshots[0], snapshot);
        assert.equal(rosterEvents.getRosterSnapshot(), snapshot);

        rosterEvents.forgetRemovedFriend('10001');
        assert.deepEqual(removed, [10001]);
        assert.deepEqual(rosterEvents.getRosterSnapshot().gids, [10002, 10003]);
        assert.equal(rosterEvents.getRosterSnapshot().ranchSummaries['10001'], undefined);
    }
    finally {
        stopSnapshot();
        stopRemoved();
        rosterEvents.resetForTest();
    }
});

test('worker 侧好友回包接入名册事件，删除好友会同步清掉牧场提示', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const api = fs.readFileSync(path.join(__dirname, '../src/services/friend/api.ts'), 'utf8');
    const gidManager = fs.readFileSync(path.join(__dirname, '../src/services/friend/gid-manager.ts'), 'utf8');
    const ranchService = fs.readFileSync(path.join(__dirname, '../src/evolution-ranch/ranch-service.js'), 'utf8');
    assert.match(api, /const reply = await fetchAllFriends\(forceSync, priority\);[\s\S]{0,180}rosterEvents\.recordRosterReply\(reply\)/);
    assert.match(api, /const reply = types\.DelFriendReply\.decode\(replyBody\);[\s\S]{0,120}rosterEvents\.forgetRemovedFriend\(numericGid\)/);
    assert.match(gidManager, /require\('\.\/roster-events'\)\.forgetRemovedFriend\(gid\)/);
    // E HEAD 用 setRanchRosterListener 订阅名册（本地 roster-events 内部转发到 onRanchRosterSnapshot）。
    assert.match(ranchService, /friendApi\.setRanchRosterListener\(snapshot => instance\?\.observeRoster\(snapshot\)\)/);
    assert.match(ranchService, /snapshot\?\.ranchExcluded/);
});

test('主进程保存 evolution 自动化后同步旧策略原文、扁平开关并广播配置版本', async () => {
    const calls = [];
    const store = {
        setRanchPolicyState(accountId, state) { calls.push(['setRanchPolicyState', accountId, state]); },
        applyConfigSnapshot(patch, options) { calls.push(['applyConfigSnapshot', patch, options]); },
    };
    const provider = createDataProvider({
        workers: {},
        globalLogs: [],
        accountLogs: [],
        store,
        getAccounts: () => ({ accounts: [{ id: 'acc' }] }),
        callWorkerApi: async (accountId, method, value) => {
            calls.push(['worker', accountId, method, value]);
            return {
                ok: true,
                data: {
                    revision: 5, cursor: 2, day: '2026-12-19', usage: { 'place:60001': '1' },
                    policy: {
                        enabled: true, harvest: true, produce: true, clean: true, tasks: true,
                        friendSteal: true, friendClean: true, marketEnabled: true, marketDungLimit: 2,
                        marketItemIds: ['80011'], shopId: '5', currencyId: '1007',
                        upgradeAdditional: [], stockBudgetMode: 'live',
                    },
                },
            };
        },
        buildDefaultStatus: () => ({}),
        normalizeStatusForPanel: data => data,
        filterLogs: list => list,
        addAccountLog: () => {},
        nextConfigRevision: () => 77,
        broadcastConfigToWorkers: accountId => calls.push(['broadcast', accountId]),
        buildConfigSnapshotForAccount: () => ({}),
        startWorker: () => true,
        stopWorker: () => {},
        restartWorker: () => {},
    });
    const result = await provider.setRanchAutomation('acc', { enabled: true });
    assert.equal(result.ok, true);
    assert.equal(result.configRevision, 77);
    assert.equal(calls[0][0], 'worker');
    assert.equal(calls[0][2], 'setRanchAutomation');
    const policySave = calls.find(row => row[0] === 'setRanchPolicyState');
    assert.equal(policySave[1], 'acc');
    assert.equal(policySave[2].revision, 5);
    assert.equal(policySave[2].usage['place:60001'], '1');
    const switches = calls.find(row => row[0] === 'applyConfigSnapshot');
    assert.equal(switches[1].automation.ranch_friend_steal, true);
    assert.equal(switches[1].automation.ranch_market_organic_poop, true);
    assert.deepEqual(calls.find(row => row[0] === 'broadcast'), ['broadcast', 'acc']);
});

test('evolution 自动化保存失败时不改写本地策略、不递增版本也不广播', async () => {
    const calls = [];
    const failure = { ok: false, code: 'RANCH_INVALID_ARGUMENT', error: '自动化设置无效' };
    const provider = createDataProvider({
        workers: {},
        globalLogs: [],
        accountLogs: [],
        store: {
            setRanchPolicyState(accountId, state) { calls.push(['setRanchPolicyState', accountId, state]); },
            applyConfigSnapshot(patch, options) { calls.push(['applyConfigSnapshot', patch, options]); },
        },
        getAccounts: () => ({ accounts: [{ id: 'acc' }] }),
        callWorkerApi: async () => failure,
        buildDefaultStatus: () => ({}),
        normalizeStatusForPanel: data => data,
        filterLogs: list => list,
        addAccountLog: () => {},
        nextConfigRevision: () => { calls.push(['nextConfigRevision']); return 99; },
        broadcastConfigToWorkers: accountId => calls.push(['broadcast', accountId]),
        buildConfigSnapshotForAccount: () => ({}),
        startWorker: () => true,
        stopWorker: () => {},
        restartWorker: () => {},
    });
    const result = await provider.setRanchAutomation('acc', { enabled: true });
    assert.equal(result, failure);
    assert.deepEqual(calls, []);
});
