import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { BrowserSource, detectBrowser, chromeVersion } from '../src/main/browser'
import { chromeWindow } from '../src/main/chrome-window'

const root = resolve('.test-data/browser-visibility-20261116')
const profile = join(root, 'profile')
let signalVerification!: () => void
const verification = new Promise<void>(resolve => { signalVerification = resolve })
const source = new BrowserSource(profile, detectBrowser, (_text, verifying) => { if (verifying) signalVerification() })
const connection = async () => JSON.parse(await readFile(join(profile, 'connection.json'), 'utf8')) as { pid: number }

async function main() {
  console.log('Chrome file version:', chromeVersion(detectBrowser()))
  try {
    await source.start()
    assert.equal((await chromeWindow((await connection()).pid, 'query')).visible, 0)
    await source.show()
    const { pid } = await connection()
    assert.equal((await chromeWindow(pid, 'query')).visible, 1)
    await source.context!.addCookies([{ name: 'csdh_visibility_probe', value: 'same-session', domain: 'www.hltv.org', path: '/' }])
    let completed = false
    await source.page!.route('https://www.hltv.org/**', async route => {
      if (route.request().url().includes('/search')) return route.fulfill({ contentType: 'application/json', body: '[]' })
      return route.fulfill({ contentType: 'text/html', body: completed ? '<title>Local results</title><div class="results-holder">Local fixture results</div>' : '<title>Just a moment...</title><p>CS Demo Hub 本地窗口显隐测试，无需操作。此页不是网站验证码。</p>' })
    })
    const reading = source.read('/results')
    await verification
    assert.equal((await chromeWindow(pid, 'query')).visible, 1)
    await source.page!.evaluate(() => { document.title = ''; document.body.innerHTML = '' })
    await delay(1300)
    assert.equal(source.verifying, true)
    assert.equal((await chromeWindow(pid, 'query')).visible, 1)
    completed = true
    await source.page!.evaluate(() => { document.title = 'Local results'; document.body.innerHTML = '<div class="results-holder">Local fixture results</div>' })
    assert.match(await reading, /Local fixture results/)
    assert.equal((await chromeWindow(pid, 'query')).visible, 0)
    assert.equal((await connection()).pid, pid)
    assert.equal((await source.context!.cookies()).find(c => c.name === 'csdh_visibility_probe')?.value, 'same-session')
    assert.equal(await source.fetchText('/search?term=falcon'), '[]')
    assert.equal((await chromeWindow(pid, 'query')).visible, 0)
    await source.show(); assert.equal((await chromeWindow(pid, 'query')).visible, 1)
    await source.read('/results'); assert.equal((await chromeWindow(pid, 'query')).visible, 0)
    console.log('BROWSER_VISIBILITY_PASS: headless hidden, verification visible, blank redirect visible, ready fully hidden, same process/cookie, hidden search, reveal/hide again')
  } finally { await source.close() }

  if (process.argv.includes('--live')) {
    const live = new BrowserSource(join(root, 'live-profile'), detectBrowser, () => {})
    try {
      await live.start()
      await live.page!.goto('https://www.hltv.org/results', { waitUntil: 'domcontentloaded' })
      await live.page!.waitForSelector('.result-con, .results-holder', { timeout: 45_000 })
      const count = await live.page!.locator('.result-con').count()
      assert.ok(count > 0)
      const settings = JSON.parse(await readFile(join(root, 'live-profile', 'connection.json'), 'utf8'))
      assert.equal((await chromeWindow(settings.pid, 'query')).visible, 0)
      console.log(`LIVE_HLTV_PASS: ${count} real result cards, fresh profile, zero visible browser windows`)
    } finally { await live.close() }
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
