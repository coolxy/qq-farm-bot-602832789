/**
 * 微信扫码登录（evolution 版方案 · 应用宝单渠道）。
 *
 * 用例蓝本：qq-farm-evolution/core/test/wx-qr-rescan.test.js 中的 service / qr-registration 部分，
 * 改为直接 require 编译产物并替换 global.fetch / qr-registration 导出。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');

const qrRegistration = require('../dist/services/wx-login/qr-registration');
const { WxLoginService, WX_LOGIN_CHANNEL, WX_LOGIN_PROVIDER, loginBufferHostAppId } = require('../dist/services/wx-login/service');

/** loginBuffer 是 base64 protobuf，field 3 声明宿主 AppID。 */
function makeLoginBuffer(hostAppId = 'wxd44977328b36e647') {
    const id = Buffer.from(hostAppId, 'utf8');
    return Buffer.concat([Buffer.from([0x1A, id.length]), id]).toString('base64');
}

function reply(body, status = 200, cookiePairs = []) {
    const headers = new Headers();
    for (const value of cookiePairs) headers.append('set-cookie', value);
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
}

async function withFetch(fetch, run) {
    const originalFetch = global.fetch;
    globalThis.fetch = fetch;
    try {
        return await run();
    } finally {
        globalThis.fetch = originalFetch;
    }
}

/** 替换编译产物里的 registerQrSession 导出（service 在调用时才读该属性）。 */
async function withRegistration(registration, run, onRegister) {
    const original = qrRegistration.registerQrSession;
    qrRegistration.registerQrSession = async () => { onRegister?.(); return registration; };
    try {
        return await run();
    } finally {
        qrRegistration.registerQrSession = original;
    }
}

const bufferOk = (buffer = 'fixture-buffer') => reply({ code: 0, ext_info: { list_s: { login_buffer: { value: [buffer] } } } });

test('渠道表只剩应用宝一项，默认渠道与之相同', () => {
    assert.equal(WX_LOGIN_PROVIDER, 'appstore');
    assert.equal(WX_LOGIN_CHANNEL.id, WX_LOGIN_PROVIDER);
    assert.equal(WX_LOGIN_CHANNEL.label, '应用宝');
    assert.equal(WX_LOGIN_CHANNEL.can_refresh, true);
    assert.equal(WX_LOGIN_CHANNEL.available, true);
    assert.equal(WX_LOGIN_CHANNEL.host_app_id, 'wxd44977328b36e647');
    const src = require('node:fs').readFileSync(require('node:path').resolve(__dirname, '../src/controllers/admin/wx-login-routes.ts'), 'utf8');
    assert.match(src, /channels: \[WX_LOGIN_CHANNEL\], default_channel: WX_LOGIN_PROVIDER/);
    assert.match(src, /该扫码渠道已移除，请使用应用宝扫码/);
    for (const removed of ['gameassist', 'ldplayer', 'syzs_oauth', 'ldmnq']) {
        assert.equal(src.includes(removed), false, `${removed} 不应再出现在路由里`);
    }
});

test('扫码 confirm 缓冲阶段临时失败重试不重放 OAuth，成功后重复 confirm 零请求', async () => {
    let callbacks = 0;
    let buffers = 0;
    await withFetch(async url => {
        if (String(url).includes('pcyyb_oauth?')) {
            callbacks += 1;
            return reply({}, 200, ['openid=fixture-openid', 'accesstoken=fixture-access', 'refreshtoken=fixture-refresh']);
        }
        buffers += 1;
        return buffers === 1 ? reply({}, 503) : bufferOk();
    }, async () => {
        const svc = new WxLoginService();
        const session = { channel: 'appstore', state: 'a'.repeat(32), guid: 'a'.repeat(32), uuid: 'u', cookies: new Map(), oauthCode: 'fixture-oauth' };
        await assert.rejects(svc.confirm(session), /HTTP 503/);
        assert.equal(session.oauthCallbackComplete, true);
        const result = await svc.confirm(session);
        assert.equal(result.loginBuffer, 'fixture-buffer');
        assert.equal(result.credential.wxLoginProvider, 'appstore');
        assert.equal(result.credential.wxLoginGuid, 'a'.repeat(32));
        assert.equal(result.credential.hostAppId, '');
        await svc.confirm(session);
        assert.equal(callbacks, 1);
        assert.equal(buffers, 2);
    });
});

