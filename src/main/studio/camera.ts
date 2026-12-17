import { spawn } from 'node:child_process'
import { join } from 'node:path'
import type { Analysis, Highlight, TimelineClip, Key } from '../../shared/studio'

const shortest = (degrees: number) => ((((degrees + 540) % 360) + 360) % 360) - 180
function sample(path: number[][], t: number, rate: number) {
  let l = 0,
    r = path.length
  while (l < r) {
    const m = (l + r) >> 1
    if (path[m][0] < t) l = m + 1
    else r = m
  }
  const b = path[l],
    a = path[l - 1]
  if (!b || b[0] - t > rate * 0.5) return
  if (!a || b[0] === t || t - a[0] > rate * 0.5) return b
  const u = (t - a[0]) / (b[0] - a[0])
  return b.map((x, i) => (i === 4 ? a[i] + shortest(x - a[i]) * u : i <= 5 ? a[i] + (x - a[i]) * u : x))
}
export function planCamera(a: Analysis, h: Highlight, c: TimelineClip, mirror = false) {
  if (a.pov) throw Error('个人录像暂不支持自动切换选手')
  const actor = c.angle === 'opponent' ? h.opponent : h.player
  const pl = a.players[actor]
  if (!pl || !/^\d{15,20}$/.test(actor)) throw Error('无法核实该视角的 Steam 身份')
  const track = a.tracks[actor] || []
  const at = (t: number) => sample(track, t, a.rate)
  const start = c.start,
    end = c.angle === 'opponent' ? Math.min(c.end, h.first) : c.end
  if (end <= start || !at(start)) throw Error('所选时间内选手不在场')
  const shot = { start, end, id: actor, slot: at(start)![9], keys: [] as Key[], fallback: false }
  if (c.angle === 'custom') return { ...shot, keys: c.keys }
  if (['pov', 'opponent'].includes(c.angle)) return shot

  const count = Math.min(190, Math.max(4, Math.ceil(((end - start) / a.rate) * 10)))
  const anchor = at(start)![4]
  for (let i = 0; i <= count; i++) {
    const u = i / count,
      ease = u * u * (3 - 2 * u)
    const tick = Math.round(start + u * (end - start))
    if (shot.keys.at(-1)?.tick === tick) continue
    const subject = at(tick)
    if (!subject) return { ...shot, keys: [], fallback: true }
    const window = [-2, -1, 0, 1, 2].map(
      (j) => at(Math.max(start, Math.min(end, tick + j * a.rate * 0.095))) || subject,
    )
    const smooth = (k: number) => window.reduce((n, s, j) => n + s[k] * [1, 2, 4, 2, 1][j], 0) / 10
    const yaw =
      ((anchor +
        (c.angle === 'orbit'
          ? (-46 + 92 * ease) * (mirror ? -1 : 1)
          : c.angle === 'side'
            ? mirror
              ? -82
              : 82
            : 0)) *
        Math.PI) /
      180
    const d =
      c.angle === 'pull'
        ? 52 + 56 * ease
        : c.angle === 'push'
          ? 108 - 56 * ease
          : c.angle === 'high'
            ? 68
            : 76
    let x = smooth(1) - Math.cos(yaw) * d,
      y = smooth(2) - Math.sin(yaw) * d,
      z = smooth(3) + (c.angle === 'high' ? 148 : c.angle === 'side' ? 46 : 68 + 5 * ease)
    if (c.angle === 'fixed' && i) ({ x, y, z } = shot.keys[0])
    const prev = shot.keys.at(-1)
    const dx = smooth(1) - x,
      dy = smooth(2) - y,
      dz = z - smooth(3) - 49
    if ((prev && Math.hypot(x - prev.x, y - prev.y, z - prev.z) > 90) || Math.hypot(dx, dy) < 20)
      return { ...shot, keys: [], fallback: true }
    shot.keys.push({
      tick,
      x,
      y,
      z,
      rX: (Math.atan2(dz, Math.hypot(dx, dy)) * 180) / Math.PI,
      rY: prev
        ? prev.rY + shortest((Math.atan2(dy, dx) * 180) / Math.PI - prev.rY)
        : (Math.atan2(dy, dx) * 180) / Math.PI,
      rZ: 0,
      fov: c.angle === 'push' ? 78 - 9 * ease : c.angle === 'pull' ? 69 + 9 * ease : 74,
    })
  }
  return shot
}

