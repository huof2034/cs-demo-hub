import type { EventInfo, Match, Team } from '../shared/types'

export interface Suggestion { id: number; name: string; logo?: string }

const normalize = (text: string): string => text.trim().toLowerCase()

/**
 * 越小越靠前：0 完全相等、1 前缀、2 词首、3 包含、-1 不匹配。
 * 用本地已缓存的队伍/赛事做即时联想，不依赖网络。
 */
export function matchScore(name: string, query: string): number {
  const target = normalize(name); const wanted = normalize(query)
  if (!wanted || !target) return -1
  if (target === wanted) return 0
  if (target.startsWith(wanted)) return 1
  if (target.split(/[\s._\-/]+/).some(word => word.startsWith(wanted))) return 2
  return target.includes(wanted) ? 3 : -1
}

export function rank(items: Suggestion[], query: string, limit = 8): Suggestion[] {
  return items
    .map(item => ({ item, score: matchScore(item.name, query), length: item.name.length }))
    .filter(row => row.score >= 0)
    .sort((a, b) => a.score - b.score || a.length - b.length || a.item.name.localeCompare(b.item.name))
    .slice(0, Math.max(1, limit))
    .map(row => row.item)
}

function merge(target: Map<number, Suggestion>, item: { id?: number; name?: string; logo?: string }): void {
  const id = Number(item?.id); const name = String(item?.name ?? '').trim()
  if (!Number.isSafeInteger(id) || id <= 0 || !name) return
  const existing = target.get(id)
  if (!existing || (!existing.logo && item.logo)) target.set(id, { id, name, logo: item.logo || existing?.logo })
}

/** 队伍索引来自全部已缓存比赛 + 已关注队伍，按 id 去重并保留队徽。 */
export function teamIndex(matches: Match[], followed: Team[] = []): Suggestion[] {
  const map = new Map<number, Suggestion>()
  for (const match of matches) { merge(map, match.team1); merge(map, match.team2) }
  for (const team of followed) merge(map, team)
  return [...map.values()]
}

/** 赛事索引来自赛事列表缓存与比赛记录里的赛事名称。 */
export function eventIndex(matches: Match[], events: EventInfo[] = []): Suggestion[] {
  const map = new Map<number, Suggestion>()
  for (const event of events) merge(map, event)
  for (const match of matches) if (match.event?.id) merge(map, { id: match.event.id, name: match.event.name })
  return [...map.values()]
}