test('OAuth 回调结果未知时不得重复消费一次性 code', async () => {
    let calls = 0;
    await withFetch(async () => { calls += 1; throw new Error('fixture transport timeout'); }, async () => {
        const svc = new WxLoginService();
        const session = { guid: 'a'.repeat(32), cookies: new Map(), oauthCode: 'fixture-oauth' };
        await assert.rejects(svc.confirm(session), /网络异常/);
        await assert.rejects(svc.confirm(session), /重新获取二维码/);
        assert.equal(calls, 1);
    });
});

test('OAuth 回调在 302 已设置凭据时直接换取缓冲，不访问会返回 403 的落地页', async () => {
    const calls = [];
    await withFetch(async (url, options) => {
        const { pathname } = new URL(url);
        calls.push(pathname);
        if (pathname.endsWith('/pcyyb_oauth')) {
            assert.equal(options.headers.get('Cookie'), `guid=${'a'.repeat(32)}`);
            const response = reply({}, 302, ['openid=fixture-openid', 'accesstoken=fixture-access']);
            response.headers.set('Location', '/forbidden');
            return response;
        }
        if (pathname === '/forbidden') return reply({}, 403);
        assert.match(options.headers.get('Cookie'), /openid=fixture-openid/);
        return bufferOk();
    }, async () => {
        const svc = new WxLoginService();
        const session = { guid: 'a'.repeat(32), cookies: new Map(), oauthCode: 'fixture-oauth' };
        assert.deepEqual(await svc.exchangeLoginBuffer(session), { openid: 'fixture-openid', loginBuffer: 'fixture-buffer' });
        assert.deepEqual(calls, ['/pc_yyb/pcyyb_oauth', '/pc_yyb_auth/pcyyb_get_wx_login_buffer_auth']);
    });
});

test('真正拒绝或缺少新凭据的 OAuth 回调不会发送换缓冲请求', async () => {
    for (const status of [302, 403]) {
        let calls = 0;
        await withFetch(async () => {
            calls++;
            return reply({ msg: 'fixture-private-upstream' }, status, status === 403
                ? ['openid=fixture-openid', 'accesstoken=fixture-access'] : []);
        }, async () => {
            const svc = new WxLoginService();
            const session = { guid: 'a'.repeat(32), cookies: new Map([['openid', 'stale'], ['accesstoken', 'stale']]), oauthCode: 'fixture-oauth' };
            await assert.rejects(svc.confirm(session), error => error.wxStage === 'oauth_callback'
                && error.wxCode === status && /重新获取二维码/.test(error.message) && !error.message.includes('fixture-private'));
            await assert.rejects(svc.confirm(session), /重新获取二维码/);
            assert.equal(calls, 1);
        });
    }
});

test('未注册扫码会话不发回调，回调拒绝时只保留状态和数字业务码', async () => {
    let callbackCount = 0;
    await withFetch(async () => {
        callbackCount++;
        return reply({ code: -107, msg: 'private-fixture' }, 403);
    }, async () => {
        const svc = new WxLoginService();
        await assert.rejects(svc.confirm({ cookies: new Map(), oauthCode: 'fixture' }), /重新获取二维码/);
        assert.equal(callbackCount, 0);
        await assert.rejects(svc.confirm({ cookies: new Map(), oauthCode: 'fixture', guid: 'c'.repeat(32) }),
            e => e.upstreamCode === -107 && e.wxCode === 403 && !e.message.includes('private-fixture'));
        assert.equal(callbackCount, 1);
    });
});

