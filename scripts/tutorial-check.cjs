const { _electron: electron } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { version } = require('../package.json')

const root = path.resolve('.test-data')
fs.mkdirSync(root, { recursive: true })
const data = fs.mkdtempSync(path.join(root, 'tutorial-check-'))
const packaged = process.argv.includes('--packaged')

async function launch() {
  return electron.launch({
    ...(packaged ? { executablePath: path.resolve('release/win-unpacked/CS Demo Hub.exe'), args: [] } : { args: ['.'] }),
    env: {
      ...process.env,
      CS_DEMO_TEST_DATA: data,
      CS_DEMO_NO_AUTO_REFRESH: '1',
      CS_DEMO_NO_AUTO_UPDATE: '1',
      CS_DEMO_SHOW_TUTORIAL: '1',
    },
    timeout: 30000,
  })
}

;(async () => {
  let app = await launch()
  try {
    let page = await app.firstWindow()
    await page.waitForSelector('.hero')
    const dialog = page.getByRole('dialog', { name: '使用教程' })
    await dialog.waitFor({ state: 'visible' })
    assert.match(await dialog.innerText(), /内置 HLAE 和 FFmpeg/)
    await page.getByRole('button', { name: '开始使用', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    const state = await page.evaluate(() => window.hub.state())
    assert.equal(state.tutorial, false)
    assert.equal(state.settings.tutorialSeenVersion, version)

    await page.getByRole('button', { name: '使用教程', exact: true }).click()
    await dialog.waitFor({ state: 'visible' })
    await page.getByRole('button', { name: '关闭教程', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
  } finally {
    await app.close()
  }

  app = await launch()
  try {
    const page = await app.firstWindow()
    await page.waitForSelector('.hero')
    await page.waitForTimeout(1200)
    const dialog = page.getByRole('dialog', { name: '使用教程' })
    assert.equal(await dialog.count(), 0)
    await page.getByRole('button', { name: '使用教程', exact: true }).click()
    await dialog.waitFor({ state: 'visible' })
    await page.getByRole('button', { name: '开始使用', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    console.log(`TUTORIAL_PASS${packaged ? ' (packaged)' : ''}: auto-show once, persistence across restart, and manual reopen`)
  } finally {
    await app.close()
  }
})().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
