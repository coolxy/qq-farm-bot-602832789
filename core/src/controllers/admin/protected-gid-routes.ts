import type { Application } from 'express';
import type { AdminContext } from './context';
export {};

const store = require('../../models/store');

/**
 * 全局受保护 GID 名单（管理员配置）：
 * 命中名单的好友对普通用户账号禁止偷取与捣乱（帮忙类操作不受影响），
 * 管理员名下账号自动豁免。名单全局生效，上限 500 个。
 */
export function mountProtectedGidRoutes(app: Application, _ctx: AdminContext): void {
    app.get('/api/protected-gids', (_req, res) => {
        try {
            res.json({ ok: true, data: store.getProtectedGids() });
        } catch (error: any) {
            res.status(500).json({ ok: false, error: String(error?.message || '读取受保护名单失败') });
        }
    });

    app.post('/api/protected-gids', (req, res) => {
        try {
            const data = store.setProtectedGids(req.body?.gids);
            res.json({ ok: true, data });
        } catch (error: any) {
            res.status(400).json({ ok: false, error: String(error?.message || '保存受保护名单失败') });
        }
    });
}
