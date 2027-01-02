import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { readFile, rm } from 'node:fs/promises'
import { assParts, type Hud, type Stroke } from './input-hud'
import { run } from './media'
export type Track = { buf: Buffer; legacy: boolean }
export function tracks(buf: Buffer) {
  const all = new Map<string, Track>()
  for (let offset = 0; offset < buf.length;) {
    const id = String(buf.readBigUInt64LE(offset)),
      n = buf.readInt32LE(offset + 8)
    offset += 12
    const end = offset + Math.abs(n) * 16
    if (end > buf.length) throw Error('键鼠索引不完整')
    all.set(id, { buf: buf.subarray(offset, end), legacy: n < 0 })
    offset = end
  }
  return all
}
export async function readInputs(scripts: string, root: string, source: string, signal: AbortSignal) {
  const file = join(root, randomUUID() + '.inputs')
  try {
    await run(join(scripts, 'parser.exe'), ['--inputs', source, file], signal)
    return tracks(await readFile(file))
  } finally {
    await rm(file, { force: true }).catch(() => {})
  }
}
const keys: [[number, string], ...[number, string][]] = [
  [512, 'A'],
  [8, 'W'],
  [16, 'S'],
  [1024, 'D'],
  [2, 'SPACE'],
  [4, 'CTRL'],
  [65536, 'SHIFT'],
  [32, 'E'],
  [8192, 'R'],
  [1, 'M1'],
  [2048, 'M2'],
]
export function sample(track: Track | undefined, tick: number) {
  if (!track || !Number.isInteger(tick)) return
  const b = track.buf
  let lo = 0,
    hi = b.length / 16
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (b.readInt32LE(mid * 16) <= tick) lo = mid + 1
    else hi = mid
  }
  if (!lo) return
  const p = 16 * (lo - 1)
  // Never fill a gap in the packet timeline or latch a stale key after seeking.
  if (b.readInt32LE(p) !== tick) return
  const mask = b.readInt32LE(p + 4),
    x = b.readInt32LE(p + 8),
    y = b.readInt32LE(p + 12)
  const axes = (x === -2147483648 ? '' : 'X ' + x) + (y === -2147483648 ? '' : '  Y ' + y)
  if (mask < 0 && !axes) return
  return {
    keys: mask < 0 ? [] : keys.map(([bit, label]) => ({ label, on: !!(mask & bit) })),
    axes,
    dx: x === -2147483648 ? undefined : x,
    dy: y === -2147483648 ? undefined : y,
  }
}
// Rebuild a short window of measured motion on each seek. No mutable cursor
// survives a player switch, pause or backwards seek. Every gap starts a new path.
export function overlayAt(
  track: Track | undefined,
  tick: number,
  rate: number,
  min = -Infinity,
): Hud | undefined {
  if (!track) return
  const duration = Math.min(64, Math.max(2, Math.round(rate * 0.42)))
  const lines: Stroke['lines'] = []
  let x = 0,
    y = 0,
    arrow: Stroke['arrow']
  const start = Math.max(min, tick - duration + 1)
  let current: ReturnType<typeof sample>
  for (let t = start; t <= tick; t++) {
    current = sample(track, t)
    const dx = current?.dx,
      dy = current?.dy,
      age = 1 - (tick - t) / duration
    if (dx === undefined || dy === undefined) {
      x = 0
      y = 0
      if (age > 0.65 && (dx || dy))
        arrow = { dx: Math.sign(dx ?? 0), dy: Math.sign(dy ?? 0), age: (age - 0.65) / 0.35 }
      continue
    }
    if (dx === 0 && dy === 0) continue
    const u = x + dx,
      v = y + dy
    const project = (a: number, b: number) => {
      const d = Math.max(0.001, Math.hypot(a, b))
      const k = (68 * Math.tanh(d / 62)) / d
      return [a * k, b * k]
    }
    const [a, b] = project(x, y),
      [c, d] = project(u, v)
    lines.push({ x: a, y: b, u: c, v: d, age })
    x = u
    y = v
  }
  if (!current?.keys.length && !lines.length && !arrow) return
  return {
    pressed: current?.keys.length ? current.keys.filter((k) => k.on).map((k) => k.label) : undefined,
    stroke: { lines, arrow },
  }
}
export function subtitles(track: Track | undefined, start: number, rate: number, duration: number) {
  const stamp = (tick: number) => {
    const cs = Math.round((tick * 100) / rate)
    return (
      Math.floor(cs / 360000) +
      ':' +
      String(Math.floor(cs / 6000) % 60).padStart(2, '0') +
      ':' +
      String(Math.floor(cs / 100) % 60).padStart(2, '0') +
      '.' +
      String(cs % 100).padStart(2, '0')
    )
  }
  const lines: string[] = []
  const active = new Map<number, { row: string; from: number }>()
  const length = Math.ceil(duration * rate)
  for (let tick = 0; tick <= length; tick++) {
    const hud = tick === length ? undefined : overlayAt(track, start + tick, rate, start)
    const rows = hud ? assParts(hud) : []
    for (const [layer, prev] of active) {
      if (rows[layer] === prev.row) continue
      if (stamp(prev.from) !== stamp(tick))
        lines.push(
          'Dialogue: ' + layer + ',' + stamp(prev.from) + ',' + stamp(tick) + ',Keys,,0,0,0,,' + prev.row,
        )
      active.delete(layer)
    }
    rows.forEach((row, layer) => {
      if (!active.has(layer)) active.set(layer, { row, from: tick })
    })
  }
  if (!lines.length) return
  return (
    '[Script Info]\nScriptType: v4.00+\nPlayResX: 1920\nPlayResY: 1080\n[V4+ Styles]\nFormat: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding\nStyle: Keys,Arial,22,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1\n[Events]\nFormat: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text\n' +
    lines.join('\n') +
    '\n'
  )
}
