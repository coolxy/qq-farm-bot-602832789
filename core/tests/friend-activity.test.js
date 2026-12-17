const test = require('node:test');
const assert = require('node:assert/strict');

const {
    noteEnterPresence,
    isFriendOnlineRecently,
    resolveFriendDisplayName,
    noteFriendName,
    resetForTest,
    ONLINE_SIGNAL_FRESH_MS,
} = require('../dist/services/friend/friend-activity');

test.beforeEach(() => {
    resetForTest();
});

test('进门回包带 host_at_home 时产生一条上线边沿', () => {
    const now = Date.now();
    const first = noteEnterPresence(1001, { basic: { gid: 1001, name: '小明' }, host_at_home: true }, now);
    assert.equal(first.atHome, true);
    assert.equal(first.onlineEdge, true, '第一次观察到在场 = 上线边沿');

    // 同一次在场再观察到，不该重复报上线。
    const second = noteEnterPresence(1001, { basic: { gid: 1001, name: '小明' }, host_at_home: true }, now + 1000);
    assert.equal(second.onlineEdge, false, '持续在场不重复报上线');
});

test('回包没有 host_at_home 字段时不当成明确离场', () => {
    // protobuf 缺省 false 不等于「明确不在场」：字段缺失时不能产生上线边沿。
    const result = noteEnterPresence(1002, { basic: { gid: 1002 } });
    assert.equal(result.atHome, false);
    assert.equal(result.onlineEdge, false);
});

test('明确不在场（host_at_home=false）不产生上线边沿', () => {
    const result = noteEnterPresence(1003, { basic: { gid: 1003 }, host_at_home: false });
    assert.equal(result.atHome, false);
    assert.equal(result.onlineEdge, false);
});

test('回包里的 basic.gid 不是本人时不采信这份在场信息', () => {
    const result = noteEnterPresence(1004, { basic: { gid: 9999 }, host_at_home: true });
    assert.equal(result.atHome, false);
    assert.equal(result.onlineEdge, false, '张冠李戴的回包不能当成上线');
});

test('上线信号在保质窗口内有效，过期后失效', () => {
    const now = Date.now();
    noteEnterPresence(1005, { basic: { gid: 1005 }, host_at_home: true }, now);
    assert.equal(isFriendOnlineRecently(1005, now + 1000), true);
    assert.equal(isFriendOnlineRecently(1005, now + ONLINE_SIGNAL_FRESH_MS + 1000), false);
});

test('在场信号过期后重新观察到在场算新的上线边沿', () => {
    const now = Date.now();
    noteEnterPresence(1006, { basic: { gid: 1006 }, host_at_home: true }, now);
    const later = noteEnterPresence(
        1006,
        { basic: { gid: 1006 }, host_at_home: true },
        now + ONLINE_SIGNAL_FRESH_MS + 1000,
    );
    assert.equal(later.onlineEdge, true, '过期后再次在场 = 新的一次上线');
});

test('好友昵称从进门回包建立，缺失时回退 GID 占位', () => {
    noteEnterPresence(1007, { basic: { gid: 1007, name: '小红' }, host_at_home: true });
    assert.equal(resolveFriendDisplayName(1007), '小红');
    // 入参已经是 GID 占位时，不该放弃运行时昵称。
    assert.equal(resolveFriendDisplayName(1007, 'GID:1007'), '小红');
    // 完全没见过的 gid 回退到 GID 占位。
    assert.equal(resolveFriendDisplayName(9999), 'GID:9999');
});

test('名单回包喂入的昵称也能被展示名解析复用', () => {
    noteFriendName(2001, '阿强');
    assert.equal(resolveFriendDisplayName(2001), '阿强');
});
