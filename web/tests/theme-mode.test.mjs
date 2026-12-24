/**
 * 主题模式（auto / manual）与明暗配对的行为测试。
 *
 * 这块是用户最容易踩坑的地方：设置里选了「跟随系统」，重开页面又变回手动；
 * 或者系统切到深色，页面纹丝不动。所以不能只断言「源码里写了这几个函数」，
 * 要用真实模块跑起来，验证存取、降级、配对推导和监听回调。
 *
 * 加载方式沿用仓库既有做法：用自带的 typescript 把 .ts 擦掉类型后 import，
 * 不引入额外依赖，也不要求 Node 版本支持 strip-types。
 */

import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SRC = path.join(HERE, '..', 'src')

async function loadTs(relativePath) {
  const file = path.join(SRC, relativePath)
  const source = fs.readFileSync(file, 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      isolatedModules: true,
    },
  })
  return import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`)
}

const theme = await loadTs('utils/theme.ts')

// ============ 测试替身 ============

/** 可控的 localStorage 替身；broken 时所有读写都抛，用来验证降级路径。 */
function makeStorage(broken = false) {
  const map = new Map()
  const guard = () => {
    if (broken)
      throw new Error('storage blocked')
  }
  return {
    map,
    getItem(key) {
      guard()
      return map.has(key) ? map.get(key) : null
    },
    setItem(key, value) {
      guard()
      map.set(key, String(value))
    },
    removeItem(key) {
      guard()
      map.delete(key)
    },
  }
}

function useStorage(broken = false) {
  const storage = makeStorage(broken)
  globalThis.localStorage = storage
  return storage
}

/** matchMedia 替身：能读 matches，也能手动派发 change。 */
function useMatchMedia({ dark = false, legacy = false } = {}) {
  const listeners = new Set()
  const media = {
    media: '(prefers-color-scheme: dark)',
    matches: dark,
  }
  if (legacy) {
    media.addListener = cb => listeners.add(cb)
    media.removeListener = cb => listeners.delete(cb)
  }
  else {
    media.addEventListener = (type, cb) => {
      if (type === 'change')
        listeners.add(cb)
    }
    media.removeEventListener = (type, cb) => {
      if (type === 'change')
        listeners.delete(cb)
    }
  }
  globalThis.window = { matchMedia: () => media }
  return {
    media,
    listeners,
    /** 模拟系统配色切换：改 matches 再派发一次 change。 */
    setDark(next) {
      media.matches = next
      for (const cb of [...listeners]) cb()
    },
  }
}

const savedWindow = globalThis.window
const savedStorage = globalThis.localStorage
const savedDocument = globalThis.document

test.after(() => {
  globalThis.window = savedWindow
  globalThis.localStorage = savedStorage
  globalThis.document = savedDocument
})

// ============ 模式存取 ============

test('没存过模式时默认手动，不是跟随系统', () => {
  useStorage()
  useMatchMedia({ dark: true })
  // 系统是深色也不能自作主张：没有显式存过 auto 就按手动处理
  assert.equal(theme.readSavedThemeMode(), 'manual')
})

test('存了 auto 能读回 auto，存了 manual 能读回 manual', () => {
  const storage = useStorage()
  theme.saveThemeMode('auto')
  assert.equal(storage.map.get('ui_theme_mode'), 'auto')
  assert.equal(theme.readSavedThemeMode(), 'auto')

  theme.saveThemeMode('manual')
  assert.equal(theme.readSavedThemeMode(), 'manual')
})

test('模式值被写坏时回落到手动，不把脏值当 auto', () => {
  const storage = useStorage()
  storage.map.set('ui_theme_mode', 'AUTO')
  assert.equal(theme.readSavedThemeMode(), 'manual')
  storage.map.set('ui_theme_mode', '1')
  assert.equal(theme.readSavedThemeMode(), 'manual')
  storage.map.set('ui_theme_mode', '')
  assert.equal(theme.readSavedThemeMode(), 'manual')
})

test('浏览器禁用存储时读写都不抛，模式按手动处理', () => {
  useStorage(true)
  assert.equal(theme.readSavedThemeMode(), 'manual')
  assert.doesNotThrow(() => theme.saveThemeMode('auto'))
  assert.doesNotThrow(() => theme.saveThemePair({ light: 'light-blue', dark: 'dark-blue' }))
  assert.equal(theme.readSavedThemePair(), null)
})

// ============ 明暗配对 ============

test('配对只在「一浅一深」且都是合法主题时成立', () => {
  const storage = useStorage()

  theme.saveThemePair({ light: 'light-blue', dark: 'dark-blue' })
  assert.deepEqual(theme.readSavedThemePair(), { light: 'light-blue', dark: 'dark-blue' })
  assert.equal(storage.map.get('ui_theme_light'), 'light-blue')
  assert.equal(storage.map.get('ui_theme_dark'), 'dark-blue')

  // 两个都给深色：不构成配对，避免跟随系统时选不出浅色
  theme.saveThemePair({ light: 'dark-teal', dark: 'dark-purple' })
  assert.equal(theme.readSavedThemePair(), null)

  // 两个都给浅色：同样不成立
  theme.saveThemePair({ light: 'light-pink', dark: 'light-green' })
  assert.equal(theme.readSavedThemePair(), null)

  // 主题名不存在：不成立
  theme.saveThemePair({ light: 'light-blue', dark: 'dark-unknown' })
  assert.equal(theme.readSavedThemePair(), null)
})

test('配对缺一边就是 null，不做一半的兜底', () => {
  const storage = useStorage()
  storage.map.set('ui_theme_light', 'light-blue')
  assert.equal(theme.readSavedThemePair(), null)
  storage.map.delete('ui_theme_light')
  storage.map.set('ui_theme_dark', 'dark-blue')
  assert.equal(theme.readSavedThemePair(), null)
})

// ============ 系统偏好 ============

test('没有 window 或 matchMedia 时视为浅色，不炸', () => {
  useStorage()
  globalThis.window = undefined
  assert.equal(theme.systemPrefersDark(), false)

  globalThis.window = {}
  assert.equal(theme.systemPrefersDark(), false)

  // matchMedia 存在但不是函数（某些嵌入式 WebView）
  globalThis.window = { matchMedia: 'nope' }
  assert.equal(theme.systemPrefersDark(), false)
})

test('systemPrefersDark 直接反映 matchMedia 的 matches', () => {
  useStorage()
  useMatchMedia({ dark: true })
  assert.equal(theme.systemPrefersDark(), true)

  useMatchMedia({ dark: false })
  assert.equal(theme.systemPrefersDark(), false)
})

test('watchSystemTheme 注册 change 监听，返回的函数能注销', () => {
  useStorage()
  const media = useMatchMedia({ dark: false })
  let hits = 0
  const stop = theme.watchSystemTheme(() => {
    hits++
  })

  assert.equal(media.listeners.size, 1)
  media.setDark(true)
  assert.equal(hits, 1)
  media.setDark(false)
  assert.equal(hits, 2)

  stop()
  assert.equal(media.listeners.size, 0)
  media.setDark(true)
  assert.equal(hits, 2, '注销后不该再被回调')
})

test('watchSystemTheme 兼容只有 addListener 的老实现', () => {
  useStorage()
  const media = useMatchMedia({ dark: false, legacy: true })
  let hits = 0
  const stop = theme.watchSystemTheme(() => {
    hits++
  })

  media.setDark(true)
  assert.equal(hits, 1)

  stop()
  assert.equal(media.listeners.size, 0)
  media.setDark(false)
  assert.equal(hits, 1)
})

test('watchSystemTheme 在没有 matchMedia 的环境返回空注销函数', () => {
  useStorage()
  globalThis.window = undefined
  const stop = theme.watchSystemTheme(() => {})
  assert.equal(typeof stop, 'function')
  assert.doesNotThrow(() => stop())
})

// ============ 首帧解析 ============

test('手动模式：首帧就用存下的那套配色，忽略系统深浅', () => {
  const storage = useStorage()
  storage.map.set('ui_theme', 'light-pink')
  storage.map.set('ui_theme_mode', 'manual')
  useMatchMedia({ dark: true })

  assert.equal(theme.resolveInitialTheme(), 'light-pink')
})

test('自动模式：按系统深浅在配对里取对应一边', () => {
  const storage = useStorage()
  storage.map.set('ui_theme_pair_ignored', 'x')
  theme.saveThemeMode('auto')
  theme.saveThemePair({ light: 'light-green', dark: 'dark-teal' })

  useMatchMedia({ dark: true })
  assert.equal(theme.resolveInitialTheme(), 'dark-teal')

  useMatchMedia({ dark: false })
  assert.equal(theme.resolveInitialTheme(), 'light-green')
})

test('自动模式但没存配对：用当前主题和它的配对色推导', () => {
  const storage = useStorage()
  theme.saveThemeMode('auto')

  // 当前是浅色主题 → 深色时用 pairedTheme
  storage.map.set('ui_theme', 'light-blue')
  useMatchMedia({ dark: true })
  assert.equal(theme.resolveInitialTheme(), 'dark-blue')

  // 当前是深色主题 → 浅色时反查回浅色一边
  storage.map.set('ui_theme', 'dark-purple')
  useMatchMedia({ dark: false })
  assert.equal(theme.resolveInitialTheme(), 'light-pink')
})

test('自动模式且什么都没存：落到默认主题的配对色', () => {
  const storage = useStorage()
  theme.saveThemeMode('auto')
  storage.map.delete('ui_theme')

  useMatchMedia({ dark: true })
  assert.equal(theme.resolveInitialTheme(), 'dark-blue')
  useMatchMedia({ dark: false })
  assert.equal(theme.resolveInitialTheme(), 'light-blue')
})

// ============ 配对映射自洽 ============

test('pairedTheme 落在相反明暗上，三组标准配对能来回走通', () => {
  for (const key of Object.keys(theme.THEMES)) {
    const pair = theme.pairedTheme(key)
    assert.ok(theme.isTheme(pair), `${key} 的配对 ${pair} 必须是合法主题`)
    assert.notEqual(pair, key, `${key} 不该和自己配对`)
    assert.notEqual(
      theme.THEMES[pair].isDark,
      theme.THEMES[key].isDark,
      `${key} 与 ${pair} 必须一明一暗`,
    )
  }

  // 3 浅 5 深，只能凑出三组标准配对；多出来的两套深色借用最近邻的浅色。
  for (const [light, dark] of [['light-blue', 'dark-blue'], ['light-green', 'dark-teal'], ['light-pink', 'dark-red']]) {
    assert.equal(theme.pairedTheme(light), dark, `${light} 应配 ${dark}`)
    assert.equal(theme.pairedTheme(dark), light, `${dark} 应能回到 ${light}`)
  }

  // 额外的深色主题不能自成一格：必须落到某套合法浅色上，否则系统切浅色时会拿到深色。
  for (const extra of ['dark-purple', 'dark-orange']) {
    const fallback = theme.pairedTheme(extra)
    assert.equal(theme.THEMES[fallback].isDark, false, `${extra} 的浅色兜底必须是浅色`)
  }
})

// ============ 落到 DOM ============

test('applyThemeToDocument 写入变量、color-scheme 与 dark 类', () => {
  useStorage()
  const properties = new Map()
  const classes = new Set()
  globalThis.document = {
    documentElement: {
      style: { setProperty: (name, value) => properties.set(name, value), colorScheme: '' },
      classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) },
    },
    querySelector: () => null,
  }
  const root = globalThis.document.documentElement

  const applied = theme.applyThemeToDocument('dark-red')
  assert.equal(applied, 'dark-red')
  assert.equal(properties.get('--theme-bg'), '#271b20')
  assert.equal(properties.get('--theme-primary'), '#fda4af')
  assert.equal(properties.get('--theme-primary-rgb'), '253, 164, 175')
  assert.equal(root.style.colorScheme, 'dark')
  assert.ok(classes.has('dark'))

  // 换成浅色主题必须把 dark 类摘掉，否则全局仍是深色样式
  theme.applyThemeToDocument('light-green')
  assert.equal(root.style.colorScheme, 'light')
  assert.equal(classes.has('dark'), false)
})

test('applyThemeToDocument 遇到非法主题名回落到默认主题', () => {
  useStorage()
  const properties = new Map()
  globalThis.document = {
    documentElement: {
      style: { setProperty: (name, value) => properties.set(name, value), colorScheme: '' },
      classList: { toggle: () => {} },
    },
    querySelector: () => null,
  }

  const applied = theme.applyThemeToDocument('dark-nope')
  assert.equal(applied, theme.DEFAULT_THEME)
  assert.equal(properties.get('--theme-bg'), theme.THEMES[theme.DEFAULT_THEME].bg)
})
