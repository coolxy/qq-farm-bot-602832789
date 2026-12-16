import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
export {};

/**
 * 程序更新接口（evolution 风格的 `/api/admin/program-update` 契约）。
 *
 * 与本地已有的 `/api/system-update/*` 并存，两者是**不同粒度**：
 *   - `/api/system-update/*`：面板作业视角（后台任务跑没跑完、归档、回滚、Docker 助手）；
 *   - `/api/program-update/*`：阶段视角（这次更新走到哪一步、能不能开始、官方最新是哪个版本）。
 *
 * 保留两套是因为本地版的作业视角更细（多出归档回滚与容器助手），evolution 的阶段视角
 * 更适合做一张一眼看懂的卡片。两套读同一个 `core/runtime/program-update.json`，
 * 状态不会分叉。
 *
 * 失败原因只走固定白名单：捕获到的异常只当作查表用的键，绝不把原始消息、
 * 路径、地址透给响应体或日志。
 */

const { createAuthRequired } = require('./middleware');
const programUpdate = require('../../services/program-update');

/** 失败原因 → 人话提示。没在表里的一律回落到 unknown。 */
const UPDATE_FAILURES = new Map<string, string>([
    ['check_update_first', '请先点击「检查新版本」确认有可用更新，再安装。'],
    ['update_busy', '已有一次更新正在进行，请等待本次更新完成。'],
    ['untrusted_update_source', '程序来源不在受信任名单内，已停止自动更新；请核对当前部署的来源仓库。'],
    ['no_git_update_source', '当前部署没有可读取的 Git 来源，请按原安装方式更新。'],
    ['remote_unreadable', '暂时无法读取上游版本信息，请检查当前部署的 Git 访问后，再手动检查新版本。'],
    ['release_not_stable', '官方还没有发布稳定版本，暂时无法通过发布通道更新。'],
    ['program_version_invalid', '上游版本号格式无法识别，已停止更新。'],
    ['running_version_changed', '运行中的代码与检查时不一致，请重新检查更新后重试。'],
    ['upstream_changed_check_again', '上游在更新过程中发生了变化，请重新检查更新后重试。'],
    ['dependency_identity_changed', '依赖安装结果与预期不一致，已停止更新。'],
    ['manual_update_only', '当前部署方式不支持在面板里一键更新，请按原安装方式更新，或在宿主机执行更新助手命令。'],
    ['apply_failed', '更新未完成，已保留当前运行状态与详细记录。'],
    ['unknown', '无法确认本次操作结果，请保留当前服务，先刷新状态并查看本机日志，不要重复安装。'],
]);

/** 正在进行的阶段：这些阶段里不能重复发起更新。 */
const ACTIVE_PHASES = programUpdate.ACTIVE_PHASES;

function rejectUpdateAction(res: Response, action: string, error: any): void {
    let reason = 'unknown';
    try {
        const message = error?.reason || error?.message;
        if (typeof message === 'string' && UPDATE_FAILURES.has(message)) reason = message;
    }
    catch {
        // 异常对象畸形也必须落到固定兜底文案。
    }
    res.status(409).json({ ok: false, reason, error: UPDATE_FAILURES.get(reason) });
}

function mountProgramUpdateRoutes(app: Application, ctx: AdminContext): void {
    const service = ctx.systemUpdate;

    if (!service || !service.programUpdate) {
        app.get('/api/program-update', (_req: Request, res: Response) => {
            res.status(503).json({
                ok: false,
                error: '在线更新服务未初始化',
                code: 'SERVICE_UNAVAILABLE',
                update: null,
            });
        });
        return;
    }

    const updater = service.programUpdate;
    // 阶段机本身不携带敏感信息，但仍然挂上管理端鉴权：更新是特权操作。
    app.use('/api/program-update', createAuthRequired(ctx));

    app.get('/api/program-update', async (_req: Request, res: Response) => {
        try {
            res.json({ ok: true, update: await updater.publicState(), access: { canUpdate: true } });
        }
        catch {
            res.status(500).json({ ok: false, error: '无法读取版本更新状态' });
        }
    });

    app.post('/api/program-update/check', async (_req: Request, res: Response) => {
        try {
            await updater.check();
            res.json({ ok: true, update: await updater.publicState(), access: { canUpdate: true } });
        }
        catch (error: any) {
            rejectUpdateAction(res, 'check', error);
        }
    });

    app.post('/api/program-update/install', async (_req: Request, res: Response) => {
        try {
            // 先推进阶段机（会做「有没有先检查过」「是不是已有更新在跑」两道校验），
            // 再交给本地的作业执行器真正干活。
            updater.begin();
            const result = await service.applyUpdate({ pullFirst: true });
            res.json({
                ok: true,
                update: await updater.publicState(),
                job: result?.job || null,
                access: { canUpdate: true },
            });
        }
        catch (error: any) {
            // begin() 已经把阶段推到 queued，执行器失败后必须落回终态，
            // 否则阶段机永远停在活动阶段：卡片会一直转、前端也会一直禁用按钮。
            try {
                if (ACTIVE_PHASES.has(updater.readPhase()))
                    updater.finish(false, error?.reason || 'apply_failed');
            }
            catch {
                // 阶段机写失败不该盖掉真正的失败原因。
            }
            rejectUpdateAction(res, 'install', error);
        }
    });
}

module.exports = { mountProgramUpdateRoutes };
