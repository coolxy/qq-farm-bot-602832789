/**
 * 宠物游历面板（evolution `/api/activity/pet-travel` 契约）后端测试。
 *
 * 服务对象是本地 travelService 的折叠层（`services/activity-center/pet-travel.ts`），
 * 这里用假 travel 对象 + 临时数据目录下的真实 store 验证面板形状、策略保存、
 * stamp 校验与各动作的校验/文案。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-travel-panel-'));
process.env.FARM_DATA_DIR = tmpDir;

const { createPetTravelService } = require('../dist/services/activity-center/pet-travel');
const { contactKey } = require('../dist/services/activity-center/pet-travel-policy');
const store = require('../dist/models/store');

const NOW = 1796970000;

function makeDto(over = {}) {
    return {
        serverTime: NOW,
        beginTime: 1796954400,
        endTime: 1799510399,
        level: 3,
        exp: 120,
        nextLevelExp: 500,
        settlePending: false,
        trip: { status: 0, starterPending: false, beginTime: 0, endTime: 0, remaining: [] },
        dogs: [
            {
                id: '90001', name: '田园犬', skillList: [{ name: '导航仪' }], skillDesc: '',
                state: 0, busy: false, resting: false, fatigued: false, guarding: false,
                unlocked: true, restEndTime: 0,
            },
            {
                id: '90031', name: '比熊犬', skillList: [], skillDesc: '',
                state: 0, busy: false, resting: false, fatigued: false, guarding: false,
                unlocked: true, restEndTime: 0,
            },
        ],
        foods: [
            {
                id: '8010011', name: '宠物香肠', owned: 3, unlocked: true,
                shop: { goodsId: '30001', price: 10000, currencyId: '1001', oneBuyCount: 99 },
            },
        ],
        toys: [{ id: '70110001', name: '茶杯', count: 2 }],
        cities: [{ id: '4010101', name: '成都', visits: 1, cards: [{ id: '1700001', owned: true }, { id: '1700002', owned: false }] }],
        letters: [],
        collection: {
            total: 40,
            owned: 1,
            cards: [
                { id: '1700001', name: '茶馆', star: 2, cost: 20, canExchange: true, city: '成都', owned: true, count: 2, fresh: false },
                { id: '1700002', name: '变脸', star: 1, cost: 10, canExchange: true, city: '成都', owned: false, count: 0, fresh: true },
            ],
            rewards: [],
        },
        cardInbox: [],
        cardFresh: ['1700002'],
        cardQuota: { giveLeft: 2, askLeft: 3 },
        cardChip: { id: '1010', count: 30 },
        wallet: { gold: 50000, diamond: 0, goldBean: 0 },
        invites: { sent: [], received: [], degraded: false, companions: [], inviteCode: '', inviteOpen: false, inviteDeadline: 0 },
        ...over,
    };
}

function makeTravel(replies = {}) {
    const calls = [];
    const overrides = {
        getTravelActivity: async () => makeDto(),
        getTravelPass: async () => ({ activityId: 'x', title: '纪行', endTime: String(NOW + 86400), unlocked: false, tiers: [], claimable: [] }),
        getTravelDiaries: async () => [],
        getTravelMemory: async () => makeDto(),
        getTravelCardHolders: async () => [],
        sendTravelInvite: async () => ({ status: 1, expireMinutes: 30, inviteCode: 'code-1' }),
        placeTravelItem: async () => ({ ok: true }),
        buyTravelFood: async () => ({ ok: true }),
        claimTravelInitialItem: async () => ({ ok: true, alreadyClaimed: false }),
        claimTravelLetter: async () => ({ ok: true, rewards: [] }),
        claimTravelSettle: async () => ({ ok: true }),
        getBookProgress: async () => ({ owned: 0, claimed: [], claimable: [] }),
        claimBookProgressReward: async () => ({ ok: true }),
        claimTravelPass: async () => ({ ok: true }),
        unlockTravelCard: async () => ({ ok: true }),
        markTravelCardsRead: async () => ({ ok: true }),
        claimTravelCardGift: async () => ({ ok: true }),
        agreeTravelCardRequest: async () => ({ ok: true }),
        declineTravelCardRequest: async () => ({ ok: true }),
        requestTravelCard: async () => ({ ok: true }),
        giftTravelCard: async () => ({ ok: true }),
        ...replies,
    };
    const travel = {};
    for (const [name, fn] of Object.entries(overrides)) {
        travel[name] = async (...args) => {
            calls.push({ name, args });
            return fn(...args);
        };
    }
    return { travel, calls };
}

function makeService(replies = {}, deps = {}) {
    const { travel, calls } = makeTravel(replies);
    const service = createPetTravelService(travel, { now: () => NOW, quiet: () => false, ...deps });
    return { service, calls };
}

function basePolicy(over = {}) {
    return {
        autoInvite: false,
        autoJoin: false,
        buyJoinFood: false,
        autoReceive: false,
        autoGive: false,
        autoAsk: false,
        autoDecline: false,
        autoMark: false,
        dailyFragments: 0,
        smart: false,
        dailyGold: 60000,
        autoClaim: false,
        autoRewards: false,
        autoDepart: false,
        dogId: 0,
        foodId: 0,
        toyId: 0,
        count: 1,
        ...over,
    };
}

test('getPetTravel：面板形状满足前端 apply() 校验', async () => {
    const { service } = makeService();
    const panel = await service.getPetTravel('pt-shape');
    assert.equal(typeof panel.policy.smart, 'boolean');
    assert.ok(panel.revision !== undefined && String(panel.revision).length > 0);
    const travel = panel.travel;
    assert.ok(travel, '应返回 travel');
    assert.ok(travel.stamp && String(travel.stamp).length > 0);
    assert.ok(Number.isSafeInteger(travel.now) && travel.now > 0);
    for (const key of ['dogs', 'foods', 'toys', 'reviews', 'letters', 'stops', 'companions', 'luggage', 'starterItems'])
        assert.ok(Array.isArray(travel[key]), `${key} 应为数组`);
    assert.equal(travel.stage, 'home');
    assert.equal(travel.canStart, true);
    assert.equal(travel.dogs[0].state, 'idle');
    assert.ok(Array.isArray(travel.progress.atlas));
    assert.equal(travel.progress.album.status, 'available');
});

test('getPetTravel：1000026 给出未开放提示，其它错误给带码的提示', async () => {
    const closed = makeService({
        getTravelActivity: async () => { throw Object.assign(new Error('activity closed'), { code: '1000026' }); },
    });
    const panel = await closed.service.getPetTravel('pt-closed');
    assert.equal(panel.unavailable, true);
    assert.match(panel.notice, /暂未开放游历/);
    assert.equal(panel.travel, undefined);

    const broken = makeService({
        getTravelActivity: async () => { throw new Error('boom'); },
    });
    const panel2 = await broken.service.getPetTravel('pt-broken');
    assert.equal(panel2.unavailable, undefined);
    assert.match(panel2.notice, /暂时无法读取行程，稍后自动重查/);
});

test('setPetTravelPolicy：revision / acceptGold / 启用校验与开关投影', async () => {
    const { service } = makeService();

    assert.throws(() => service.setPetTravelPolicy('pt-policy', {
        revision: '99',
        policy: basePolicy(),
    }), (error) => error.code === 'PET_TRAVEL_STALE' && /账号或设置已变化/.test(error.message));

    const before = await service.getPetTravel('pt-policy');
    assert.equal(String(before.revision), '0', '新账号初始 revision 为 0');

    assert.throws(() => service.setPetTravelPolicy('pt-policy', {
        revision: '0',
        policy: basePolicy({ smart: true }),
    }), /开启托管前请确认每日金币补给上限/);

    assert.throws(() => service.setPetTravelPolicy('pt-policy', {
        revision: '0',
        policy: basePolicy({ smart: 'yes' }),
    }), /请检查自动游历的出发、行囊和补给上限/);

    const saved = service.setPetTravelPolicy('pt-policy', {
        revision: '0',
        policy: basePolicy({ smart: true, dailyGold: 60000 }),
        acceptGold: true,
    });
    assert.equal(String(saved.revision), '1');
    assert.equal(saved.policy.smart, true);
    assert.equal(saved.policy.autoClaim, true, 'smart 强制打开 autoClaim');
    assert.equal(saved.policy.autoDepart, true, 'smart 强制打开 autoDepart');
    const automation = store.getAutomation('pt-policy');
    assert.equal(automation.travel_auto_enabled, true);
    assert.equal(automation.travel_auto_buy_food, true);
    assert.equal(automation.travel_auto_buy_allow_gold, true);

    // 回写 smart=false 且其它开关全关 → 投影为全部关闭
    const off = service.setPetTravelPolicy('pt-policy', {
        revision: saved.revision,
        policy: basePolicy(),
    });
    assert.equal(off.policy.smart, false);
    const automationOff = store.getAutomation('pt-policy');
    assert.equal(automationOff.travel_auto_enabled, false);
    assert.equal(automationOff.travel_auto_claim_settle, false);
});

test('setPetTravelPolicy：社交开关与碎片上限需要显式确认', async () => {
    const { service } = makeService();
    const getPanel = () => service.getPetTravel('pt-social');

    assert.throws(() => service.setPetTravelPolicy('pt-social', {
        revision: '0',
        policy: basePolicy({ autoInvite: true }),
    }), /请先确认本次启用的同游、明信片操作/);

    assert.throws(() => service.setPetTravelPolicy('pt-social', {
        revision: '0',
        policy: basePolicy({ dailyFragments: 3 }),
        acceptSocial: true,
    }), /请确认每天可自动消耗的碎片上限/);

    const saved = service.setPetTravelPolicy('pt-social', {
        revision: '0',
        policy: basePolicy({ autoInvite: true, dailyFragments: 3 }),
        acceptSocial: true,
        acceptFragments: true,
    });
    assert.equal(saved.policy.autoInvite, true);
    assert.equal(saved.policy.dailyFragments, 3);
    const kept = await getPanel();
    assert.equal(kept.policy.autoInvite, true);
    assert.equal(kept.policy.dailyFragments, 3);
});

test('runPetTravelAction：stamp 失效、starter 前置与免费领奖入口校验', async () => {
    const { service } = makeService();
    const panel = await service.getPetTravel('pt-act');
    const stamp = panel.travel.stamp;

    await assert.rejects(service.runPetTravelAction('pt-act', { stamp: 'bad', action: 'settle' }), (error) => error.code === 'TRAVEL_STALE');
    await assert.rejects(service.runPetTravelAction('pt-act', { stamp, action: 'album', extra: 1 }), /请使用当前页面的免费领奖入口/);

    const starter = makeService({
        getTravelActivity: async () => makeDto({ trip: { status: 0, starterPending: true, beginTime: 0, endTime: 0, remaining: [] } }),
    });
    const starterPanel = await starter.service.getPetTravel('pt-starter');
    assert.equal(starterPanel.travel.starter, true);
    assert.equal(starterPanel.travel.canStart, false);
    assert.equal(starterPanel.travel.canInitial, true);
    await assert.rejects(
        starter.service.runPetTravelAction('pt-starter', { stamp: starterPanel.travel.stamp, action: 'claimCard', ref: 'x' }),
        /请先领取初始行囊/,
    );
});

test('runPetTravelAction：start 校验宠物/食物/玩具并按本地协议入参出发', async () => {
    const { service, calls } = makeService();
    const panel = await service.getPetTravel('pt-start');
    const stamp = panel.travel.stamp;
    const base = { stamp, action: 'start', dogId: 90001, foodId: 8010011, count: 2 };

    // 行走中的狗不能被选中
    const badDog = await service.runPetTravelAction('pt-start', { ...base, dogId: 99999 });
    assert.equal(badDog.failed, true);
    assert.match(badDog.message, /请选择空闲宠物/);
    assert.ok(badDog.travel && badDog.travel.stamp, '失败也回传当前行程供前端刷新');

    const badFood = await service.runPetTravelAction('pt-start', { ...base, foodId: 8010014 });
    assert.equal(badFood.failed, true);
    assert.match(badFood.message, /请选择行囊中已有的食物/);

    const badCount = await service.runPetTravelAction('pt-start', { ...base, count: 5 });
    assert.equal(badCount.failed, true);
    assert.match(badCount.message, /每次可带 1 至 9 份/);

    const badToy = await service.runPetTravelAction('pt-start', { ...base, toyId: 70110003 });
    assert.equal(badToy.failed, true);
    assert.match(badToy.message, /玩具数量不足/);

    const ok = await service.runPetTravelAction('pt-start', { ...base, toyId: 70110001 });
    assert.ok(!ok.failed, `不应失败：${ok.message}`);
    assert.equal(ok.travel !== undefined, true);
    const place = calls.find(call => call.name === 'placeTravelItem');
    assert.ok(place, '应调用 placeTravelItem');
    assert.deepEqual(place.args[1], {
        foodId: '8010011',
        foodCount: 2,
        toyId: '70110001',
        toyCount: 1,
        dogId: '90001',
        companionUid: '',
        inviteCode: '',
    });
});

test('runPetTravelAction：buy 校验价格与余额并累计当日花费', async () => {
    const { service, calls } = makeService();
    const panel = await service.getPetTravel('pt-buy');
    const stamp = panel.travel.stamp;

    const wrongCost = await service.runPetTravelAction('pt-buy', { stamp, action: 'buy', foodId: 8010011, count: 2, cost: 15000 });
    assert.equal(wrongCost.failed, true);
    assert.match(wrongCost.message, /食物数量、价格或解锁条件已变化/);

    const poor = makeService({
        getTravelActivity: async () => makeDto({ wallet: { gold: 100, diamond: 0, goldBean: 0 } }),
    });
    const poorPanel = await poor.service.getPetTravel('pt-buy-poor');
    const poorResult = await poor.service.runPetTravelAction('pt-buy-poor', {
        stamp: poorPanel.travel.stamp, action: 'buy', foodId: 8010011, count: 2, cost: 20000,
    });
    assert.equal(poorResult.failed, true);
    assert.match(poorResult.message, /金币不足或无法读取余额/);

    const ok = await service.runPetTravelAction('pt-buy', { stamp, action: 'buy', foodId: 8010011, count: 2, cost: 20000 });
    assert.ok(!ok.failed, `不应失败：${ok.message}`);
    assert.equal(ok.message, '已购买 宠物香肠 × 2');
    assert.equal(ok.spent, 20000, '当日花费累计');
    const buy = calls.find(call => call.name === 'buyTravelFood');
    assert.deepEqual(buy.args, ['pt-buy', '30001', 2]);
});

test('runPetTravelAction：initial / letter / settle / album / pass 的领奖路径', async () => {
    const { service, calls } = makeService({
        getBookProgress: async () => ({ owned: 10, claimed: [], claimable: [10, 5] }),
    });
    const panel = await service.getPetTravel('pt-claim');
    const stamp = panel.travel.stamp;
    // 每次成功动作都会推进 state.seq，stamp 随之变化，前端会 apply(result) 拿新 stamp。
    const nextStamp = result => {
        assert.ok(result.travel && result.travel.stamp, '成功后应回传新行程');
        return result.travel.stamp;
    };

    const noLetter = await service.runPetTravelAction('pt-claim', { stamp, action: 'letter' });
    assert.equal(noLetter.failed, true);
    assert.match(noLetter.message, /当前没有可领取的来信/);

    const noSettle = await service.runPetTravelAction('pt-claim', { stamp, action: 'settle' });
    assert.equal(noSettle.failed, true);
    assert.match(noSettle.message, /当前没有可领取的归家结算/);

    const initial = await service.runPetTravelAction('pt-claim', { stamp, action: 'initial' });
    assert.ok(!initial.failed);
    assert.equal(initial.message, '已领取初始行囊');
    const stamp2 = nextStamp(initial);

    const album = await service.runPetTravelAction('pt-claim', { stamp: stamp2, action: 'album' });
    assert.ok(!album.failed);
    assert.equal(album.message, '已领取图册奖励');
    const claimBook = calls.find(call => call.name === 'claimBookProgressReward');
    assert.deepEqual(claimBook.args, ['pt-claim', 5], '取可领档位里最小门槛');
    const stamp3 = nextStamp(album);

    const pass = await service.runPetTravelAction('pt-claim', { stamp: stamp3, action: 'pass' });
    assert.ok(!pass.failed);
    assert.equal(pass.message, '已领取纪行奖励');

    // 来信：未读的 ready 信领取后写入 seenLetters，不再重复提示
    const withLetter = makeService({
        getTravelActivity: async () => makeDto({
            letters: [{ letterId: '5', state: 1, createdAt: 123, dogName: '比熊犬', rewards: [{ id: '1002', count: 200, name: '点券' }] }],
        }),
    });
    const letterPanel = await withLetter.service.getPetTravel('pt-letter');
    assert.equal(letterPanel.travel.letters[0].ready, true);
    assert.equal(letterPanel.travel.canClaim, true);
    const letter = await withLetter.service.runPetTravelAction('pt-letter', {
        stamp: letterPanel.travel.stamp, action: 'letter',
    });
    assert.ok(!letter.failed);
    assert.equal(letter.message, '已领取来信奖励');
    const saved = store.getPetTravelPolicyState('pt-letter');
    assert.ok(saved.seenLetters.includes('5:123'));
    assert.equal(saved.recent.message, '已领取来信奖励');

    // 结算
    const settle = makeService({
        getTravelActivity: async () => makeDto({ settlePending: true }),
        claimTravelSettle: async () => ({ ok: true, alreadyClaimed: true }),
    });
    const settlePanel = await settle.service.getPetTravel('pt-settle');
    assert.equal(settlePanel.travel.canSettle, true);
    const settleResult = await settle.service.runPetTravelAction('pt-settle', {
        stamp: settlePanel.travel.stamp, action: 'settle',
    });
    assert.ok(!settleResult.failed);
    assert.equal(settleResult.message, '当前行程已无可领结算');
});

test('runPetTravelAction：invite 与同游出发（received 邀请码）', async () => {
    const sent = [{ uid: '1006806548', nickname: '风筝有风', level: 30, state: 1, pending: false }];
    const withSent = makeService({
        getTravelActivity: async () => makeDto({
            invites: { sent, received: [], degraded: false, companions: [], inviteCode: '', inviteOpen: true, inviteDeadline: NOW + 600 },
        }),
    });
    const panel = await withSent.service.getPetTravel('pt-invite');
    const stamp = panel.travel.stamp;

    const badRef = await withSent.service.runPetTravelAction('pt-invite', { stamp, action: 'invite', ref: 'abc' });
    assert.equal(badRef.failed, true);
    assert.equal(badRef.changed, true);
    assert.match(badRef.message, /邀请窗口、好友状态或同行人已变化/);

    const ok = await withSent.service.runPetTravelAction('pt-invite', { stamp, action: 'invite', ref: '1006806548' });
    assert.ok(!ok.failed, ok.message);
    assert.equal(ok.message, '同游邀请已发出，等待好友回应');
    const send = withSent.calls.find(call => call.name === 'sendTravelInvite');
    assert.deepEqual(send.args, ['pt-invite', '1006806548']);

    // 接受邀请出发：partner 是 join:<uid>，服务层从 received 取 inviteCode
    const received = [{
        uid: '1006806548', nickname: '风筝有风', durationSec: 480 * 60, durationMin: 480,
        inviteCode: 'invite-code-x', state: 0, level: 0,
    }];
    const withReceived = makeService({
        getTravelActivity: async () => makeDto({
            invites: { sent: [], received, degraded: false, companions: [], inviteCode: '', inviteOpen: true, inviteDeadline: NOW + 600 },
        }),
    });
    const recvPanel = await withReceived.service.getPetTravel('pt-join');
    assert.equal(recvPanel.travel.stage, 'home');
    const joinResult = await withReceived.service.runPetTravelAction('pt-join', {
        stamp: recvPanel.travel.stamp, action: 'start', dogId: 90001, foodId: 8010011, count: 2, toyId: 0, partner: 'join:1006806548',
    });
    assert.ok(!joinResult.failed, joinResult.message);
    assert.equal(joinResult.message, '已接受邀请并出发，等待宠物归来');
    const place = withReceived.calls.find(call => call.name === 'placeTravelItem');
    assert.equal(place.args[1].companionUid, '1006806548');
    assert.equal(place.args[1].inviteCode, 'invite-code-x');
});

test('runPetTravelAction：明信片动作（收赠卡 / 同意 / 谢绝 / 求卡 / 赠卡 / 解锁 / 标已读）', async () => {
    const inbox = [
        { message: 'msg-gift-1', kind: 1, cardId: '1700001', nickname: '风筝有风', uid: '1006806548', createdAt: 1 },
        { message: 'msg-ask-2', kind: 2, cardId: '1700001', nickname: '风筝有风', uid: '1006806548', createdAt: 2 },
    ];
    const { service, calls } = makeService({
        getTravelMemory: async () => makeDto({ cardInbox: inbox }),
        getTravelActivity: async () => makeDto({ cardInbox: inbox }),
    });
    const panel = await service.getPetTravel('pt-card');
    const stamp = panel.travel.stamp;
    // 每次成功动作后 state.seq +1，stamp 变，用回包的新 stamp 继续下一步。
    const advance = (result) => {
        assert.ok(!result.failed, result.message || '动作失败');
        assert.ok(result.travel && result.travel.stamp);
        return result.travel.stamp;
    };

    assert.equal((await service.runPetTravelAction('pt-card', { stamp, action: 'claimCard', ref: 'missing' })).failed, true);
    assert.equal((await service.runPetTravelAction('pt-card', { stamp, action: 'claimCard', ref: 'msg-ask-2' })).failed, true, '求卡消息不能当赠卡收下');
    const claim = await service.runPetTravelAction('pt-card', { stamp, action: 'claimCard', ref: 'msg-gift-1' });
    assert.equal(claim.message, '已收下好友赠送的明信片');
    const stamp2 = advance(claim);

    const agree = await service.runPetTravelAction('pt-card', { stamp: stamp2, action: 'agreeCard', ref: 'msg-ask-2' });
    assert.equal(agree.message, '已同意并送出明信片');
    const stamp3 = advance(agree);
    const decline = await service.runPetTravelAction('pt-card', { stamp: stamp3, action: 'declineCard', ref: 'msg-ask-2' });
    assert.equal(decline.message, '已谢绝好友的求卡');
    const stamp4 = advance(decline);

    const ask = await service.runPetTravelAction('pt-card', { stamp: stamp4, action: 'askCard', card: 1700002, ref: '1006806548' });
    assert.equal(ask.message, '已发出求卡请求');
    const stamp5 = advance(ask);

    const gift = await service.runPetTravelAction('pt-card', { stamp: stamp5, action: 'giftCard', card: 1700001, ref: '1006806548' });
    assert.equal(gift.message, '已赠送明信片');
    const stamp6 = advance(gift);

    const badUnlock = await service.runPetTravelAction('pt-card', {
        stamp: stamp6, action: 'unlockCard', card: 1700002, cost: 10, ref: 'unlock:1700002:10:0',
    });
    assert.equal(badUnlock.failed, true);
    assert.equal(badUnlock.message, '明信片、好友、消息或剩余额度已变化，请重新查看');

    const unlock = await service.runPetTravelAction('pt-card', {
        stamp: stamp6, action: 'unlockCard', card: 1700002, cost: 10, ref: 'unlock:1700002:10:30',
    });
    assert.equal(unlock.message, '已解锁明信片');
    const stamp7 = advance(unlock);

    const mark = await service.runPetTravelAction('pt-card', { stamp: stamp7, action: 'markCards', ref: 'seen:1700002' });
    assert.equal(mark.message, '已标为已读');
    advance(mark);
    const markCall = calls.find(call => call.name === 'markTravelCardsRead');
    assert.deepEqual(markCall.args, ['pt-card', [1700002]]);
});

test('runPetTravelAction：碎片不足映射为可读文案，1000026 直接返回未开放结果', async () => {
    const poor = makeService({
        unlockTravelCard: async () => { throw Object.assign(new Error('卡牌碎片·川蜀不足'), { code: '1000019' }); },
    });
    const panel = await poor.service.getPetTravel('pt-unlock');
    const result = await poor.service.runPetTravelAction('pt-unlock', {
        stamp: panel.travel.stamp, action: 'unlockCard', card: 1700002, cost: 10, ref: 'unlock:1700002:10:30',
    });
    assert.equal(result.failed, true);
    assert.equal(result.message, '卡牌碎片不足，无法解锁明信片');

    const closed = makeService({
        getTravelActivity: async () => { throw Object.assign(new Error('nope'), { code: '1000026' }); },
    });
    const closedResult = await closed.service.runPetTravelAction('pt-closed-act', { stamp: 'x', action: 'initial' });
    assert.equal(closedResult.unavailable, true);
    assert.equal(closedResult.failed, true);
    assert.equal(closedResult.message, '当前账号尚未开放游历，本次未提交');
});

test('getPetDiaries：cursor 校验、映射与错误降级', async () => {
    const { service } = makeService({
        getTravelDiaries: async () => [{
            text: '今天去了成都\n收获两张明信片', city: '成都', dogName: '比熊犬', companionName: '',
            weather: '晴', dateText: '12月18日', createdAt: 123, rewards: [{ id: '1002', count: 200, name: '点券' }],
        }],
    });
    await assert.rejects(service.getPetDiaries('pt-diary', 'abc'), /日记页码无效/);
    const page = await service.getPetDiaries('pt-diary', '0');
    assert.equal(page.entries.length, 1);
    assert.equal(page.entries[0].title, '今天去了成都');
    assert.equal(page.entries[0].place, '成都');
    assert.equal(page.entries[0].rewards[0].name, '点券');
    assert.equal(page.next, null);

    const starter = makeService({
        getTravelDiaries: async () => { throw Object.assign(new Error('starter'), { code: '1049016' }); },
    });
    assert.match((await starter.service.getPetDiaries('pt-diary-2')).notice, /领取免费初始行囊后即可查看游历日记/);
});

test('getTravelFriends：社会状态、联系人 uid 记录与策略白名单投影', async () => {
    const uid = '1006806548';
    const sent = [{ uid, nickname: '风筝有风', level: 30, state: 1, pending: false }];
    const received = [{ uid: '1006806549', nickname: '云', durationSec: 480 * 60, durationMin: 480, inviteCode: 'c2' }];
    const { service } = makeService({
        getTravelActivity: async () => makeDto({
            invites: { sent, received, degraded: false, companions: [], inviteCode: '', inviteOpen: true, inviteDeadline: NOW + 600 },
        }),
    });
    const party = await service.getTravelFriends('pt-friend');
    assert.equal(party.phase, 'waiting', '已经有已发出的邀请时是 waiting');
    assert.equal(party.friends.length, 1);
    assert.equal(party.friends[0].ref, uid);
    assert.equal(party.friends[0].stateName, '空闲');
    assert.equal(party.friends[0].available, true);
    assert.equal(party.friends[0].key, contactKey('', uid));
    assert.equal(party.incoming.length, 1);
    assert.equal(party.incoming[0].ref, `join:1006806549`);

    // 记录下的 key→uid 让策略列表可以投影成白名单
    const state = store.getPetTravelPolicyState('pt-friend');
    assert.equal(state.uids[party.friends[0].key], uid);

    const panel = await service.getPetTravel('pt-friend');
    const saved = service.setPetTravelPolicy('pt-friend', {
        revision: panel.revision,
        policy: basePolicy({ autoInvite: true, inviteList: [party.friends[0].key] }),
        acceptSocial: true,
    });
    assert.equal(saved.policy.autoInvite, true);
    const automation = store.getAutomation('pt-friend');
    assert.deepEqual(automation.travel_auto_invite_uids, [uid]);
});

test('getTravelFriends：没有可发邀请时 phase 为 closed，同行中为 together', async () => {
    const { service } = makeService({
        getTravelActivity: async () => makeDto({
            invites: { sent: [], received: [], degraded: false, companions: [], inviteCode: '', inviteOpen: false, inviteDeadline: 0 },
        }),
    });
    const home = await service.getTravelFriends('pt-friend-closed');
    assert.equal(home.phase, 'closed');

    const together = makeService({
        getTravelActivity: async () => makeDto({
            invites: { sent: [], received: [], degraded: false, companions: [{ uid: '1006806548', nickname: '云', avatar: '' }], inviteCode: '', inviteOpen: true, inviteDeadline: NOW + 600 },
        }),
    });
    const gone = await together.service.getTravelFriends('pt-friend-together');
    assert.equal(gone.phase, 'together');
});

test('getTravelCards：图册形状、好友询价与 mail / peers 可用标记', async () => {
    const holders = [
        { uid: '1006806548', count: 2, tradeable: true, name: '风筝有风' },
        { uid: '1006806549', count: 0, tradeable: true, name: '云' },
    ];
    const inbox = [
        { message: 'msg-gift-1', kind: 1, cardId: '1700001', nickname: '风筝有风', uid: '1006806548', createdAt: 1 },
        { message: 'msg-ask-2', kind: 2, cardId: '1700001', nickname: '风筝有风', uid: '1006806548', createdAt: 2 },
    ];
    const { service } = makeService({
        getTravelMemory: async () => makeDto({ cardInbox: inbox, cardFresh: ['1700002'] }),
        getTravelCardHolders: async () => holders,
    });

    await assert.rejects(service.getTravelCards('pt-book', 999), /请选择本期图册中的明信片/);

    const book = await service.getTravelCards('pt-book', 1700002);
    assert.ok(Array.isArray(book.inventory));
    assert.equal(book.selected, 1700002);
    assert.equal(book.funds, 30);
    assert.equal(book.mark, 'seen:1700002');
    assert.deepEqual(book.fresh, [1700002]);
    assert.deepEqual(book.remaining, { gifts: 2, requests: 3 });
    assert.equal(book.countsKnown, true);
    assert.equal(book.inboxKnown, true);
    const locked = book.inventory.find(card => card.id === 1700002);
    assert.equal(locked.owned, false);
    assert.equal(locked.unlock, 'unlock:1700002:10:30');
    const owned = book.inventory.find(card => card.id === 1700001);
    assert.equal(owned.unlock, '', '已拥有不需要解锁');
    const peerAsk = book.peers.find(peer => peer.ref === '1006806548');
    assert.equal(peerAsk.ask, true, '未拥有且有重复卡的好友可求卡');
    assert.equal(peerAsk.give, false);
    const mailGift = book.mail.find(row => row.ref === 'msg-gift-1');
    assert.deepEqual({ kind: mailGift.kind, claim: mailGift.claim, decline: mailGift.decline, agree: mailGift.agree }, { kind: 1, claim: true, decline: false, agree: false });
    const mailAsk = book.mail.find(row => row.ref === 'msg-ask-2');
    assert.deepEqual({ kind: mailAsk.kind, claim: mailAsk.claim, decline: mailAsk.decline, agree: mailAsk.agree }, { kind: 2, claim: false, decline: true, agree: true });

    // 已拥有的重复卡（count=2）选为图册后可向没有卡的好友赠送
    const bookOwned = await service.getTravelCards('pt-book', 1700001);
    const peerGive = bookOwned.peers.find(peer => peer.ref === '1006806549');
    assert.equal(peerGive.give, true, '持有重复卡且好友没有时可赠送');
    assert.equal(peerGive.ask, false);
});

test('quiet 模式下好友 / 明信片社交整段收起', async () => {
    const { service } = makeService({
        getTravelActivity: async () => makeDto({
            invites: { sent: [{ uid: '1006806548', nickname: '风筝有风', level: 30, state: 1, pending: false }], received: [], degraded: false, companions: [], inviteOpen: true, inviteDeadline: NOW + 600 },
        }),
        getTravelMemory: async () => makeDto({ cardInbox: [{ message: 'm', kind: 1, cardId: '1700001', nickname: 'x', uid: '1006806548' }] }),
    }, { quiet: () => true });
    const party = await service.getTravelFriends('pt-quiet');
    assert.equal(party.quiet, true);
    assert.deepEqual(party.friends, []);
    assert.deepEqual(party.incoming, []);
    const book = await service.getTravelCards('pt-quiet', 1700002);
    assert.equal(book.quiet, true);
    assert.deepEqual(book.mail, []);
    assert.deepEqual(book.peers, []);
    assert.equal(book.inventory.find(card => card.id === 1700002).unlock, '');
});

test.after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
});
