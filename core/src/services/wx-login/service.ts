import crypto from 'node:crypto';
import { getNativeWxLoginCode } from './native-protocol';
import { assertRegistration, registerQrSession } from './qr-registration';
import type { QrRegistration } from './qr-registration';

/**
 * 微信扫码登录（evolution 版方案，v3.58.0 起整体替换原多渠道实现）。
 *
 * 流程与 `qq-farm-evolution/core/src/services/wx-login/service.js` 保持一致：
 * 1. 建码前先向 `wss://yybadaccessuse.3g.qq.com/pcyyb/subscribe` 注册一个 32 位 guid，
 *    并把这条连接**保持到授权回调结束**（首帧 PONG 只是确认注册，不是会话终点）；
 * 2. guid 同时作为 OAuth `state`，回调时作为 `Cookie: guid` 与 `Ual-Access-Guid` 携带；
 * 3. 回调只认一次（OAuth code 单次有效），失败后从 Cookie 续接换票据，不重放回调；
 * 4. 票据 / 刷新 / 用户信息全部走应用宝 `yybadaccess.3g.qq.com` 接口。
 *
 * 原腾讯手游助手、雷电模拟器渠道已移除：它们的回调同样被网关收紧，且不接入这条注册链路。
 */

const QR_CONNECT_URL = 'https://open.weixin.qq.com/connect/qrconnect';
const QR_IMAGE_BASE = 'https://open.weixin.qq.com/connect/qrcode/';
const QR_POLL_URL = 'https://long.open.weixin.qq.com/connect/l/qrconnect';
const CALLBACK_URL = 'https://yybadaccess.3g.qq.com/pc_yyb/pcyyb_oauth';
const LOGIN_BUFFER_URL = 'https://yybadaccess.3g.qq.com/pc_yyb_auth/pcyyb_get_wx_login_buffer_auth';
const REFRESH_TOKEN_URL = 'https://yybadaccess.3g.qq.com/pc_yyb_auth/pcyyb_refresh_token_auth';
const CHECK_LOGIN_URL = 'https://yybadaccess.3g.qq.com/pc_yyb/pcyyb_check_login';
const USER_INFO_URL = 'https://yybadaccess.3g.qq.com/pc_yyb/pcyyb_get_user_info';
const OAUTH_APP_ID = 'wxd44977328b36e647';
const YYB_CLIENT_UA = 'YYBAppClient/5.10.8200.6949';
const USER_AGENT = 'Mozilla/5.0';
const LOGIN_BUFFER_ACCESS_KEY = 'wgrdg373hy26ww2';
const DEFAULT_CREDENTIAL_EXPIRES_IN_SECONDS = 7200;

/** 当前唯一的扫码渠道标识：随凭据落库到账号的 wxLoginProvider。 */
export const WX_LOGIN_PROVIDER = 'appstore';
/** 下发给前端渠道下拉的渠道描述（接口形状保持不变，只保留应用宝一项）。 */
export const WX_LOGIN_CHANNEL = {
    id: WX_LOGIN_PROVIDER,
    label: '应用宝',
    description: '微信扫码 · 需小游戏权限',
    can_refresh: true,
    host_app_id: OAUTH_APP_ID,
    available: true,
} as const;

export type ScanStatus = 'waiting' | 'scanned' | 'authorized' | 'cancelled' | 'expired';

/** 微信授权凭据：续期只需要 refreshtoken + openid，loginBuffer 用于换游戏登录 Code。 */
export interface WxCredential {
    openid: string;
    refreshtoken: string;
    accesstoken: string;
    loginBuffer: string;
    expires_in: number;
    expires_at: number;
    refreshedAt: number;
}