function blocksRay(k: Key, end: number[], point: number[]) {
  const v = [end[1] - k.x, end[2] - k.y, end[3] + 50 - k.z]
  const w = [point[1] - k.x, point[2] - k.y, point[3] + 42 - k.z]
  const u = w.reduce((acc, n, i) => acc + n * v[i], 0) / v.reduce((acc, n) => acc + n * n, 0)
  return (
    u > 0 && u < 0.97 && Math.hypot(w[0] - u * v[0], w[1] - u * v[1]) < 18 && Math.abs(w[2] - u * v[2]) < 36
  )
}

// Sample the actual camera path and three lines toward the subject's upper body.
export async function checkAngles(
  exe: string,
  game: string,
  a: Analysis,
  shots: ReturnType<typeof planCamera>[],
  clips: TimelineClip[],
  signal: AbortSignal,
) {
  const segments: number[][] = [],
    owners: number[] = []
  const fallback = (i: number) => {
    shots[i].keys = []
    shots[i].fallback = true
  }
  for (const [i, shot] of shots.entries()) {
    if (!shot.keys.length) continue
    const path = a.tracks[shot.id]
    const others = Object.entries(a.tracks).filter(([id]) => id !== shot.id)
    const keys: Key[] = []
    for (const [idx, cur] of shot.keys.entries()) {
      const next = shot.keys[idx + 1]
      keys.push(cur)
      if (!next) continue
      const steps = Math.min(64, Math.ceil((next.tick - cur.tick) / (a.rate / 20)))
      for (let part = 1; part < steps; part++) {
        const u = part / steps
        keys.push({
          ...cur,
          tick: cur.tick + (next.tick - cur.tick) * u,
          x: cur.x + (next.x - cur.x) * u,
          y: cur.y + (next.y - cur.y) * u,
          z: cur.z + (next.z - cur.z) * u,
        })
      }
    }
    for (const [j, k] of keys.entries()) {
      const prev = keys[Math.max(0, j - 1)]
      const target = sample(path, k.tick, a.rate)
      if (
        !target ||
        others.some(([, track]) => {
          const p = sample(track, k.tick, a.rate)
          return p && p[6] > 0 && blocksRay(k, target, p)
        })
      ) {
        fallback(i)
        break
      }
      const [, x, y, z] = target
      const ray = (...r: number[]) => {
        segments.push(r)
        owners.push(i)
      }
      for (const delta of [-6, 0, 6]) {
        ray(k.x, k.y, k.z + delta, x, y, z + 50 + delta)
        if (j) ray(prev.x, prev.y, prev.z + delta, k.x, k.y, k.z + delta)
      }
    }
  }
  if (!segments.length) return
  try {
    if (!/^de_[a-z0-9_]+$/.test(a.map)) throw Error()
    const result = await new Promise<string>((ok, fail) => {
      const proc = spawn(exe, [join(game, 'game', 'csgo', 'maps', a.map + '.vpk')], {
        windowsHide: true,
        timeout: 25000,
        signal,
      })
      let data = ''
      proc.stderr.resume()
      proc.stdout.on('data', (b) => (data += b))
      proc.on('error', fail)
      proc.stdin.on('error', fail)
      proc.stdin.end(JSON.stringify(segments) + '\n')
      proc.on('close', (code) => (code === 0 ? ok(data) : fail(Error())))
    })
    const { hits, count } = JSON.parse(result)
    if (!count || hits.length !== owners.length) throw Error()
    hits.forEach((hit: boolean, k: number) => {
      if (hit) fallback(owners[k])
    })
  } catch {
    new Set(owners).forEach(fallback)
    signal.throwIfAborted()
  }
}
