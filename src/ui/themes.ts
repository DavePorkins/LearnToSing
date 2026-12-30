import type { ColorMode, Palette } from '../storage/db'

export type ResolvedMode = Exclude<ColorMode, 'auto'>

export function resolveColorMode(mode: ColorMode, dark: boolean, light: boolean, hour: number): ResolvedMode {
  if (mode !== 'auto') return mode
  if (dark) return 'dark'
  if (light) return 'light'
  return hour >= 20 || hour < 7 ? 'dark' : 'light'
}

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
  blackKeyTop: string
  blackKeyBottom: string
  blackKeyText: string
  logoWaveStart: string
  logoWaveEnd: string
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
      blackKeyTop: '#352b36', blackKeyBottom: '#5d4a59', blackKeyText: '#fff2f8',
      logoWaveStart: '#98657f', logoWaveEnd: '#7e6a99',
    },
    dark: {
      bg: '#201523', panel: '#2c1d31', surface: '#38263d', border: '#59415a', text: '#ffedf8', muted: '#d1b3cc',
      accent: '#ffa8d5', accentText: '#35102a', lilac: '#493663', highlight: '#765022', canvas: '#281a2d',
      grid: '#44304a', trace: '#ff85c6', reference: '#c4a4fd', glow: '#ffe293',
      blackKeyTop: '#302735', blackKeyBottom: '#57445b', blackKeyText: '#fae8f4',
      logoWaveStart: '#d3a3b8', logoWaveEnd: '#b8a4d5',
    },
  },
  sky: {
    light: {
      bg: '#f5faff', panel: '#eaf5fe', surface: '#ffffff', border: '#c7daee', text: '#182b50', muted: '#4e6480',
      accent: '#294db1', accentText: '#fafbff', lilac: '#e6e3ff', highlight: '#cfebfc', canvas: '#fbfdff',
      grid: '#dce8f6', trace: '#315bca', reference: '#7456a8', glow: '#489bd1',
      blackKeyTop: '#293547', blackKeyBottom: '#475a73', blackKeyText: '#eef7ff',
      logoWaveStart: '#697dab', logoWaveEnd: '#627f9c',
    },
    dark: {
      bg: '#151d33', panel: '#1e2943', surface: '#293856', border: '#43567a', text: '#eef7ff', muted: '#b3c5e1',
      accent: '#adc9ff', accentText: '#16264f', lilac: '#383665', highlight: '#264c6d', canvas: '#1a243a',
      grid: '#31405f', trace: '#87b9ff', reference: '#c5acf9', glow: '#96e4ff',
      blackKeyTop: '#263147', blackKeyBottom: '#415270', blackKeyText: '#eef6ff',
      logoWaveStart: '#abb4d4', logoWaveEnd: '#9abed1',
    },
  },
  peach: {
    light: {
      bg: '#fff7ea', panel: '#ffebdf', surface: '#fffdf7', border: '#eccfc0', text: '#452a21', muted: '#795644',
      accent: '#a13f2a', accentText: '#fff9f4', lilac: '#e1ecd7', highlight: '#ffe096', canvas: '#fffbf5',
      grid: '#f1ded2', trace: '#b9452b', reference: '#46714d', glow: '#d28912',
      blackKeyTop: '#3e302b', blackKeyBottom: '#665047', blackKeyText: '#fff1e6',
      logoWaveStart: '#ad776c', logoWaveEnd: '#947c59',
    },
    dark: {
      bg: '#281a18', panel: '#362421', surface: '#48312a', border: '#68483e', text: '#fff1e2', muted: '#ddbbab',
      accent: '#ffb49a', accentText: '#421a13', lilac: '#384832', highlight: '#705024', canvas: '#2e201b',
      grid: '#4b342e', trace: '#ff9d80', reference: '#b9daa9', glow: '#ffda82',
      blackKeyTop: '#382a27', blackKeyBottom: '#60483e', blackKeyText: '#fae9db',
      logoWaveStart: '#d2a092', logoWaveEnd: '#c3ae83',
    },
  },
  mint: {
    light: {
      bg: '#f5fbf7', panel: '#e6f7ee', surface: '#fefffb', border: '#bfded2', text: '#1b3532', muted: '#476860',
      accent: '#086856', accentText: '#f2fff9', lilac: '#d5f0f2', highlight: '#f9edaa', canvas: '#fafffc',
      grid: '#d7ebe3', trace: '#087e68', reference: '#3a6891', glow: '#bc931c',
      blackKeyTop: '#293c36', blackKeyBottom: '#415e54', blackKeyText: '#edfff8',
      logoWaveStart: '#5b857a', logoWaveEnd: '#627f8b',
    },
    dark: {
      bg: '#152322', panel: '#1d302d', surface: '#273f3b', border: '#426159', text: '#eafff6', muted: '#aad0c5',
      accent: '#9aebcc', accentText: '#10392d', lilac: '#274b55', highlight: '#5d5327', canvas: '#192a29',
      grid: '#304843', trace: '#6fe7c3', reference: '#9accf3', glow: '#f4e392',
      blackKeyTop: '#223631', blackKeyBottom: '#3a564d', blackKeyText: '#e6f9ee',
      logoWaveStart: '#9fbeaa', logoWaveEnd: '#9bbcbc',
    },
  },
  rainbow: {
    light: {
      bg: '#fcf9ff', panel: '#f6effd', surface: '#ffffff', border: '#dccce8', text: '#2b1e3d', muted: '#65527a',
      accent: '#7c2ea0', accentText: '#ffffff', lilac: '#ebe0ff', highlight: '#ffe794', canvas: '#fefcff',
      grid: '#e7dcf2', trace: '#d63384', reference: '#3b6fd4', glow: '#f09c1f',
      blackKeyTop: '#2d243b', blackKeyBottom: '#4e3f63', blackKeyText: '#fbf4ff',
      logoWaveStart: '#d6456b', logoWaveEnd: '#3b7ed9',
    },
    dark: {
      bg: '#191425', panel: '#231c33', surface: '#2f2642', border: '#4e4169', text: '#f8f2ff', muted: '#c4b4da',
      accent: '#f0a6ff', accentText: '#2c113b', lilac: '#3f3060', highlight: '#6c5220', canvas: '#1f192d',
      grid: '#392e50', trace: '#ff7ec6', reference: '#8fc2ff', glow: '#ffe182',
      blackKeyTop: '#261f36', blackKeyBottom: '#463a5e', blackKeyText: '#f7eeff',
      logoWaveStart: '#ff8da8', logoWaveEnd: '#7fc9ff',
    },
  },
  trans: {
    light: {
      bg: '#f7fbff', panel: '#eef6fc', surface: '#ffffff', border: '#cde0ee', text: '#213044', muted: '#576b82',
      accent: '#2382b8', accentText: '#ffffff', lilac: '#fbe1ea', highlight: '#d5f1fd', canvas: '#fcfdff',
      grid: '#dfeaf4', trace: '#d85c8a', reference: '#3a9fd6', glow: '#f29cb5',
      blackKeyTop: '#273545', blackKeyBottom: '#44586e', blackKeyText: '#f4faff',
      logoWaveStart: '#5bcefa', logoWaveEnd: '#f5a9b8',
    },
    dark: {
      bg: '#151e2b', panel: '#1d293a', surface: '#27364c', border: '#435874', text: '#f2f8ff', muted: '#b6c9df',
      accent: '#7cd7fc', accentText: '#102c3d', lilac: '#4e3547', highlight: '#274d67', canvas: '#192333',
      grid: '#314259', trace: '#f7a8bd', reference: '#82d7fa', glow: '#ffd6e2',
      blackKeyTop: '#222f40', blackKeyBottom: '#3c5068', blackKeyText: '#f0f7ff',
      logoWaveStart: '#5bcefa', logoWaveEnd: '#f5a9b8',
    },
  },
  bi: {
    light: {
      bg: '#fbf7fc', panel: '#f3eaf8', surface: '#ffffff', border: '#dcc7e6', text: '#2c1c3e', muted: '#65507d',
      accent: '#b40d65', accentText: '#ffffff', lilac: '#e6daf8', highlight: '#d9e3ff', canvas: '#fdfaff',
      grid: '#e8dcf0', trace: '#c9126d', reference: '#3154b8', glow: '#9b4f96',
      blackKeyTop: '#2c223c', blackKeyBottom: '#4b3b66', blackKeyText: '#faf2ff',
      logoWaveStart: '#d60270', logoWaveEnd: '#3862c7',
    },
    dark: {
      bg: '#1b1429', panel: '#251c38', surface: '#32264a', border: '#544175', text: '#f8f0ff', muted: '#c7b5de',
      accent: '#ff7cc2', accentText: '#3b0b28', lilac: '#3a2e63', highlight: '#263a72', canvas: '#211932',
      grid: '#3d3058', trace: '#ff64b4', reference: '#8da8ff', glow: '#d89dff',
      blackKeyTop: '#281f3d', blackKeyBottom: '#463766', blackKeyText: '#f6edff',
      logoWaveStart: '#ff5cad', logoWaveEnd: '#769aff',
    },
  },
  lesbian: {
    light: {
      bg: '#fff8f6', panel: '#ffefe9', surface: '#fffdfb', border: '#ecd0c8', text: '#3e202d', muted: '#7a5260',
      accent: '#b8326a', accentText: '#ffffff', lilac: '#fce0ec', highlight: '#ffdcb8', canvas: '#fffbfa',
      grid: '#f2dfd9', trace: '#d9532f', reference: '#a8336e', glow: '#f29552',
      blackKeyTop: '#3c2630', blackKeyBottom: '#61414f', blackKeyText: '#fff3f6',
      logoWaveStart: '#e56835', logoWaveEnd: '#c85094',
    },
    dark: {
      bg: '#26171d', panel: '#331f27', surface: '#432a34', border: '#694553', text: '#fff0f4', muted: '#dbb4c1',
      accent: '#ffa3c8', accentText: '#3e1226', lilac: '#542c44', highlight: '#6e3f25', canvas: '#2c1b22',
      grid: '#4b303b', trace: '#ff9666', reference: '#ea8ac1', glow: '#ffc78c',
      blackKeyTop: '#36212a', blackKeyBottom: '#593947', blackKeyText: '#ffeff4',
      logoWaveStart: '#ff9a56', logoWaveEnd: '#d973b2',
    },
  },
} satisfies Record<Palette, PaletteTheme>

