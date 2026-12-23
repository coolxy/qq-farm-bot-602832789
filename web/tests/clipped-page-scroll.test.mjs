import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'

import { fileURLToPath } from 'node:url'

// 背景：Pet.vue 在桌面端把整页设为 lg:overflow-hidden，滚动必须由页内直接挂载的面板自己承担。
// #363 修过宠物旅行（PetTravelPanel），#367 又在宠物装扮（PetShopPanel）上复现同一问题。
// 这里把「裁剪页面 → 直接子面板必须自带纵向滚动」做成全量扫描，防止再整份换上游面板时复发。

const srcRoot = fileURLToPath(new URL('../src', import.meta.url))
const TEMPLATE = /<template>([\s\S]*)<\/template>\s*(?:<script|<style|$)/
// 固定高度 / 弹层类组件不需要滚动；PageTabs 是固定高度的页签栏，只在放不下时横向滚动
const EXEMPT = new Set(['FarmPageHeader', 'ShopBuyDialog', 'BaseDialog', 'ConfirmModal', 'NModal', 'NDialog', 'Teleport', 'Transition', 'PageTabs', 'ListSkeleton'])

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory())
      walk(full, out)
    else if (entry.name.endsWith('.vue'))
      out.push(full)
  }
  return out
}

function rootInfo(source) {
  const match = source.match(TEMPLATE)
  if (!match)
    return null
  const body = match[1].replace(/^(?:\s*<!--[\s\S]*?-->)+/, '')
  const tag = body.match(/^\s*<([a-z][\w.-]*)\s([^>]*)>/i)
  if (!tag)
    return null
  const cls = (tag[2].match(/(?:^|\s)(?::class|class)="([^"]*)"/g) || [])
    .map(x => x.replace(/^[^"]*"/, '').replace(/"$/, ''))
    .join(' ')
  return { cls, lines: match[1].split('\n') }
}

function selfScrolls(source, cls) {
  if (/overflow-y-auto|overflow-auto|overflow-y-scroll/.test(cls))
    return true
  const first = cls.trim().split(/\s+/).find(c => /^[a-z][\w-]*$/.test(c))
  if (!first)
    return false
  return new RegExp(`\\.${first}\\s*\\{[^}]*overflow-y:\\s*(auto|scroll)`).test(source)
}

const files = walk(srcRoot)

test('裁剪型页面根（overflow-hidden）直接挂载的子面板都自带纵向滚动', () => {
  const problems = []
  const scanned = []
  for (const file of files) {
    const source = readFileSync(file, 'utf8')
    const info = rootInfo(source)
    if (!info)
      continue
    const clips = /overflow-hidden/.test(info.cls) && !/overflow-y-auto|overflow-auto/.test(info.cls)
    if (!clips)
      continue
    scanned.push(path.relative(srcRoot, file))
    const rootLine = info.lines.find(line => line.trim()) || ''
    const childRe = new RegExp(`^ {${(rootLine.match(/^\s*/) || [''])[0].length + 2}}<([A-Z][\\w.]*)`)
    for (const line of info.lines) {
      const hit = line.match(childRe)
      if (!hit)
        continue
      const name = hit[1].split('.').pop()
      if (EXEMPT.has(name))
        continue
      // PetTravelPanel 有两个同名文件：Pet.vue 实际挂载的是 components/pet/ 那个，
      // 这里必须解析到真实被引用的那份，不能误取 components/activity/ 里的同名面板。
      let target
      if (name === 'PetTravelPanel')
        target = files.find(f => f.endsWith(path.join('components', 'pet', 'PetTravelPanel.vue')))
          || files.find(f => path.basename(f, '.vue') === name)
      else
        target = files.find(f => path.basename(f, '.vue') === name)
      if (!target)
        continue
      const targetSource = readFileSync(target, 'utf8')
      const targetInfo = rootInfo(targetSource)
      if (name === 'PetTravelPanel' && /travel\/TravelPanel\.vue/.test(targetSource))
        continue
      if (!targetInfo || !selfScrolls(targetSource, targetInfo.cls))
        problems.push(`${path.relative(srcRoot, file)} → <${name}>`)
    }
  }
  assert.ok(scanned.includes(path.join('views', 'Pet.vue')), '应扫描到 Pet.vue（桌面端 lg:overflow-hidden）')
  assert.deepEqual(problems, [], `以下面板挂在裁剪页面里却不能滚动：\n${problems.join('\n')}`)
})

test('宠物装扮面板根容器在本地裁剪布局内自行纵向滚动', () => {
  const panel = readFileSync(new URL('../src/components/commerce/PetShopPanel.vue', import.meta.url), 'utf8')
  const rootStyle = panel.match(/\.petshop-panel \{[^}]*\}/)?.[0]
  assert.ok(rootStyle, '缺少宠物装扮根容器样式')
  assert.match(rootStyle, /min-height: 0;/)
  assert.match(rootStyle, /flex: 1 1 auto;/)
  assert.match(rootStyle, /overflow-y: auto;/)
  assert.match(rootStyle, /overscroll-behavior: contain;/)
})
