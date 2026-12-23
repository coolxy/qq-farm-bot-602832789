// 本地服务 → E 证据采集器 deps 的形状适配。
// E 的采集器默认读 E 版服务（getEmailSnapshot 等）并直连部分 proto；本地服务结构不同，
// 这里把本地只读接口映射成采集器期望的形状，使 邮箱/任务/图鉴/商城 四个来源在本地也能读到真实数据。
// 全部为只读快照，不写奖励、不改账号。
const digest = value => require('node:crypto').createHash('sha256').update(JSON.stringify(value)).digest('hex');

async function emails() {
    const raw = await require('./email').getEmailOverview();
    const fetchedAt = Number(raw && raw.fetchedAt) > 0 ? Number(raw.fetchedAt) : Date.now();
    const boxes = {};
    for (const box of [1, 2]) {
        const row = (Array.isArray(raw && raw.boxes) ? raw.boxes : []).find(b => Number(b && b.boxType) === box) || {};
        boxes[box] = row.ok === true
            ? {
                ok: true,
                fetchedAt,
                total: Number(row.total) || 0,
                claimable: Number(row.claimable) || 0,
                idHashes: (Array.isArray(row.emails) ? row.emails : [])
                    .map(mail => String((mail && mail.id) || '')).filter(Boolean),
            }
            : { status: 'error', errorClass: String(row.error || 'read_failed') };
    }
    return { fetchedAt, boxes };
}

async function tasks() {
    const reply = await require('./task').getTaskInfo();
    const info = (reply && reply.task_info) || {};
    const arr = value => (Array.isArray(value) ? value : []);
    return {
        task_info: {
            tasks: arr(info.tasks),
            growth_tasks: arr(info.growth_tasks),
            daily_tasks: arr(info.daily_tasks),
            actives: arr(info.actives).slice(0, 100).map(active => ({
                type: active && active.type,
                rewards: arr(active && active.rewards).slice(0, 100)
                    .map(reward => ({ point_id: reward && reward.point_id, status: reward && reward.status })),
            })),
        },
    };
}

async function illustrated() {
    const snap = await require('./illustrated').getIllustratedSnapshot();
    const items = [];
    for (const book of [snap && snap.crop, snap && snap.mutant]) {
        for (const item of (book && Array.isArray(book.items) ? book.items : [])) {
            const seedId = Number(item && (item.seedId ?? item.seed_id ?? item.id)) || 0;
            if (seedId <= 0) continue;
            items.push({ seed_id: seedId, has_reward: item.canClaim === true || item.has_reward === true });
        }
    }
    const hasLevelReward = (snap && snap.crop && snap.crop.claimable === true)
        || (snap && snap.mutant && snap.mutant.claimable === true);
    return { items, has_level_reward: hasLevelReward };
}

async function mall() {
    const catalog = await require('./commerce').getMallCatalog(1, 0);
    const goods = Array.isArray(catalog && catalog.goods) ? catalog.goods : [];
    return goods.map(good => ({
        goods_id: Number(good && good.id) || 0,
        is_free: !!(good && good.isFree === true),
        enabled: !(good && good.available === false),
    }));
}

function evidenceDeps() {
    return { emails, tasks, illustrated, mall };
}

module.exports = { evidenceDeps };
