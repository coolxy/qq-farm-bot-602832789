export {};

// 静态藏品更新目录（移植自 evolution `services/update-catalog`）。
// 只读配置：持有、星级、展台都需要账号实时状态，这里不伪造，仅补全图片。
const catalog = require('../config/UpdateCatalog.json');
const { getItemImageById, getSeedImageBySeedId } = require('../config/gameConfig');

function readLocalUpdateCatalog(): any {
    const value = JSON.parse(JSON.stringify(catalog));
    for (const group of value.series || []) {
        for (const item of group.items || []) {
            item.image = getItemImageById(item.id) || '';
        }
    }
    for (const crop of value.crops || []) {
        crop.seedImage = getSeedImageBySeedId(crop.seedId) || '';
        crop.fruitImage = getItemImageById(crop.fruitId) || '';
    }
    return value;
}

module.exports = { readLocalUpdateCatalog };