test('微信扫码从取码到授权回调使用同一注册会话，微信 cookie 不会交给应用宝，昵称签名用空 key', async () => {
    const guid = 'b'.repeat(32);
    const phases = [];
    let released = 0;
    const registration = { guid, active: () => true, release() { released++; } };
    await withRegistration(registration, () => withFetch(async (url, init = {}) => {
        const { pathname, searchParams } = new URL(url);
        phases.push(pathname);
        if (pathname === '/connect/qrconnect') {
            assert.equal(searchParams.get('state'), guid);
            assert.equal(searchParams.get('appid'), 'wxd44977328b36e647');
            return reply('/connect/qrcode/fixture-image', 200, ['wx=private-cookie']);
        }
        if (pathname === '/connect/qrcode/fixture-image') return reply('image');
        if (pathname === '/connect/l/qrconnect') return new Response('window.wx_errcode=405;window.wx_code="fixture";');
        if (pathname.endsWith('/pcyyb_oauth')) {
            const headers = init.headers;
            assert.equal(headers.get('Cookie'), `guid=${guid}`);
            assert.equal(headers.get('Ual-Access-Guid'), guid);
            assert.match(headers.get('User-Agent'), /^YYBAppClient\//);
            assert.equal(new URL(headers.get('Referer')).hostname, 'open.weixin.qq.com');
            assert.equal(searchParams.get('state'), guid);
            assert.equal(searchParams.get('code'), 'fixture');
            assert.equal(init.redirect, 'manual');
            return reply({}, 302, ['openid="fresh"', 'accesstoken="fresh-access"', 'refreshtoken="fresh-refresh"']);
        }
        if (pathname.endsWith('/pcyyb_get_user_info')) {
            const headers = init.headers;
            const timestamp = headers.get('Ual-Access-Timestamp');
            const nonce = headers.get('Ual-Access-Nonce');
            assert.equal(headers.get('Ual-Access-Openid'), 'fresh');
            assert.equal(headers.get('Ual-Access-Access-Token'), 'fresh-access');
            assert.equal(headers.get('Ual-Access-Signature'), crypto.createHash('md5').update(`${timestamp}${nonce}`).digest('hex'));
            return reply({ code: 0, nick_name: 'wechat-nickname' });
        }
        assert.equal(String(init.headers?.get?.('Cookie') || '').includes('wx='), false, '微信 Cookie 不能交给应用宝');
        return bufferOk('fixture-buffer');
    }, async () => {
        const svc = new WxLoginService();
        const { session, qr } = await svc.createQrSession();
        assert.equal(qr.toString(), 'image');
        assert.equal(session.channel, 'appstore');
        assert.equal(session.registration, registration);
        assert.equal(await svc.poll(session), 'authorized');
        const result = await svc.confirm(session);
        assert.equal(result.openid, 'fresh');
        assert.equal(result.refreshtoken, 'fresh-refresh');
        assert.equal(result.accesstoken, 'fresh-access');
        assert.equal(result.expires_in, 7200);
        assert.ok(result.expires_at > Date.now());
        assert.equal(await svc.poll(session), 'authorized');
        assert.equal(session.oauthCode, undefined);
        assert.equal((await svc.fetchUserInfo(session)).nick_name, 'wechat-nickname');
        assert.deepEqual(phases, ['register', '/connect/qrconnect', '/connect/qrcode/fixture-image',
            '/connect/l/qrconnect', '/pc_yyb/pcyyb_oauth', '/pc_yyb_auth/pcyyb_get_wx_login_buffer_auth', '/pc_yyb/pcyyb_get_user_info']);
        assert.equal(released, 1, '注册长连接在回调结束时释放一次');
        svc.destroy(session);
        assert.equal(session.guid, undefined);
        assert.equal(session.loginBuffer, undefined);
    }), () => phases.push('register'));
});

test('每次扫码先注册独立会话，完成后主动关闭，断线、超时与迟到响应都不放行', async () => {
    const { registerQrSession } = qrRegistration;
    const ids = new Set();
    for (const event of ['pong', 'pong', 'close', 'error', 'timeout', 'early']) {
        const socket = new EventEmitter();
        let sent;
        let stops = 0;
        socket.terminate = () => { stops++; };
        socket.ping = (body) => { sent = JSON.parse(body); };
        const next = registerQrSession({ connect(url) {
            assert.equal(new URL(url).hostname, 'yybadaccessuse.3g.qq.com');
            return socket;
        }, timeoutMs: event === 'timeout' ? 8 : 1000 });
        if (event === 'early') socket.emit('pong');
        socket.emit('open');
        if (event !== 'timeout' && event !== 'early') socket.emit(event);
        if (event === 'pong') {
            const registration = await next;
            const id = registration.guid;
            assert.equal(stops, 0);
            registration.release();
            registration.release();
            assert.match(id, /^[a-f0-9]{32}$/);
            assert.deepEqual(sent, { guid: id, type: 2 });
            ids.add(id);
        } else {
            await assert.rejects(next, error => error.wxStage === 'qr_registration');
        }
        socket.emit('pong');
        assert.equal(stops, 1);
    }
    assert.equal(ids.size, 2);
});

test('建码失败时释放注册会话；注册连接断开后 poll 与回调都拒绝', async () => {
    let released = 0;
    const registration = { guid: 'd'.repeat(32), active: () => true, release() { released++; } };
    await withRegistration(registration, () => withFetch(async () => reply('', 500), async () => {
        await assert.rejects(new WxLoginService().createQrSession(), /HTTP 500/);
    }));
    assert.equal(released, 1);

    const inactive = { guid: 'd'.repeat(32), active: () => false, release() {} };
    const svc = new WxLoginService();
    const session = { channel: 'appstore', state: inactive.guid, guid: inactive.guid, uuid: 'u', cookies: new Map(), registration: inactive };
    await assert.rejects(svc.poll(session), error => error.wxStage === 'qr_registration');
    session.oauthCode = 'c';
    await assert.rejects(svc.confirm(session), error => error.wxStage === 'qr_registration');
});

test('refreshLoginBuffer：刷新成功再换缓冲；换缓冲失败时把已轮换的新 token 挂到 error.rotated', async () => {
    const refreshOk = () => reply({ code: 0, user_info: { access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 3600 } });
    await withFetch(async url => String(url).includes('pcyyb_refresh_token_auth') ? refreshOk() : bufferOk('rotated-buffer'), async () => {
        const result = await new WxLoginService().refreshLoginBuffer({ openid: 'o', refreshtoken: 'r', accesstoken: 'a', wxLoginProvider: 'appstore' });
        assert.equal(result.refreshtoken, 'new-refresh');
        assert.equal(result.accesstoken, 'new-access');
        assert.equal(result.loginBuffer, 'rotated-buffer');
        assert.equal(result.expires_in, 3600);
    });
    await withFetch(async url => String(url).includes('pcyyb_refresh_token_auth') ? refreshOk() : reply({ code: -1 }), async () => {
        await assert.rejects(new WxLoginService().refreshLoginBuffer({ openid: 'o', refreshtoken: 'r', accesstoken: 'a' }), error => {
            assert.equal(error.wxStage, 'login_buffer');
            assert.equal(error.rotated.refreshtoken, 'new-refresh');
            assert.equal(error.rotated.accesstoken, 'new-access');
            assert.equal(error.rotated.expires_in, 3600);
            return true;
        });
    });
    await withFetch(async () => reply({ code: -109, msg: 'RefreshToken empty token' }), async () => {
        await assert.rejects(new WxLoginService().refreshLoginBuffer({ openid: 'o', refreshtoken: 'r' }), error => {
            assert.equal(error.wxStage, 'refresh_token');
            assert.equal(error.rotated, undefined);
            return true;
        });
        await assert.rejects(new WxLoginService().refreshLoginBuffer({ openid: 'o' }), /重新扫码登录/);
    });
    // 刷新请求体必须是 camelCase（snake_case 会被网关判成 refreshtoken 为空）
    await withFetch(async (url, init) => {
        const body = JSON.parse(init.body);
        assert.deepEqual(body.userInfo, { openId: 'o', refreshToken: 'r', accessToken: 'a', loginType: 'WX' });
        assert.match(init.headers.get('Ual-Access-Signature'), /^[a-f0-9]{32}$/);
        return refreshOk();
    }, async () => {
        const result = await new WxLoginService().refreshOAuthToken({ openid: 'o', refreshtoken: 'r', accesstoken: 'a' });
        assert.equal(result.refreshtoken, 'new-refresh');
        assert.equal(result.loginBuffer, '');
    });
});

test('refresh_token_auth 回 -109 时回退到 check_login（business pc_yyb、空签名 key），都拒绝才算失效', async () => {
    const seen = [];
    await withFetch(async (url, init) => {
        const pathname = new URL(url).pathname;
        const headers = init.headers;
        const timestamp = headers.get('Ual-Access-Timestamp');
        const nonce = headers.get('Ual-Access-Nonce');
        if (pathname.endsWith('/pcyyb_refresh_token_auth')) {
            seen.push(['refresh_token_auth', headers.get('Ual-Access-Businessid'), headers.get('Ual-Access-Signature')]);
            assert.equal(headers.get('Ual-Access-Signature'), crypto.createHash('md5').update(`${init.body}${timestamp}wgrdg373hy26ww2${nonce}`).digest('hex'));
            return reply({ code: -109, msg: 'RefreshToken empty token' });
        }
        if (pathname.endsWith('/pcyyb_check_login')) {
            seen.push(['check_login', headers.get('Ual-Access-Businessid'), headers.get('Ual-Access-Signature')]);
            assert.equal(headers.get('Ual-Access-Businessid'), 'pc_yyb');
            assert.equal(headers.get('Ual-Access-Signature'), crypto.createHash('md5').update(`${init.body}${timestamp}${nonce}`).digest('hex'));
            return reply({ code: 0, user_info: { access_token: 'fallback-access', refresh_token: 'fallback-refresh', expires_in: 1800 } });
        }
        return bufferOk('fallback-buffer');
    }, async () => {
        const result = await new WxLoginService().refreshLoginBuffer({ openid: 'o', refreshtoken: 'r', accesstoken: 'a' });
        assert.equal(result.refreshtoken, 'fallback-refresh');
        assert.equal(result.loginBuffer, 'fallback-buffer');
        assert.equal(result.expires_in, 1800);
        assert.deepEqual(seen.map(item => item[0]), ['refresh_token_auth', 'check_login']);
    });
    // 两个端点都 -109：refresh_token 阶段失败，不换缓冲，也不挂 rotated。
    let calls = 0;
    await withFetch(async () => { calls++; return reply({ code: -109 }); }, async () => {
        await assert.rejects(new WxLoginService().refreshLoginBuffer({ openid: 'o', refreshtoken: 'r' }), error => {
            assert.equal(error.wxStage, 'refresh_token');
            assert.equal(error.wxCode, -109);
            assert.equal(error.rotated, undefined);
            return true;
        });
        assert.equal(calls, 2);
    });
});

test('loginBufferHostAppId 从顶层字段 3 读取宿主 AppID', () => {
    assert.equal(loginBufferHostAppId(makeLoginBuffer()), 'wxd44977328b36e647');
    assert.equal(loginBufferHostAppId(makeLoginBuffer('wx5306c5978fdb76e4')), 'wx5306c5978fdb76e4');
    assert.equal(loginBufferHostAppId(''), '');
    assert.equal(loginBufferHostAppId('not-base64!!'), '');
});
