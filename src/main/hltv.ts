import { BrowserSource } from './browser'
import { Store } from './db'
import { BASE, parseEvent, parseEvents, parseMatch, parseResults, parseSearch, recentRange, validResultsPage } from './parsers'
import type { EventInfo, EventMatches, EventPage, Match, Team } from '../shared/types'

export class HLTV {
  private refreshing?: Promise<void>
  constructor(private db: Store, public browser: BrowserSource, private changed: () => void) {}
  private async results(params: URLSearchParams, each: (m: Match) => void, eventId?: number, followId?: number): Promise<number[]> {
    const ids = new Set<number>(); let previous = ''
    for (let offset = 0; ; offset += 100) {
      params.set('offset', String(offset)); params.set('gameType', 'CS2')
      const html = await this.browser.read(`${BASE}/results?${params}`, `读取${eventId ? '赛事' : '近期'}比赛，第 ${offset / 100 + 1} 页…`)
      if (!validResultsPage(html)) throw new Error('比赛列表结构已变化，暂时无法确认数据完整性')
      const rows = parseResults(html, eventId, followId)
      if (!rows.length) break
      const fingerprint = rows.map(x => x.id).join(',')
      if (fingerprint === previous) throw new Error('源站返回重复分页，已保留读取到的比赛')
      previous = fingerprint
      for (const row of rows) { ids.add(row.id); each(row) }
      this.changed()
    }
    return [...ids]
  }
  refreshRecent(): Promise<void> {
    if (this.refreshing) return this.refreshing
    this.refreshing = this.doRefresh().finally(() => { this.refreshing = undefined; this.changed() })
    return this.refreshing
  }
  private async doRefresh(): Promise<void> {
    const now = Date.now(); const { from, start, end } = recentRange(now)
    const prior = this.db.refresh
    try {
      const base = { startDate: start, endDate: end }
      for (const team of this.db.settings.followedTeams) {
        await this.results(new URLSearchParams({ ...base, team: String(team.id) }), m => { if (m.date >= from && m.date <= now) this.db.saveMatch(m) }, undefined, team.id)
      }
      const ids = await this.results(new URLSearchParams(base), m => { if (m.date >= from && m.date <= now) this.db.saveMatch(m) })
      this.db.put('refresh', 'recent', { at: Date.now(), complete: true, count: ids.length })
    } catch (e) { this.db.put('refresh', 'recent', { ...prior, complete: false, error: (e as Error).message }); throw e }
  }
  async detail(id: number): Promise<Match> {
    const old = this.db.match(id); if (!old) throw new Error('没有找到这场比赛，请先刷新列表')
    if (old.detailAt && old.team1.id && old.team2.id && Date.now() - old.detailAt < (old.demoStatus === 'unavailable' ? 15 * 60_000 : 6 * 3600_000)) return old
    const html = await this.browser.read(old.url, '正在读取地图与 Demo 信息…')
    const m = this.db.saveMatch(parseMatch(html, old)); this.changed(); return m
  }
  async searchTeams(query: string): Promise<Team[]> { return parseSearch(await this.browser.read(`${BASE}/search?term=${encodeURIComponent(query)}`, '正在搜索队伍…'), 'teams') as Team[] }
  async searchEvents(query: string): Promise<EventInfo[]> {
    const items = parseSearch(await this.browser.read(`${BASE}/search?term=${encodeURIComponent(query)}`, '正在搜索赛事…'), 'events') as EventInfo[]
    const filtered: EventInfo[] = []
    for (const item of items) {
      let info = this.db.get<EventInfo>('event', item.id)
      if (!info?.start && !info?.end) info = parseEvent(await this.browser.read(`${BASE}/events/${item.id}/event`, `核对 ${item.name} 的赛事日期…`), item.id, item)
      if ((info.end ?? info.start ?? 0) >= Date.parse('2023-09-27')) { this.db.put('event', item.id, info); filtered.push(info) }
    }
    this.changed(); return filtered.sort((a, b) => (b.start ?? 0) - (a.start ?? 0))
  }
  async events(kind: 'ongoing' | 'past', offset = 0, year?: number, month?: number): Promise<EventPage> {
    const params = new URLSearchParams()
    if (kind === 'past') {
      params.set('offset', String(offset))
      const start = year ? new Date(Date.UTC(year, month ? month - 1 : 0, 1)) : new Date('2023-09-27')
      const end = year ? new Date(Date.UTC(year, month || 12, 0)) : new Date()
      params.set('startDate', new Date(Math.max(start.getTime(), Date.parse('2023-09-27'))).toISOString().slice(0, 10)); params.set('endDate', end.toISOString().slice(0, 10))
    }
    const html = await this.browser.read(`${BASE}/events${kind === 'past' ? `/archive?${params}` : ''}`, '正在读取赛事列表…')
    const parsed = parseEvents(html, kind)
    if (!parsed.length && !/No events|No results/i.test(html)) throw new Error('赛事列表未能识别，请稍后重试')
    const events = parsed.filter(e => kind === 'ongoing' || (e.end ?? e.start ?? 0) >= Date.parse('2023-09-27'))
    for (const event of events) this.db.put('event', event.id, event)
    this.changed(); return { events, hasMore: kind === 'past' && parsed.length >= 50 }
  }
  async event(id: number, force = false): Promise<EventMatches> {
    let info = this.db.get<EventInfo>('event', id)
    const refresh = this.db.get<EventMatches>('eventMatches', id)
    if (refresh && !force && refresh.refresh.complete && (refresh.event.status === 'past' || Date.now() - (refresh.refresh.at ?? 0) < 30 * 60_000)) return { ...refresh, matches: refresh.matches.map(m => this.db.match(m.id) ?? m) }
    const matches: Match[] = []
    try {
      info = parseEvent(await this.browser.read(`${BASE}/events/${id}/event`, '正在读取赛事详情…'), id, info)
      if (info.end && info.end < Date.parse('2023-09-27')) throw new Error('该赛事早于 CS2 时期，首版只提供 CS2 赛事')
      this.db.put('event', id, info)
      await this.results(new URLSearchParams({ event: String(id) }), m => { matches.push(this.db.saveMatch({ ...m, event: { id, name: info!.name } })) }, id)
      const result = { event: info, matches: matches.sort((a, b) => b.date - a.date), refresh: { at: Date.now(), complete: true, count: matches.length } }
      this.db.put('eventMatches', id, result); this.changed(); return result
    } catch (e) {
      if (info && (matches.length || refresh)) { const result = { event: info, matches: matches.length ? matches : refresh!.matches, refresh: { at: refresh?.refresh.at, complete: false, error: (e as Error).message } }; this.db.put('eventMatches', id, result); this.changed(); return result }
      throw e
    }
  }
  async eventForMatch(id: number): Promise<EventMatches> { const m = await this.detail(id); if (!m.event.id) throw new Error('这场比赛未关联可识别的赛事'); return this.event(m.event.id) }
}
