export {};

const { getState } = require('./state');
const { prepareAction, operate } = require('./actions');
const { getRanchAutomation, setRanchAutomation, ranchRemaining, consumeRanchUsage } = require('./automation-settings');

module.exports = {
    getRanchState: getState,
    prepareRanchAction: prepareAction,
    operateRanch: operate,
    getRanchAutomation,
    setRanchAutomation,
    ranchRemaining,
    consumeRanchUsage,
};
