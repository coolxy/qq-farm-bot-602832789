export {};
/**
 * 偷菜人（stealers）解析。
 *
 * 本地 `plantpb.proto` 把 PlantInfo.stealers（field 14）声明成 `bytes`，
 * 上游注释写的是「服务端格式不一致，需手动解析」。这里把实际线格式钉死：
 *
 *   1. 服务端发的是 **wire type 2**（length-delimited）。
 *      证据：把 field 14 声明成 `bytes` 时 protobufjs 直接抛
 *      "index out of range"；声明成 `repeated int64` 才能正常解码。
 *      而本项目的农场读地接口一直是正常的 ⇒ 服务端不可能发 unpacked varint
 *      （那样 `bytes` 声明会让每一次 AllLands 解码都炸）。
 *   2. payload 内容有两种可能：
 *      a. packed varint 的 GID 列表（= evolution 的 `repeated int64` 语义）；
 *      b. 拼接的 StealPlayer 子消息（field 1 = gid，field 2 = 已偷次数）。
 *
 * 两种都用**严格**规则试：必须整段字节吃干净、每个值都得是合理 GID，
 * 否则判为「解析不出」返回空数组。上层按「没有证据」处理 ——
 * 这条数据是收获联动的安全闸门，宁可漏判也不能凭空造出 GID，
 * 误判会让小号在大号还没偷到菜的时候提前收菜。
 */

/** 真实游戏 GID 是十几位的大整数；1/8/16 这类小值一定是解码错位。 */
const MIN_PLAUSIBLE_GID = 1000n;

function normalizeGid(value: unknown): string {
    if (value === null || value === undefined) return '';
    if (typeof value === 'bigint') return value > 0n ? value.toString() : '';
    if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 ? String(value) : '';
    if (typeof value === 'string') {
        const text = value.trim();
        if (!/^\d+$/.test(text)) return '';
        const parsed = BigInt(text);
        return parsed > 0n ? parsed.toString() : '';
    }
    // protobufjs 的 Long：有 toString() 但不是原生 bigint。
    if (typeof value === 'object' && typeof (value as any).toString === 'function') {
        const text = String((value as any).toString()).trim();
        if (/^\d+$/.test(text)) {
            const parsed = BigInt(text);
            return parsed > 0n ? parsed.toString() : '';
        }
    }
    return '';
}

function toBuffer(value: unknown): Buffer | null {
    if (Buffer.isBuffer(value)) return value;
    if (value instanceof Uint8Array) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
    if (value instanceof ArrayBuffer) return Buffer.from(value);
    return null;
}

/** 读一个 varint；返回 null 表示格式非法或越界。 */
function readVarint(buffer: Buffer, cursor: number): { value: bigint; next: number } | null {
    let value = 0n;
    let shift = 0n;
    let index = cursor;
    while (index < buffer.length) {
        const byte = buffer[index];
        index += 1;
        value |= BigInt(byte & 0x7f) << shift;
        if ((byte & 0x80) === 0) return { value, next: index };
        shift += 7n;
        if (shift > 63n) return null;
    }
    return null;
}

function plausible(gids: string[]): boolean {
    if (!gids.length) return false;
    return gids.every((gid) => {
        try {
            return BigInt(gid) >= MIN_PLAUSIBLE_GID;
        } catch {
            return false;
        }
    });
}

/**
 * 编码 A：packed varint 的 GID 列表。
 */
function decodePackedVarints(buffer: Buffer): string[] | null {
    const gids: string[] = [];
    let cursor = 0;
    while (cursor < buffer.length) {
        const item = readVarint(buffer, cursor);
        if (!item) return null;
        cursor = item.next;
        const gid = normalizeGid(item.value);
        if (!gid) return null;
        gids.push(gid);
    }
    return gids.length ? gids : null;
}

/**
 * 编码 B：拼接的 StealPlayer 子消息（field 1 = gid，field 2 = 已偷次数）。
 */
function decodeStealPlayerMessages(buffer: Buffer): string[] | null {
    const gids: string[] = [];
    let cursor = 0;
    while (cursor < buffer.length) {
        const tag = readVarint(buffer, cursor);
        if (!tag) return null;
        const fieldNo = tag.value >> 3n;
        const wire = tag.value & 7n;
        if (wire !== 0n) return null;
        if (fieldNo === 1n) {
            const gidVarint = readVarint(buffer, tag.next);
            if (!gidVarint) return null;
            const gid = normalizeGid(gidVarint.value);
            if (!gid) return null;
            gids.push(gid);
            cursor = gidVarint.next;
        } else if (fieldNo === 2n) {
            // 已偷次数：跳过即可，不参与判定。
            const countVarint = readVarint(buffer, tag.next);
            if (!countVarint) return null;
            cursor = countVarint.next;
        } else {
            return null;
        }
    }
    return gids.length ? gids : null;
}

/**
 * 取出作物上的偷菜人 GID 列表（去重、字符串化）。
 *
 * - 已经是数组（proto 定义成 repeated int64 时）：直接归一化。
 * - 是 Buffer/Uint8Array：按两种候选编码依次尝试，任一严格命中即返回。
 * - 其它/解析失败：返回空数组（上层按「没有证据」处理）。
 */
export function parseStealerGids(value: unknown): string[] {
    if (value === null || value === undefined) return [];
    if (Array.isArray(value)) {
        const gids = value.map(normalizeGid).filter(Boolean);
        return [...new Set(gids)];
    }
    const buffer = toBuffer(value);
    if (!buffer || buffer.length === 0) return [];
    // 顺序不能反：packed varint 是更可能的真实格式（evolution 的 repeated int64 语义）。
    const packed = decodePackedVarints(buffer);
    if (packed && plausible(packed)) return [...new Set(packed)];
    const players = decodeStealPlayerMessages(buffer);
    if (players && plausible(players)) return [...new Set(players)];
    return [];
}

/** 该作物是否已被指定 GID 偷过。 */
export function hasStealer(value: unknown, gid: unknown): boolean {
    const target = normalizeGid(gid);
    if (!target) return false;
    return parseStealerGids(value).includes(target);
}

module.exports = { parseStealerGids, hasStealer };
