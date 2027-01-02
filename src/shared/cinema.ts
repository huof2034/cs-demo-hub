export const climates = [
  '原始环境',
  '雨夜',
  '暴雨',
  '冬境',
  '黄昏',
  '月夜',
  '迷雾',
  '沙暴',
  '赛博都市',
] as const
export const floors = ['原始地面', '湿地', '积雪', '薄冰', '覆沙', '霓虹湿地'] as const
export const modes = { background: '后台录制', window: 'CS2 窗口观看', monitor: 'Hub 智能预览' }
export interface Cinema {
  mode: keyof typeof modes
  inputs: boolean
  climate: number
  floor: number
  density: number
  wind: number
  light: number
  warmth: number
  fog: number
  coverage: number
  reflect: number
  blur: 'off' | 'auto' | 'manual'
  shutter: number
}
export const sky = [
  [255, 255, 255],
  [88, 117, 166],
  [137, 156, 175],
  [204, 226, 249],
  [255, 164, 104],
  [80, 115, 192],
  [200, 209, 214],
  [236, 180, 106],
  [129, 86, 204],
]
const combos = [
  [0, 0, 0, 100, 0, 0, 0, 0],
  [1, 50, 12, 62, -20, 16, 76, 38],
  [1, 94, 42, 76, -12, 36, 92, 54],
  [2, 52, -9, 104, -18, 22, 78, 10],
  [0, 0, 0, 98, 37, 6, 0, 0],
  [0, 0, 0, 54, -32, 9, 0, 0],
  [0, 0, 0, 97, -8, 72, 0, 0],
  [4, 73, 64, 94, 38, 60, 70, 0],
  [5, 36, -10, 72, -14, 13, 83, 60],
]
export function environment(climate = 0) {
  const [floor, density, wind, light, warmth, fog, coverage, reflect] = combos[climate]
  return { climate, floor, density, wind, light, warmth, fog, coverage, reflect }
}
export const standard: Cinema = {
  mode: 'background',
  inputs: false,
  blur: 'off',
  shutter: 35,
  ...environment(),
}
export function cinema(value?: Partial<Cinema>): Cinema {
  const int = (key: keyof Cinema, min = 0, max = 100) => {
    const x = value?.[key]
    return typeof x === 'number' && Number.isFinite(x)
      ? Math.max(min, Math.min(max, Math.round(x)))
      : Number(standard[key])
  }
  return {
    mode: value?.mode === 'window' || value?.mode === 'monitor' ? value.mode : 'background',
    inputs: value?.inputs === true,
    blur: value?.blur === 'auto' || value?.blur === 'manual' ? value.blur : 'off',
    shutter: int('shutter'),
    climate: int('climate', 0, 8),
    floor: int('floor', 0, 5),
    density: int('density'),
    wind: int('wind', -100),
    light: int('light', 30, 140),
    warmth: int('warmth', -100),
    fog: int('fog'),
    coverage: int('coverage'),
    reflect: int('reflect'),
  }
}
export const needsDepth = (c: Cinema) => !!(c.floor || c.fog || c.density)
export const hasFx = (c: Cinema) =>
  !!(needsDepth(c) || c.climate || c.warmth || c.light !== 100 || c.blur !== 'off')
export function sampleRate(fps: number, speed: number, c: Cinema) {
  const base = speed < 1 ? Math.max(120, fps) : fps
  return c.blur === 'off' ? base : Math.min(240, 2 * base)
}
export function fxKey(look: Cinema | undefined, speed: number) {
  const c = cinema(look)
  if (!hasFx(c)) return []
  const { mode, inputs, ...fx } = c
  return [[1, 3, 5].includes(c.floor) ? 'cinema-wet-v3' : 'cinema-v1', fx, c.blur === 'off' ? 1 : speed]
}
