import { assemble, candidates, type DemoAsset, type EditProject } from './studio'
export type Pro = { id: number; name: string; team: string; real: string }
export type Identity = { id: string; names: string[]; assets: DemoAsset[]; count: number }
export const steamID = (q: string) =>
  q
    .trim()
    .match(
      /^(?:(?:https?:\/\/)?(?:www\.)?steamcommunity\.com\/profiles\/)?(765[0-9]{14})\/?(?:[?#].*)?$/i,
    )?.[1]
export function nickname(s: string) {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .trim()
    .replace(/[\s._-]/g, '')
}
export function nameRank(input: string, name: string) {
  const q = nickname(input),
    n = nickname(name)
  if (!q) return 99
  if (q === n) return 0
  if (n.startsWith(q)) return 1
  if (n.includes(q)) return 2
  let i = 0
  for (const x of n) if (x === q[i]) i++
  return q.length >= 3 && i === q.length ? 3 : 99
}
// Calendar arithmetic in China Standard Time, including the whole first day.
export function quarter(now = Date.now()) {
  const zone = 28800000,
    d = new Date(now + zone),
    m = d.getUTCMonth() - 3,
    y = d.getUTCFullYear()
  const day = Math.min(d.getUTCDate(), new Date(Date.UTC(y, m + 1, 0)).getUTCDate())
  const from = Date.UTC(y, m, day) - zone
  const date = (ms: number) => new Date(ms + zone).toISOString().slice(0, 10)
  return { from, now, start: date(from), end: date(now) }
}
export function localPlayers(assets: DemoAsset[], query: string, now = Date.now()) {
  const match = steamID(query),
    byID = new Map<string, Identity>(),
    range = quarter(now)
  for (const a of assets) {
    if (a.date && (a.date < range.from || a.date > now)) continue
    for (const p of Object.values(a.players)) {
      if (!steamID(p.id)) continue
      let row = byID.get(p.id)
      if (!row) {
        row = { id: p.id, names: [], assets: [], count: 0 }
        byID.set(p.id, row)
      }
      if (!row.names.includes(p.name)) row.names.push(p.name)
      row.assets.push(a)
      row.count += a.highlights.filter((h) => h.player === p.id && h.score >= 70).length
    }
  }
  const rank = (r: Identity) =>
    match ? (match === r.id ? 0 : 99) : Math.min(...r.names.map((n) => nameRank(query, n)))
  return [...byID.values()].filter((r) => rank(r) < 99).sort((a, b) => rank(a) - rank(b) || b.count - a.count)
}
export function personalProject(
  p: EditProject,
  assets: DemoAsset[],
  player: string,
  chosen: string[],
  target: number,
  now = Date.now(),
) {
  const row = localPlayers(assets, player, now).find((x) => x.id === player)
  const allowed = row?.assets.filter((a) => chosen.includes(a.id)) || []
  if (!row || !allowed.length || new Set(chosen).size !== allowed.length)
    throw Error('所选录像未能验证同一 SteamID 或不在日期范围内')
  p.name = row.names[0] + ' · 个人高光'
  p.assets = allowed.map((a) => a.id)
  p.players = [player]
  p.target = Math.max(5, Math.min(1800, Number(target) || 75))
  p.edit.clips = assemble(candidates(p, allowed), allowed, p.target)
  if (!p.edit.clips.length) throw Error('所选录像中没有该选手可用的高光')
  return p
}
