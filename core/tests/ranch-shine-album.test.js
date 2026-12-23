const assert = require('node:assert/strict');
const test = require('node:test');

// 针对 E HEAD 的 ranch-shine（已整包移植到 evolution-ranch/）做离线单测。
const shine = require('../src/evolution-ranch/ranch-shine');

const itemDto = item => ({ id: String(item.id), count: String(item.count), name: `物品${item.id}`, image: '' });
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };

test('active：26 级解锁培育所', () => {
  assert.equal(shine.active(25), false);
  assert.equal(shine.active(26), true);
});

test('album 未解锁 / null 回包按未解锁处理', () => {
  assert.deepEqual(shine.album(null, [], itemDto, fail), { unlocked: false });
});

test('album 折叠多色系条目、统计已收集色数并可领取', () => {
  const book = {
    type: 102,
    total_progress: 120,
    current_level: 4,
    next_level_progress: 200,
    has_claimable_reward: true,
    list: [
      { fruit_id: 2060002, shine: { colors: [
        { color: 1, count: 2, score: 30, tier: 2 },
        { color: 3, count: 1, score: 10, tier: 1 },
      ], collected_colors: 2 } },
      { fruit_id: 2060003 },
    ],
  };
  const view = shine.album(book, [], itemDto, fail);
  assert.equal(view.unlocked, true);
  assert.equal(view.level, 4);
  assert.equal(view.points, 120);
  assert.equal(view.next, 200);
  assert.equal(view.canClaim, true);
  assert.equal(view.entries.length, 1);
  assert.equal(view.entries[0].id, '2060002');
  assert.equal(view.entries[0].shades.length, 5);
  assert.equal(view.entries[0].collected, 2);
  assert.equal(view.entries[0].shades[0].name, '黄金');
});

test('album 汇总色数与实际不一致时标记 partial', () => {
  const book = {
    type: 102, total_progress: 10, current_level: 1, next_level_progress: 50, has_claimable_reward: false,
    list: [{ fruit_id: 2060002, shine: { colors: [{ color: 1, count: 1, score: 5, tier: 1 }], collected_colors: 3 } }],
  };
  const view = shine.album(book, [], itemDto, fail);
  assert.equal(view.entries[0].partial, true);
  assert.equal(view.entries[0].reportedCollected, 3);
});

test('album 回包结构异常时抛 RANCH_RESPONSE_MISMATCH', () => {
  assert.throws(() => shine.album({ type: 101, list: [] }, [], itemDto, fail), /闪耀图鉴/);
});

test('summarize 未解锁等级时返回 unlocked:false', () => {
  const raw = { cells: { facilities: [] }, bag: {} };
  const view = shine.summarize(raw, 10, Date.now(), () => ({ available: '0', total: '0', locked: '0' }));
  assert.equal(view.unlocked, false);
});

test('giftSlots / collection 是函数（E HEAD 接口齐全）', () => {
  assert.equal(typeof shine.giftSlots, 'function');
  assert.equal(typeof shine.collection, 'function');
  assert.equal(typeof shine.summarize, 'function');
  assert.equal(typeof shine.needsCoopCheck, 'function');
});