function gradient(warm: string, bright: string) {
  const channel = (color: string, offset: number) => Number.parseInt(color.slice(offset, offset + 2), 16)
  return Array.from({ length: 16 }, (_, band) => '#' + [1, 3, 5].map(offset => {
    const from = channel(warm, offset)
    const to = channel(bright, offset)
    return Math.round(from + (to - from) * band / 15).toString(16).padStart(2, '0')
  }).join(''))
}

export const laserColors = {
  berry: { light: gradient('#d9788c', '#c31295'), dark: gradient('#ffa699', '#ff64d1') },
  sky: { light: gradient('#ba6f93', '#1679bd'), dark: gradient('#e9a1bd', '#65e6ff') },
  peach: { light: gradient('#ca766c', '#ae6400'), dark: gradient('#ffa28f', '#ffe167') },
  mint: { light: gradient('#b77384', '#008779'), dark: gradient('#ebb19c', '#75ffd6') },
  rainbow: { light: gradient('#e0485a', '#4a6fe3'), dark: gradient('#ff8c7a', '#82c4ff') },
  trans: { light: gradient('#d85c8a', '#2382b8'), dark: gradient('#f7a8bd', '#7cd7fc') },
  bi: { light: gradient('#d60270', '#3154b8'), dark: gradient('#ff64b4', '#8da8ff') },
  lesbian: { light: gradient('#d9532f', '#a32968'), dark: gradient('#ff9a56', '#ea8ac1') },
} satisfies Record<Palette, Record<ResolvedMode, string[]>>

