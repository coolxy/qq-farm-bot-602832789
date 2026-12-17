const test = require('node:test');
const assert = require('node:assert/strict');

const governor = require('../dist/utils/request-governor');

const {
    checkRequest,
    recordRosterRead,
    releaseRosterRead,
    setRosterSize,
    getRosterSize,
    getRosterReadLane,
    totalBudgetForRoster,
    rosterLimit,
    resetGovernor,
    getRequestProfile,
} = governor;

test.beforeEach(() => {
    resetGovernor();
});

test('名单读分道：农场与牧场各占一份单接口额度', () => {
    const farm = rosterLimit('farm');
    const ranch = rosterLimit('ranch');
    assert.ok(farm >= 1);
    assert.ok(ranch >= 1);
    // 农场向上取整、牧场向下取整，两边合起来正好一份单接口额度。
    assert.equal(farm + ranch, 60, '两通道合起来正好一份单接口额度');
    assert.equal(farm, 30);
    assert.equal(ranch, 30);
});

test('名单读识别：只有好友服务的名单方法才分道', () => {
    // 非名单方法不分道
    assert.equal(getRosterReadLane('gamepb.farmpb.FarmService', 'Harvest'), undefined);
    // 好友服务的非名单方法也不分道
    assert.equal(getRosterReadLane('gamepb.friendpb.FriendService', 'HelpWater'), undefined);
    // 名单方法分道（解码失败时保守归农场）
    assert.equal(getRosterReadLane('gamepb.friendpb.FriendService', 'GetAll', new Uint8Array()), 'farm');
    assert.equal(getRosterReadLane('gamepb.friendpb.FriendService', 'GetGameFriends', new Uint8Array()), 'farm');
});

test('通道分额打满后拦截同通道名单读，另一通道不受影响', () => {
    const limit = rosterLimit('farm');
    // 先把农场通道占满。
    for (let i = 0; i < limit; i += 1)
        recordRosterRead('gamepb.friendpb.FriendService', 'GetAll', 'farm', 'auto');

    const blocked = checkRequest('gamepb.friendpb.FriendService', 'GetAll', Date.now(), {
        requestClass: 'auto',
        rosterLane: 'farm',
    });
    assert.equal(blocked.allowed, false, '农场通道打满后应拦截');
    assert.equal(blocked.reason, 'budget_method');

    const ranch = checkRequest('gamepb.friendpb.FriendService', 'GetAll', Date.now(), {
        requestClass: 'auto',
        rosterLane: 'ranch',
    });
    assert.equal(ranch.allowed, true, '牧场通道独立，不受农场通道影响');
    ranch.release?.();
});

test('在途预留：放行后立刻占住通道名额，回包释放前别人仍被拦', () => {
    const limit = rosterLimit('ranch');
    // 占到只剩一个名额。
    for (let i = 0; i < limit - 1; i += 1)
        recordRosterRead('gamepb.friendpb.FriendService', 'GetAll', 'ranch', 'auto');

    const first = checkRequest('gamepb.friendpb.FriendService', 'GetAll', Date.now(), {
        requestClass: 'auto',
        rosterLane: 'ranch',
    });
    assert.equal(first.allowed, true, '还有名额时放行');
    assert.equal(typeof first.release, 'function', '放行时必须给出发放函数');

    // 在途名额已占满 → 第二个应被拦，尽管窗口内还没记账。
    const second = checkRequest('gamepb.friendpb.FriendService', 'GetAll', Date.now(), {
        requestClass: 'auto',
        rosterLane: 'ranch',
    });
    assert.equal(second.allowed, false, '在途名额也算占用');

    // 回包后释放 → 又能放行。
    first.release?.();
    const third = checkRequest('gamepb.friendpb.FriendService', 'GetAll', Date.now(), {
        requestClass: 'auto',
        rosterLane: 'ranch',
    });
    assert.equal(third.allowed, true, '释放后应恢复放行');
    third.release?.();
});

test('非名单读不占通道名额，也不给释放函数', () => {
    const result = checkRequest('gamepb.farmpb.FarmService', 'Harvest', Date.now(), {
        requestClass: 'auto',
    });
    assert.equal(result.allowed, true);
    assert.equal(result.release, undefined);
});

test('好友名单规模上报后，总预算按规模浮额度', () => {
    assert.equal(getRosterSize(), 0);
    assert.equal(setRosterSize(200), true);
    assert.equal(getRosterSize(), 200);
    // 200 位好友 → 每 100 位额外放行 20 → +40。
    const base = 1000;
    assert.equal(totalBudgetForRoster(base, 200), 1040);
    assert.equal(totalBudgetForRoster(base, 0), base);
});

test('总预算有上限，不会被超大名单撑爆', () => {
    assert.ok(totalBudgetForRoster(1000, 100000) <= 10000);
});

test('画像输出带出两条通道的读统计', () => {
    recordRosterRead('gamepb.friendpb.FriendService', 'GetAll', 'farm', 'auto');
    recordRosterRead('gamepb.friendpb.FriendService', 'GetAll', 'ranch', 'auto');
    const profile = getRequestProfile(Date.now());
    assert.ok(profile.rosterReads, '画像要带 rosterReads');
    assert.equal(profile.rosterReads.farm.count, 1);
    assert.equal(profile.rosterReads.ranch.count, 1);
    assert.equal(profile.rosterReads.farm.limit, rosterLimit('farm'));
    assert.equal(profile.rosterReads.ranch.limit, rosterLimit('ranch'));
    assert.equal(profile.rosterSize, 0);
});

test('释放函数只释放一次，重复调用不报错', () => {
    const result = checkRequest('gamepb.friendpb.FriendService', 'GetAll', Date.now(), {
        requestClass: 'auto',
        rosterLane: 'farm',
    });
    assert.equal(result.allowed, true);
    result.release?.();
    result.release?.();
    // 重复释放后通道仍可用。
    const next = checkRequest('gamepb.friendpb.FriendService', 'GetAll', Date.now(), {
        requestClass: 'auto',
        rosterLane: 'farm',
    });
    assert.equal(next.allowed, true);
    next.release?.();
});
