import { describe, it, expect, vi } from 'vitest'
import { browserKind, detectBrowser, findBrowsers, profilePath } from '../src/main/browsers'
import { BrowserSource } from '../src/main/browser'
import { HLTV } from '../src/main/hltv'
import type { Store } from '../src/main/db'
import type { Match } from '../src/shared/types'

const chrome = 'C:\\Apps\\Google\\Chrome\\Application\\chrome.exe'
const edge = 'C:\\User\\Microsoft\\Edge\\Application\\msedge.exe'
describe('desktop browser choices', () => {
  it('detects user installs, preserves a saved selection and uses an installed fallback', () => {
    const installed = (path: string) => [chrome, edge].includes(path)
    const roots = ['C:\\Apps', 'C:\\User']
    const all = findBrowsers('', {}, installed, roots)
    expect(all).toEqual({ chrome, edge })
    expect(detectBrowser('', all)).toBe(chrome)
    expect(detectBrowser(edge, all)).toBe(edge)
    expect(
      detectBrowser(
        chrome,
        findBrowsers(chrome, {}, (p) => p === edge, roots.slice(1)),
      ),
    ).toBe(edge)
    expect(detectBrowser('', {})).toBe('')
  })
  it('separates profiles and remembers custom paths', () => {
    const custom = 'E:\\Portable\\MSEdge.exe'
    expect(findBrowsers(chrome, { edge: custom }, () => true, [])).toEqual({ chrome, edge: custom })
    expect(profilePath('hub', custom)).toBe('hub-edge')
    expect(profilePath('hub', chrome)).toBe('hub')
    for (const bad of ['msedge.exe', 'D:\\badchrome.exe', 'D:\\other.exe']) expect(browserKind(bad)).toBeUndefined()
  })
  it('defers switches until a pending operation finishes', async () => {
    const s = new BrowserSource('test', () => edge, vi.fn())
    vi.spyOn(s, 'start').mockResolvedValue()
    const events: string[] = []
    const work = s.run('load', async () => {
      events.push('load')
      await Promise.resolve()
      events.push('end')
    })
    const change = s.changeBrowser(() => {
      events.push('switch')
    })
    await Promise.all([work, change])
    expect(events).toEqual(['load', 'end', 'switch'])
  })
  it('cancels the queued work behind a cancelled verification', async () => {
    const s = new BrowserSource('test', () => edge, vi.fn())
    vi.spyOn(s, 'start').mockResolvedValue()
    const active = s.run('load', async () => {
      s.verifying = true
      await s.cancelVerification()
    })
    const q = vi.fn()
    const queued = expect(s.run('pending', q)).rejects.toThrow('已取消')
    await active
    await queued
    expect(q).not.toHaveBeenCalled()
    expect(s.verifying).toBe(false)
  })
})
const fixture =
  '<div class="results-holder"><div class="result-con" data-unix="1700000000000"><a href="/matches/54321/foo"><span class="team">A</span><span class="result-score">2 - 1</span><span class="team">B</span><span class="event-name">IEM</span></a></div></div>'
function service(html = fixture) {
  const read = vi.fn(async () => html)
  const fetchText = vi.fn(async () =>
    JSON.stringify([{ teams: [{ id: 1, name: 'Falcons' }], events: [{ id: 20, title: 'IEM' }] }]),
  )
  const saveMatch = vi.fn((row: Match) => row)
  const hltv = new HLTV({ saveMatch } as unknown as Store, { read, fetchText } as unknown as BrowserSource, vi.fn())
  return { hltv, read, fetchText, saveMatch }
}
describe('history lookup', () => {
  it('resolves both kinds by name without downloading event pages', async () => {
    const { hltv, fetchText } = service()
    expect(await hltv.historyTargets('event', 'IEM & Co')).toMatchObject([{ id: 20, name: 'IEM' }])
    expect(fetchText.mock.calls[0]).toContain('https://www.hltv.org/search?term=IEM%20%26%20Co')
    expect(await hltv.historyTargets('team', 'Falcons')).toMatchObject([{ id: 1 }])
    expect(fetchText).toHaveBeenCalledTimes(2)
  })
  it('persists older rows for details and records the right IDs, one page at a time', async () => {
    const { hltv, read, saveMatch } = service()
    const page = await hltv.historyMatches('team', 1, 3)
    expect(page.matches[0]).toMatchObject({ id: 54321, followedTeamIds: [1], score1: 2 })
    expect(page.hasMore).toBe(false)
    expect(read).toHaveBeenCalledWith('https://www.hltv.org/results?team=1&gameType=CS2&offset=200', expect.any(String))
    const event = await hltv.historyMatches('event', 20, 1)
    expect(read).toHaveBeenCalledWith('https://www.hltv.org/results?event=20&gameType=CS2&offset=0', expect.any(String))
    expect(event.matches[0]).toMatchObject({ event: { id: 20 }, followedTeamIds: [] })
    expect(saveMatch).toHaveBeenCalledTimes(2)
  })
  it('rejects unsafe input before contacting the site', async () => {
    const { hltv, read } = service()
    await expect(hltv.historyMatches('event', -1, 1)).rejects.toThrow()
    await expect(hltv.historyMatches('team', 1, 0)).rejects.toThrow()
    await expect(hltv.historyMatches('other' as 'team', 1, 1)).rejects.toThrow()
    expect(read).not.toHaveBeenCalled()
  })
  it('distinguishes empty pages from broken pages', async () => {
    await expect(service('<p>No matches found</p>').hltv.historyMatches('team', 1, 1)).resolves.toEqual({
      matches: [],
      hasMore: false,
    })
    await expect(service('<title>Just a moment</title>').hltv.historyMatches('team', 1, 1)).rejects.toThrow()
    await expect(service('<div class="result-con"></div>').hltv.historyMatches('team', 1, 1)).rejects.toThrow()
  })
})