/** 一次扫码会话。cookies 是回调 / 取票据期间的会话 Cookie（按 Map 保存，回调只带 guid）。 */
export interface WxLoginSession {
    /** 固定为 appstore；保留字段名是为了让路由与 QQ 推送重登流程沿用旧读取方式。 */
    channel: typeof WX_LOGIN_PROVIDER;
    /** OAuth state，即注册得到的 32 位 guid。 */
    state: string;
    uuid: string;
    guid: string;
    cookies: Map<string, string>;
    /** 贯穿整个扫码流程的长连接注册，回调结束后释放。 */
    registration?: QrRegistration;
    oauthCode?: string;
    oauthCallbackAttempted?: boolean;
    oauthCallbackComplete?: boolean;
    openid?: string;
    nickname?: string;
    accesstoken?: string;
    refreshtoken?: string;
    loginType?: string;
    credentialExpiresIn?: number;
    credentialExpiresAt?: number;
    refreshTokenObservedAt?: number;
    loginBuffer?: string;
    /** 以下为路由 /code 接口直接读取的旧字段名，confirm() 成功后同步填充。 */
    expires_in?: number;
    expires_at?: number;
    hostAppId?: string;
}

function asRecord(value: unknown): Record<string, any> {
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {};
}

function cookieHeader(cookies: Map<string, string>): string {
    return Array.from(cookies, ([name, value]) => `${name}=${value}`).join('; ');
}

function storeCookies(cookies: Map<string, string>, headers: Headers): void {
    const headerValue = headers.get('set-cookie');
    const extendedHeaders = headers as any;
    const values: string[] = typeof extendedHeaders.getSetCookie === 'function'
        ? extendedHeaders.getSetCookie()
        : headerValue ? [headerValue] : [];
    for (const value of values) {
        const pair = value.split(';', 1)[0].trim();
        const separator = pair.indexOf('=');
        if (separator > 0) {
            cookies.set(pair.slice(0, separator), pair.slice(separator + 1).trim().replace(/^"([^"]*)"$/, '$1'));
        }
    }
}

/** 微信 / 应用宝接口请求：手动跟随同源跳转，跨站跳转直接拒绝，Cookie 由调用方的 Map 保存。 */
async function request(url: string, cookies: Map<string, string>, init: RequestInit = {}, timeout = 35_000): Promise<{
    status: number;
    body: Buffer;
    headers: Headers;
    url: string;
}> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
        let currentUrl = url;
        let method = init.method || 'GET';
        let body = init.body as any;
        for (let redirects = 0; redirects <= 5; redirects++) {
            const headers = new Headers(init.headers);
            if (!headers.has('User-Agent')) headers.set('User-Agent', USER_AGENT);
            if (cookies.size && !headers.has('Cookie')) headers.set('Cookie', cookieHeader(cookies));
            const response = await fetch(currentUrl, { ...init, method, body, headers, redirect: 'manual', signal: controller.signal });
            storeCookies(cookies, response.headers);
            const location = response.headers.get('location');
            if (init.redirect === 'manual' || response.status < 300 || response.status >= 400 || !location) {
                return { status: response.status, body: Buffer.from(await response.arrayBuffer()), headers: response.headers, url: currentUrl };
            }
            const next = new URL(location, currentUrl);
            if (next.origin !== new URL(currentUrl).origin) {
                throw new Error('微信登录请求发生跨站跳转，请重新获取二维码');
            }
            currentUrl = next.toString();
            if (response.status === 303 || (response.status === 301 || response.status === 302) && method === 'POST') {
                method = 'GET';
                body = undefined;
            }
        }
        throw new Error('Too many redirects while contacting WeChat');
    } finally {
        clearTimeout(timer);
    }
}

function positiveSeconds(value: unknown, fallback = DEFAULT_CREDENTIAL_EXPIRES_IN_SECONDS): number {
    const seconds = Number.parseInt(String(value ?? ''), 10);
    return Number.isFinite(seconds) && seconds > 0 ? seconds : fallback;
}

function pickLoginBuffer(data: Record<string, any>): string {
    const snake = asRecord(asRecord(asRecord(data.ext_info).list_s).login_buffer).value;
    const camel = asRecord(asRecord(asRecord(data.extInfo).listS).loginBuffer).value;
    const value = (Array.isArray(snake) ? snake[0] : undefined)
        || (Array.isArray(camel) ? camel[0] : undefined)
        || '';
    return typeof value === 'string' ? value : '';
}

