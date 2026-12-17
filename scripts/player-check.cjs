const { _electron } = require('playwright-core')
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict')
fs.mkdirSync('.test-data', { recursive: true })
const dir = fs.mkdtempSync(path.resolve('.test-data/cuts-check-'))
console.log(dir)
;(async () => {
  const packaged = process.argv.includes('--packaged')
  const fixture = process.env.HS_TEST_COMPLETED
  if (fixture) {
    const { DatabaseSync } = require('node:sqlite')
    const db = new DatabaseSync(path.join(dir, 'hub.sqlite'))
    db.exec(
      'CREATE TABLE documents(kind TEXT NOT NULL,id TEXT NOT NULL,value TEXT NOT NULL,PRIMARY KEY(kind,id))',
    )
    const put = (kind, id, value) =>
      db.prepare('INSERT INTO documents VALUES(?,?,?)').run(kind, String(id), JSON.stringify(value))
    const directory = path.join(dir, 'matches', '9000001-test')
    fs.mkdirSync(directory, { recursive: true })
    const file = path.join(directory, 'fixture.dem')
    fs.copyFileSync(fixture, file)
    put('task', 'studio-test', {
      id: 'studio-test',
      matchId: 9000001,
      matchLabel: 'Local fixture',
      files: [
        {
          id: 'test-file',
          path: file,
          matchId: 9000001,
          taskId: 'studio-test',
          name: 'fixture.dem',
          bytes: fs.statSync(file).size,
        },
      ],
      createdAt: Date.now(),
      state: 'completed',
      source: { name: 'fixture', url: 'https://www.hltv.org/download/demo/1' },
      directory,
      bytes: 1,
      total: 1,
      speed: 0,
    })
    put('match', 9000001, {
      id: 9000001,
      date: Date.now() - 12 * 86400000,
      team1: { name: 'A' },
      team2: { name: 'B' },
      event: { name: 'Fixture' },
      followedTeamIds: [],
    })
    db.close()
  }
  const app = await _electron.launch({
    ...(packaged
      ? { executablePath: path.resolve('release/win-unpacked/CS Demo Hub.exe'), args: [] }
      : { args: ['.'] }),
    env: {
      ...process.env,
      CS_DEMO_TEST_DATA: dir,
      CS_DEMO_NO_AUTO_REFRESH: '1',
      CS_DEMO_NO_AUTO_UPDATE: '1',
    },
  })
  try {
    const page = await app.firstWindow(),
      errors = []
    page.on('pageerror', (e) => {
      errors.push(e.message)
      console.error(e.message)
    })
    const shot = async (name) => {
      await page.waitForTimeout(550)
      await page.screenshot({ path: path.join(dir, name + '.png') })
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    }
    const api = (name, v) => page.evaluate(([name, v]) => window.hub.studio(name, v), [name, v])
    await page.waitForSelector('.hero')
    await shot('home')
    const demos = process.env.HS_TEST_INPUTS?.split('|')
    if (!demos) throw Error('set HS_TEST_INPUTS with absolute paths separated by |')
    const s = await api('import', { type: 'drop', paths: demos })
    const athlete =
      Object.values(s.assets[0].players).find((p) => p.name.toLowerCase() === 'niko') ||
      Object.values(s.assets[0].players)[0]
    const input = page.getByLabel('选手 ID', { exact: true })
    await page.locator('.sidebar nav button').filter({ hasText: '选手剪辑' }).click()
    await input.fill('https://steamcommunity.com/profiles/' + athlete.id + '/')
    await input.press('Enter')
    await page.waitForSelector('.cut-map')
    assert.equal(await page.locator('.cut-map input:checked').count(), 0)
    await page.locator('.cut-map input:not(:disabled)').first().check()
    await shot('player-id')
    const launch = page.getByRole('button', { name: '新建项目并编排' })
    await launch.click()
    await page.waitForSelector('.hsrail .current')
    const current = await api('state'),
      p = current.projects.find((x) => x.id === current.active)
    assert.equal(p.players[0], athlete.id)
    assert.ok(p.edit.clips.length > 0)
    assert.ok(
      p.edit.clips.every((c) =>
        current.assets.some((a) => a.highlights.some((h) => h.id === c.ref && h.player === athlete.id)),
      ),
    )
    console.log('verified personal selection', p.assets.length, p.edit.clips.length)
    await shot('editor')
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1080, 720))
    await page.locator('.sidebar nav button').filter({ hasText: '选手剪辑' }).click()
    await input.fill(athlete.id)
    await input.press('Enter')
    await page.waitForSelector('.cut-map')
    await shot('compact')
    if (process.env.HS_TEST_HLTV) {
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 930))
      await input.fill('NiKo')
      await input.press('Enter')
      const pro = page.locator('.pro-strip button').filter({ hasText: '#3741' })
      await pro.waitFor({ timeout: 180000 })
      assert.ok((await page.locator('.pro-strip button').count()) > 1)
      await pro.click()
      await page.locator('.game-row').first().waitFor({ timeout: 180000 })
      console.log('HLTV OK', await page.locator('.game-row').count())
      await shot('online')
    }
    if (fixture) {
      await api('watchMatch', 9000001)
      await page.waitForFunction(
        async () => {
          const s = await window.hub.studio('state')
          return s.assets.some((a) => a.matchId === 9000001 && a.date) && !s.pendingMatches.length
        },
        null,
        { timeout: 60000 },
      )
      console.log('Post-download analysis verified with local task fixture')
    }
    assert.deepEqual(errors, [])
    console.log('PLAYER PASS')
  } finally {
    await app.close()
  }
})().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