const prideFlags: Partial<Record<Palette, string>> = {
  rainbow: 'linear-gradient(135deg, #e40303 0%, #ff8c00 22%, #ffed00 42%, #008026 62%, #24408e 82%, #732982 100%)',
  trans: 'linear-gradient(180deg, #5bcefa 0% 20%, #f5a9b8 20% 40%, #ffffff 40% 60%, #f5a9b8 60% 80%, #5bcefa 80% 100%)',
  bi: 'linear-gradient(180deg, #d60270 0% 40%, #9b4f96 40% 60%, #0038a8 60% 100%)',
  lesbian: 'linear-gradient(180deg, #d52d00 0% 20%, #ff9a56 20% 40%, #ffffff 40% 60%, #d162a4 60% 80%, #a30262 80% 100%)',
}

export function themeSpectrum(palette: Palette, colorMode: ResolvedMode) {
  if (prideFlags[palette]) return prideFlags[palette]!
  const { panel, trace, lilac, highlight } = themes[palette][colorMode]
  return [
    `radial-gradient(ellipse at 15% 80%, ${highlight}, transparent 65%)`,
    `radial-gradient(ellipse at 90% 85%, ${lilac}, transparent 70%)`,
    `radial-gradient(ellipse at 48% 15%, color-mix(in srgb, ${trace} 65%, ${panel}), transparent 78%)`,
    panel,
  ].join(', ')
}

export function applyTheme(palette: Palette, colorMode: ResolvedMode) {
  const tokens = (themes[palette] ?? themes.berry)[colorMode] ?? themes.berry.light
  const root = document.documentElement
  root.style.colorScheme = colorMode
  for (const [name, value] of Object.entries(tokens)) root.style.setProperty('--' + name, value)
  root.style.setProperty('--prideStripe', prideFlags[palette]?.replace('180deg', '90deg').replace('135deg', '90deg') ?? 'none')
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', tokens.bg)
}
