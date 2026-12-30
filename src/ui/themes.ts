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
  bi: {
    // Twilight (default): rich royal-cobalt, velvet orchid & electric rose.
    light: {
      bg: '#f2ecfa', panel: '#e8dff5', surface: '#faf7fe', border: '#c9b5e4', text: '#21183c', muted: '#56477c',
      accent: '#9c1872', accentText: '#ffffff', lilac: '#dcd0f7', highlight: '#c9dafc', canvas: '#f7f3fc',
      grid: '#dad0ee', trace: '#c91470', reference: '#2c50ba', glow: '#984ea8',
      blackKeyTop: '#261f3f', blackKeyBottom: '#43386b', blackKeyText: '#f7f2ff',
      logoWaveStart: '#c92478', logoWaveEnd: '#3b62c7',
    },
    dark: {
      bg: '#17152b', panel: '#211e3b', surface: '#2c284f', border: '#4c447a', text: '#f5f0ff', muted: '#c0b6e0',
      accent: '#f082c8', accentText: '#360e2c', lilac: '#35326b', highlight: '#273c75', canvas: '#1c1934',
      grid: '#37325e', trace: '#ff6eb8', reference: '#8ca8ff', glow: '#d49eff',
      blackKeyTop: '#232040', blackKeyBottom: '#3f396b', blackKeyText: '#f4edff',
      logoWaveStart: '#f26bb2', logoWaveEnd: '#769aff',
    },
  },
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
    // Prism: cool iridescent opal & sapphire-aurora (genuinely distinct from Berry!).
    light: {
      bg: '#f7f9ff', panel: '#eef3fd', surface: '#ffffff', border: '#cedaf0', text: '#1d2742', muted: '#526082',
      accent: '#3e5ec4', accentText: '#ffffff', lilac: '#e3e9ff', highlight: '#ffea9c', canvas: '#fafcff',
      grid: '#dde6f5', trace: '#1c9c8e', reference: '#7a4ec8', glow: '#f2a22c',
      blackKeyTop: '#242c42', blackKeyBottom: '#3e4c6e', blackKeyText: '#f4f8ff',
      logoWaveStart: '#3298d6', logoWaveEnd: '#8c52cc',
    },
    dark: {
      bg: '#141928', panel: '#1c2338', surface: '#252f4a', border: '#404f73', text: '#f0f5ff', muted: '#b2c0de',
      accent: '#8cb8ff', accentText: '#132245', lilac: '#323a66', highlight: '#635320', canvas: '#181f30',
      grid: '#2e3957', trace: '#6ce6cf', reference: '#c29eff', glow: '#ffe182',
      blackKeyTop: '#1f263b', blackKeyBottom: '#394669', blackKeyText: '#eef4ff',
      logoWaveStart: '#6cd8ff', logoWaveEnd: '#c799ff',
    },
  },
  trans: {
    // Cloud: airy sky-blue & cotton-blush pastel (subtle, ultra-dreamy!).
    light: {
      bg: '#f6fbff', panel: '#edf6fc', surface: '#ffffff', border: '#cce0ef', text: '#203146', muted: '#576c85',
      accent: '#2382b8', accentText: '#ffffff', lilac: '#fae0ea', highlight: '#d3f0fd', canvas: '#fbfdff',
      grid: '#deeaf5', trace: '#d96592', reference: '#3ba0d6', glow: '#f5a9b8',
      blackKeyTop: '#263547', blackKeyBottom: '#425870', blackKeyText: '#f4faff',
      logoWaveStart: '#5bcefa', logoWaveEnd: '#f5a9b8',
    },
    dark: {
      bg: '#151f2c', panel: '#1d2b3c', surface: '#27384e', border: '#435a78', text: '#f2f8ff', muted: '#b5c9e0',
      accent: '#7cd7fc', accentText: '#102c3d', lilac: '#4c3547', highlight: '#274d67', canvas: '#192434',
      grid: '#31445c', trace: '#f7a8bd', reference: '#82d7fa', glow: '#ffd6e2',
      blackKeyTop: '#223042', blackKeyBottom: '#3b506a', blackKeyText: '#f0f7ff',
      logoWaveStart: '#5bcefa', logoWaveEnd: '#f5a9b8',
    },
  },
  lesbian: {
    // Sunset: warm Mediterranean coral, sunlit apricot & dusty rosewood.
    light: {
      bg: '#fff8f5', panel: '#ffefe8', surface: '#fffdfb', border: '#ebd0c5', text: '#3d2229', muted: '#7a545d',
      accent: '#c2463a', accentText: '#ffffff', lilac: '#fbe0e8', highlight: '#ffe0b5', canvas: '#fffbfa',
      grid: '#f2dfd8', trace: '#d95b30', reference: '#b54a84', glow: '#f59e56',
      blackKeyTop: '#3b262d', blackKeyBottom: '#61414b', blackKeyText: '#fff3f5',
      logoWaveStart: '#e56e38', logoWaveEnd: '#c95c96',
    },
    dark: {
      bg: '#26181c', panel: '#332026', surface: '#432b33', border: '#694752', text: '#fff1f4', muted: '#dbb5bf',
      accent: '#ffab85', accentText: '#3e1812', lilac: '#542e44', highlight: '#6e4326', canvas: '#2c1c21',
      grid: '#4b313a', trace: '#ff9666', reference: '#e88ac0', glow: '#ffcb8c',
      blackKeyTop: '#362228', blackKeyBottom: '#593a44', blackKeyText: '#ffeff3',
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

export function themeSpectrum(palette: Palette, colorMode: ResolvedMode) {
  const { panel, trace, lilac, highlight, reference } = themes[palette][colorMode]
  if (palette === 'rainbow') {
    return `linear-gradient(135deg, ${highlight}, ${trace}, ${reference}, ${lilac})`
  }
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
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', tokens.bg)
}
