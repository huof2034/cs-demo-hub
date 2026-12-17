import { quarter, steamID, type Pro } from '../shared/players'
import { BASE, parseResults, validResultsPage } from './parsers'
import type { BrowserSource } from './browser'
import type { Match } from '../shared/types'
export function profiles(json: string): Pro[] {
  const parsed = JSON.parse(json),
    result = new Map<number, Pro>()
  for (const group of Array.isArray(parsed) ? parsed : [parsed]) {
    if (!Array.isArray(group?.players)) continue
    for (const p of group.players) {
      const name = p.nickName || p.nickname || p.nick || p.name
      const id = Number(p.id || p.playerId)
      if (!Number.isSafeInteger(id) || id < 1 || !name) continue
      result.set(id, {
        id,
        name: String(name),
        team: String(p.teamName || p.team?.name || (typeof p.team === 'string' ? p.team : '')),
        real: String(
          p.realName ||
            p.fullName ||
            [p.firstName, p.lastName].filter(Boolean).join(' ') ||
            (p.name !== name ? p.name : '') ||
            '',
        ),
      })
    }
  }
  return [...result.values()]
}
export async function searchPros(browser: Pick<BrowserSource, 'fetchText'>, query: string) {
  const q = query.trim()
  if (!q || q.length > 48 || steamID(q) || /[/\\:]|\d{14}/.test(q))
    throw Error('请用比赛昵称查找 HLTV 档案，SteamID 仅用于本地核验')
  const json = await browser.fetchText(BASE + '/search?term=' + encodeURIComponent(q), '查找 HLTV 选手…')
  try {
    return profiles(json)
  } catch {
    throw Error('HLTV 选手搜索暂不可用，请检查网站验证或稍后重试')
  }
}
export async function playerHistory(browser: Pick<BrowserSource, 'read'>, id: number, now = Date.now()) {
  if (!Number.isSafeInteger(id) || id < 1) throw Error('无效的 HLTV 选手编号')
  const range = quarter(now),
    seen = new Set<string>(),
    found = new Map<number, Match>()
  for (let offset = 0; offset < 2000; offset += 100) {
    const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10)
    const params = new URLSearchParams({
      player: String(id),
      startDate: iso(range.from - 86400000),
      endDate: iso(now + 86400000),
      gameType: 'CS2',
      offset: String(offset),
    })
    const html = await browser.read(
      BASE + '/results?' + params,
      '查找近三个月比赛 · 第 ' + (offset / 100 + 1) + ' 页',
    )
    if (!validResultsPage(html)) throw Error('HLTV 未返回有效的比赛列表，请重试')
    const rows = parseResults(html),
      fingerprint = rows.map((m) => m.id).join(',')
    if (!rows.length && /class=["'][^"']*\bresult-con\b/i.test(html))
      throw Error('比赛字段已变化，请检查 HLTV 页面')
    if (!rows.length) break
    if (seen.has(fingerprint)) throw Error('HLTV 重复返回同一页，无法确认完整性')
    seen.add(fingerprint)
    for (const m of rows) if (m.date >= range.from && m.date <= now) found.set(m.id, m)
    if (rows.length < 100 && !/pagination-next(?![^>]*inactive)[^>]*href/i.test(html)) break
    if (offset === 1900) throw Error('返回结果异常，无法确认完整性')
  }
  return [...found.values()].sort((a, b) => b.date - a.date)
}
