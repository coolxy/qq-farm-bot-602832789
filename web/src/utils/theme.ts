export const THEME_KEY = 'ui_theme'
export const THEME_LIGHT_KEY = 'ui_theme_light'
export const THEME_DARK_KEY = 'ui_theme_dark'
export const THEME_MODE_KEY = 'ui_theme_mode'
export const DEFAULT_THEME = 'light-blue'
export type Theme = 'light-blue' | 'light-green' | 'light-pink' | 'dark-blue' | 'dark-purple' | 'dark-teal' | 'dark-orange' | 'dark-red'
export type ThemeMode = 'auto' | 'manual'

export interface ThemeDefinition {
  name: string
  isDark: boolean
  bg: string
  text: string
  primary: string
  secondary: string
  gradient: string
  icon: string
}

export const THEMES: Record<Theme, ThemeDefinition> = {
  /* gradient 字段保留原名以兼容既有引用，但值改成实色：
     主题差异交给 primary / secondary，不再用双色渐变做装饰。 */
  'light-blue': { name: '晴空蓝', isDark: false, bg: '#f4f7fb', text: '#182b42', primary: '#1d4ed8', secondary: '#1e40af', gradient: '#1d4ed8', icon: 'i-carbon-sun' },
  'light-green': { name: '清新绿', isDark: false, bg: '#f2f7f3', text: '#193329', primary: '#166534', secondary: '#14532d', gradient: '#166534', icon: 'i-fas-leaf' },
  'light-pink': { name: '樱花粉', isDark: false, bg: '#fbf4f7', text: '#382631', primary: '#be185d', secondary: '#9d174d', gradient: '#be185d', icon: 'i-carbon-favorite' },
  'dark-blue': { name: '深海蓝', isDark: true, bg: '#101b2b', text: '#edf3fc', primary: '#93c5fd', secondary: '#bfdbfe', gradient: '#2563eb', icon: 'i-carbon-moon' },
  'dark-purple': { name: '紫罗兰', isDark: true, bg: '#1a1728', text: '#f2eefa', primary: '#d8b4fe', secondary: '#e9d5ff', gradient: '#7e22ce', icon: 'i-fas-crown' },
  'dark-teal': { name: '青空青', isDark: true, bg: '#102323', text: '#e1f3ef', primary: '#5eead4', secondary: '#99f6e4', gradient: '#0f766e', icon: 'i-carbon-tree' },
  'dark-orange': { name: '暖阳橙', isDark: true, bg: '#241e19', text: '#fff3e2', primary: '#fcd34d', secondary: '#fde68a', gradient: '#b45309', icon: 'i-carbon-sun' },
  'dark-red': { name: '绯红夜', isDark: true, bg: '#271b20', text: '#fff0f2', primary: '#fda4af', secondary: '#fecdd3', gradient: '#e11d48', icon: 'i-carbon-close-filled' },
}

export function isTheme(value: unknown): value is Theme {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(THEMES, value)
}

export function normalizeTheme(value: unknown): Theme {
  return isTheme(value) ? value : DEFAULT_THEME
}

export function readSavedTheme(): Theme | null {
  try {
    const value = localStorage.getItem(THEME_KEY)
    return isTheme(value) ? value : null
  }
  catch {
    return null
  }
}

export function saveTheme(theme: Theme) {
  try {
    localStorage.setItem(THEME_KEY, theme)
  }
  catch { /* Theme controls remain usable when browser storage is restricted. */ }
}

export interface ThemePair {
  light: Theme
  dark: Theme
}

export function readSavedThemePair(): ThemePair | null {
  try {
    const light = localStorage.getItem(THEME_LIGHT_KEY)
    const dark = localStorage.getItem(THEME_DARK_KEY)
    if (isTheme(light) && isTheme(dark) && !THEMES[light].isDark && THEMES[dark].isDark)
      return { light, dark }
  }
  catch { /* Theme controls remain usable when browser storage is restricted. */ }
  return null
}

export function saveThemePair(pair: ThemePair) {
  try {
    localStorage.setItem(THEME_LIGHT_KEY, pair.light)
    localStorage.setItem(THEME_DARK_KEY, pair.dark)
  }
  catch { /* Theme controls remain usable when browser storage is restricted. */ }
}

export function readSavedThemeMode(): ThemeMode {
  try {
    return localStorage.getItem(THEME_MODE_KEY) === 'auto' ? 'auto' : 'manual'
  }
  catch {
    return 'manual'
  }
}

export function saveThemeMode(mode: ThemeMode) {
  try {
    localStorage.setItem(THEME_MODE_KEY, mode)
  }
  catch { /* Theme controls remain usable when browser storage is restricted. */ }
}

export function systemPrefersDark(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-color-scheme: dark)').matches
}

export function watchSystemTheme(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function')
    return () => {}
  const media = window.matchMedia('(prefers-color-scheme: dark)')
  if (typeof media.addEventListener === 'function') {
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }
  media.addListener?.(onChange)
  return () => media.removeListener?.(onChange)
}

// First-frame palette: honor the saved manual choice, or resolve the system
// scheme against the remembered light/dark pair (falling back to the paired
// themes used by the app store).
export function resolveInitialTheme(): Theme {
  const saved = readSavedTheme() || DEFAULT_THEME
  if (readSavedThemeMode() !== 'auto')
    return saved
  const pair = readSavedThemePair()
  const dark = pair?.dark ?? (THEMES[saved].isDark ? saved : pairedTheme(saved))
  const light = pair?.light ?? (THEMES[saved].isDark ? pairedTheme(saved) : saved)
  return systemPrefersDark() ? dark : light
}

function hexToRgb(value: string): string {
  const hex = value.replace('#', '')
  const full = hex.length === 3 ? hex.split('').map(part => part + part).join('') : hex
  const number = Number.parseInt(full, 16)
  if (!Number.isFinite(number))
    return '29, 78, 216'
  return `${(number >> 16) & 255}, ${(number >> 8) & 255}, ${number & 255}`
}

export function applyThemeToDocument(value: unknown): Theme {
  const key = normalizeTheme(value)
  const theme = THEMES[key]
  if (typeof document === 'undefined')
    return key
  const root = document.documentElement
  if (!root)
    return key
  for (const property of ['bg', 'text', 'primary', 'secondary', 'gradient'] as const)
    root.style.setProperty(`--theme-${property}`, theme[property])
  root.style.setProperty('--theme-on-primary', theme.isDark ? theme.bg : '#ffffff')
  root.style.setProperty('--theme-on-gradient', '#ffffff')
  root.style.setProperty('--theme-primary-rgb', hexToRgb(theme.primary))
  root.style.colorScheme = theme.isDark ? 'dark' : 'light'
  root.classList.toggle('dark', theme.isDark)
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme.bg)
  return key
}

export function pairedTheme(theme: Theme): Theme {
  const pairs: Record<Theme, Theme> = {
    'light-blue': 'dark-blue',
    'light-green': 'dark-teal',
    'light-pink': 'dark-red',
    'dark-blue': 'light-blue',
    'dark-purple': 'light-pink',
    'dark-teal': 'light-green',
    'dark-orange': 'light-green',
    'dark-red': 'light-pink',
  }
  return pairs[theme]
}
