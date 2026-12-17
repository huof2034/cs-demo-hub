const { _electron } = require('playwright-core')
const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js')
const path = require('node:path'),
  assert = require('node:assert/strict'),
  fs = require('node:fs')
fs.mkdirSync('.test-data', { recursive: true })
const data = fs.mkdtempSync(path.resolve('.test-data/hs-check-'))
;(async () => {
  const packaged = process.argv.includes('--packaged')
  const env = {
    ...process.env,
    CS_DEMO_TEST_DATA: data,
    CS_DEMO_NO_AUTO_REFRESH: '1',
    CS_DEMO_NO_AUTO_UPDATE: '1',
  }
  const app = await _electron.launch({
    ...(packaged
      ? { executablePath: path.resolve('release/win-unpacked/CS Demo Hub.exe'), args: [] }
      : { args: ['.'] }),
    env,
    timeout: 30000,
  })
  const client = new Client({ name: 'hs-test', version: '1' })
  try {
    const page = await app.firstWindow()
    const errors = []
    page.on('pageerror', (e) => {
      errors.push(e.message)
      console.error(e.message)
    })
    await page.waitForSelector('.hero')
    const call = (c, v) => page.evaluate(([c, v]) => window.hub.studio(c, v), [c, v])
    await page.locator('.sidebar nav button').filter({ hasText: '高光工坊' }).click()
    await page.waitForSelector('.hsdrop')
    const storage = page.getByRole('button',{name:'存储管理'})
    await storage.click()
    await page.getByText('托管文件合计').waitFor()
    assert.equal((await call('storage',{op:'set',keep:true,limit:16})).limit,16)
    await page.getByRole('button',{name:'收起', exact:true}).click()
    assert.equal((await call('saveStyle',{name:'本地测试',style:'电影回放',prompt:'保留首视角'})).styles[0].style,'电影回放')
    assert.equal((await call('deleteStyle','本地测试')).styles.length,0)
    await client.connect(
      new StdioClientTransport({ env, command: process.execPath, args: [path.resolve('out/main/mcp.js')] }),
    )
    const tools = (await client.listTools()).tools
    console.log(
      'MCP',
      tools.map((x) => x.name),
    )
    const tool = async (name, args = {}) => {
      const r = await client.callTool({ name, arguments: args })
      assert.ok(!r.isError, r.content[0].text)
      return JSON.parse(r.content[0].text)
    }
    assert.deepEqual(await tool('list_demos'), [])
    if (process.env.HS_TEST_DEMO) {
      const state = await call('import', { type: 'drop', paths: [process.env.HS_TEST_DEMO] })
      const list = await tool('list_demos')
      console.log('real', list)
      assert.ok(list[0].highlights > 0)
      assert.equal(state.assets[0].map, list[0].map)
      await page.locator('.flowSteps button').nth(1).click()
      await page.getByText('采用并精剪', { exact: true }).click()
      await page.waitForSelector('.hsrail .current')
      const timeline = await tool('get_highlights')
      assert.ok(timeline.current.length)
      assert.ok((await tool('get_players')).length > 0)
      await page.evaluate(() =>
        new MutationObserver(() => document.querySelector('dialog[open] .accept')?.click()).observe(
          document.body,
          { subtree: true, attributes: true, attributeFilter: ['open'] },
        ),
      )
      assert.equal((await tool('edit_timeline', { cuts: [{ index: 0, speed: 0.5 }] })).clips, 1)
      assert.equal((await call('state')).projects[0].edit.clips[0].speed, 0.5)
      await call('undo')
      assert.ok((await tool('mix_audio', { music: 0.3, game: 1, offset: 0 })).changed)
      assert.equal((await call('state')).projects[0].edit.music, 0.3)
      await call('undo')
      assert.equal((await tool('save_version', { name: '版本对照' })).saved, true)
      assert.equal((await call('state')).projects.length, 2)
      assert.equal((await call('state')).projects[0].images, false)
      await call('switch', state.active)
      const account = process.env.HS_TEST_SUBSCRIPTION ? await call('codex') : null
      if (account) console.log('Codex account models', account.models.length)

      await page.waitForTimeout(300)
      if (process.env.HS_TEST_DIRECT) {
        const model = await call('codex')
        assert.ok(model.models.length)
        const p = (await call('state')).projects.find((x) => x.id === state.active)
        const a = state.assets[0]
        await call('select', {
          assets: p.assets,
          target: 70,
          players: [Object.values(a.players).find((x) => x.slot === 12).id],
        })
        await call('assemble')
        const updated = await call('direct', {
          id: 'codex',
          request: '选择3个最精彩的多杀，按节奏排列。所有速度为1，仅用pov。',
        })
        console.log('DIRECT PASS', updated.projects.find((x) => x.id === state.active).edit.clips.length)
      }
      if (process.env.HS_TEST_RENDER) {
        const p = (await call('state')).projects.find((x) => x.id === state.active)
        const camera = process.env.HS_TEST_RENDER === 'camera'
        const montage = process.env.HS_TEST_RENDER === 'montage'
        const h = state.assets[0].highlights.find((h) => h.round === 4 && h.slot === 12)
        assert.ok(h)
        await call('edit', {
          id: p.id,
          rev: p.revision,
          edit: {
            ...p.edit,
            clips: camera
              ? [
                  {
                    ref: h.id,
                    start: 25532,
                    end: 25697,
                    angle: 'custom',
                    speed: 1,
                    keys: [
                      { tick: 25532, x: -1187, y: -722, z: -76, rX: 12, rY: -96, rZ: 0, fov: 75 },
                      { tick: 25697, x: -1210, y: -1100, z: -102, rX: 7, rY: -91, rZ: 0, fov: 68 },
                    ],
                  },
                ]
              : [{ ref: h.id, start: h.first - 128, end: h.first + 96, speed: 1, angle: 'pov', keys: [] }],
          },
        })
        await app.evaluate(({ dialog }, dir) => {
          dialog.showOpenDialog = async () => ({ filePaths: [dir] })
        }, data)
        await call('output')
        if (montage) {
          await call('select', { assets: p.assets, players: [h.player], target: 75 })
          const { clips } = await tool('assemble')
          console.log('Local assembly', clips)
          assert.ok(clips >= 5)
        }
        await call(
          'render',
          montage
            ? { kind: 'film', preset: '1440p60' }
            : camera
              ? { kind: 'angles', preset: '1440p120', wav: true }
              : { kind: 'preview', preset: '720p30' },
        )
        for (let i = 0; i < 520; i++) {
          let j = (await call('state')).jobs[0]
          if (j.status === '完成') {
            console.log('RENDER OK', j.message)
            break
          }
          if (i % 30 === 0) console.log(j.message)
          if (j.status === '失败' || i === 519) throw Error(j.message)
          await page.waitForTimeout(1000)
        }
        await page.waitForFunction(() => document.querySelector('.hs video')?.readyState >= 1)
      }
    }
    await page.locator('.flowSteps button').nth(3).click()
    await page.getByLabel('剪辑软件').waitFor()
    assert.equal(await page.getByLabel('剪辑软件').locator('option').count(), 2)
    assert.equal(await page.getByLabel('剪辑软件').inputValue(), 'jianying')
    assert.equal(await page.getByLabel('剪辑来源').locator('option').last().getAttribute('value'), 'local')
    assert.equal(await page.getByLabel('剪辑方案').inputValue(), 'codex')
    await page.getByLabel('剪辑方案').selectOption('preserve')
    await page.getByLabel('剪辑软件').selectOption('resolve')
    assert.equal(await page.getByRole('button', { name: '写入可编辑工程', exact: true }).isEnabled(), true)
    await page.getByLabel('剪辑软件').selectOption('jianying')
    for (const [w, h] of [
      [1440, 930],
      [1080, 720],
    ]) {
      await app.evaluate(
        ({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(...size),
        [w, h],
      )
      await page.waitForTimeout(350)
      await page.screenshot({ path: path.join(data, 'ui-' + w + '.png') })
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    }
    await page.locator('.sidebar nav button').filter({ hasText: 'AI 服务' }).click()
    await page.waitForSelector('.service-grid')
    assert.deepEqual(errors, [])
    console.log('STUDIO PASS', data)
  } finally {
    await client.close()
    await app.close()
  }
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
