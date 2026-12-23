import type { AdminContext } from './context';
export {};

/**
 * Admin panel HTTP server orchestrator.
 * Thin wrapper that wires up Express, routes, Socket.IO, and shared context.
 */
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');

const { CONFIG, DEFAULT_ADMIN_PORT } = require('../../config/config');
const { getResourcePath, getGameConfigOverlayDir } = require('../../config/runtime-paths');
const { createModuleLogger } = require('../../services/logger');

const { createAdminContext } = require('./context');
const { mountAuthRoutes } = require('./auth-routes');
const { mountAccountRoutes } = require('./account-routes');
const { mountFarmRoutes } = require('./farm-routes');
const { mountFriendRoutes } = require('./friend-routes');
const { mountFriendItemsRoutes } = require('./friend-items-routes');
const { mountCloseFriendRoutes } = require('./close-friend-routes');
const { mountActivityCenterRoutes } = require('./activity-center-routes');
const { mountActivityCompatRoutes } = require('./activity-compat-routes');
const { mountCommerceRoutes } = require('./commerce-routes');
const { mountCareerRoutes } = require('./career-routes');
const { mountDailyEventRoutes } = require('./daily-event-routes');
const { mountPanelNotificationRoutes } = require('./panel-notification-routes');
const { mountDebugRoutes } = require('./debug-routes');
const { mountProgramUpdateRoutes } = require('./program-update-routes');
const { createUpdateExecutorService } = require('../../services/update-executor');
const { mountSmtpRoutes } = require('./smtp-routes');
const { mountGiftCodeRoutes } = require('./giftcode-routes');
const { mountGameResourceSyncRoutes } = require('./game-resource-sync-routes');
const { mountWxLoginRoutes } = require('./wx-login-routes');
const { mountQqLoginRoutes } = require('./qq-login-routes');
const {
    setupSocketIO,
    emitRealtimeStatus: _emitStatus,
    emitRealtimeLog: _emitLog,
    emitRealtimeAccountLog: _emitAccountLog,
} = require('./socket');

const adminLogger = createModuleLogger('admin');

/**
 * 会被 SPA fallback 拦下来的静态资源后缀（缺失时直接 404，不回落 index.html）。
 * 只列「浏览器按 MIME 严格校验、拿错类型会直接报错」的那些；图片/字体就算回落
 * 也只是显示不出来，不会让整页白屏，所以不在这里拦，避免误伤前端路由。
 */
const STATIC_ASSET_EXTS = new Set([
    '.js', '.mjs', '.cjs', '.css', '.map',
    '.json', '.wasm',
]);

let ctx: AdminContext | null = null;

/**
 * Express 4 不会捕获 async handler 的 Promise 拒绝。
 *
 * 后果不是「这个请求失败」，而是**整个主进程退出**：拒绝变成 unhandledRejection，
 * Node 默认以非零码结束进程，所有账号的 worker 一起掉线。实测 `/api/friend-blacklist`
 * 在 provider 返回非数组时就能一击打死服务。
 *
 * 这里在注册阶段把所有路由 handler 包一层：同步抛错和 Promise 拒绝统一转成 next(err)，
 * 再由文件末尾的 JSON 错误中间件返回 500。改动集中在一处，覆盖全部现有与将来的路由。
 */
function guardAsyncRoutes(app: any): void {
    for (const method of ['get', 'post', 'put', 'patch', 'delete', 'all']) {
        const original = app[method];
        if (typeof original !== 'function') continue;
        app[method] = function guardedRegister(routePath: any, ...handlers: any[]) {
            // `app.get('env')` 这种取设置的调用没有 handler，原样透传。
            if (handlers.length === 0) return original.call(this, routePath);
            const wrapped = handlers.map((handler: any) => {
                if (typeof handler !== 'function') return handler;
                return function guardedHandler(req: any, res: any, next: any) {
                    let result: any;
                    try {
                        result = handler(req, res, next);
                    } catch (error: any) {
                        next(error);
                        return;
                    }
                    if (result && typeof result.then === 'function') {
                        Promise.resolve(result).catch((error: any) => {
                            next(error);
                        });
                    }
                };
            });
            return original.call(this, routePath, ...wrapped);
        };
    }
}

/**
 * 在线更新服务初始化。
 *
 * 单文件打包、非 git 部署、权限受限的目录都会让初始化失败——这些是**预期内**的运行形态，
 * 不是错误。所以这里吞掉异常并返回 null，由路由层回一个「不支持在线更新」的状态，
 * 面板照常显示其它内容，不能因为一个可选功能把整个管理端拖下水。
 */
