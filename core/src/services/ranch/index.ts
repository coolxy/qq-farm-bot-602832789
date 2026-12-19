export {};

/**
 * 3007 worker 的牧场入口。
 *
 * 运行期统一使用迁入的 evolution ranch-service，完整保留服务端确认单、
 * 回执核验、自动复查和专用调度。旧 `services/ranch/*` 模块保留给游戏配置、
 * 牧场实验/图鉴等外围功能使用，不再承载主面板的读写链路。
 */
const evolution = require('../../evolution-ranch/ranch-service');
const { getRanchAutomation, setRanchAutomation, ranchRemaining, consumeRanchUsage } = require('./automation-settings');
const { getState: getLegacyRanchState } = require('./state');

module.exports = {
    getRanchState: (...args: any[]) => evolution.getRanchState(...args),
    getLegacyRanchState: (...args: any[]) => getLegacyRanchState(...args),
    getRanchFriends: (...args: any[]) => evolution.getRanchFriends(...args),
    getRanchFriend: (...args: any[]) => evolution.getRanchFriend(...args),
    getRanchOperation: (...args: any[]) => evolution.getRanchOperation(...args),
    getRanchCleanOperation: (...args: any[]) => evolution.getRanchCleanOperation(...args),
    reportRanchFriendPanel: (...args: any[]) => evolution.reportRanchFriendPanel(...args),
    prepareRanchAction: (...args: any[]) => evolution.prepareRanchAction(...args),
    operateRanch: (...args: any[]) => evolution.operateRanch(...args),
    cancelRanchAction: (...args: any[]) => evolution.cancelRanchAction(...args),
    acknowledgeRanch: (...args: any[]) => evolution.acknowledgeRanch(...args),
    reconcileFeedRanch: (operationId: string) => evolution.acknowledgeRanch({ feedReceiptId: operationId }),
    getRanchAutomation: (...args: any[]) => evolution.getRanchAutomation(...args),
    setRanchAutomation: (...args: any[]) => evolution.setRanchAutomation(...args),
    getRanchDailyEarnings: (...args: any[]) => evolution.getRanchDailyEarnings(...args),
    getRanchStateRevision: (...args: any[]) => evolution.getRanchStateRevision(...args),
    getRanchClaimedGiftDay: (...args: any[]) => evolution.getRanchClaimedGiftDay(...args),
    runRanchAutomation: (...args: any[]) => evolution.runRanchAutomation(...args),
    getRanchSchedule: (...args: any[]) => evolution.getRanchSchedule(...args),
    // 保留给旧自动化存档读取器；主面板已全部使用 evolution 服务。
    ranchRemaining,
    consumeRanchUsage,
    // 兼容旧 import 形状；新的托管状态从 evolution 服务读取。
    legacyGetRanchAutomation: getRanchAutomation,
    legacySetRanchAutomation: setRanchAutomation,
};
