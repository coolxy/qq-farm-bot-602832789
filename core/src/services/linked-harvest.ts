export {};
const { parseStealerGids } = require('./farm/stealers');
const RETRY_MS = 30_000;
const MAX_MESSAGE_AGE_MS = 30_000;

function positiveId(value: unknown): boolean {
    return Number.isSafeInteger(Number(value)) && Number(value) > 0;
}

function cropStamp(plant: any): string {
    const started = plant?.phases?.[0]?.begin_time;
    if (![plant?.id, started].every(value => Number.isSafeInteger(Number(value)) && Number(value) > 0)) return '';
    return [String(plant.id), String(plant.season || 0), String(started)].join('/');
}

function isFresh(message: any, now = Date.now()): boolean {
    const at = Number(message?.at);
    return Number.isFinite(at) && at <= now && now - at <= MAX_MESSAGE_AGE_MS;
}

function isCurrentLink(smallId: string, mainId: string, linkId: string): boolean {
    if (!smallId || !mainId || !linkId) return false;
    try {
        const link = require('../models/store').getHarvestLink(smallId);
        return link?.linkId === linkId && String(link?.mainAccountId || '') === String(mainId);
    } catch {
        return false;
    }
}

/**
 * Worker 是否还活着。
 *
 * thread 运行时没有 `exitCode`（未定义），fork 运行时未退出时 `exitCode` 是 null。
 * 两种都要算「活着」——写反了会把正常 Worker 全判成已退出，联动直接失联。
 */
function isWorkerAlive(worker: any): boolean {
    if (!worker || !worker.process) return false;
    if (worker.stopping || worker.terminalHandled) return false;
    const exitCode = worker.process.exitCode;
    if (exitCode !== undefined && exitCode !== null) return false;
    // fork 模式进程真没了（send 会抛），thread 模式 threadId 还在。
    if (typeof worker.process.connected === 'boolean' && worker.process.connected === false) return false;
    return true;
}

function relayLinkedHarvest(sourceId: string, message: any, workers: Record<string, any>): boolean {
    const ready = message?.type === 'linked_harvest_ready';
    const actor = message?.type === 'linked_harvest_actor';
    if ((!ready && !actor) || !isFresh(message) || !positiveId(message.smallGid)) return false;
    const smallId = String(ready ? sourceId : message.smallId || '');
    const mainId = String(ready ? message.mainId || '' : sourceId);
    if (!isCurrentLink(smallId, mainId, String(message.linkId || ''))) return false;
    const source = workers[String(sourceId)];
    const targetId = ready ? mainId : smallId;
    const target = workers[targetId];
    if (!isWorkerAlive(source) || !isWorkerAlive(target)) return false;
    if (Number(message.at) < Number(source.startedAt || 0)) return false;
    if (String(message.sourceEpoch || '') !== String(source.sessionEpoch || '')) return false;
    const liveGid = source.status?.status?.gid || source.status?.userState?.gid;
    const expectedGid = ready ? message.smallGid : message.mainGid;
    if (!positiveId(liveGid) || String(liveGid) !== String(expectedGid)) return false;
    const link = require('../models/store').getHarvestLink(smallId);
    if (!link || link.linkId !== message.linkId || String(link.mainAccountId) !== mainId) return false;
    const accounts = require('../models/store').getAccounts().accounts || [];
    const accountById = (id: string) => accounts.find((row: any) => String(row.id) === id);
    const smallAccount = accountById(smallId);
    const mainAccount = accountById(mainId);
    if (!smallAccount || !mainAccount || smallAccount.autoLogin === false || mainAccount.autoLogin === false) return false;
    const forwarded = {
        ...message,
        smallId,
        mainId,
        targetEpoch: target.sessionEpoch,
        smallGeneration: String(smallAccount.sessionGeneration || ''),
        mainGeneration: String(mainAccount.sessionGeneration || ''),
    };
    try {
        target.process.send(forwarded);
        return true;
    } catch {
        return false;
    }
}

function currentDelivery(message: any, accountId: string, now = Date.now()): boolean {
    if (!isFresh(message, now) || String(message.targetEpoch || '') !== String(process.env.FARM_SESSION_EPOCH || '')) return false;
    if (String(message.smallId || '') !== String(accountId)) return false;
    try {
        const accounts = require('../models/store').getAccounts().accounts || [];
        const link = require('../models/store').getHarvestLink(accountId);
        if (!link || link.linkId !== message.linkId || String(link.mainAccountId || '') !== String(message.mainId || '')) return false;
        return [[message.smallId, message.smallGeneration], [message.mainId, message.mainGeneration]].every(([id, generation]) =>
            accounts.some((row: any) => String(row.id) === String(id) && row.autoLogin !== false
                && String(row.sessionGeneration || '') === String(generation || '')));
    } catch {
        return false;
    }
}

