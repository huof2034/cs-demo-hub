import { describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { parseResults, parseMatch, parseEvents, parseEvent, parseSearch, recentRange, isChallenge, hltvURL, mapFromName, validResultsPage } from '../src/main/parsers'
import { Store } from '../src/main/db'
import { HLTV } from '../src/main/hltv'
import type { BrowserSource } from '../src/main/browser'
import { allocateDebugPort, chromeArguments, BrowserSource as LiveBrowserSource } from '../src/main/browser'
import { checkArchivePath, extractDemos, isWithin, sevenZipPath } from '../src/main/archive'
import type { Match } from '../src/shared/types'
import { rarFixture } from './rar-fixture'
import { demoLaunchTarget, isManagedRootDemo, launchArguments, cleanStaging } from '../src/main/game'
import { splitSegments, validSegments, downloadConnections } from '../src/main/segments'

const now = Date.now()
const card = (id: number, time = now): string => `<div class="result-con" data-zonedgrouping-entry-unix="${time}"><a href="/matches/${id}/sample"><div class="team">Vitality</div><img class="team-logo" src="https://img-cdn.hltv.org/teamlogo/v.png"><div class="team">Spirit</div><span class="result-score">2 - 1</span><span class="event-name">Sample Event</span><span class="map-text">bo3</span><div class="stars"><i></i><i></i></div></a></div>`
const sample = (): Match => parseResults(card(123))[0]
describe('CS2 playback paths', () => {
  it('places a short managed filename directly in game/csgo and uses the same console filename', () => { const target = demoLaunchTarget({ id: 'file-id', matchId: 123, taskId: 't', path: 'D:\\demo\\original.dem', name: 'original.dem', bytes: 16 }, 'D:\\SteamLibrary\\CS2'); expect(target.directory).toBe('D:\\SteamLibrary\\CS2\\game\\csgo'); expect(target.filename).toMatch(/^csdh_m123_[a-f0-9]{16}\.dem$/); expect(target.command).toBe(`playdemo "${target.filename}"`); expect(target.path).toBe(join(target.directory, target.filename)); expect(target.command).not.toContain('replays/') })
  it('only recognizes the reserved exact root filename format for cleanup', () => { expect(isManagedRootDemo('csdh_m123_0123456789abcdef.dem')).toBe(true); for (const name of ['match730_original.dem', 'my-demo.dem', 'csdh_user.dem', '../csdh_m123_0123456789abcdef.dem']) expect(isManagedRootDemo(name)).toBe(false) })
  it('starts cs2.exe with -insecure -novid and the absolute staged demo path', () => {
    const target = demoLaunchTarget({ id: 'file-id', matchId: 123, taskId: 't', path: 'D:\\demo\\original.dem', name: 'original.dem', bytes: 16 }, 'D:\\SteamLibrary\\CS2')
    const args = launchArguments(target.path)
    expect(args).toEqual(['-insecure', '-novid', '+playdemo', target.path])
    expect(args.slice(0, 2)).toEqual(['-insecure', '-novid'])
    expect(args[3]).toBe(join('D:\\SteamLibrary\\CS2\\game\\csgo', target.filename))
    expect(args[3]).toMatch(/csdh_m123_[a-f0-9]{16}\.dem$/)
    expect(args[3]).not.toMatch(/replays/)
  })
  it('cleans only its own staged files in game/csgo and the legacy replays folder', async () => {
    const root = mkdtempSync(join(tmpdir(), 'csdh-clean-'))
    const csgo = join(root, 'game', 'csgo')
    const legacyFolder = join(csgo, 'replays', 'cs-demo-hub')
    mkdirSync(legacyFolder, { recursive: true })
    const managed = join(csgo, 'csdh_m1_0123456789abcdef.dem')
    const userRoot = join(csgo, 'match730_user.dem')
    const legacyManaged = join(legacyFolder, 'm1_0123456789abcdef.dem')
    const legacyUser = join(legacyFolder, 'my-own-demo.dem')
    for (const file of [managed, userRoot, legacyManaged, legacyUser]) writeFileSync(file, 'demo-bytes')
    await cleanStaging(root, async () => false)
    expect(existsSync(managed)).toBe(false)
    expect(existsSync(legacyManaged)).toBe(false)
    expect(existsSync(userRoot)).toBe(true)
    expect(existsSync(legacyUser)).toBe(true)
    rmSync(root, { recursive: true, force: true })
  })
})
describe('segmented download planning', () => {
  it('splits a file into contiguous segments that cover every byte exactly once', () => {
    const total = 10 * 1024 ** 2
    const segments = splitSegments(total, 4)
    expect(segments.length).toBe(4)
    expect(segments[0].start).toBe(0)
    expect(segments[segments.length - 1].end).toBe(total - 1)
    for (let i = 1; i < segments.length; i++) expect(segments[i].start).toBe(segments[i - 1].end + 1)
    expect(segments.reduce((sum, segment) => sum + (segment.end - segment.start + 1), 0)).toBe(total)
    expect(validSegments(segments, total)).toBe(true)
  })
  it('rejects missing, truncated, overlapping or out-of-range segment records', () => {
    const total = 4 * 1024 ** 2
    const segments = splitSegments(total, 4)
    expect(validSegments(undefined, total)).toBe(false)
    expect(validSegments([], total)).toBe(false)
    expect(validSegments(segments, total + 1)).toBe(false)
    expect(validSegments([{ start: 0, end: total - 1, done: total + 1 }], total)).toBe(false)
    expect(validSegments([{ start: 0, end: total - 2, done: 0 }], total)).toBe(false)
    expect(validSegments([{ start: 1, end: total - 1, done: 0 }], total)).toBe(false)
    expect(validSegments(segments.slice(0, 2), total)).toBe(false)
  })
  it('clamps the connection count to 1-8 and defaults to 4', () => {
    expect(downloadConnections({} as NodeJS.ProcessEnv)).toBe(4)
    expect(downloadConnections({ CS_DEMO_DOWNLOAD_CONNECTIONS: '1' } as NodeJS.ProcessEnv)).toBe(1)
    expect(downloadConnections({ CS_DEMO_DOWNLOAD_CONNECTIONS: '99' } as NodeJS.ProcessEnv)).toBe(8)
    expect(downloadConnections({ CS_DEMO_DOWNLOAD_CONNECTIONS: '0' } as NodeJS.ProcessEnv)).toBe(4)
  })
})
describe('Chrome startup', () => {  it('waits through a blank challenge redirect and returns the ready destination, not the blank HTML', async () => {
    let ready = false; let reads = 0
    const source = new LiveBrowserSource('unused-test-profile', () => '', () => {})
    const page = { goto: async () => ({ status: () => 403 }), content: async () => ready ? '<div class="results-holder">loaded</div>' : reads++ === 0 ? '<title>Just a moment...</title>' : '<html><body></body></html>', isClosed: () => false, waitForFunction: vi.fn(async () => { ready = true }), url: () => 'https://www.hltv.org/results' }
    source.page = page as unknown as NonNullable<BrowserSource['page']>
    vi.spyOn(source, 'start').mockResolvedValue(); vi.spyOn(source, 'show').mockResolvedValue()
    const html = await source.read('https://www.hltv.org/results')
    expect(page.waitForFunction).toHaveBeenCalledOnce(); expect(html).toContain('results-holder'); expect(html).toContain('loaded')
  })
  it('allocates a nonzero loopback port and never launches Chrome with port zero', async () => { const port = await allocateDebugPort(); expect(port).toBeGreaterThan(0); const args = chromeArguments('D:\\profile with spaces', port); expect(args).toContain(`--remote-debugging-port=${port}`); expect(args).toContain('--remote-debugging-address=127.0.0.1'); expect(args).not.toContain('--remote-debugging-port=0'); expect(() => chromeArguments('D:\\profile', 0)).toThrow() })
})
describe('HLTV parsers and query boundaries', () => {
  it('reads the current hyphenated team gradients and leaves unplayed map scores unset', () => {
    const html = '<div class="teamsBox"><div class="team1-gradient"><a href="/team/8297/furia"><span class="teamName">FURIA</span></a></div><div class="team2-gradient"><a href="/team/11283/falcons"><span class="teamName">Falcons</span></a></div></div><div class="mapholder"><span class="mapname">Mirage</span><div class="results-left"><span class="results-team-score">-</span></div><div class="results-right"><span class="results-team-score">-</span></div></div>'
    const m = parseMatch(html, sample()); expect(m.team1.id).toBe(8297); expect(m.team2.id).toBe(11283); expect(m.maps?.[0]).toEqual({ name: 'Mirage', played: false })
  })
  it('recognizes the real HLTV empty final-page message and rejects blank redirect documents', () => { expect(validResultsPage('<div>No results with the chosen filters</div>')).toBe(true); expect(parseResults('<div>No results with the chosen filters</div>')).toEqual([]); expect(validResultsPage('<html><body></body></html>')).toBe(false) })
  it('does not end an ongoing event early when its end date is today', () => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-15T16:00:00+08:00')); try { const e = parseEvent(`<h1 class="event-hub-title">Final Day</h1><td class="eventdate"><span data-unix="${Date.parse('2026-11-15T00:00:00+08:00')}"></span></td>`, 88, { id: 88, name: 'Final Day', status: 'ongoing' }); expect(e.status).toBe('ongoing') } finally { vi.useRealTimers() } })
  it('deduplicates featured results, preserves timestamps, accepts event and follow identity', () => { const rows = parseResults(card(123) + card(123) + card(456), 999, 42); expect(rows).toHaveLength(2); expect(rows[0]).toMatchObject({ id: 123, date: now, score1: 2, score2: 1, event: { id: 999 }, followedTeamIds: [42], demoStatus: 'unknown', stars: 2 }) })
  it('drops incomplete or non-match rows instead of inventing data', () => { expect(parseResults('<div class="result-con"><a href="/matches/99/foo"></a></div>')).toEqual([]) })
  it('recent range is exactly 168 hours and upstream dates cover timezone boundaries', () => { const r = recentRange(Date.parse('2026-11-15T00:30:00+08:00')); expect(Date.parse('2026-11-15T00:30:00+08:00') - r.from).toBe(168 * 3600_000); expect(r.start <= new Date(r.from).toISOString().slice(0, 10)).toBe(true) })
  it('detects localized and English challenges without rejecting normal bot-management scripts', () => { expect(isChallenge('<title>请稍候…</title>')).toBe(true); expect(isChallenge('<title>Just a moment...</title>')).toBe(true); expect(isChallenge('<title>Results</title><div class="results-holder"></div><script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script>')).toBe(false); expect(isChallenge('<title>Counter-Strike Results | HLTV.org</title><div class="results-holder"><div class="result-con"></div></div><script>window._cf_chl_opt = {}</script>')).toBe(false); expect(isChallenge('<title>Just a moment...</title><script>window._cf_chl_opt = {}</script>')).toBe(true) })
  it('extracts team IDs, event and real demo attributes and rejects unplayed maps', () => { const html = '<div class="teamsBox"><div class="team1Gradient"><a href="/team/9565/vitality"><span class="teamName">Vitality</span></a></div><div class="team2Gradient"><a href="/team/7020/spirit"><span class="teamName">Spirit</span></a></div></div><div class="timeAndEvent"><span class="event"><a href="/events/999/sample">Sample</a></span></div><div data-demo-link="/download/demo/100"></div><div class="mapholder"><span class="mapname">Nuke</span><div class="results-left"><span class="results-team-score">13</span></div><div class="results-right"><span class="results-team-score">9</span></div></div><div class="mapholder"><span class="mapname">Mirage</span><span class="results-team-score">-</span><span class="results-team-score">-</span></div>'; const m = parseMatch(html, sample()); expect(m.team1.id).toBe(9565); expect(m.team2.id).toBe(7020); expect(m.event.id).toBe(999); expect(m.demos?.[0].url).toBe('https://www.hltv.org/download/demo/100'); expect(m.maps?.map(x => x.played)).toEqual([true, false]) })
  it('parses event cards and searches without conflating duplicate names', () => { const es = parseEvents('<a class="small-event" href="/events/10/a"><span class="event-name">IEM</span><span data-unix="1700000000000"></span></a><a class="small-event" href="/events/11/a"><span class="event-name">IEM</span></a>', 'past'); expect(es.map(e => e.id)).toEqual([10, 11]); expect(parseSearch('[{"teams":[{"id":42,"name":"Spirit"}]}]', 'teams')).toEqual([{ id: 42, name: 'Spirit', logo: undefined }]); expect(parseEvent('<h1 class="event-hub-title">Major</h1>', 99).name).toBe('Major') })
  it('restricts HLTV navigation and maps common filenames', () => { expect(() => hltvURL('https://evil.example/')).toThrow(); expect(() => hltvURL('file:///x')).toThrow(); expect(mapFromName('vitality-vs-spirit-m2-nuke.dem')).toBe('nuke') })
})
describe('persistent shared identities', () => {
  it('loads complete event history without the recent cutoff and shares refreshed details', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'csdh-event-')); const db = new Store(join(dir, 'hub.sqlite')); const urls: string[] = []
    const browser = { read: async (url: string): Promise<string> => { urls.push(url); if (url.includes('/events/')) return '<h1 class="event-hub-title">Long CS2 Event</h1>'; return `<div class="results-holder">${new URL(url).searchParams.get('offset') === '0' ? card(123) + card(999, now - 40 * 86400_000) : ''}</div>` } } as unknown as BrowserSource
    try { const hltv = new HLTV(db, browser, () => {}); const result = await hltv.event(88); expect(result.refresh.complete).toBe(true); expect(result.matches).toHaveLength(2); expect(db.recent).toHaveLength(1); const resultURLs = urls.filter(u => u.includes('/results')); expect(resultURLs).toHaveLength(2); expect(resultURLs.every(u => !u.includes('startDate') && !u.includes('endDate') && new URL(u).searchParams.get('event') === '88')).toBe(true); await hltv.event(88); expect(urls).toHaveLength(3) } finally { db.close(); rmSync(dir, { recursive: true, force: true }) }
  })
  it('keeps historical events out of recent list, preserves details across refresh and survives restart', () => {
    const dir = mkdtempSync(join(tmpdir(), 'csdh-db-')); const path = join(dir, 'hub.sqlite'); let db = new Store(path)
    try { const m = sample(); m.demoStatus = 'available'; m.detailAt = now; m.demos = [{ name: 'Demo', url: 'https://www.hltv.org/download/demo/1' }]; db.saveMatch(m); db.saveMatch({ ...sample(), followedTeamIds: [42], demoStatus: 'unknown' }); db.saveMatch({ ...sample(), id: 99, date: now - 40 * 86400_000 }); db.settings = { ...db.settings, followedTeams: [{ id: 42, name: 'Spirit' }] }; expect(db.recent).toHaveLength(1); expect(db.match(123)?.demoStatus).toBe('available'); expect(db.match(123)?.followedTeamIds).toEqual([42]); db.close(); db = new Store(path); expect(db.settings.followedTeams[0].id).toBe(42); expect(db.match(99)).toBeDefined() } finally { db.close(); rmSync(dir, { recursive: true, force: true }) }
  })
})
describe('safe archive handling', () => {
  it('extracts a real RAR container into a valid CS2 demo using the bundled full codec', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'csdh-rar-'))
    try { const archive = join(dir, 'match.rar'); writeFileSync(archive, rarFixture('match-mirage.dem', Buffer.concat([Buffer.from('PBDEMS2\0'), Buffer.alloc(256)]))); const files = await extractDemos(archive, join(dir, 'managed'), 'task', 123); expect(files).toHaveLength(1); expect(files[0].map).toBe('mirage'); expect(existsSync(files[0].path)).toBe(true) } finally { rmSync(dir, { recursive: true, force: true }) }
  })
  it.each(['../outside.dem', 'x/../../outside.dem', 'C:\\outside.dem', '/tmp/x.dem', '\\\\server\\x.dem', 'nuke.dem:evil', 'CON.dem', 'folder.\\demo.dem'])('rejects unsafe path %s', path => { expect(() => checkArchivePath(path)).toThrow() })
  it('allows nested demo names and enforces child containment', () => { expect(() => checkArchivePath('maps/nuke.dem')).not.toThrow(); expect(isWithin('D:\\safe', 'D:\\safe\\maps\\x.dem')).toBe(true); expect(isWithin('D:\\safe', 'D:\\safer\\x.dem')).toBe(false) })
  it('extracts only CS2 demos from a real ZIP and removes staging', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'csdh-zip-'))
    try { writeFileSync(join(dir, 'match-nuke.dem'), Buffer.concat([Buffer.from('PBDEMS2\0'), Buffer.alloc(80)])); writeFileSync(join(dir, 'ignore.cfg'), 'not a demo'); execFileSync(sevenZipPath(), ['a', '-tzip', join(dir, 'match.zip'), join(dir, 'match-nuke.dem'), join(dir, 'ignore.cfg')], { windowsHide: true, stdio: 'ignore' }); const files = await extractDemos(join(dir, 'match.zip'), join(dir, 'managed'), 'task', 123); expect(files).toHaveLength(1); expect(files[0].map).toBe('nuke'); expect(existsSync(files[0].path)).toBe(true); expect(existsSync(join(dir, 'managed', '.extracting'))).toBe(false) } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})