/** 换 loginBuffer 的请求体与 UAL 签名头（应用宝票据与刷新接口共用同一签名口令）。 */
function ualSignedHeaders(payload: string, business = 'pc_yyb_auth', accessKey = LOGIN_BUFFER_ACCESS_KEY): Record<string, string> {
    const timestamp = String(Date.now());
    const nonce = String(crypto.randomInt(1000, 10000));
    const signature = crypto.createHash('md5').update(`${payload}${timestamp}${accessKey}${nonce}`).digest('hex');
    return {
        'Content-Type': 'application/json',
        'Ual-Access-Businessid': business,
        'Ual-Access-Timestamp': timestamp,
        'Ual-Access-Nonce': nonce,
        'Ual-Access-Signature': signature,
    };
}

/**
 * token 滚动端点的回退顺序（沿用本地版经验）：`refresh_token_auth` 对部分账号回 -109 时，
 * `check_login`（business pc_yyb、空签名 key）仍能续；两者都拒绝才算刷新令牌失效。
 */
const TOKEN_REFRESH_ENDPOINTS: ReadonlyArray<{ url: string; business: string; accessKey: string }> = [
    { url: REFRESH_TOKEN_URL, business: 'pc_yyb_auth', accessKey: LOGIN_BUFFER_ACCESS_KEY },
    { url: CHECK_LOGIN_URL, business: 'pc_yyb', accessKey: '' },
];

function parseTokenInfo(data: Record<string, any>): Record<string, any> {
    return asRecord(data.user_info || data.userInfo || asRecord(data.data).user_info || asRecord(data.data).userInfo);
}

/** 按回退顺序请求 token 滚动；返回第一个非 -109 的回包（全部 -109 时返回最后一个）。 */
async function requestTokenRefresh(
    input: { openid: string; refreshtoken: string; accesstoken: string; cookies: Map<string, string> },
): Promise<{ status: number; data: Record<string, any> }> {
    const payload = JSON.stringify({ userInfo: { openId: input.openid, refreshToken: input.refreshtoken, accessToken: input.accesstoken || '', loginType: 'WX' } });
    let last: { status: number; data: Record<string, any> } = { status: 0, data: {} };
    for (const endpoint of TOKEN_REFRESH_ENDPOINTS) {
        const response = await request(endpoint.url, input.cookies, {
            method: 'POST',
            body: payload,
            headers: {
                ...ualSignedHeaders(payload, endpoint.business, endpoint.accessKey),
                // 显式携带当前账号凭据，避免依赖仅存在于扫码进程的 Cookie。
                'Cookie': `openid=${input.openid}; accesstoken=${input.accesstoken || ''}; refreshtoken=${input.refreshtoken}`,
            },
        });
        const data = response.status >= 200 && response.status < 300 ? asRecord(JSON.parse(response.body.toString('utf8'))) : {};
        last = { status: response.status, data };
        if (response.status < 200 || response.status >= 300) throw new Error(`Unable to refresh WeChat token (HTTP ${response.status})`);
        if (data.code !== -109) return last;
    }
    return last;
}

function attachRotatedCredentials(error: unknown, refreshToken: string, accessToken: string, lifetime: Record<string, unknown> = {}): Error & Record<string, any> {
    const credentialError: any = error instanceof Error ? error : new Error(String(error));
    credentialError.refreshtoken = refreshToken;
    credentialError.accesstoken = accessToken;
    credentialError.credentialExpiresAt = Number(lifetime.credentialExpiresAt) || 0;
    credentialError.credentialExpiresIn = Number(lifetime.credentialExpiresIn) || 0;
    credentialError.refreshTokenRotated = lifetime.refreshTokenRotated === true;
    credentialError.tokenRefreshSucceeded = true;
    return credentialError;
}

