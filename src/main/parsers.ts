import { load } from 'cheerio'
import type { DemoSource, EventInfo, Match, Team } from '../shared/types'

export const BASE = 'https://www.hltv.org'
export function hltvURL(input: string): string {
  const url = new URL(input, BASE)
  if (url.protocol !== 'https:' || url.hostname !== 'www.hltv.org') throw new Error('不是有效的 HLTV 地址')
  return url.href
}
export function idFromURL(url?: string | null, kind = 'matches'): number { return Number(url?.match(new RegExp(`/${kind}/(\\d+)`))?.[1] ?? 0) }
export function isChallenge(html: string): boolean {
  if (/<title>\s*(Just a moment|Attention Required|Please Wait|Checking your browser|Verify you are human|请稍候|请稍等)/i.test(html)) return true
  // Cloudflare can leave its platform configuration on ordinary pages. Only the
  // explicit challenge nodes count, and never alongside real HLTV content.
  return /id="challenge-(running|error-text)"/.test(html) &&
    !/(results-holder|results-all|results-sublist|result-con|teamsBox|standard-headline|event-hub-title|small-event|ongoing-event)/.test(html)
}
export function recentRange(now: number): { from: number; start: string; end: string } {
  const from = now - 168 * 3600_000
  return { from, start: new Date(from - 86400_000).toISOString().slice(0, 10), end: new Date(now + 86400_000).toISOString().slice(0, 10) }
}
export function parseResults(html: string, eventId?: number, followId?: number): Match[] {
  const $ = load(html)
  const found = new Map<number, Match>()
  $('.result-con').each((_, el) => {
    const e = $(el); const href = e.find('a[href*="/matches/"]').first().attr('href') ?? e.children('a').attr('href')
    const id = idFromURL(href)
    if (!id || found.has(id)) return
    const names = e.find('.team'); const logos = e.find('.team-logo')
    const scores = e.find('.result-score').text().trim().match(/(\d+)\s*[-:]\s*(\d+)/)
    const date = Number(e.attr('data-zonedgrouping-entry-unix') ?? e.attr('data-unix'))
    if (!date || names.length < 2 || !scores) return
    const format = e.find('.map-text').text().trim()
    found.set(id, { id, url: hltvURL(href!), date, team1: { id: 0, name: names.first().text().trim(), logo: logos.first().attr('src') }, team2: { id: 0, name: names.last().text().trim(), logo: logos.last().attr('src') }, score1: Number(scores[1]), score2: Number(scores[2]), format: format || 'bo1', stars: e.find('.stars i').length, event: { id: eventId || idFromURL(e.find('a[href*="/events/"]').attr('href'), 'events') || undefined, name: e.find('.event-name').text().trim() }, followedTeamIds: followId ? [followId] : [], demoStatus: 'unknown' })
  })
  return [...found.values()]
}
export function validResultsPage(html: string): boolean { const $ = load(html); return $('.results-holder, .results-all, .results-sublist, .result-con').length > 0 || /No results found|No matches found|No results with the chosen filters/i.test($.text()) }
export function parseMatch(html: string, old: Match): Match {
  const $ = load(html)
  if (!$('.standard-headline').length && !$('.teamsBox').length) throw new Error('比赛页面结构已变化，无法读取详情')
  const team = (side: string, fallback: Team): Team => {
    const e = $(`.${side}Gradient, .${side}-gradient`); const a = e.find('a[href*="/team/"]').first()
    return { id: idFromURL(a.attr('href'), 'team') || fallback.id, name: e.find('.teamName').text().trim() || fallback.name, logo: e.find('img.logo').attr('src') ?? fallback.logo }
  }
  const demos: DemoSource[] = []
  $('[data-demo-link]').each((_, e) => { const u = $(e).attr('data-demo-link'); if (u) demos.push({ name: 'GOTV Demo', url: new URL(u, BASE).href }) })
  $('a[href*="/download/demo/"]').each((_, e) => { const u = $(e).attr('href'); if (u) demos.push({ name: $(e).text().trim() || 'GOTV Demo', url: new URL(u, BASE).href }) })
  const eventLink = $('.timeAndEvent .event a, .event a[href*="/events/"]').first()
  const maps = $('.mapholder').toArray().map(el => { const e = $(el); const s1 = e.find('.results-left .results-team-score').text().trim(); const s2 = e.find('.results-right .results-team-score').text().trim(); const played = /^\d+$/.test(s1) && /^\d+$/.test(s2); return { name: e.find('.mapname').text().trim(), played, ...(played ? { score1: Number(s1), score2: Number(s2) } : {}) } }).filter(m => m.name)
  return { ...old, team1: team('team1', old.team1), team2: team('team2', old.team2), event: { id: idFromURL(eventLink.attr('href'), 'events') || old.event.id, name: eventLink.text().trim() || old.event.name }, maps, demos: [...new Map(demos.map(d => [d.url, d])).values()], demoStatus: demos.length ? 'available' : 'unavailable', detailAt: Date.now() }
}
export function parseEvents(html: string, kind: 'ongoing' | 'past'): EventInfo[] {
  const $ = load(html); const found = new Map<number, EventInfo>()
  const selector = kind === 'past' ? 'a.small-event' : '.ongoing-events-holder a[href*="/events/"], .ongoing-event a[href*="/events/"], a.ongoing-event, .ongoing-events a[href*="/events/"]'
  $(selector).each((_, el) => {
    const e = $(el); const id = idFromURL(e.attr('href'), 'events'); if (!id || found.has(id)) return
    const name = e.find('.event-name, .text-ellipsis, .big-event-name').first().text().trim() || e.find('img').first().attr('title') || e.find('img').first().attr('alt') || ''
    if (!name) return
    const dates = e.find('[data-unix]').toArray().map(x => Number($(x).attr('data-unix'))).filter(Boolean)
    found.set(id, { id, name, status: kind, logo: e.find('img').first().attr('src'), start: dates[0], end: dates.at(-1), location: e.find('.smallCountry, .event-location').text().trim() })
  })
  return [...found.values()]
}
export function parseEvent(html: string, id: number, old?: EventInfo): EventInfo {
  const $ = load(html)
  const name = $('.event-hub-title').text().trim() || $('.eventname').text().trim() || $('.event-header-component h1').text().trim() || old?.name
  if (!name) throw new Error('无法读取赛事详情，HLTV 页面可能已变化')
  const dates = $('.eventdate [data-unix], .event-date [data-unix]').toArray().map(e => Number($(e).attr('data-unix'))).filter(Boolean)
  const start = dates[0] ?? old?.start; const end = dates.at(-1) ?? old?.end
  const chinaDay = (time: number): string => new Date(time + 8 * 3600_000).toISOString().slice(0, 10)
  return { ...old, id, name, start, end, status: end && chinaDay(end) < chinaDay(Date.now()) ? 'past' : old?.status ?? 'ongoing', logo: $('.eventlogo, .event-logo').first().attr('src') ?? old?.logo, location: $('.location .text-ellipsis').text().trim() || old?.location }
}
export function parseSearch(json: string, type: 'teams' | 'events'): (Team | EventInfo)[] {
  const raw = JSON.parse(json); const groups = Array.isArray(raw) ? raw : [raw]
  const items = groups.flatMap(x => Array.isArray(x?.[type]) ? x[type] : [])
  return items.filter(x => Number(x.id) > 0 && (x.name || x.title)).map(x => type === 'teams' ? { id: Number(x.id), name: String(x.name || x.title), logo: x.teamLogoDay || x.logo } : { id: Number(x.id), name: String(x.name || x.title), logo: x.eventLogo || x.logo, status: 'past' as const })
}
export function safeName(input: string): string { return input.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100).replace(/^\.+/, '_') || 'demo' }
export function mapFromName(name: string): string | undefined { return name.toLowerCase().match(/(?:^|[^a-z])(ancient|anubis|cache|dust2|inferno|mirage|nuke|overpass|train|vertigo|tuscan|season|cobblestone)(?:[^a-z]|$)/)?.[1] }
