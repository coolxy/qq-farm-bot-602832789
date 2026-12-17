const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const {
    readSessionRuntime,
    recordHostCommit,
    recordAccountHostCommit,
    getAccountHostCommit,
} = require('../dist/runtime/session-runtime');

const REPO_ROOT = path.resolve(__dirname, '../..');

test('三段版本：管理版本来自仓库 HEAD，业务版本来自协议版本号', () => {
    const runtime = readSessionRuntime('1.17.1.13', true, '', REPO_ROOT);
    assert.equal(runtime.businessCommit, '1.17.1.13');
    assert.equal(runtime.businessReady, true, '连接建立且有协议版本 = 业务就绪');
    assert.ok(runtime.managementCommit.length > 0, '管理版本应读出仓库 HEAD');
    assert.match(runtime.managementCommit, /^[a-f0-9]{40,64}$/i);
});

test('没连上或没有协议版本时业务不算就绪', () => {
    const offline = readSessionRuntime('1.17.1.13', false, '', REPO_ROOT);
    assert.equal(offline.businessReady, false, '连接断开时业务未就绪');

    const noVersion = readSessionRuntime('', true, '', REPO_ROOT);
    assert.equal(noVersion.businessReady, false, '没有协议版本时业务未就绪');
    assert.equal(noVersion.businessCommit, '');
});

test('宿主 commit 读不到时留空，不编假版本', () => {
    const runtime = readSessionRuntime('1.17.1.13', true, 'account-not-exist', REPO_ROOT);
    assert.equal(runtime.hostCommit, '', '没有登记过的账号应返回空串');
});

test('登记账号级宿主 commit 后能读回', () => {
    recordAccountHostCommit('acct-1', 'a'.repeat(40));
    assert.equal(getAccountHostCommit('acct-1'), 'a'.repeat(40));
    const runtime = readSessionRuntime('1.17.1.13', true, 'acct-1', REPO_ROOT);
    assert.equal(runtime.hostCommit, 'a'.repeat(40));
});

test('进程级宿主 commit 作为兜底', () => {
    recordHostCommit('b'.repeat(40));
    assert.equal(getAccountHostCommit(''), 'b'.repeat(40));
    assert.equal(getAccountHostCommit('never-registered'), 'b'.repeat(40), '未登记账号回退到进程级');
});

test('空 commit 不覆盖已登记的值', () => {
    recordAccountHostCommit('acct-2', 'c'.repeat(40));
    recordAccountHostCommit('acct-2', '');
    assert.equal(getAccountHostCommit('acct-2'), 'c'.repeat(40), '空值不应抹掉已有登记');
});

test('管理版本有 30 秒缓存，避免每次心跳都问 git', () => {
    const first = readSessionRuntime('1.0.0', true, '', REPO_ROOT);
    const second = readSessionRuntime('1.0.0', true, '', REPO_ROOT);
    assert.equal(first.managementCommit, second.managementCommit);
});