function credentialResponseError(stage: string, data: Record<string, any>): Error & Record<string, any> {
    const rawCode = data.code;
    const code = (typeof rawCode === 'number' || (typeof rawCode === 'string' && /^-?\d+$/.test(rawCode))) && Number.isSafeInteger(Number(rawCode))
        ? Number(rawCode) : null;
    // 只保留阶段与数字业务码：上游报文可能回显凭据。
    const reason = code === 40188 ? 'invalid scope' : 'credential response rejected';
    const error: any = new Error(`WeChat ${stage} failed: code=${code ?? 'unknown'} ${reason}`);
    error.wxStage = stage;
    error.wxCode = code;
    return error;
}

/** 从 loginBuffer 顶层字段 3 读取宿主 AppID（格式固定，手写解析避免依赖字段顺序）。 */
export function loginBufferHostAppId(loginBuffer: string): string {
    if (!loginBuffer) return '';
    let raw: Buffer;
    try {
        raw = Buffer.from(loginBuffer, 'base64');
    } catch {
        return '';
    }
    let offset = 0;
    while (offset < raw.length) {
        const tagByte = raw[offset++];
        const field = tagByte >> 3;
        const wireType = tagByte & 0x07;
        if (wireType !== 2) return '';
        let length = 0;
        let shift = 0;
        for (;;) {
            if (offset >= raw.length) return '';
            const byte = raw[offset++];
            length |= (byte & 0x7F) << shift;
            if ((byte & 0x80) === 0) break;
            shift += 7;
        }
        if (offset + length > raw.length) return '';
        const value = raw.subarray(offset, offset + length);
        offset += length;
        if (field === 3) return value.toString('utf8');
    }
    return '';
}

export class WxLoginService {
    /** 创建扫码会话：先注册 guid（长连接保持到回调结束），再取二维码。 */
    async createQrSession(): Promise<{ session: WxLoginSession; qr: Buffer }> {
        const registration = await registerQrSession();
        try {
            const result = await this.requestQrImage(registration.guid);
            result.session.registration = registration;
            assertRegistration(result.session);
            return result;
        } catch (error) {
            registration.release();
            throw error;
        }
    }

