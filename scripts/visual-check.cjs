const { _electron: electron } = require('playwright-core')
const { DatabaseSync } = require('node:sqlite')
const path = require('node:path')
const fs = require('node:fs/promises')
const assert = require('node:assert/strict')
const data = path.resolve('.test-data/ui-refresh/visual')
;(async () => {
  await fs.mkdir(data, { recursive: true })
  const db = new DatabaseSync(path.join(data, 'hub.sqlite'))
  db.exec('CREATE TABLE IF NOT EXISTS documents(kind TEXT,id TEXT,value TEXT,PRIMARY KEY(kind,id))')
  const put = (kind, id, value) => db.prepare('INSERT OR REPLACE INTO documents VALUES(?,?,?)').run(kind, String(id), JSON.stringify(value))
  put('settings', 'main', { libraryDir: '', steamPath: '', gamePath: '', browserPath: '', followedTeams: [{ id: 11283, name: 'Falcons' }] })
  // Explicit display fixtures. No real user database is modified.
  const pairs = [['FURIA', 'Falcons'], ['Vitality', 'Spirit'], ['NAVI', 'G2'], ['FaZe', 'MOUZ']]
  pairs.forEach(([a, b], i) => put('match', 100+i, { id: 100+i, url: 'https://www.hltv.org/matches/100/fixture', date: Date.now()-(i+1)*3600000, team1: { id: 200+i, name: a }, team2: { id: i ? 300+i : 11283, name: b }, score1: 2, score2: i%2, format: 'bo3', stars: 2, event: { id: 88, name: 'BLAST Rivals 2026 Season 2' }, followedTeamIds: i ? [] : [11283], demoStatus: 'available' }))
  if (process.argv.includes('--real-preview')) {
    const source = new DatabaseSync(path.join(process.env.APPDATA, 'CS Demo Hub', 'hub.sqlite'), { readOnly: true })
    const rows = source.prepare('SELECT kind,id,value FROM documents').all(); db.exec('DELETE FROM documents'); for (const row of rows) put(row.kind, row.id, JSON.parse(row.value)); source.close()
    // Only this isolated display copy drops a previous browser-close error.
    const row = db.prepare("SELECT value FROM documents WHERE kind='refresh' AND id='recent'").get(); if (row) { const refresh = JSON.parse(row.value); delete refresh.error; put('refresh', 'recent', refresh) }
  }
  db.close()
  const app = await electron.launch({ args: ['.'], env: { ...process.env, CS_DEMO_TEST_DATA: data, CS_DEMO_NO_AUTO_REFRESH: '1', CS_DEMO_NO_AUTO_UPDATE: '1' } })
  try {
    const page = await app.firstWindow(); const errors = []; page.on('pageerror', e => errors.push(e.message)); await page.waitForSelector('.hero')
    assert.equal(await page.locator('.window-titlebar').count(), 1)
    await page.waitForFunction(() => Array.from(document.images).every(i => i.complete), undefined, { timeout: 15000 }).catch(() => {})
    await page.screenshot({ path: path.resolve('.test-data/ui-refresh/home.png') })
    await page.locator('.settings-link').click()
    await page.getByRole('heading', { name: '软件更新' }).waitFor()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].maximize())
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMaximized()), true)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].unmaximize())
    await page.screenshot({ path: path.resolve('.test-data/ui-refresh/settings.png') })
    await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setSize(1080, 720) })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    await page.screenshot({ path: path.resolve('.test-data/ui-refresh/minimum-size.png') })
    assert.deepEqual(errors, []); console.log('VISUAL_CHECK_PASS: title bar, settings/update panel, maximize/restore, minimum-width layout')
  } finally { await app.close() }
})().catch(e => { console.error(e); process.exitCode = 1 })
