import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const read = relative => readFileSync(new URL(relative, import.meta.url), 'utf8')
const pet = read('../src/views/Pet.vue')
const travelPanel = read('../src/components/pet/PetTravelPanel.vue')
const evolutionTravelPanel = read('../src/components/pet/travel/TravelPanel.vue')
const travelAssets = read('../src/components/activity/gameplays/chuanshu/assets.ts')
const baseButton = read('../src/components/ui/BaseButton.vue')
const legacyPanel = new URL('../src/components/PetPanel.vue', import.meta.url)
const evolutionRepo = new URL('../../../qq-farm-evolution/', import.meta.url)
const EVOLUTION_TRAVEL_PARITY_REF = '7be9e905c30b200393ec687b84d7b0524e0d9b07'
function evolutionActivityAt(name) {
  try {
    return execFileSync('git', ['-C', fileURLToPath(evolutionRepo), 'show', `${EVOLUTION_TRAVEL_PARITY_REF}:web/src/components/activity/${name}`], { encoding: 'utf8' })
  }
  catch {
    return null
  }
}
const withoutImports = source => source.replace(/\r\n/g, '\n').split('\n').filter(line => !line.startsWith('import ')).join('\n')
function normalizeTemplateSource(source) {
  return withoutImports(source)
    .replace(/(?<!:)class="([^"]*)"/g, (_, value) => `class="${value.trim().split(/\s+/).sort().join(' ')}"`)
    .replace(/\s+/g, ' ')
    .trim()
}