function createUpdateExecutorSafely(): any {
    try {
        return createUpdateExecutorService();
    }
    catch (err: any) {
        adminLogger.warn('system update service unavailable', { error: err?.message || String(err) });
        return null;
    }
}

function startAdminServer(dataProvider: any): void {
    if (ctx) return;

    ctx = createAdminContext(dataProvider, { systemUpdate: createUpdateExecutorSafely() });

    const app = express();
    guardAsyncRoutes(app);
    app.set('trust proxy', true);
    app.use(express.json());

    ctx.app = app;

    app.use((req: any, res: any, next: any) => {
        const allowedOrigins: string[] = CONFIG.ALLOWED_ORIGINS || ['http://localhost:5173', 'http://localhost:3000', 'http://127.0.0.1:5173'];
        const origin = req.headers.origin;

        if (origin && allowedOrigins.includes(origin)) {
            res.header('Access-Control-Allow-Origin', origin);
        } else if (!origin) {
            res.header('Access-Control-Allow-Origin', '*');
        }

        res.header('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS, PUT');
        res.header('Access-Control-Allow-Headers', 'Content-Type, x-account-id, x-admin-token, x-proxy-api-key, x-proxy-api-url, x-proxy-app-id');
        res.header('Access-Control-Allow-Credentials', 'true');
        res.header('Access-Control-Max-Age', '86400');

        if (req.method === 'OPTIONS') return res.sendStatus(200);
        next();
    });

    const webDist = path.join(__dirname, '../../../../web/dist');
    if (fs.existsSync(webDist)) {
        // 带 hash 的静态资源可以长缓存，入口 HTML 必须每次回源：在线更新之后浏览器要能
        // 立刻拿到引用新 bundle 的 index.html，否则会一直跑着刷新前的旧代码。
        app.use(express.static(webDist, {
            setHeaders: (res: any, filePath: string) => {
                if (filePath.endsWith('.html')) {
                    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
                }
            },
        }));
    } else {
        adminLogger.warn('web build not found', { webDist });
        app.get('/', (_req: any, res: any) => res.send('web build not found. Please build the web project.'));
    }
    // 官方资源热同步的覆盖层优先：新版本配置/图标落在 data/game-config-sync，
    // 命中就返回覆盖层文件，没命中再回落到内置目录。
    const overlayStaticCache = new Map<string, any>();
    app.use('/game-config', (req: any, res: any, next: any) => {
        const overlayDir = getGameConfigOverlayDir();
        if (!overlayDir || !fs.existsSync(overlayDir)) return next();
        let mw = overlayStaticCache.get(overlayDir);
        if (!mw) {
            mw = express.static(overlayDir, { maxAge: 0, dotfiles: 'ignore' });
            overlayStaticCache.set(overlayDir, mw);
        }
        return mw(req, res, next);
    });
    app.use('/game-config', express.static(getResourcePath('gameConfig')));
    // 网页产物里也带一份阶段贴图（web/dist/game-config/plant_images，由
    // web/scripts/copy-plant-images.mjs 在构建后同步）。只部署网页端、或发布包里
    // 恰好缺图时在这里兜底命中，前端引用的 URL 完全不变。
    const webConfigStaticCache = new Map<string, any>();
    app.use('/game-config', (req: any, res: any, next: any) => {
        // 本地只有单一的 webDist 目录（不做多份产物轮换）。
        const dirs = [webDist]
            .map((dir: string) => path.join(dir, 'game-config'))
            .filter((dir: string) => fs.existsSync(dir));
        for (const cached of webConfigStaticCache.keys()) {
            if (!dirs.includes(cached)) webConfigStaticCache.delete(cached);
        }
        let idx = 0;
        const step = (err?: any) => {
            if (err) return next(err);
            if (idx >= dirs.length) return next();
            const dir = dirs[idx++];
            let mw = webConfigStaticCache.get(dir);
            if (!mw) {
                mw = express.static(dir, { maxAge: 0, dotfiles: 'ignore' });
                webConfigStaticCache.set(dir, mw);
            }
            mw(req, res, step);
        };
        step();
    });

    // Mount route modules
    mountAuthRoutes(app, ctx);
    mountWxLoginRoutes(app, ctx);
    mountQqLoginRoutes(app, ctx);
    mountFarmRoutes(app, ctx);
    mountFriendRoutes(app, ctx);
    mountFriendItemsRoutes(app, ctx);
    mountCloseFriendRoutes(app, ctx);
    mountAccountRoutes(app, ctx);
    mountActivityCenterRoutes(app, ctx);
    mountActivityCompatRoutes(app, ctx);
    mountCommerceRoutes(app, ctx);
    mountCareerRoutes(app, ctx);
    mountDailyEventRoutes(app, ctx);
    mountPanelNotificationRoutes(app, ctx);
    mountDebugRoutes(app, ctx);
    mountProgramUpdateRoutes(app, ctx);
    mountSmtpRoutes(app, ctx);
    mountGiftCodeRoutes(app, ctx);
    mountGameResourceSyncRoutes(app, ctx);

    // SPA fallback
    app.get('*', (req: any, res: any) => {
        if (req.path.startsWith('/api') || req.path.startsWith('/game-config')) {
             return res.status(404).json({ ok: false, error: 'Not Found' });
        }
        /**
         * 静态资源缺失时必须 404，不能回落到 index.html。
         *
         * 首页白屏的真实成因就在这里：`web/dist` 目录存在、但某个带 hash 的 chunk 缺失时
         * （典型场景是只拷了部分产物、或换了版本只更新了 index.html），
         * 上面的 express.static 找不到文件 → 落到这里 → 返回 index.html 且 Content-Type
         * 是 text/html。浏览器做严格 MIME 检查，直接拒绝执行：
         *   Failed to load module script: Expected a JavaScript module script
         *   but the server responded with a media type of "text/html"
         * 界面一片空白，而服务端日志里一条错误都没有，排查成本极高。
         *
         * 判断口径：只对「看起来是静态资源」的路径拦，其余（/settings、/friends 这类前端路由）
         * 仍然回落 index.html，否则刷新子页面会 404。
         */
        const staticExt = path.extname(req.path).toLowerCase();
        if (staticExt && STATIC_ASSET_EXTS.has(staticExt)) {
            return res.status(404).type('text/plain').send(`static asset not found: ${req.path}`);
        }
        if (fs.existsSync(webDist)) {
            res.sendFile(path.join(webDist, 'index.html'));
        } else {
            res.status(404).send('web build not found. Please build the web project.');
        }
    });

    // 统一错误出口：上面 guardAsyncRoutes 转过来的错误最终都从这里返回。
    //
    // 需要区分两类：请求体解析失败（express.json 抛的 SyntaxError 带 status=400）
    // 是**客户端**把 JSON 拼错了，返回 500 会让人以为服务端崩了；其余才算真的
    // 服务端异常。响应头已经发出时只能断开连接，否则 Express 会抛 ERR_HTTP_HEADERS_SENT。
    app.use((err: any, _req: any, res: any, _next: any) => {
        if (res.headersSent) {
            try {
                res.end();
            } catch {
                // 连接已经断了，忽略
            }
            return;
        }
        const rawStatus = Number(err?.status ?? err?.statusCode);
        const clientStatus = Number.isInteger(rawStatus) && rawStatus >= 400 && rawStatus < 500 ? rawStatus : null;
        if (clientStatus) {
            // 不按 error 记：这类是调用方传错，不是服务异常，否则告警会被噪音淹没。
            adminLogger.warn('admin request rejected', {
                status: clientStatus,
                error: String(err?.message || err),
            });
            const message = err?.type === 'entity.too.large' ? '请求体过大' : '请求体不是合法 JSON';
            res.status(clientStatus).json({ ok: false, error: message });
            return;
        }
        adminLogger.error('admin route crashed', {
            error: String(err?.message || err),
            stack: String(err?.stack || '').split('\n').slice(0, 4).join(' | '),
        });
        res.status(500).json({ ok: false, error: String(err?.message || 'Internal Server Error') });
    });

    const port: number = CONFIG.adminPort || DEFAULT_ADMIN_PORT;
    ctx.server = app.listen(port, '0.0.0.0', () => {
        adminLogger.info('admin panel started', { url: `http://localhost:${port}`, port });
    });

    // Setup Socket.IO
    setupSocketIO(ctx);

}

function emitRealtimeStatus(accountId: string, status: any): void {
    if (!ctx) return;
    _emitStatus(ctx, accountId, status);
}

function emitRealtimeLog(entry: any): void {
    if (!ctx) return;
    _emitLog(ctx, entry);
}

function emitRealtimeAccountLog(entry: any): void {
    if (!ctx) return;
    _emitAccountLog(ctx, entry);
}

module.exports = {
    startAdminServer,
    emitRealtimeStatus,
    emitRealtimeLog,
    emitRealtimeAccountLog,
};
