export {};
/**
 * 联动偷取：大号按小号的成熟通知，**只偷指定的成熟地块**。
 *
 * 与普通好友巡查的区别（这几点是安全要求，不是优化）：
 *   - 只偷小号通知里点名的地块，一块都不多偷；
 *   - 只偷「作物季次与小号看到的那一季完全一致」的地块；
 *   - 已经偷过的地块不再偷（服务端会记次数）；
 *   - 偷完把「哪几块偷到了、对应哪一季作物」回执给小号。
 *
 * 回执里的作物证据（crop stamp）是小号放行自己收获的唯一凭据：
 * 作物 id + 季次 + 首阶段开始时间，三者同时相同才算同一季。
 */

/** 作物证据：id / 季次 / 首阶段开始时间。同一块地重新种同一种作物，start 会变，证据即失效。 */
function cropStamp(plant: any): string {
    const started = plant?.phases?.[0]?.begin_time;
    if (![plant?.id, started].every(value => Number.isSafeInteger(Number(value)) && Number(value) > 0)) return '';
    return [String(plant.id), String(plant.season || 0), String(started)].join('/');
}

function positiveId(value: unknown): boolean {
    return Number.isSafeInteger(Number(value)) && Number(value) > 0;
}

/**
 * 从通知里解出「地块 → 作物证据」表。
 *
 * 通知格式：`landIds: number[]` + `crops: { [landId]: stamp }`。
 * 两个字段必须同时给足：只有 landIds 没有 crops 时无法确认是哪一季，
 * 一律按无效处理（宁可不去偷，也不能偷错季次的菜）。
 */
function parseReadyCrops(message: any): Map<number, string> {
    const map = new Map<number, string>();
    const landIds = Array.isArray(message?.landIds) ? message.landIds : [];
    const crops = (message?.crops && typeof message.crops === 'object') ? message.crops : {};
    for (const raw of landIds) {
        const id = Number(raw);
        if (!positiveId(id)) continue;
        const stamp = String(crops[id] ?? crops[String(id)] ?? '').trim();
        if (!stamp) continue;
        map.set(id, stamp);
    }
    return map;
}

/**
 * 从好友农场的地块快照里，挑出「符合通知要求、还没被偷过」的地块。
 *
 * @param lands       Enter 回包里的地块
 * @param wanted      地块 → 作物证据
 * @param myGid       大号自己的 GID（用来排除「我自己已经偷过」的）
 */
function pickTargetLands(lands: any[], wanted: Map<number, string>, myGid: number): number[] {
    const { parseStealerGids } = require('./farm/stealers');
    const targets: number[] = [];
    for (const land of lands || []) {
        const id = Number(land?.id);
        if (!positiveId(id)) continue;
        const stamp = wanted.get(id);
        if (!stamp) continue;
        const plant = land?.plant;
        if (!plant) continue;
        // 作物必须仍是通知里那一季，否则是新一轮种植，偷了也换不来补偿。
        if (cropStamp(plant) !== stamp) continue;
        // 服务端记录里已经有我 ⇒ 这块已经被我偷过，换不来第二次补偿。
        if (parseStealerGids(plant.stealers).includes(String(myGid))) continue;
        // 小号说成熟了，但服务端此刻说还不能偷：以服务端为准。
        if (plant.stealable === false) continue;
        targets.push(id);
    }
    return targets;
}

/**
 * 偷完之后回给大号自己的「实际偷到哪几块 + 对应证据」。
 *
 * 回包里每块地的作物可能被服务端更新过（偷完就变），所以证据取**偷之前**
 * 记录的 stamp；只有回包确认这块地确实产出了作物，才把它算作偷到。
 */
function collectHarvested(requested: number[], reply: any, wanted: Map<number, string>, myGid: number): number[] {
    const { parseStealerGids } = require('./farm/stealers');
    const returned = new Map<number, any>();
    for (const land of (reply?.land || [])) {
        const id = Number(land?.id);
        if (positiveId(id)) returned.set(id, land);
    }
    const harvested: number[] = [];
    for (const id of requested) {
        const after = returned.get(id);
        if (!after) continue;
        const plant = after?.plant;
        // 偷完之后这块地要么空了，要么作物被换掉：都算偷到了。
        // 若服务端回包里还带着「我已被记录在 stealers 里」，同样算偷到。
        const emptied = !plant || plant.id === undefined || Number(plant.id) <= 0;
        const recorded = plant ? parseStealerGids(plant.stealers).includes(String(myGid)) : false;
        if (emptied || recorded) harvested.push(id);
    }
    return harvested;
}

/**
 * 组装 Actor 回执：告诉小号「哪几块已经被大号偷过、对应哪一季作物」。
 */
function buildActorMessage(params: {
    smallId: string;
    smallGid: number;
    mainGid: number;
    linkId: string;
    landIds: number[];
    crops: Map<number, string>;
    at: number;
    sourceEpoch: string;
}): any {
    const crops: Record<string, string> = {};
    for (const id of params.landIds) {
        const stamp = params.crops.get(id);
        if (stamp) crops[String(id)] = stamp;
    }
    return {
        type: 'linked_harvest_actor',
        smallId: String(params.smallId),
        smallGid: Number(params.smallGid),
        mainGid: Number(params.mainGid),
        linkId: String(params.linkId),
        landIds: [...params.landIds],
        crops,
        at: params.at,
        sourceEpoch: String(params.sourceEpoch || ''),
    };
}

module.exports = {
    cropStamp,
    parseReadyCrops,
    pickTargetLands,
    collectHarvested,
    buildActorMessage,
};
