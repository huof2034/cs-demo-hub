export type EventRow = {
  tick: number
  kind: string
  id: string
  slot: number
  team: number
  victim: string
  victimTeam: number
  assist: string
  damage: number
  hs: boolean
  smoke: boolean
  wall: boolean
  scope: boolean
  blind: boolean
  weapon: string
  hp: number
}
export type Player = { hasCrosshair?: boolean; id: string; name: string; slot: number; team: number }
export type Round = {
  number: number
  from: number
  to: number
  t: number
  ct: number
  teamT: string
  teamCT: string
  winner: number
}
export type Analysis = {
  map: string
  build: number
  rate: number
  end: number
  players: Record<string, Player>
  events: EventRow[]
  rounds: Round[]
  tracks: Record<string, number[][]>
  pov: boolean
  slot?: number
}
export type Highlight = {
  id: string
  asset: string
  player: string
  slot: number
  round: number
  start: number
  end: number
  first: number
  last: number
  hits?: number[]
  score: number
  label: string
  weapon: string
  count: number
  opponent: string
  min: number
  max: number
}
export type DemoAsset = Omit<Analysis, 'tracks' | 'events'> & {
  id: string
  name: string
  date?: number
  fileTime?: number
  matchId?: number
  highlights: Highlight[]
}
export function demoTime(a: Pick<DemoAsset, 'date' | 'fileTime'>) {
  const time = a.date || a.fileTime
  return time
    ? (a.date ? '比赛时间 ' : '文件时间 ') +
        new Date(time).toLocaleString('zh-CN', {
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        })
    : '时间未知'
}
export const angles = [
  'pov',
  'opponent',
  'follow',
  'side',
  'orbit',
  'push',
  'pull',
  'high',
  'fixed',
  'custom',
] as const
export const angleLabel = [
  '选手视角',
  '对手视角',
  '跟随',
  '侧拍',
  '环绕',
  '推进',
  '拉远',
  '俯拍',
  '固定',
  '关键帧',
]
export type Angle = (typeof angles)[number]
export type Key = {
  tick: number
  x: number
  y: number
  z: number
  rX: number
  rY: number
  rZ: number
  fov: number
}
export type CameraPath = Key[]
export type TimelineClip = {
  hud?: boolean
  ref: string
  start: number
  end: number
  angle: Angle
  ramp?: boolean
  speed: number
  keys: CameraPath
}
// Integral of a cosine speed transition, eased at both cut boundaries.
export function mappedSeconds(t: number, duration: number, speed: number, ramp = false) {
  if (!ramp || speed === 1 || duration < 1) return t / speed
  const edge = duration * 0.2
  const ease = (x: number) => 0.5 * (x - (edge / Math.PI) * Math.sin((Math.PI * x) / edge))
  const area = t < edge ? ease(t) : t > duration - edge ? duration - edge - ease(duration - t) : t - edge / 2
  return t + (1 / speed - 1) * area
}
export type Edit = {
  hud?: 'auto' | 'show' | 'hide'
  crosshair?: 'player' | 'green'
  clips: TimelineClip[]
  game: number
  music: number
  offset: number
  grade: boolean
  title?: boolean
}
export type Music = { name: string; peaks: number[]; beats: number[]; duration: number; bpm: number }
export type EditProject = {
  look?: import('./cinema').Cinema
  id: string
  name: string
  assets: string[]
  players: string[]
  edit: Edit
  audio?: Music
  past: { title: string; edit: Edit }[]
  future: Edit[]
  notes: string[]
  images: boolean
  target: number
  revision: number
}
export type AIProfile = {
  id: string
  name: string
  protocol: 'codex' | 'responses' | 'chat'
  url: string
  model: string
  timeout: number
  max: number
  vision: boolean
  contextLimit?: number
  effort?: string
  priceIn?: number
  priceOut?: number
  budget?: number
  secret?: boolean
}
export type RecordingJob = {
  notes?: string[]
  captureVersion?: number
  created?: number
  revision?: number
  id: string
  project: string
  kind: 'preview' | 'film' | 'raw' | 'angles'
  preset: string
  status: string
  message: string
  files: string[]
  progress: number
  wav: boolean
}
export type StudioState = {
  looks?:{name:string;value:import('./cinema').Cinema}[]
  lastDraft?: string
  styles?: import('./production').SavedStyle[]
  paused?: boolean
  editing?: boolean
  profileLinks?: Record<string, import('./players').Pro>
  pendingMatches?: number[]
  projects: EditProject[]
  assets: DemoAsset[]
  active: string
  accounts: string[]
  watch: string[]
  output: string
  profiles: AIProfile[]
  jobs: RecordingJob[]
  status: string
  components: string[]
  componentsPreparing?: boolean
  componentsUpdating?: boolean
  componentsBundled?: boolean
  componentsError?: string
  revision: number
}
export const presets: Record<string, number[]> = {
  '720p30': [1280, 720, 30, 8],
  '1080p60': [1920, 1080, 60, 35],
  '1440p60': [2560, 1440, 60, 60],
  '1440p120': [2560, 1440, 120, 100],
  '2160p60': [3840, 2160, 60, 120],
}
export const makeClip = (h: Highlight): TimelineClip => ({
  ref: h.id,
  start: h.start,
  end: h.end,
  angle: 'pov',
  speed: 1,
  keys: [],
})
export function candidates(p: EditProject, assets: DemoAsset[]) {
  return assets
    .filter((a) => p.assets.includes(a.id))
    .flatMap((a) => a.highlights)
    .filter((h) => !p.players.length || p.players.includes(h.player))
    .sort((a, b) => b.score - a.score || a.first - b.first)
}
export function scoreDemo(a: Analysis, asset: string): Highlight[] {
  const result: Highlight[] = []
  for (const r of a.rounds) {
    if (!r.to) continue
    const kills = a.events.filter((x) => x.kind === 'kill' && x.tick >= r.from && x.tick <= r.to)
    const alive = new Map<string, number>()
    for (const [id, track] of Object.entries(a.tracks)) {
      const entry = track.find((v) => v[0] >= r.from && v[0] < r.from + 2 * a.rate)
      if (entry) alive.set(id, entry[8])
    }
    const clutch = new Map<string, [number, number]>()
    for (const k of kills) {
      alive.delete(k.victim)
      const own = [...alive].filter(([, team]) => team === r.winner)
      if (own.length === 1 && alive.size > 2 && !clutch.has(own[0][0]))
        clutch.set(own[0][0], [alive.size - 1, k.tick])
    }
    for (const pl of Object.values(a.players)) {
      if (a.pov && a.slot !== pl.slot) continue
      const ks = kills.filter(
        (k) => k.id === pl.id && k.team !== k.victimTeam && k.victim && k.id !== k.victim,
      )
      const win = clutch.get(pl.id)
      if (!ks.length && !win) continue
      const rapid = ks.some((k, i) => i > 0 && k.tick - ks[i - 1].tick <= 3 * a.rate)
      const tags: string[] = []
      if (win) tags.push('1v' + win[0])
      if (ks.length) tags.push(ks.length === 5 ? 'ACE' : ks.length + 'K')
      if (rapid) tags.push('连杀')
      for (const [key, label] of [
        ['smoke', '穿烟'],
        ['wall', '穿墙'],
        ['scope', '盲狙'],
        ['blind', '被闪'],
      ] as const)
        if (ks.some((k) => k[key])) tags.push(label)
      const special = tags.length > 1
      if (ks.some((k) => k.hp > 0 && k.hp <= 15)) tags.push('残血')
      const hs = ks.filter((k) => k.hs).length
      if (hs) tags.push(hs + ' HS')
      const score = Math.min(
        100,
        Math.max(
          [0, 33, 54, 79, 90, 98][Math.min(5, ks.length)],
          win ? Math.min(99, 62 + win[0] * 10) : 0,
          special ? 70 : 0,
        ) +
          (rapid ? 5 : 0) +
          Math.min(6, hs * 2) +
          (tags.includes('残血') ? 8 : 0) +
          (r.t >= 12 || r.ct >= 12 ? 3 : 0),
      )
      const first = ks[0]?.tick ?? win![1],
        last = ks.at(-1)?.tick ?? r.to
      const max = Math.min(r.to + Math.round(a.rate * 2), a.end)
      if (max <= first) continue
      result.push({
        id: asset + '-' + r.number + '-' + pl.id,
        asset,
        player: pl.id,
        slot: ks[0]?.slot ?? pl.slot,
        round: r.number,
        first,
        last,
        hits: ks.map((k) => k.tick),
        score,
        label: tags.join(' · '),
        weapon: [...new Set(ks.map((k) => k.weapon))].join('/'),
        count: ks.length,
        opponent: ks[0]?.victim ?? '',
        min: r.from,
        max,
        start: Math.max(r.from, Math.min(first, win?.[1] ?? first) - Math.round(4 * a.rate)),
        end: Math.min(max, (win ? r.to : last) + Math.round(3 * a.rate)),
      })
    }
  }
  return result
}
export function assemble(list: Highlight[], assets: DemoAsset[], target: number, audio?: Music, offset = 0) {
  const clips: TimelineClip[] = []
  let elapsed = 0
  const best = list.filter((h) => h.score >= 70)
  const chosen: Highlight[] = []
  const runs = (h: Highlight, rate: number) => {
    if (!h.hits?.length || h.label.startsWith('1v')) return [h]
    const groups: Highlight[] = []
    for (const tick of h.hits) {
      const last = groups.at(-1)
      if (!last || tick - last.last > rate * 7)
        groups.push({
          ...h,
          first: tick,
          last: tick,
          start: Math.max(h.start, tick - Math.round(rate * 3)),
          end: Math.min(h.end, tick + Math.round(rate * 2)),
        })
      else {
        last.last = tick
        last.end = Math.min(h.end, tick + Math.round(rate * 2))
      }
    }
    return groups
  }
  for (const h of best.length ? best : list) {
    const rate = assets.find((a) => a.id === h.asset)!.rate
    const pieces = runs(h, rate),
      sec = pieces.reduce((s, g) => s + (g.end - g.start) / rate, 0)
    if (chosen.some((v) => v.asset === h.asset && v.start < h.end && v.end > h.start)) continue
    if (chosen.length && elapsed + sec > target + 2) continue
    if (chosen.length + pieces.length > 58) continue
    chosen.push(...pieces.reverse())
    elapsed += sec
    if (elapsed >= target || chosen.length >= 60) break
  }
  elapsed = 0
  for (const h of chosen.reverse()) {
    const rate = assets.find((a) => a.id === h.asset)!.rate,
      c = makeClip(h)
    const anchor = offset + elapsed + (h.first - h.start) / rate
    const beat = audio?.beats
      .filter((t) => Math.abs(t - anchor) < 0.35)
      .sort((a, b) => Math.abs(a - anchor) - Math.abs(b - anchor))[0]
    if (beat != null)
      c.start = Math.max(h.min, Math.min(h.first, Math.round(c.start + (anchor - beat) * rate)))
    if (!clips.length && chosen.length >= 3 && h.first - c.start > rate * 2 && !h.label.startsWith('1v')) {
      const cut = c.start + Math.round(1.5 * rate)
      clips.push({ ...c, end: cut, angle: 'follow' })
      elapsed += (cut - c.start) / rate
      c.start = cut
    }
    clips.push(c)
    elapsed += (c.end - c.start) / rate
  }
  return clips
}
