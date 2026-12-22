import type { GlobalThemeOverrides } from 'naive-ui'
import type { Theme } from '@/utils/theme'
import { THEMES } from '@/utils/theme'

function firstHex(value: string, fallback: string): string {
  return /#[0-9a-f]{6}/i.exec(value)?.[0] || fallback
}

function shade(hex: string, amount: number): string {
  const value = Number.parseInt(hex.slice(1), 16)
  const channel = (shift: number) => {
    const current = (value >> shift) & 255
    const target = amount >= 0 ? 255 : 0
    const next = Math.round(current + (target - current) * Math.abs(amount))
    return next.toString(16).padStart(2, '0')
  }
  return `#${channel(16)}${channel(8)}${channel(0)}`
}

/**
 * Naive UI 仍被部分本地页面直接使用；这里把它接到 evolution 的八套主题上，
 * 避免原生基础组件已经换肤、遗留 Naive 控件却还停留在旧绿色体系。
 */
export function createNaiveThemeOverrides(themeKey: Theme = 'light-blue'): GlobalThemeOverrides {
  const theme = THEMES[themeKey]
  const dark = theme.isDark
  const fill = dark ? firstHex(theme.gradient, theme.primary) : theme.primary
  const surface = dark
    ? `color-mix(in srgb, ${theme.bg} 92%, #ffffff)`
    : `color-mix(in srgb, ${theme.bg} 12%, #ffffff)`
  const surfaceStrong = dark
    ? `color-mix(in srgb, ${theme.bg} 86%, #ffffff)`
    : '#ffffff'
  const muted = `color-mix(in srgb, ${theme.text} 62%, ${theme.bg})`
  const subtle = `color-mix(in srgb, ${theme.text} 42%, ${theme.bg})`
  const border = `color-mix(in srgb, ${theme.text} 13%, transparent)`
  const divider = `color-mix(in srgb, ${theme.text} 9%, transparent)`

  return {
    common: {
      primaryColor: fill,
      primaryColorHover: shade(fill, 0.12),
      primaryColorPressed: shade(fill, -0.12),
      primaryColorSuppl: theme.primary,
      infoColor: dark ? '#60a5fa' : '#2563eb',
      successColor: dark ? '#4ade80' : '#16a34a',
      warningColor: dark ? '#fbbf24' : '#d97706',
      errorColor: dark ? '#f87171' : '#dc2626',
      bodyColor: theme.bg,
      cardColor: surface,
      modalColor: surfaceStrong,
      popoverColor: surfaceStrong,
      inputColor: dark ? `color-mix(in srgb, ${theme.bg} 96%, #ffffff)` : '#ffffff',
      tableColor: 'transparent',
      tableHeaderColor: dark ? surfaceStrong : `color-mix(in srgb, ${theme.bg} 70%, #ffffff)`,
      textColorBase: theme.text,
      textColor1: theme.text,
      textColor2: muted,
      textColor3: subtle,
      placeholderColor: subtle,
      borderColor: border,
      dividerColor: divider,
      borderRadius: '8px',
      borderRadiusSmall: '6px',
      heightSmall: '32px',
      heightMedium: '38px',
      heightLarge: '44px',
      fontFamily: '\'DM Sans\', \'PingFang SC\', \'Microsoft YaHei\', ui-sans-serif, system-ui, sans-serif',
      fontFamilyMono: '\'DM Mono\', \'Cascadia Mono\', Consolas, monospace',
      fontWeight: '400',
      fontWeightStrong: '600',
      boxShadow1: dark ? '0 2px 8px rgba(0, 0, 0, 0.24)' : '0 2px 8px rgba(24, 43, 66, 0.06)',
      boxShadow2: dark ? '0 12px 32px rgba(0, 0, 0, 0.36)' : '0 12px 32px rgba(24, 43, 66, 0.1)',
      boxShadow3: dark ? '0 24px 64px rgba(0, 0, 0, 0.48)' : '0 24px 64px rgba(24, 43, 66, 0.14)',
    },
    Button: {
      heightSmall: '32px',
      heightMedium: '38px',
      heightLarge: '44px',
      borderRadiusSmall: '8px',
      borderRadiusMedium: '8px',
      borderRadiusLarge: '10px',
      fontSizeSmall: '13px',
      fontSizeMedium: '14px',
      fontSizeLarge: '15px',
      fontWeight: '500',
      textColorPrimary: '#ffffff',
      textColorHoverPrimary: '#ffffff',
      textColorPressedPrimary: '#ffffff',
      textColorFocusPrimary: '#ffffff',
      textColorSuccess: '#ffffff',
      textColorHoverSuccess: '#ffffff',
      textColorPressedSuccess: '#ffffff',
      textColorFocusSuccess: '#ffffff',
      textColorError: '#ffffff',
      textColorHoverError: '#ffffff',
      textColorPressedError: '#ffffff',
      textColorFocusError: '#ffffff',
    },
    Input: {
      heightSmall: '32px',
      heightMedium: '38px',
      heightLarge: '44px',
      borderRadius: '8px',
    },
    Select: {
      peers: {
        InternalSelection: {
          borderRadius: '8px',
        },
      },
    },
    Card: {
      borderRadius: '16px',
      titleFontWeight: '600',
      boxShadow: dark ? '0 12px 32px rgba(0, 0, 0, 0.36)' : '0 12px 32px rgba(24, 43, 66, 0.1)',
    },
    Tabs: {
      tabColorSegment: dark ? surfaceStrong : `color-mix(in srgb, ${theme.bg} 84%, #ffffff)`,
      tabBorderRadius: '8px',
      tabFontWeightActive: '600',
    },
    DataTable: {
      borderColor: border,
      thColor: dark ? surfaceStrong : `color-mix(in srgb, ${theme.bg} 70%, #ffffff)`,
      thColorHover: dark ? shade(theme.bg, 0.1) : `color-mix(in srgb, ${theme.bg} 60%, #ffffff)`,
      tdColorHover: `color-mix(in srgb, ${theme.primary} 6%, transparent)`,
    },
    Dialog: {
      borderRadius: '16px',
    },
    Modal: {
      boxShadow: dark ? '0 24px 64px rgba(0, 0, 0, 0.48)' : '0 24px 64px rgba(24, 43, 66, 0.16)',
    },
    Switch: {
      railColorActive: fill,
      boxShadowFocus: `0 0 0 3px color-mix(in srgb, ${theme.primary} 18%, transparent)`,
    },
  }
}