    async requestQrImage(guid: string): Promise<{ session: WxLoginSession; qr: Buffer }> {
        const cookies = new Map<string, string>();
        const params = new URLSearchParams({
            appid: OAUTH_APP_ID,
            redirect_uri: `${CALLBACK_URL}?login_type=WX`,
            response_type: 'code',
            scope: 'snsapi_login,snsapi_runtime_pcsdk',
            state: guid,
            fast_login: '1',
            self_redirect: 'true',
        });
        const page = await request(`${QR_CONNECT_URL}?${params}`, cookies);
        if (page.status < 200 || page.status >= 300) {
            throw new Error(`Unable to create WeChat QR session (HTTP ${page.status})`);
        }
        const uuid = /\/connect\/qrcode\/([^"'>\s]+)/.exec(page.body.toString('utf8'))?.[1];
        if (!uuid) throw new Error('Unable to parse the WeChat QR session');
        const qr = await request(`${QR_IMAGE_BASE}${encodeURIComponent(uuid)}`, cookies);
        if (qr.status < 200 || qr.status >= 300) {
            throw new Error(`Unable to download WeChat QR image (HTTP ${qr.status})`);
        }
        return { session: { channel: WX_LOGIN_PROVIDER, state: guid, cookies, uuid, guid }, qr: qr.body };
    }

    async poll(session: WxLoginSession): Promise<ScanStatus> {
        if (session.oauthCode || session.oauthCallbackComplete) return 'authorized';
        assertRegistration(session);
        const params = new URLSearchParams({ uuid: String(session.uuid || ''), _: String(Date.now()) });
        const response = await request(`${QR_POLL_URL}?${params}`, session.cookies, {}, 35_000);
        if (response.status < 200 || response.status >= 300) {
            throw new Error(`WeChat QR polling failed (HTTP ${response.status})`);
        }
        const body = response.body.toString('utf8');
        const errcode = /wx_errcode\s*=\s*(\d+)/.exec(body)?.[1];
        if (errcode === '408') return 'waiting';
        if (errcode === '404') return 'scanned';
        if (errcode === '403') return 'cancelled';
        if (errcode === '402') return 'expired';
        if (errcode === '405') {
            const code = /wx_code\s*=\s*["']([^"']+)["']/.exec(body)?.[1];
            if (!code) throw new Error('WeChat authorization response did not include a code');
            session.oauthCode = code;
            return 'authorized';
        }
        throw new Error('Unrecognized WeChat QR polling response');
    }

    /** 用扫码得到的授权换取 loginBuffer；成功后把路由需要的字段同步写回 session。 */
    async confirm(session: WxLoginSession): Promise<{
        openid: string;
        loginBuffer: string;
        refreshtoken: string;
        accesstoken: string;
        expires_in: number;
        expires_at: number;
        credential: Record<string, any>;
    }> {
        const result = await this.exchangeLoginBuffer(session);
        const expires_in = session.credentialExpiresIn || DEFAULT_CREDENTIAL_EXPIRES_IN_SECONDS;
        const expires_at = session.credentialExpiresAt || Date.now() + expires_in * 1000;
        const hostAppId = loginBufferHostAppId(result.loginBuffer);
        session.expires_in = expires_in;
        session.expires_at = expires_at;
        session.hostAppId = hostAppId;
        return {
            openid: result.openid,
            loginBuffer: result.loginBuffer,
            refreshtoken: session.refreshtoken || '',
            accesstoken: session.accesstoken || '',
            expires_in,
            expires_at,
            credential: {
                wxid: result.openid,
                refreshtoken: session.refreshtoken || '',
                accesstoken: session.accesstoken || '',
                loginBuffer: result.loginBuffer,
                expires_in,
                expires_at,
                wxLoginProvider: WX_LOGIN_PROVIDER,
                canRefresh: true,
                hostAppId,
                wxLoginGuid: session.guid || '',
            },
        };
    }

    /** evolution 的 confirm：回调只走一次，之后从 Cookie 续接换票据。 */
    async exchangeLoginBuffer(session: WxLoginSession): Promise<{ openid: string; loginBuffer: string }> {
        if (session.loginBuffer && session.openid) return { openid: session.openid, loginBuffer: session.loginBuffer };
        if (!session.oauthCallbackComplete) {
            if (session.oauthCallbackAttempted || !/^[a-f0-9]{32}$/.test(session.guid || '')) {
                throw Object.assign(new Error('扫码授权会话已失效，请重新获取二维码'), { wxStage: 'oauth_callback' });
            }
            if (!session.oauthCode) throw new Error('Waiting for scan authorization');
            // OAuth code 单次有效：换票据失败时从 Cookie 续接，绝不重放已消费的授权回调。
            assertRegistration(session);
            session.oauthCallbackAttempted = true;
            const guid = session.guid;
            const params = new URLSearchParams({ login_type: 'WX', code: session.oauthCode, state: guid });
            session.oauthCode = undefined;
            // 回调可能在跳转中下发凭据，落地页与换票据无关，不能把 Cookie 带过去。
            const cookies = new Map<string, string>([['guid', guid]]);
            const callback = await request(`${CALLBACK_URL}?${params}`, cookies, {
                redirect: 'manual',
                headers: {
                    'User-Agent': YYB_CLIENT_UA,
                    'Referer': `${new URL(QR_CONNECT_URL).origin}/`,
                    'Ual-Access-Guid': guid,
                },
            }).catch(() => {
                throw Object.assign(new Error('微信授权兑换网络异常，请重新获取二维码'), { wxStage: 'oauth_callback' });
            }).finally(() => session.registration?.release());
            const openid = cookies.get('openid');
            const accessToken = cookies.get('accesstoken');
            if (callback.status < 200 || callback.status >= 400 || !openid || !accessToken) {
                let upstreamCode: number | undefined;
                try {
                    const { code } = JSON.parse(callback.body.toString('utf8'));
                    if (Number.isInteger(code) && Math.abs(code) <= 999999) upstreamCode = code;
                } catch { /* 错误里绝不包含响应原文或凭据。 */ }
                throw Object.assign(new Error(callback.status >= 400
                    ? `微信授权兑换失败（HTTP ${callback.status}），请重新获取二维码并在微信内确认`
                    : '微信授权兑换未返回凭据，请重新获取二维码并在微信内确认'), {
                    wxStage: 'oauth_callback', wxCode: callback.status, upstreamCode,
                });
            }
            session.cookies = cookies;
            session.openid = openid;
            session.accesstoken = accessToken;
            session.refreshtoken = session.cookies.get('refreshtoken') || '';
            session.loginType = session.cookies.get('logintype') || 'WX';
            session.credentialExpiresIn = positiveSeconds(session.cookies.get('expires_in'));
            session.credentialExpiresAt = Date.now() + session.credentialExpiresIn * 1000;
            session.oauthCallbackComplete = true;
        }
        const openid = session.openid!;
        const accessToken = session.accesstoken!;
        const refreshToken = session.refreshtoken || '';
        const loginType = session.loginType || 'WX';
        const expiresIn = session.credentialExpiresIn;
        const credentialExpiresAt = session.credentialExpiresAt;
        const payload = JSON.stringify({
            extInfo: {
                listS: { unionid: { value: [openid] }, user_id: { value: [openid] }, access_token: { value: [accessToken] } },
                listI: { user_type: { value: [0] } },
            },
        });
        const response = await request(LOGIN_BUFFER_URL, session.cookies, { method: 'POST', body: payload, headers: ualSignedHeaders(payload) });
        if (response.status < 200 || response.status >= 300) {
            throw new Error(`Unable to obtain WeChat login buffer (HTTP ${response.status})`);
        }
        const data = asRecord(JSON.parse(response.body.toString('utf8')));
        const loginBuffer = data.code === 0 ? pickLoginBuffer(data) : '';
        if (typeof loginBuffer !== 'string' || !loginBuffer) throw credentialResponseError('login_buffer', data);
        session.cookies.clear();
        session.openid = openid;
        session.accesstoken = accessToken;
        session.refreshtoken = refreshToken;
        session.loginBuffer = loginBuffer;
        session.loginType = loginType;
        session.credentialExpiresIn = expiresIn;
        session.credentialExpiresAt = credentialExpiresAt;
        session.refreshTokenObservedAt = refreshToken ? Date.now() : 0;
        return { openid, loginBuffer };
    }

    async fetchUserInfo(session: WxLoginSession): Promise<Record<string, any>> {
        if (!session || !session.openid || !session.accesstoken) throw new Error('登录会话未确认，无法获取用户信息');
        const timestamp = String(Date.now());
        const nonce = String(crypto.randomInt(1000, 10000));
        // pcyyb_get_user_info 的签名 key 为空串：md5(ts + "" + nonce)
        const signature = crypto.createHash('md5').update(`${timestamp}${nonce}`).digest('hex');
        const response = await request(USER_INFO_URL, session.cookies, {
            headers: {
                'Ual-Access-Access-Token': session.accesstoken,
                'Ual-Access-Login-Type': '2',
                'Ual-Access-Openid': session.openid,
                'Ual-Access-Businessid': 'pc_yyb',
                'Ual-Access-Guid': session.guid || 'web',
                'Ual-Access-Nonce': nonce,
                'Ual-Access-Requestid': String(crypto.randomInt(1000, 10000)),
                'Ual-Access-Signature': signature,
                'Ual-Access-Timestamp': timestamp,
            },
        }, 4000);
        if (response.status < 200 || response.status >= 300) throw new Error(`Unable to fetch WeChat user info (HTTP ${response.status})`);
        return asRecord(JSON.parse(response.body.toString('utf8')));
    }

    async issueCode(session: WxLoginSession | Pick<WxLoginSession, 'loginBuffer'>, appId: string, accountId?: string): Promise<string> {
        if (!session.loginBuffer) throw new Error('WeChat login session has not been confirmed');
        return getNativeWxLoginCode(session.loginBuffer, appId, accountId ? { accountId: String(accountId) } : {});
    }

    /**
     * evolution 的续期：刷新 token（滚动凭证，成功即生效）→ 立即交给调用方落库 → 再换新 loginBuffer。
     * 换票据失败时，把已轮换的新 token 挂在 error 上，调用方必须持久化。
     */
    async refreshSessionCredentials(
        session: Pick<WxLoginSession, 'openid' | 'refreshtoken' | 'accesstoken'> & { cookies?: Map<string, string>; loginBuffer?: string },
        options: { onCredentialsRefreshed?: (patch: any) => Promise<void> | void; shouldContinue?: () => boolean } = {},
    ): Promise<{
        loginBuffer: string;
        refreshtoken: string;
        accesstoken: string;
        credentialExpiresAt: number;
        credentialExpiresIn: number;
        refreshTokenRotated: boolean;
    }> {
        if (!session || !session.openid || !session.refreshtoken) throw new Error('缺少刷新凭证（refreshtoken），请重新扫码登录');
        const cookies = session.cookies || new Map<string, string>();
        // 字段必须 camelCase（refreshTokenRequest：userInfo/openId/refreshToken/accessToken/loginType），
        // 用 snake_case 服务器解析不到 refreshtoken → code=-109 "RefreshToken empty token"
        const { data } = await requestTokenRefresh({ openid: session.openid, refreshtoken: session.refreshtoken, accesstoken: session.accesstoken || '', cookies });
        if (data.code !== 0) throw credentialResponseError('refresh_token', data);
        const info = parseTokenInfo(data);
        const accessToken = String(info.access_token || info.accessToken || info.accesstoken || '');
        const refreshToken = String(info.refresh_token || info.refreshToken || info.refreshtoken || session.refreshtoken);
        const expiresIn = positiveSeconds(info.expires_in || info.expiresIn);
        const credentialExpiresAt = Date.now() + expiresIn * 1000;
        const refreshTokenRotated = refreshToken !== String(session.refreshtoken || '');
        if (!accessToken) throw new Error('WeChat token refresh response missing access_token');
        // refresh token 是滚动凭证：刷新成功后旧 token 立即失效，后续换 Buffer 即使失败，
        // 调用方也必须持久化这里的新 token，避免下一次使用旧 token 永久陷入 40030。
        session.accesstoken = accessToken;
        session.refreshtoken = refreshToken;
        if (typeof options.onCredentialsRefreshed === 'function') {
            await options.onCredentialsRefreshed({
                refreshtoken: refreshToken,
                accesstoken: accessToken,
                credentialExpiresAt,
                credentialExpiresIn: expiresIn,
                refreshTokenRotated,
            });
        }
        if (typeof options.shouldContinue === 'function' && !options.shouldContinue()) throw new Error('微信更新准备已取消');
        const lbPayload = JSON.stringify({
            extInfo: {
                listS: { unionid: { value: [session.openid] }, user_id: { value: [session.openid] }, access_token: { value: [accessToken] } },
                listI: { user_type: { value: [0] } },
            },
        });
        try {
            const lbResp = await request(LOGIN_BUFFER_URL, cookies, {
                method: 'POST',
                body: lbPayload,
                headers: {
                    ...ualSignedHeaders(lbPayload),
                    'Cookie': `openid=${session.openid}; accesstoken=${accessToken}; refreshtoken=${refreshToken}`,
                },
            });
            if (lbResp.status < 200 || lbResp.status >= 300) throw new Error(`Unable to obtain WeChat login buffer (HTTP ${lbResp.status})`);
            const lbData = asRecord(JSON.parse(lbResp.body.toString('utf8')));
            const loginBuffer = lbData.code === 0 ? pickLoginBuffer(lbData) : '';
            if (typeof loginBuffer !== 'string' || !loginBuffer) throw credentialResponseError('login_buffer', lbData);
            session.loginBuffer = loginBuffer;
            return { loginBuffer, refreshtoken: refreshToken, accesstoken: accessToken, credentialExpiresAt, credentialExpiresIn: expiresIn, refreshTokenRotated };
        } catch (error) {
            const credentialError = attachRotatedCredentials(error, refreshToken, accessToken, {
                credentialExpiresAt, credentialExpiresIn: expiresIn, refreshTokenRotated,
            });
            credentialError.wxStage = 'login_buffer';
            throw credentialError;
        }
    }

    /**
     * 只滚 OAuth token，不取 loginBuffer（后台保活走这条）。
     * 刷新成功后旧 refresh token 立即失效，调用方必须持久化返回的新 token。
     */
    async refreshOAuthToken(input: { openid?: string; refreshtoken?: string; accesstoken?: string; provider?: string; wxLoginProvider?: string }): Promise<WxCredential> {
        const openid = String(input?.openid || '').trim();
        const refreshtoken = String(input?.refreshtoken || '').trim();
        const accesstoken = String(input?.accesstoken || '').trim();
        if (!openid || !refreshtoken) throw new Error('缺少刷新凭证（refreshtoken），请重新扫码登录');
        const { data } = await requestTokenRefresh({ openid, refreshtoken, accesstoken, cookies: new Map<string, string>() });
        if (data.code !== 0) {
            const error: any = new Error(`微信授权续期失败：code=${String(data.code)} msg=${String(data.msg || '未知错误')}`);
            error.wxStage = 'refresh_token';
            throw error;
        }
        const info = parseTokenInfo(data);
        const nextAccessToken = String(info.access_token || info.accessToken || info.accesstoken || '');
        const nextRefreshToken = String(info.refresh_token || info.refreshToken || info.refreshtoken || refreshtoken);
        if (!nextAccessToken) throw new Error('微信授权续期响应缺少 access_token');
        const expires_in = positiveSeconds(info.expires_in ?? info.expiresIn ?? data.expires_in ?? data.expiresIn);
        const refreshedAt = Date.now();
        return { openid, refreshtoken: nextRefreshToken, accesstoken: nextAccessToken, loginBuffer: '', expires_in, expires_at: refreshedAt + expires_in * 1000, refreshedAt };
    }

    /**
     * 用 refreshtoken 续期微信授权，换回新的 accessToken 与 loginBuffer。
     * refresh token 是滚动凭证：刷新成功后旧 token 立即失效，换 Buffer 失败时新 token 挂在 error.rotated 上，
     * 由 wx-credential.ts 落盘。
     */
    async refreshLoginBuffer(input: { openid?: string; refreshtoken?: string; accesstoken?: string; provider?: string; wxLoginProvider?: string }): Promise<WxCredential> {
        const session = {
            openid: String(input?.openid || '').trim(),
            refreshtoken: String(input?.refreshtoken || '').trim(),
            accesstoken: String(input?.accesstoken || '').trim(),
            cookies: new Map<string, string>(),
        };
        const refreshedAt = Date.now();
        try {
            const result = await this.refreshSessionCredentials(session);
            return {
                openid: session.openid,
                refreshtoken: result.refreshtoken,
                accesstoken: result.accesstoken,
                loginBuffer: result.loginBuffer,
                expires_in: result.credentialExpiresIn,
                expires_at: result.credentialExpiresAt,
                refreshedAt,
            };
        } catch (error: any) {
            if (error && error.tokenRefreshSucceeded) {
                error.rotated = {
                    refreshtoken: error.refreshtoken,
                    accesstoken: error.accesstoken,
                    expires_in: error.credentialExpiresIn,
                    expires_at: error.credentialExpiresAt,
                    refreshedAt,
                };
            }
            throw error;
        }
    }

    destroy(session: WxLoginSession): void {
        session.registration?.release();
        session.registration = undefined;
        session.cookies?.clear();
        session.oauthCode = undefined;
        session.guid = undefined;
        session.oauthCallbackComplete = false;
        session.oauthCallbackAttempted = false;
        session.openid = undefined;
        session.nickname = undefined;
        session.accesstoken = undefined;
        session.refreshtoken = undefined;
        session.loginBuffer = undefined;
        session.loginType = undefined;
        session.credentialExpiresAt = undefined;
        session.credentialExpiresIn = undefined;
        session.refreshTokenObservedAt = undefined;
        session.expires_in = undefined;
        session.expires_at = undefined;
        session.hostAppId = undefined;
    }
}
