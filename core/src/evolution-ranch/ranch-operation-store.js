'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { ranchDay } = require('./ranch-model');
const dailyEarnings = require('./ranch-daily-earnings');
const stealAudit = require('./ranch-steal-reconciliation');

function storageError(cause) {
  return Object.assign(new Error('牧场操作记录暂不可用，已停止新操作', { cause }), { code: 'RANCH_STORAGE_ERROR' });
}

function legacyOperation(record) {
  const costs = Array.isArray(record?.costs)
    ? record.costs.map(cost => {
        const id = String(cost?.resourceKey || '').replace(/^item:/, '');
        return { id, count: String(cost?.amount ?? 0), name: id ? `物品${id}` : '资源' };
      })
    : [];
  return {
    id: String(record?.id || ''), action: 'legacyRanchAction', label: String(record?.label || '旧版牧场操作'),
    outcome: 'unknown', completed: 0, requested: 0, rewards: [], costs,
    message: String(record?.message || '操作结果待核对'), at: Number(record?.createdAt) || 0,
  };
}

function legacyValid(records) {
  return Array.isArray(records) && records.every(row => row && typeof row.id === 'string' && row.id
    && typeof row.target === 'string' && row.target && Array.isArray(row.costs)
    && row.costs.every(cost => cost && /^item:\d+$/.test(String(cost.resourceKey)) && /^\d+$/.test(String(cost.amount))));
}

// 只有最初读取文件不存在才表示首次使用。迁移、归档或换名失败不能丢弃已有回执。
function createRanchOperationStore({ file, legacyFile, now, owner, gifts, onSaved }) {
  function atomicWrite(target, data) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const temporary = `${target}.${crypto.randomUUID()}.tmp`;
    const fd = fs.openSync(temporary, 'wx', 0o600);
    try {
      try {
        fs.writeFileSync(fd, JSON.stringify(data));
        fs.fsyncSync(fd);
      } finally { fs.closeSync(fd); }
      fs.renameSync(temporary, target);
    } catch (failure) {
      try { fs.rmSync(temporary, { force: true }); } catch { /* Keep the first write error. */ }
      throw failure;
    }
  }
  function readLegacyFile() {
    if (typeof legacyFile !== 'function') return null;
    let raw;
    try { raw = fs.readFileSync(legacyFile(), 'utf8'); }
    catch (failure) {
      if (failure.code === 'ENOENT') return null;
      throw storageError(failure);
    }
    try {
      const records = JSON.parse(raw);
      if (!legacyValid(records)) throw new Error('invalid legacy operation records');
      return records;
    } catch (failure) { throw storageError(failure); }
  }
  function migrateLegacy(data) {
    const records = readLegacyFile();
    // A missing old file means this account never used the legacy store. Keep
    // records already imported by an earlier run even if the old file was removed.
    if (records === null) return false;
    const previous = Array.isArray(data.legacyPending) ? data.legacyPending : [];
    const byId = new Map(previous.map(row => [row.id, row]));
    const pending = records.map(record => byId.get(String(record.id)) || legacyOperation(record));
    const before = JSON.stringify(previous);
    if (before === JSON.stringify(pending)) return false;
    if (pending.length) data.legacyPending = pending;
    else delete data.legacyPending;
    const last = data.lastOperation;
    if (!last || last.action === 'legacyRanchAction' || pending.some(row => row.id === last.id)) {
      data.lastOperation = pending.length ? pending[pending.length - 1] : null;
      data.lastObservedOperationId = null;
    }
    return true;
  }
  function read() {
    let raw;
    try { raw = fs.readFileSync(file(), 'utf8'); }
    catch (failure) {
      if (failure.code === 'ENOENT') raw = '';
      else throw storageError(failure);
    }
    try {
      const data = raw
        ? JSON.parse(raw)
        : { version: 1, quotes: [], lastOperation: null, lastObservedAt: 0 };
      if (data.version !== 1 || !Array.isArray(data.quotes) || data.quotes.length > 30) throw new Error('invalid');
      if (data.legacyPending !== undefined && !Array.isArray(data.legacyPending)) throw new Error('invalid legacy pending');
      const at = now();
      if (data.dailyEarnings?.version !== 2 || data.dailyEarnings.day !== ranchDay(at))
        dailyEarnings.collect(data, at, owner());
      const migratedGift = gifts.track(data);
      const migratedLegacy = migrateLegacy(data);
      if (stealAudit.migrate(data) || migratedGift || migratedLegacy) save(data);
      return data;
    } catch (failure) { throw storageError(failure); }
  }

  function save(data) {
    try {
      gifts.track(data);
      dailyEarnings.collect(data, now(), owner());
      atomicWrite(file(), data);
    } catch (failure) { throw storageError(failure); }
    onSaved(data);
  }

  function acknowledgeLegacy(id) {
    const records = readLegacyFile();
    if (records === null || !records.some(record => String(record.id) === String(id))) return false;
    try {
      atomicWrite(legacyFile(), records.filter(record => String(record.id) !== String(id)));
    } catch (failure) { throw storageError(failure); }
    return true;
  }

  return { read, save, acknowledgeLegacy };
}

module.exports = { createRanchOperationStore };
