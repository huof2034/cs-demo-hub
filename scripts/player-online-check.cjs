const { _electron } = require('playwright-core')
const fs = require('node:fs'),
  path = require('node:path')
fs.mkdirSync('.test-data', { recursive: true })
const dir = fs.mkdtempSync(path.resolve('.test-data/pro-online-'))
console.log(dir)
;(async () => {
  const app = await _electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      CS_DEMO_TEST_DATA: dir,
      CS_DEMO_NO_AUTO_REFRESH: '1',
      CS_DEMO_NO_AUTO_UPDATE: '1',
    },
  })
  try {
    const page = await app.firstWindow()
    await page.waitForSelector('.hero')
    const search = await page.evaluate(() => window.hub.studio('pros', 'NiKo'))
    console.log('profiles', search.slice(0, 4))
    const id = search.find((x) => x.id === 3741)?.id
    if (!id) throw Error('No matching profile')
    const matches = await page.evaluate((id) => window.hub.studio('playerHistory', id), id)
    console.log(
      'matches',
      matches.length,
      matches.slice(0, 3).map((m) => [m.id, m.team1.name, m.team2.name, m.event.name]),
    )
    if (!matches.length) throw Error('No results')
    const match = await page.evaluate((id) => window.hub.detail(id), matches[0].id)
    console.log('Demo status', match.demoStatus)
  } finally {
    await app.close()
  }
})().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
