import type { ColorMode, Palette } from '../storage/db'

interface ThemeTokens {
  bg: string
  panel: string
  surface: string
  border: string
  text: string
  muted: string
  accent: string
  accentText: string
  lilac: string
  highlight: string
  canvas: string
  grid: string
  trace: string
  reference: string
  glow: string
}

interface PaletteTheme {
  light: ThemeTokens
  dark: ThemeTokens
}

export const themes = {
  berry: {
    light: {
      bg: '#fff7f5', panel: '#fff0f5', surface: '#fffdfb', border: '#e8cad9', text: '#352039', muted: '#73536f',
      accent: '#a21b69', accentText: '#fff9fc', lilac: '#e7dcff', highlight: '#fbe49a', canvas: '#fffbfc',
      grid: '#eedce6', trace: '#bc247b', reference: '#7d57b4', glow: '#e7ab20',
    },
    dark: {
      bg: '#201523', panel: '#2c1d31', surface: '#38263d', border: '#59415a', text: '#ffedf8', muted: '#d1b3cc',
      accent: '#ffa8d5', accentText: '#35102a', lilac: '#493663', highlight: '#765022', canvas: '#281a2d',
      grid: '#44304a', trace: '#ff85c6', reference: '#c4a4fd', glow: '#ffe293',
    },
  },
  sky: {
    light: {
      bg: '#f5faff', panel: '#eaf5fe', surface: '#ffffff', border: '#c7daee', text: '#182b50', muted: '#4e6480',
      accent: '#294db1', accentText: '#fafbff', lilac: '#e6e3ff', highlight: '#cfebfc', canvas: '#fbfdff',
      grid: '#dce8f6', trace: '#315bca', reference: '#7456a8', glow: '#489bd1',
    },
    dark: {
      bg: '#151d33', panel: '#1e2943', surface: '#293856', border: '#43567a', text: '#eef7ff', muted: '#b3c5e1',
      accent: '#adc9ff', accentText: '#16264f', lilac: '#383665', highlight: '#264c6d', canvas: '#1a243a',
      grid: '#31405f', trace: '#87b9ff', reference: '#c5acf9', glow: '#96e4ff',
    },
  },
  peach: {
    light: {
      bg: '#fff7ea', panel: '#ffebdf', surface: '#fffdf7', border: '#eccfc0', text: '#452a21', muted: '#795644',
      accent: '#a13f2a', accentText: '#fff9f4', lilac: '#e1ecd7', highlight: '#ffe096', canvas: '#fffbf5',
      grid: '#f1ded2', trace: '#b9452b', reference: '#46714d', glow: '#d28912',
    },
    dark: {
      bg: '#281a18', panel: '#362421', surface: '#48312a', border: '#68483e', text: '#fff1e2', muted: '#ddbbab',
      accent: '#ffb49a', accentText: '#421a13', lilac: '#384832', highlight: '#705024', canvas: '#2e201b',
      grid: '#4b342e', trace: '#ff9d80', reference: '#b9daa9', glow: '#ffda82',
    },
  },
  mint: {
    light: {
      bg: '#f5fbf7', panel: '#e6f7ee', surface: '#fefffb', border: '#bfded2', text: '#1b3532', muted: '#476860',
      accent: '#086856', accentText: '#f2fff9', lilac: '#d5f0f2', highlight: '#f9edaa', canvas: '#fafffc',
      grid: '#d7ebe3', trace: '#087e68', reference: '#3a6891', glow: '#bc931c',
    },
    dark: {
      bg: '#152322', panel: '#1d302d', surface: '#273f3b', border: '#426159', text: '#eafff6', muted: '#aad0c5',
      accent: '#9aebcc', accentText: '#10392d', lilac: '#274b55', highlight: '#5d5327', canvas: '#192a29',
      grid: '#304843', trace: '#6fe7c3', reference: '#9accf3', glow: '#f4e392',
    },
  },
} satisfies Record<Palette, PaletteTheme>

export function themeSpectrum(palette: Palette, colorMode: ColorMode) {
  const { bg, panel, accent, trace, reference, highlight, glow } = themes[palette][colorMode]
  return `conic-gradient(${bg}, ${panel}, ${accent}, ${trace}, ${reference}, ${highlight}, ${glow}, ${bg})`
}

export function applyTheme(palette: Palette, colorMode: ColorMode) {
  const tokens = (themes[palette] ?? themes.berry)[colorMode] ?? themes.berry.light
  const root = document.documentElement
  root.style.colorScheme = colorMode
  for (const [name, value] of Object.entries(tokens)) root.style.setProperty('--' + name, value)
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', tokens.bg)
}
