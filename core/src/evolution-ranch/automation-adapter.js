'use strict';

const service = require('./ranch-service');

function getRoutineState() {
    try {
        const schedule = service.getRanchSchedule() || {};
        const times = [schedule.farmAt, schedule.helpAt, schedule.stealAt]
            .map(Number)
            .filter(value => Number.isFinite(value) && value > 0);
        return {
            doneToday: !schedule.farm && !schedule.help && !schedule.steal,
            nextCheckAt: times.length ? Math.min(...times) : 0,
        };
    } catch {
        return { doneToday: true, nextCheckAt: 0 };
    }
}

module.exports = {
    bind: (admission, wake) => service.bindRanchAutomation(admission, wake),
    run: (lane = 'farm') => service.runRanchAutomation(lane),
    getRanchSchedule: () => service.getRanchSchedule(),
    onGrassHarvest: () => service.onGrassHarvest(),
    getRoutineState,
    resetSchedule: () => {},
    noteBookReward: () => false,
    noteRanchFacilities: () => false,
    requestMarketCheck: () => {},
    noteMarketVisit: () => false,
};
