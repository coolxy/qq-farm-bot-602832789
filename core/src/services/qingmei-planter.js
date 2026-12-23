// 青美(琼酿换万金)播种器。
// 仅在账号开关 qingmei_auto_plant 开启时被调用：把「黑布林种子」种到空地，并收获「成熟的黑色布林」。
// 严格限定黑布林（seed 20017 / plant 1020017），收获只挑 plant.id===1020017 且 MATURE 的地块，
// 绝不会误收其它作物；播种也只种 seed 20017，且只种真正空地。任何异常都被吞掉并记录日志，不影响主流程。
const QINGMEI_SEED_ID = 20017;
const QINGMEI_PLANT_ID = 1020017;
const MAX_PLANT_PER_RUN = 12;

const toNum = (value) => {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
};

function analyzeOwnLands(lands) {
    const { getCurrentPhase } = require('./farm/land-analysis');
    const { PlantPhase } = require('../config/config');
    const empty = [];
    const matureBlackPlum = [];
    for (const land of (Array.isArray(lands) ? lands : [])) {
        const landId = toNum(land && (land.id ?? land.land_id));
        if (landId <= 0) continue;
        const plant = land && land.plant;
        if (!plant || !Array.isArray(plant.phases) || plant.phases.length === 0) {
            empty.push(landId);
            continue;
        }
        const phase = getCurrentPhase(plant.phases, false, '', toNum(plant.id));
        if (!phase || phase.phase === PlantPhase.UNKNOWN) {
            empty.push(landId);
            continue;
        }
        if (toNum(plant.id) === QINGMEI_PLANT_ID && phase.phase === PlantPhase.MATURE) matureBlackPlum.push(landId);
    }
    return { empty, matureBlackPlum };
}

async function runQingmeiPlanting({ apply = false, log = () => {} } = {}) {
    const { getAllLands, harvest } = require('./farm/api');
    let lands = [];
    try {
        const reply = await getAllLands();
        lands = (reply && reply.lands) || [];
    } catch (error) {
        log('活动', `琼酿播种器：读取自家地块失败（可能不在农场场景）: ${error && error.message}`, {
            module: 'activity', event: '琼酿播种', result: 'read_lands_failed',
        });
        return { apply, emptyCount: 0, matureCount: 0, harvested: 0, planted: 0, error: String(error && error.message || error) };
    }

    const { empty, matureBlackPlum } = analyzeOwnLands(lands);
    let harvested = 0;
    let planted = 0;

    if (apply && matureBlackPlum.length > 0) {
        try {
            await harvest(matureBlackPlum);
            harvested = matureBlackPlum.length;
            log('活动', `琼酿播种器：已收获成熟黑布林 ${harvested} 块`, {
                module: 'activity', event: '琼酿播种', result: 'harvested', landIds: matureBlackPlum,
            });
        } catch (error) {
            log('活动', `琼酿播种器：收获黑布林失败: ${error && error.message}`, {
                module: 'activity', event: '琼酿播种', result: 'harvest_failed',
            });
        }
    }

    if (apply && empty.length > 0) {
        const targets = empty.slice(0, MAX_PLANT_PER_RUN);
        try {
            const { plantSeeds } = require('./farm/planting');
            const result = await plantSeeds(QINGMEI_SEED_ID, targets, { maxPlantCount: targets.length });
            planted = (result && result.planted) || 0;
            if (planted > 0) {
                log('活动', `琼酿播种器：已在 ${planted} 块空地播种黑布林`, {
                    module: 'activity', event: '琼酿播种', result: 'planted', landIds: (result && result.plantedLandIds) || targets,
                });
            }
        } catch (error) {
            log('活动', `琼酿播种器：播种失败: ${error && error.message}`, {
                module: 'activity', event: '琼酿播种', result: 'plant_failed',
            });
        }
    }

    return { apply, emptyCount: empty.length, matureCount: matureBlackPlum.length, harvested, planted };
}

module.exports = { runQingmeiPlanting, QINGMEI_SEED_ID, QINGMEI_PLANT_ID, MAX_PLANT_PER_RUN };
