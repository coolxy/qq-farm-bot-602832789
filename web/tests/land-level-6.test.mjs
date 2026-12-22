import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'

import test from 'node:test'

const read = file => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')
const farmScene = read('components/FarmScene.vue')
const landCard = read('components/LandCard.vue')
const farmLandCard = read('components/FarmLandCard.vue')

/** 官方 LandLevel.json 的等级列表：贴图与上限都以它为准，别再各处硬编码。 */
const landLevels = JSON.parse(readFileSync(new URL('../../core/src/gameConfig/LandLevel.json', import.meta.url), 'utf8'))
const maxLevel = Math.max(...landLevels.map(level => Number(level.id)))

/** 剥掉注释，避免注释里提到字段名就把断言骗过去（v3.50.10 踩过）。 */
function stripComments(source) {
  return source
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
}

test('场景视图的贴图等级上限覆盖官方全部土地等级，不能写死 5', () => {
  assert.equal(maxLevel, 6, '官方 LandLevel.json 目前到 6 级（蓝晶土地）')
  assert.doesNotMatch(
    stripComments(farmScene),
    /Math\.min\(5,/,
    '`Math.min(5, ...)` 会把 6 级蓝晶土地降级成 5 级贴图，等级上限必须取 MAX_LAND_LEVEL',
  )
  assert.match(farmScene, /const MAX_LAND_LEVEL = \d+/, '等级上限要有具名常量')
  const declared = Number(farmScene.match(/const MAX_LAND_LEVEL = (\d+)/)?.[1])
  assert.equal(declared, maxLevel, `MAX_LAND_LEVEL 必须等于官方最高等级 ${maxLevel}`)
})

test('6 级蓝晶土地的四张贴图都在仓库里，场景与合种/缺水状态都取得到图', () => {
  const dir = new URL('../public/game-config/land_images/', import.meta.url)
  for (const name of ['land_valid6.png', 'land_dry6.png', 'land_valid6_2x2.png', 'land_dry6_2x2.png'])
    assert.ok(existsSync(new URL(name, dir)), `缺少 6 级贴图：${name}`)
})

test('贴图地址按等级拼接，6 级不会落到 5 级文件名上', () => {
  const body = farmScene.match(/function textureUrls\(land: any\)[\s\S]*?\n\}/)?.[0]
  assert.ok(body, 'textureUrls 应存在')
  assert.match(body, /\$\{prefix\}\$\{level\}\$\{suffix\}/, '文件名里的等级必须来自 level 变量，不能是常量')
  assert.doesNotMatch(body, /land_valid5|land_dry5/, '不能把 5 级文件名写死成兜底')
  // 6 级素材是后补的，部署包可能缺图：必须有回退候选，否则该地块整块空白。
  assert.match(body, /level - 1/, '最高等级要有「回退到上一级贴图」的候选')
})

test('旋转贴图只对官方标注 rotateTexture 的等级生效，且不作用于合种', () => {
  assert.match(farmScene, /ROTATED_LAND_LEVELS = new Set\(\[5\]\)/, '官方只有紫晶（5 级）的 rotateTexture 为 true')
  assert.doesNotMatch(
    stripComments(farmScene),
    /Number\(land\?\.level\) === 5 && !large/,
    '旋转判定不能再用裸 `=== 5` 硬编码，改为查 ROTATED_LAND_LEVELS',
  )
  const drawBody = farmScene.match(/async function draw\(\)[\s\S]*?\n\}/)?.[0] || ''
  assert.match(drawBody, /ROTATED_LAND_LEVELS\.has\(Number\(land\?\.level\)\) && !large/, '旋转要同时满足「在旋转集合内」与「非合种」')
})

test('6 级土地在卡片视图的四套样式都与 5 级一一对应', () => {
  const selectors = [
    /^\.soil-level-6 \{/m,
    /^\.dark \.land-card\.soil-level-6 \{/m,
  ]
  for (const pattern of selectors)
    assert.match(landCard, pattern, `缺少 6 级样式：${pattern}`)
  // 主样式 / 边框 / 紧凑视图 / 暗色 共 4 处，和 5 级数量一致。
  const fiveCount = (landCard.match(/soil-level-5/g) || []).length
  const sixCount = (landCard.match(/soil-level-6/g) || []).length
  assert.equal(sixCount, fiveCount, `soil-level-6 出现 ${sixCount} 次，应与 soil-level-5 的 ${fiveCount} 次一致`)
  // 等级徽章配色不能漏 6 级，否则徽章回落到 0 级的灰色。
  const badgeMap = landCard.match(/function landTypeBadgeClass[\s\S]*?\n\}/)?.[0] || ''
  assert.match(badgeMap, /6:\s*'bg-\[var\(--ui-blue-soft\)\]/, '等级徽章缺 6 级配色，会回落成灰色')
})

test('共鸣加成按等级命名，蓝晶土地不再显示成紫晶共鸣', () => {
  assert.match(landCard, /resonanceLabel/, '要有按等级取名的计算属性')
  assert.match(landCard, /Number\(land\.value\?\.level\) >= 6 \? '蓝晶共鸣' : '紫晶共鸣'/, '6 级要显示蓝晶共鸣')
  assert.doesNotMatch(
    stripComments(landCard).match(/<span class="i-carbon-flash-filled" \/>[^\n]*/)?.[0] || '',
    /紫晶共鸣<\/span>/,
    '徽章文案不能写死紫晶共鸣',
  )
  assert.match(farmLandCard, />= 6 \? '蓝晶' : '紫晶'/, '紧凑视图的提示文案同样按等级切换')
})

test('后端共鸣加成覆盖 6 级，不能只判 level === 5', () => {
  const analysis = readFileSync(new URL('../../core/src/services/farm/land-analysis.ts', import.meta.url), 'utf8')
  const line = analysis.match(/const purpleCrystalResonanceExpBonus = [^\n]*/)?.[0] || ''
  assert.ok(line, 'purpleCrystalResonanceExpBonus 应存在')
  assert.match(line, /level >= 5/, '6 级蓝晶的 plant_mutant_exp_bonus（3000）比 5 级（2500）更高，必须一起算')
  assert.doesNotMatch(line, /level === 5/, '只判 5 级会让蓝晶上的变异作物拿不到共鸣加成')
})
