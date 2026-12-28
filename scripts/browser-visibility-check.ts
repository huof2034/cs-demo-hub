import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { findBrowsers, profilePath } from '../src/main/browsers'
import { BrowserSource, chromeVersion } from '../src/main/browser'
import { HLTV } from '../src/main/hltv'
import { searchPros } from '../src/main/players'
import { chromeWindow } from '../src/main/chrome-window'

const root = resolve('.test-data/browser-visibility-20261116')
const kind = process.argv.includes('--edge') ? 'edge' : 'chrome'
const exe = findBrowsers()[kind]
assert.ok(exe, kind + ' not installed')
const detectBrowser = () => exe
const profile = join(root, 'profile')
let signalVerification!: () => void
const verification = new Promise<void>((resolve) => {
  signalVerification = resolve
})
const source = new BrowserSource(profile, detectBrowser, (_text, verifying) => {
  if (verifying) signalVerification()
})
const connection = async () =>
  JSON.parse(await readFile(join(profilePath(profile, exe), 'connection.json'), 'utf8')) as { pid: number }

async function main() {
  console.log(kind, chromeVersion(exe))
  if (!process.argv.includes('--only-live')) {
    try {
      await source.start()
      assert.equal((await chromeWindow((await connection()).pid, 'query')).visible, 0)
      await source.show()
      const { pid } = await connection()
      assert.equal((await chromeWindow(pid, 'query')).visible, 1)
      await source.context!.addCookies([
        { name: 'csdh_visibility_probe', value: 'same-session', domain: 'www.hltv.org', path: '/' },
      ])
      let completed = false
      await source.page!.route('https://www.hltv.org/**', async (route) => {
        if (route.request().url().includes('/search'))
          return route.fulfill({ contentType: 'application/json', body: '[]' })
        return route.fulfill({
          contentType: 'text/html',
          body: completed
            ? '<title>Local results</title><div class="results-holder">Local fixture results</div>'
            : '<title>Just a moment...</title><p>CS Demo Hub 本地窗口显隐测试，无需操作。此页不是网站验证码。</p>',
        })
      })
      const reading = source.read('/results')
      await verification
      assert.equal((await chromeWindow(pid, 'query')).visible, 1)
      await source.page!.evaluate(() => {
        document.title = ''
        document.body.innerHTML = ''
      })
      await delay(1300)
      assert.equal(source.verifying, true)
      assert.equal((await chromeWindow(pid, 'query')).visible, 1)
      completed = true
      await source.page!.evaluate(() => {
        document.title = 'Local results'
        document.body.innerHTML = '<div class="results-holder">Local fixture results</div>'
      })
      assert.match(await reading, /Local fixture results/)
      assert.equal((await chromeWindow(pid, 'query')).visible, 0)
      assert.equal((await connection()).pid, pid)
      assert.equal(
        (await source.context!.cookies()).find((c) => c.name === 'csdh_visibility_probe')?.value,
        'same-session',
      )
      assert.equal(await source.fetchText('/search?term=falcon'), '[]')
      assert.equal((await chromeWindow(pid, 'query')).visible, 0)
      await source.show()
      assert.equal((await chromeWindow(pid, 'query')).visible, 1)
      await source.read('/results')
      assert.equal((await chromeWindow(pid, 'query')).visible, 0)
      await source.page!.unrouteAll()
      const html =
        '<div class="results-holder"><div class="result-con" data-unix="1700000000000"><a href="/matches/54321/test"><span class="team">A</span><span class="result-score">2 - 1</span><span class="team">B</span><span class="event-name">IEM</span></a></div></div>'
      await source.page!.route('https://www.hltv.org/**', (route) => {
        const url = new URL(route.request().url())
        if (url.pathname === '/search')
          return route.fulfill({
            json: [
              {
                teams: [{ id: 1, name: 'Falcons' }],
                events: [{ id: 22, title: 'IEM' }],
                players: [{ id: 10, nickName: 'NiKo' }],
              },
            ],
          })
        if (url.pathname.startsWith('/matches/'))
          return route.fulfill({ contentType: 'text/html', body: '<div class="teamsBox">Final</div>' })
        if (url.pathname.startsWith('/download/demo/'))
          return route.fulfill({
            headers: { 'Content-Disposition': 'attachment; filename="fixture.zip"' },
            contentType: 'application/zip',
            body: 'test',
          })
        return route.fulfill({ contentType: 'text/html', body: html })
      })
      const service = new HLTV({ saveMatch: (m: unknown) => m } as any, source, () => {})
      assert.equal((await service.historyTargets('team', 'Falcons'))[0].id, 1)
      assert.equal((await service.historyTargets('event', 'IEM'))[0].id, 22)
      assert.equal((await searchPros(source, 'NiKo')).length, 1)
      assert.equal((await service.historyMatches('team', 1, 1)).matches[0].id, 54321)
      assert.equal((await service.historyMatches('event', 22, 1)).matches[0].event.id, 22)
      const download = await source.resolveDownload(
        'https://www.hltv.org/download/demo/88',
        'https://www.hltv.org/matches/54321/test',
      )
      assert.ok(download.url.endsWith('/download/demo/88'))
      console.log('FIXTURE_PASS', kind, 'team, event, player, history, download URL')
      console.log(
        'BROWSER_VISIBILITY_PASS: background hidden, verification visible, blank redirect visible, ready fully hidden, same process/cookie, hidden search, reveal/hide again',
      )
    } finally {
      await source.close()
    }
  }
  if (process.argv.includes('--live')) {
    const live = new BrowserSource(join(root, 'live-profile'), detectBrowser, (text, verifying) => {
      console.log(kind, text, verifying)
      if (verifying && process.argv.includes('--unattended')) void live.cancelVerification()
    })
    try {
      await live.start()
      live.page!.on('domcontentloaded', async () => console.log(kind, await live.page?.title().catch(() => '')))
      const service = new HLTV({ saveMatch: (m: unknown) => m } as any, live, () => {})
      const result = await service.historyMatches('team', 11283, 1)
      const count = result.matches.length
      assert.ok(count > 0)
      const first = result.matches[0]
      console.log('First result:', first.team1.name, first.team2.name, first.event.name, count)
      const teams = await service.historyTargets('team', 'Falcons')
      assert.ok(teams.some((t) => t.id === 11283))
      const events = await service.historyTargets('event', 'Cologne')
      assert.ok(events.length > 0)
      const players = await searchPros(live, 'NiKo')
      assert.ok(players.length > 0)
      console.log('Search counts', teams.length, events.length, players.length)
      const eventResult = await service.historyMatches('event', events[0].id, 1)
      console.log('Event results', events[0].name, eventResult.matches.length)
      const settings = JSON.parse(
        await readFile(join(profilePath(join(root, 'live-profile'), exe), 'connection.json'), 'utf8'),
      )
      assert.equal((await chromeWindow(settings.pid, 'query')).visible, 0)
      console.log(`LIVE_HLTV_PASS: ${count} real result cards, dedicated profile, zero visible browser windows`)
    } finally {
      await live.close()
    }
  }
}
main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