// 本地面板在 evolution 基础上新增了 /activity-assets 取图（<img> 行、image?/avatar? 字段、travelIcon 助手）。
// 比对 E 源前把这些“新增取图”归一去掉，守卫仍校验其余结构逐字一致。
function stripTravelImageExtras(source) {
  // 头像取图新增：把「overflow-hidden + <img> + <template v-else>首字母</template>」的圆形头像
  // 还原成参考里的单行首字母 span，让“本地新增取图”不影响结构比对。
  source = source.replace(
    /<span ([^>]*?)>\s*<img\b[^>]*>\s*<template v-else>([\s\S]*?)<\/template>\s*<\/span>/g,
    (_, attrs, inner) => `<span ${attrs.replace(/\soverflow-hidden\b/, '')}>${inner.trim()}</span>`,
  )
  const out = []
  let inHelper = false
  for (const line of source.replace(/\r\n/g, '\n').split('\n')) {
    const t = line.trim()
    if (t.startsWith('<img'))
      continue
    if (t === 'image?: string' || t === 'avatar?: string')
      continue
    if (/^const TRAVEL_ASSET_BASE = /.test(t))
      continue
    if (/^function travelIcon\(/.test(t)) {
      inHelper = true
      continue
    }
    if (inHelper) {
      if (t === '}')
        inHelper = false
      continue
    }
    out.push(line.replace(/,\s*image\?: string/g, ''))
  }
  return out.join('\n')
}

// 上游 PR #125 重写的是 components/PetPanel.vue，本地在 4dacc149 里刻意删掉了它，
// 改用自研的 views/Pet.vue（带资本模式页签）。这里锁住这个决策，避免下次同步误把旧组件捡回来。
test('本地宠物页仍是 views/Pet.vue，不重新引入上游 PetPanel.vue', () => {
  assert.equal(existsSync(legacyPanel), false, 'PetPanel.vue 会覆盖本地资本模式与自研 UI，不应恢复')
  assert.match(pet, /title="宠物小屋"/)
  assert.match(pet, /'capital'/)
  assert.doesNotMatch(pet, /NButton/)
})

test('狗粮不足一天有低量判定，且同时作用于时长数字与进度条', () => {
  assert.match(pet, /const durationLow = computed\(\(\) => !!deployed\.value && remainSeconds\.value < 86400\)/)
  assert.match(pet, /:class="durationLow \? 'text-\[var\(--ui-danger\)\]' : 'text-\[var\(--theme-text\)\]'"/)
  assert.match(pet, /:class="durationLow \? 'bg-\[var\(--ui-danger\)\]' : 'bg-\[var\(--theme-primary\)\]'"/)
  assert.match(pet, /守护剩余不足 1 天，建议补充狗粮/)
  const hint = pet.indexOf('v-if="durationLow"')
  const meter = pet.indexOf('foodPercent')
  assert.ok(meter > 0 && hint > meter, '低量提示必须放在进度条之后')
})

test('喂食按钮禁用时给出具体原因，可用时说明份数', () => {
  assert.match(pet, /function feedTitle\(food: \{ id: number, count: number \}\)/)
  assert.match(pet, /狗盆中没有该狗粮/)
  assert.match(pet, /正在喂食中/)
  assert.match(pet, /喂食份数需为 1–库存之间的整数/)
  assert.match(pet, /立即喂食 \$\{getFeedCount\(food\.id\)\} 份/)
  assert.match(pet, /:title="feedTitle\(food\)"/)
})

test('BaseButton 显式声明并绑定 title，按钮灰着时提示才真的能显示', () => {
  assert.match(baseButton, /title\?: string/)
  const bindings = baseButton.match(/:title="title"/g) || []
  assert.equal(bindings.length, 2, '普通按钮与 RouterLink 两条分支都要绑定 title')
})

// 上游 PR #125 的 rarityTone：本地 v3.16.0 评估时因「会改视觉」暂缓，
// 现在等价落地到 views/Pet.vue。rarity / rarityLabel 后端与 store 本来就有，
// 这里只锁「本地 UI 真的把徽章渲染出来了」，不重新引入 PetPanel.vue。
test('稀有度徽章按 rarity 分四档，且在守护条与宠物卡片两处渲染', () => {
  const definition = pet.match(/function rarityTone\(rarity: number\): RarityTone \{[\s\S]*?\n\}/)
  assert.ok(definition, 'rarityTone 必须存在')
  const tone = new Function(`${definition[0].replace(/\(rarity: number\): RarityTone/, '(rarity)')}; return rarityTone`)()
  assert.equal(tone(0), 'plain')
  assert.equal(tone(1), 'plain')
  assert.equal(tone(2), 'green')
  assert.equal(tone(3), 'blue')
  assert.equal(tone(4), 'gold')
  assert.equal(tone(99), 'gold', '4 以上一律按最高档')
  assert.equal(tone(Number.NaN), 'plain', '脏数据落到灰档，不能抛错')

  const bindings = pet.match(/:class="`pet-rarity--\$\{rarityTone\([^`]+\)\}`"/g) || []
  assert.equal(bindings.length, 2, '当前守护条与名册卡片都要绑定徽章配色')
  assert.match(pet, /\{\{ deployed\.rarityLabel \}\}/)
  assert.match(pet, /\{\{ dog\.rarityLabel \}\}/)
  for (const toneClass of ['gold', 'blue', 'green', 'plain'])
    assert.match(pet, new RegExp(`\\.pet-rarity--${toneClass} \\{`))
  for (const token of ['--ui-warning', '--ui-blue', '--ui-primary', '--ui-muted'])
    assert.ok(pet.includes(`var(${token})`), '配色必须走本地 --ui-* 令牌，亮/暗自动切换')
  assert.doesNotMatch(pet, /NTag/, '不引入上游的 naive-ui 组件')
})

test('稀有度徽章不被手机端「隐藏 Lv」规则误伤', () => {
  assert.match(pet, /\.dog-card > :first-child > :last-child > div > span \{\s*display: none;/)
  const card = pet.slice(pet.indexOf('<article\n              v-for="dog in sortedDogs"'), pet.indexOf('</article>'))
  const innerDivAt = card.indexOf('class="min-w-0 flex items-center gap-1"')
  const rarityAt = card.indexOf('class="pet-rarity"')
  const levelAt = card.indexOf('Lv.')
  assert.ok(innerDivAt > 0 && rarityAt > innerDivAt, '徽章放在内层容器里，手机端不会当成外层直接子 span 隐藏')
  assert.ok(levelAt > rarityAt, '等级仍是名字行的直接子 span，继续按原有规则在手机端隐藏')
})

test('宠物旅行页只展示旅行数据，自动化设置统一归农场日常（与上游 li 一致）', () => {
  assert.doesNotMatch(travelPanel, /useSettingStore|BaseSwitch|travel_auto_/)
  assert.match(pet, /<PetTravelPanel v-else-if="tab === 'travel'" ref="travelPanel" \/>/)
  assert.match(travelPanel, /components\/pet\/travel\/TravelPanel\.vue/)
  assert.match(travelPanel, /:account-id="String\(currentAccountId\)"/)
})

test('宠物页头刷新按钮按当前页签委派，游历页签刷新行程并复用加载态', () => {
  assert.match(travelPanel, /const panel = ref<InstanceType<typeof EvolutionTravelPanel> \| null>\(null\)/)
  assert.match(travelPanel, /defineExpose\(\{ refresh, busy \}\)/)
  assert.match(pet, /const pageRefreshing = computed\(\(\) => loading\.value \|\| \(tab\.value === 'travel' && travelPanel\.value\?\.busy === true\)\)/)
  assert.match(pet, /if \(tab\.value === 'travel'\)[\s\S]{0,80}await travelPanel\.value\?\.refresh\(\)/)
  assert.match(pet, /@click="refreshCurrentPage"/)
  assert.match(pet, /<PetTravelPanel v-else-if="tab === 'travel'" ref="travelPanel" \/>/)
})

// v3.67.2 / #387：宠物游历页一比一复刻 evolution 的 PetTravelPanel（六页签含「托管设置」），
// 数据改走 /api/activity/pet-travel*（面板 + policy + action）。文创藏品入口仍在图鉴页的
// CollectionsPanel，不在游历页签里（旧版 ChuanshuMemoryTab 的藏品 tab 已随复刻退役）。
test('游历新版面一比一复刻 evolution：六页签 + 托管设置 + 面板统一走 useGamePanel', () => {
  assert.match(evolutionTravelPanel, /useGamePanel<Panel>\(props\.accountId, '\/api\/activity\/pet-travel'\)/)
  assert.match(evolutionTravelPanel, /key: 'policy', label: '托管设置'/)
  assert.match(evolutionTravelPanel, /interface Policy extends ExtraPolicy/)
  assert.match(evolutionTravelPanel, /smart: boolean/)
  assert.match(evolutionTravelPanel, /dailyGold: number/)
  assert.match(evolutionTravelPanel, /const extras = \{ autoInvite: false, autoJoin: false, buyJoinFood: false, autoReceive: false, autoGive: false, autoAsk: false, autoDecline: false, autoMark: false, dailyFragments: 0 \}/)
  assert.match(evolutionTravelPanel, /requestReview\.value = \{ \.\.\.review, path: '\/action', body: \{ \.\.\.review\.body, stamp: state\.value\.stamp \} \}/)
  assert.match(evolutionTravelPanel, /void submit\('\/action', \{ stamp: state\.value\.stamp, action \}\)/)
  assert.match(evolutionTravelPanel, /<ConfirmModal :show="!!requestReview"/)
  assert.match(evolutionTravelPanel, /<TravelRewards\s+v-if="state\.progress" :progress="state\.progress" :now="now" :busy="busy \|\| stale \|\| !!requestReview"/)
  assert.match(evolutionTravelPanel, /:automatic="!!\(data\?\.policy\.smart \|\| data\?\.policy\.autoRewards\)" @claim="claim"/)
  assert.match(evolutionTravelPanel, /<TravelParty\s+v-else-if="tab === 'party' && state && !state\.starter && party"/)
  assert.match(evolutionTravelPanel, /<TravelPostcards\s+v-else-if="tab === 'book' && state && !state\.starter && book"/)
  assert.match(evolutionTravelPanel, /<TravelAtlas\s+v-else-if="tab === 'atlas' && state\?\.progress && !state\.starter"/)
  assert.match(evolutionTravelPanel, /async function moreDiaries\(\)/)
  assert.doesNotMatch(evolutionTravelPanel, /ChuanshuMemoryTab|useTravelStore|useCollectionsStore/, '游历页不再内嵌藏品 / 旧 404 面板 store')
})

test('游历主体与子组件和 evolution 源文件一致（仅组件相对路径适配 + 本地新增取图）', () => {
  // E 版只用于观察对比；本地在 E 基础上新增了 /activity-assets 取图，用 stripTravelImageExtras 归一后再比对。
  const referencePanel = evolutionActivityAt('PetTravelPanel.vue')
  if (referencePanel) {
    assert.equal(
      normalizeTemplateSource(stripTravelImageExtras(evolutionTravelPanel)),
      normalizeTemplateSource(stripTravelImageExtras(referencePanel)),
      'TravelPanel 正文须与 evolution 一致（除本地新增取图）',
    )
  }
  const referenceAtlas = evolutionActivityAt('TravelAtlas.vue')
  if (referenceAtlas) {
    assert.equal(
      withoutImports(stripTravelImageExtras(read('../src/components/pet/travel/TravelAtlas.vue'))),
      withoutImports(stripTravelImageExtras(referenceAtlas)),
      'TravelAtlas 仅允许改类型 import 路径与本地新增取图',
    )
  }
  for (const name of ['TravelParty.vue', 'TravelPostcards.vue', 'TravelRewards.vue', 'TravelLandscape.vue']) {
    const reference = evolutionActivityAt(name)
    if (!reference)
      continue
    assert.equal(stripTravelImageExtras(reference), stripTravelImageExtras(read(`../src/components/pet/travel/${name}`)), `${name} 须与锁定参考提交一致（除本地新增取图）`)
  }
})

test('文创藏品入口仍在图鉴页，游历页不重复挂 CollectionsPanel', () => {
  const illustrated = read('../src/views/Illustrated.vue')
  assert.match(illustrated, /import CollectionsPanel from '@\/components\/CollectionsPanel\.vue'/)
  assert.match(illustrated, /<CollectionsPanel v-if="currentTab === 'collection'" \/>/)
  const collections = read('../src/components/CollectionsPanel.vue')
  assert.match(collections, /useCollectionsStore/)
  assert.match(collections, /operate\('upgrade', \{/)
  assert.match(collections, /operate\('display', \{/)
})

test('同游接受、出发与领奖都经由服务端 stamp 二次确认，未确认不提交', () => {
  assert.match(evolutionTravelPanel, /function join\(offer: TravelOffer\)/)
  assert.match(evolutionTravelPanel, /confirmAction\('start', offer\)/)
  assert.match(evolutionTravelPanel, /body: \{ \.\.\.base, dogId: dogId\.value, toyId: toyId\.value, \.\.\.\(partner && \{ partner: partner\.ref \}\) \}/)
  assert.match(evolutionTravelPanel, /function claim\(action: 'initial' \| 'letter' \| 'settle' \| 'album' \| 'pass'\)/)
  assert.match(evolutionTravelPanel, /const base = \{ stamp: trip\.stamp, action, foodId: food\.value\.id, count: count\.value \}/)
  assert.match(evolutionTravelPanel, /function invite\(person: TravelContact\)/)
  assert.match(evolutionTravelPanel, /body: \{ action: 'invite', ref: person\.ref \}/)
})

test('宠物旅行根容器沿用上游 li 布局，并在本地裁剪布局内自行纵向滚动', () => {
  const travelView = read('../src/components/pet/travel/TravelPanel.vue')
  const shell = read('../src/components/pet/PetTravelPanel.vue')
  const shellStyle = shell.match(/\.pet-travel-panel \{[^}]*\}/)?.[0]
  const rootStyle = shell.match(/\.pet-travel-panel :deep\(\.travel\) \{[^}]*\}/)?.[0]
  assert.ok(shellStyle && rootStyle, '缺少旅行根容器样式')
  // 本地 Pet.vue 在桌面端是 lg:overflow-hidden，滚动必须由面板自己承担。
  assert.match(shellStyle, /min-height: 0;/)
  assert.match(rootStyle, /flex: 1 1 auto;/)
  assert.match(rootStyle, /overflow-y: auto;/)
  assert.match(rootStyle, /overscroll-behavior: contain;/)
  assert.match(travelView, /\.travel \{/)
})

test('川蜀纪行官方素材清单完整，110 张图片均为非空 PNG', () => {
  const manifestUrl = new URL('../public/activity-assets/chuanshu/manifest.json', import.meta.url)
  const manifest = JSON.parse(readFileSync(manifestUrl, 'utf8'))
  assert.equal(manifest.length, 110)
  assert.equal(new Set(manifest.map(item => item.file)).size, 110, '素材路径不能重复')
  assert.match(travelAssets, /activity-assets\/chuanshu\/\$\{dir\}\/\$\{key\}\.png/)

  const expectedDirectories = new Set([
    'collectIcon',
    'icon',
    'petTravelCards',
    'petTravelCityDetail',
    'petTravelDogIcon',
    'petTravelIcon',
    'petTravelLetter',
    'petTravelMap',
    'petTravelRecord',
  ])
  assert.deepEqual(new Set(manifest.map(item => item.dir)), expectedDirectories)
  for (const staticImage of [
    'petTravelRecord/img_petTravelRecord_topBg.png',
    'petTravelMap/img_petTravelMap_map0.png',
    'petTravelMap/img_petTravelMap_locking1.png',
  ])
    assert.ok(manifest.some(item => item.file === staticImage), `静态引用缺少 ${staticImage}`)

  const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  for (const item of manifest) {
    assert.match(item.file, /^[\w/-]+\.png$/, `非法素材路径：${item.file}`)
    const fileUrl = new URL(`../public/activity-assets/chuanshu/${item.file}`, import.meta.url)
    assert.ok(existsSync(fileUrl), `素材不存在：${item.file}`)
    const content = readFileSync(fileUrl)
    assert.ok(content.length > 8, `空素材：${item.file}`)
    assert.ok(content.subarray(0, 8).equals(pngSignature), `不是有效 PNG：${item.file}`)
  }
})
