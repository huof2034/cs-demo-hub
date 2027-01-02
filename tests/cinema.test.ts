import { describe, it, expect } from 'vitest'
import { caps, svg, assParts, draw } from '../src/main/studio/input-hud'
import { overlayAt, sample, tracks, subtitles } from '../src/main/studio/inputs'
import { cinema, climates, environment, fxKey, sampleRate, standard } from '../src/shared/cinema'
import { takeKeys, projectKeys } from '../src/main/studio/cache'
import { type EditProject, type DemoAsset } from '../src/shared/studio'
const missing = -2147483648
function fixture() {
  const b = Buffer.alloc(12 + 4 * 16)
  b.writeBigUInt64LE(76561198041683378n)
  b.writeInt32LE(4, 8)
  ;[100, 0, 0, missing, 101, 9, missing, -4, 103, -1, missing, missing, 104, -1, 6, missing].forEach((n, i) =>
    b.writeInt32LE(n, 12 + i * 4),
  )
  return tracks(b).get('76561198041683378')
}
describe('Demo input snapshots', () => {
  it('distinguishes a neutral snapshot from absent fields', () => {
    const t = fixture()
    expect(sample(t, 100)?.keys.every((k) => !k.on)).toBe(true)
    expect(sample(t, 100)?.axes).toBe('X 0')
    expect(
      sample(t, 101)
        ?.keys.filter((x) => x.on)
        .map((x) => x.label),
    ).toEqual(['W', 'M1'])
    expect(sample(t, 101)?.axes.trim()).toBe('Y -4')
    expect(sample(t, 104)?.keys).toEqual([])
  })
  it('hides unsupported and missing ticks including after seeking', () => {
    const t = fixture()
    for (const n of [105, 103, 102, 99, 100.5]) expect(sample(t, n)).toBeUndefined()
    expect(sample(undefined, 100)).toBeUndefined()
    expect(sample(t, 101)).toBeDefined()
  })
  it('keeps gaps in exported overlays and rejects partial indexes', () => {
    const ass = subtitles(fixture(), 100, 64, 5 / 64)
    expect(ass).toContain('\\pos(')
    expect(ass).toContain('M1')
    expect(ass).not.toContain('Y -4')
    expect(overlayAt(fixture(), 102, 64)?.pressed).toBeUndefined()
    expect(ass).not.toContain('7656')
    expect(subtitles(undefined, 100, 64, 1)).toBeUndefined()
    expect(() => tracks(Buffer.alloc(10))).toThrow()
  })
})
describe('input HUD', () => {
  it('uses the identical mouse / W / ASD grid for both surfaces', () => {
    const rect = (n: string) => caps.find((c) => c[0] === n)!
    expect(rect('W')[1]).toBe(rect('S')[1])
    expect(rect('A')[2]).toBe(rect('D')[2])
    expect(rect('W')[2]).toBeLessThan(rect('S')[2])
    for (const m of ['M1', 'M2']) expect(rect(m)[2]).toBeLessThan(rect('W')[2])
    const h = overlayAt(fixture(), 101, 64)!
    expect(h.pressed).toEqual(['W', 'M1'])
    for (const [label] of caps) {
      expect(svg(h)).toContain('>' + label + '<')
      expect(assParts(h).some((r) => r.endsWith('}' + label))).toBe(true)
    }
  })
  it('keeps the same transparent background and outlined text in live and encoded HUDs', () => {
    const h = { pressed: ['M1'], stroke: { lines: [{ x: 0, y: 0, u: 40, v: 10, age: 1 }] } }
    const { shapes } = draw(h)
    expect(shapes.filter((s) => s.color === '090E17')).toHaveLength(caps.length)
    expect(shapes.filter((s) => s.color === '090E17').every((s) => s.opacity === 0.2)).toBe(true)
    expect(shapes[0].opacity).toBeGreaterThan(0.9)
    expect(shapes.some((s) => s.color === '09101B')).toBe(true)
    expect(svg(h)).toContain('paint-order="stroke"')
    const rows = assParts(h)
    expect(rows.filter((r) => r.includes('\\1a&Hcc&'))).toHaveLength(caps.length)
    expect(rows.find((r) => r.endsWith('}W'))).toContain('\\bord1.25')
  })
  it('draws only recorded pairs, resets at gaps and separates axis arrows', () => {
    const b = Buffer.alloc(16 * 7)
    ;[5, 3, 1, 2, -8, missing, 6, -4, missing, 7, 0, 0, 4, 8].forEach((x, i) => {
      const offset = (i >> 1) * 16
      b.writeInt32LE(100 + (i >> 1), offset)
      b.writeInt32LE(-1, offset + 4)
      b.writeInt32LE(x, offset + 8 + 4 * (i % 2))
    })
    const tr = { buf: b, legacy: false }
    const state = overlayAt(tr, 103, 64)!
    expect(state.stroke.lines).toHaveLength(3)
    expect(state.stroke.arrow?.dx).toBe(-1)
    expect(state.stroke.lines[2].x).toBe(0)
    expect(state.stroke.lines[2].v).toBeLessThan(0)
    expect(overlayAt(tr, 104, 64)?.stroke.arrow?.dy).toBe(1)
    expect(overlayAt(tr, 106, 64, 106)?.stroke.lines).toHaveLength(1)
    expect(overlayAt(tr, 100, 64)?.stroke.lines).toHaveLength(1)
    expect(overlayAt(tr, 150, 64)).toBeUndefined()
  })
  it('keeps older non-reflective caches and invalidates the previous mirror renderer', () => {
    expect(fxKey(cinema(environment(1)), 1)[0]).toBe('cinema-wet-v3')
    expect(fxKey(cinema(environment(3)), 1)[0]).toBe('cinema-v1')
  })
})
describe('cinema options', () => {
  it('defaults to background and preserves the old picture and cache', () => {
    expect(cinema()).toEqual(standard)
    expect(fxKey(undefined, 1)).toEqual([])
    expect(fxKey({ ...standard, inputs: true, mode: 'monitor' }, 1)).toEqual([])
  })
  it('accepts each preset, limits externally supplied parameters and allows independent ground', () => {
    expect(climates.length).toBe(9)
    climates.forEach((_, i) => expect(cinema(environment(i))).toMatchObject(environment(i)))
    expect(
      cinema({ climate: NaN, mode: 'oops' as any, wind: 360, light: -400, inputs: 'true' as any }),
    ).toMatchObject({ climate: 0, mode: 'background', wind: 100, light: 30, inputs: false })
    expect(cinema({ floor: 1, coverage: 55 })).toMatchObject({ climate: 0, floor: 1, coverage: 55 })
  })
  it('reserves additional shutter samples for slow motion and never across cuts', () => {
    expect(sampleRate(60, 1, standard)).toBe(60)
    expect(sampleRate(60, 1, { ...standard, blur: 'auto' })).toBe(120)
    expect(sampleRate(60, 0.5, { ...standard, blur: 'auto' })).toBe(240)
    expect(sampleRate(120, 1, { ...standard, blur: 'manual' })).toBe(240)
  })
  it('protects actual sampled takes in cleanup and separates incompatible looks', () => {
    const h = { id: 'k', player: 'p' } as any
    const a = { highlights: [h], players: {} } as unknown as DemoAsset
    const clip = { ref: 'k', angle: 'pov', keys: [], start: 22, end: 136, speed: 0.5 } as const
    const p = {
      edit: { clips: [clip] },
      past: [],
      future: [],
      look: cinema({ ...environment(1), blur: 'auto' }),
    } as unknown as EditProject
    const key = (proj: EditProject) =>
      takeKeys({ preset: '1080p60', kind: 'film', created: 1 }, proj, a, h, p.edit.clips[0], 240)[0]
    expect(key(p)).not.toEqual(key({ ...p, look: standard }))
    expect(projectKeys(p, [a], new Set([key(p)]))).toContain(key(p))
  })
})
