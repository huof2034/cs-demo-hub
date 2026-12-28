const { _electron: electron } = require('playwright-core')
const { DatabaseSync } = require('node:sqlite')
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict')
const root = path.resolve('.test-data/history-check')
fs.mkdirSync(root, { recursive: true })
const db = new DatabaseSync(path.join(root, 'hub.sqlite'))
db.exec('CREATE TABLE IF NOT EXISTS documents(kind TEXT,id TEXT,value TEXT,PRIMARY KEY(kind,id))')
const put = (kind, id, value) =>
  db.prepare('INSERT OR REPLACE INTO documents VALUES(?,?,?)').run(kind, String(id), JSON.stringify(value))
const teams = ['Falcons', 'Spirit', 'NAVI', 'Vitality', 'G2', 'FaZe'].map((name, i) => ({ id: i + 1, name }))
put('settings', 'main', { browserPath: '', gamePath: '', steamPath: '', libraryDir: root, followedTeams: teams })
const rows = teams
  .slice(1)
  .map((team, i) => ({
    id: 100 + i,
    url: 'https://www.hltv.org/matches/' + (100 + i) + '/demo',
    date: Date.now() - (i + 1) * 86400000,
    team1: teams[0],
    team2: team,
    score1: i % 2,
    score2: 2,
    stars: 3,
    event: { id: 88, name: 'IEM Cologne 2026' },
    format: 'bo3',
    followedTeamIds: [1],
    detailAt: Date.now(),
    demoStatus: 'available',
    maps: [{ name: 'Mirage', played: true, score1: 5, score2: 13 }],
  }))
for (const row of rows) put('match', row.id, row)
db.close()
;(async () => {
  const errors = []
  for (let i = 0; i < 2; i++) {
    const app = await electron.launch({
      ...(process.argv[2] ? { executablePath: path.resolve(process.argv[2]), args: [] } : { args: ['.'] }),
      env: { ...process.env, CS_DEMO_TEST_DATA: root, CS_DEMO_NO_AUTO_UPDATE: '1', CS_DEMO_NO_AUTO_REFRESH: '1' },
    })
    try {
      const page = await app.firstWindow()
      page.on('pageerror', (e) => errors.push(e.message))
      page.setDefaultTimeout(7000)
      const button = (name) => page.getByRole('button', { name, exact: true })
      const screenshot = async (name) => {
        await page.waitForTimeout(450)
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        await page.screenshot({ path: path.join(root, name + '.png') })
      }
      await page.waitForSelector('.hero')
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1080, 720))
      let s = await page.evaluate(() => window.hub.state())
      assert.equal(s.version, require('../package.json').version)
      assert.ok(s.browsers.chrome && s.browsers.edge)
      assert.equal(s.settings.browserPath, i ? s.browsers.edge : s.browsers.chrome)
      assert.equal(s.settings.followedTeams.length, 6)
      await page.locator('.settings-link').click()
      await button(i ? 'Google Chrome' : 'Microsoft Edge').click()
      const target = i ? s.browsers.chrome : s.browsers.edge
      for (let attempt = 0; attempt < 80; attempt++) {
        if ((await page.evaluate(() => window.hub.state())).settings.browserPath === target) break
        await page.waitForTimeout(100)
      }
      assert.equal((await page.evaluate(() => window.hub.state())).settings.browserPath, target)
      assert.equal((await page.evaluate(() => window.hub.detect())).settings.browserPath, target)
      if (i) continue
      await button('比赛首页').click()
      await screenshot('home')
      await button('历史比赛').click()
      await page.getByLabel('搜索战队').fill('falcons')
      await button('查本地缓存').click()
      await page.waitForSelector('.match-card')
      assert.equal(await page.locator('.match-card').count(), 5)
      await screenshot('history')
      await page.getByLabel('筛选已加载的比赛').fill('Spirit')
      assert.equal(await page.locator('.match-card').count(), 1)
      await page.locator('.match-card').click()
      await page.waitForSelector('.map-result')
      await page.keyboard.press('Escape')
      await app.evaluate(({ ipcMain }, rows) => {
        for (const method of ['hub:historyTargets', 'hub:historyMatches']) ipcMain.removeHandler(method)
        ipcMain.handle('hub:historyTargets', (_e, kind) => (kind === 'event' ? [rows[0].event] : [rows[0].team1]))
        ipcMain.handle('hub:historyMatches', (_e, kind, id, page) => ({
          matches: page === 1 ? rows.slice(0, 2) : rows,
          hasMore: page === 1,
        }))
      }, rows)
      await page.locator('.archive-bar').getByText('赛事', { exact: true }).click()
      await page.getByLabel('搜索赛事').fill('IEM')
      await button('搜索 HLTV').click()
      await page.locator('.archive-options button').first().click()
      await button('加载更早比赛').click()
      await page.waitForFunction(() => document.querySelectorAll('.match-card').length === 5)
      await screenshot('event-search')
      for (const name of ['下载管理', '本地 Demo 库', '选手剪辑', '高光工坊', 'AI 服务']) {
        await button(name).click()
        await screenshot(name)
      }
    } finally {
      await app.close()
    }
  }
  assert.deepEqual(errors, [])
  console.log(
    'HISTORY_PASS: browser switch + redetection + restart, cached matches, details, event paging fixture, layout and navigation',
  )
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