function createLinkedHarvest({ getLink = (id: string) => require('../models/store').getHarvestLink(id), now = () => Date.now(), send = (message: any) => sendToMaster(message) } = {}) {
    let actor: any = null;
    const retryAt = new Map<number, number>();
    let lastNoticeKey = '';

    async function select(accountId: string, ownGid: unknown, landIds: number[], getLands: () => Promise<any>, isMature: (plant: any) => boolean, log: (...args: any[]) => void) {
        const link = getLink(accountId);
        if (!link?.mainAccountId) {
            retryAt.clear();
            actor = null;
            lastNoticeKey = '';
            return { ids: landIds, linked: false };
        }
        const ids = [...new Set((Array.isArray(landIds) ? landIds : []).map(Number).filter(positiveId))];
        const due = ids.filter(id => !(retryAt.get(id)! > now()));
        if (!due.length) return { ids: [], linked: true, linkId: link.linkId, mainAccountId: link.mainAccountId };
        due.forEach(id => retryAt.set(id, now() + RETRY_MS));
        const snapshot = await getLands();
        const current = getLink(accountId);
        if (current?.linkId !== link.linkId || String(current?.mainAccountId || '') !== String(link.mainAccountId)) {
            return { ids: [], linked: true, linkId: link.linkId, mainAccountId: link.mainAccountId };
        }
        if (!actor || actor.linkId !== current.linkId) {
            actor = readActorFile(accountId);
        }
        const lands = new Map<number, any>(
            (snapshot?.lands || []).map((row: any) => [Number(row.id), row] as [number, any]),
        );
        const allowed: number[] = [];
        const waiting: number[] = [];
        const crops: Record<number, string> = {};
        for (const id of due) {
            const plant = lands.get(id)?.plant;
            if (!plant || !isMature(plant)) continue;
            const stamp = cropStamp(plant);
            if (stamp) crops[id] = stamp;
            if (stamp && actor && actor.linkId === current.linkId && actor.ownGid === String(ownGid)
                && positiveId(actor.mainGid) && actor.crops?.[id] === stamp
                && parseStealerGids(plant.stealers).includes(String(actor.mainGid))) {
                allowed.push(id);
            } else waiting.push(id);
        }
        if (waiting.length && positiveId(ownGid)) {
            const ready = waiting.filter(id => crops[id]);
            // 通知去重：同一批（linkId + 地块 + 作物季次）只发一次，
            // 否则每次巡田都会给小号推一遍同样的话，大号被无谓唤醒。
            const key = JSON.stringify([current.linkId, ready.map(id => [id, crops[id]])]);
            if (lastNoticeKey !== key) {
                lastNoticeKey = key;
                send({ type: 'linked_harvest_ready', mainId: String(current.mainAccountId), linkId: current.linkId,
                    at: now(), sourceEpoch: String(process.env.FARM_SESSION_EPOCH || ''), smallGid: Number(ownGid),
                    landIds: ready, crops: Object.fromEntries(ready.map(id => [id, crops[id]])) });
                log('账号联动', `等待大号确认偷取 ${ready.length} 块成熟土地`, { module: 'friend', event: '联动收菜', result: 'waiting', landIds: ready });
            }
        } else {
            lastNoticeKey = '';
        }
        return { ids: allowed, linked: true, linkId: current.linkId, mainAccountId: String(current.mainAccountId), crops };
    }

    function acceptActor(accountId: string, ownGid: unknown, message: any): boolean {
        if (!currentDelivery(message, accountId, now()) || String(message.smallGid) !== String(ownGid)
            || !positiveId(message.mainGid) || String(message.mainGid) === String(ownGid)) return false;
        const link = getLink(accountId);
        const crops = message.crops && typeof message.crops === 'object' ? message.crops : {};
        if (link?.linkId !== message.linkId || String(link?.mainAccountId || '') !== String(message.mainId || '')) return false;
        // 证据必须落到具体地块，否则「偷过」只是一句空话。
        const landIds = Array.isArray(message.landIds) ? message.landIds.map(Number).filter(positiveId) : [];
        if (!landIds.length) return false;
        const boundCrops: Record<string, string> = {};
        for (const id of landIds) {
            const stamp = String(crops[id] ?? crops[String(id)] ?? '');
            if (!stamp) return false;
            boundCrops[String(id)] = stamp;
        }
        const certificate = {
            linkId: link.linkId,
            ownGid: String(ownGid),
            mainGid: String(message.mainGid),
            crops: boundCrops,
            at: now(),
        };
        writeActorFile(accountId, certificate);
        actor = certificate;
        return true;
    }

    return {
        select,
        acceptActor,
        clearConfirmed: (ids: number[]) => ids.forEach(id => retryAt.delete(Number(id))),
        bind: (sender: (message: any) => void) => { send = sender; },
    };
}

function actorFile(accountId: string): string | null {
    const key = require('node:crypto').createHash('sha256').update(String(accountId)).digest('hex');
    // 运行时才解析 runtime-paths：测试里它常被打桩成只含 ensureDataDir 的空壳，
    // 模块加载期解构会直接抛 "getDataFile is not a function"。
    const paths = require('../config/runtime-paths');
    if (typeof paths.getDataFile !== 'function') return null;
    return paths.getDataFile(`linked-harvest/${key}.json`);
}

/** 读回执文件；没有可用路径（测试打桩）时返回 null，等同「没有回执」。 */
function readActorFile(accountId: string): any {
    const file = actorFile(accountId);
    if (!file) return null;
    return require('../services/json-db').readJsonFile(file, () => null);
}

/** 写回执文件；没有可用路径时静默跳过（内存里的 actor 仍然生效）。 */
function writeActorFile(accountId: string, certificate: any): void {
    const file = actorFile(accountId);
    if (!file) return;
    require('../services/json-db').writeJsonFileAtomic(file, certificate);
}

function sendToMaster(message: any): void {
    if (process.send) process.send(message);
    else {
        const { parentPort } = require('node:worker_threads');
        if (parentPort) parentPort.postMessage(message);
    }
}

const linkedHarvest = createLinkedHarvest();
module.exports = { RETRY_MS, cropStamp, isFresh, isCurrentLink, relayLinkedHarvest, currentDelivery, createLinkedHarvest, linkedHarvest };
