// Interactive acceptance harness for the specific local Mirage fixture.
// Only HS_TEST_RECORD_NIKO=yes authorizes this test to start the offline game.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { _electron } = require('playwright-core')
const demo = process.env.HS_TEST_DEMO
if (!demo || !fs.existsSync(demo)) throw Error('Set HS_TEST_DEMO to the Mirage fixture')
fs.mkdirSync('.test-data', { recursive: true })
const data = fs.mkdtempSync(path.resolve('.test-data/hud-'))
console.log(data)
;(async () => {
  const packaged = process.argv.includes('--packaged')
  const app = await _electron.launch({
    ...(packaged
      ? { executablePath: path.resolve('release/win-unpacked/CS Demo Hub.exe'), args: [] }
      : { args: ['.'] }),
    env: {
      ...process.env,
      CS_DEMO_TEST_DATA: data,
      CS_DEMO_NO_AUTO_REFRESH: '1',
      CS_DEMO_NO_AUTO_UPDATE: '1',
    },
  })
  try {
    const page = await app.firstWindow()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.waitForSelector('.hero')
    const api = (name, v) => page.evaluate(([name, v]) => window.hub.studio(name, v), [name, v])
    const initial = await api('import', { type: 'drop', paths: [demo] })
    const asset = initial.assets[0]
    assert.equal(asset.map, 'de_mirage')
    const actor = Object.values(asset.players).find((x) => x.name.toLowerCase() === 'niko')
    assert.ok(actor?.hasCrosshair)
    await page.locator('.sidebar nav button').filter({ hasText: '选手剪辑' }).click()
    const input = page.getByLabel('选手 ID', { exact: true })
    await input.fill(actor.id)
    await input.press('Enter')
    await page.locator('.cut-map input').first().check()
    await page.getByRole('button', { name: '新建项目并编排' }).click()
    await page.waitForSelector('.hsrail .current')
    const project = async () => {
      const s = await api('state')
      return s.projects.find((p) => p.id === s.active)
    }
    const p = await project()
    assert.deepEqual(p.players, [actor.id])
    const h = asset.highlights.find((h) => h.player === actor.id && h.round === 13)
    assert.ok(h.hits.includes(104511) && h.hits.includes(104557))
    console.log('NiKo', h.round, h.label, h.weapon, h.hits)
    const c = p.edit.clips.find((x) => x.ref === h.id && x.angle === 'pov')
    assert.ok(c)
    await api('edit', {
      id: p.id,
      rev: p.revision,
      edit: { ...p.edit, clips: [{ ...c, start: h.first - 192, end: h.last + 176, angle: 'pov', keys: [] }] },
    })
    await page.waitForFunction(() => document.querySelectorAll('.hsrail button').length === 1)
    const mode = page.getByLabel('项目 HUD', { exact: true }),
      sight = page.getByLabel('准星', { exact: true })
    assert.equal(await mode.inputValue(), 'auto')
    assert.equal(await sight.inputValue(), 'player')
    await mode.selectOption('hide')
    await page.waitForFunction(async () => {
      const s = await window.hub.studio('state')
      return s.projects.find((p) => p.id === s.active).edit.hud === 'hide'
    })
    await mode.selectOption('auto')
    await page.waitForFunction(async () => {
      const s = await window.hub.studio('state')
      return s.projects.find((p) => p.id === s.active).edit.hud === 'auto'
    })
    await page.waitForTimeout(550)
    await page.screenshot({ path: path.join(data, 'editor.png') })
    if (process.env.HS_TEST_RECORD_NIKO === 'yes') {
      await app.evaluate(({ dialog }, folder) => {
        dialog.showOpenDialog = async () => ({ filePaths: [folder] })
      }, data)
      await api('output')
      await page.locator('.flowSteps button').last().click()
      await page.getByRole('button', { name: '导出集锦', exact: true }).click()
      const prompt = page.locator('dialog[open]')
      await prompt.waitFor()
      assert.match(await prompt.innerText(), /1440p60/)
      assert.match(await prompt.innerText(), /仅第一视角/)
      await prompt.locator('.accept').click()
      let last = '',
        ok = false
      for (let i = 0; i < 200; i++) {
        const j = (await api('state')).jobs[0]
        if (j && last !== j.message) {
          console.log(j.status, j.message)
          last = j.message
        }
        if (j?.status === '完成') {
          console.log('Video', j.files[0])
          ok = true
          break
        }
        if (j?.status === '失败' || (!j && i > 8)) throw Error(j?.message || 'did not schedule')
        await page.waitForTimeout(1000)
      }
      assert.ok(ok)
    }
    assert.deepEqual(errors, [])
    console.log('HUD PASS')
  } finally {
    await app.close()
  }
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
