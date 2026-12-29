const { _electron: electron } = require('playwright-core')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const manifest = require('../src/shared/component-manifest.json')

const remoteVersion = 'HLAE-2.195.0-FFmpeg-9.1'
const testRoot = path.resolve('.test-data')
fs.mkdirSync(testRoot, { recursive: true })
const data = fs.mkdtempSync(path.join(testRoot, 'component-update-check-'))
const base = path.join(data, 'CSDH-Studio')
const baselineTools = path.join(base, manifest.version)
const packaged = process.argv.includes('--packaged')
const sevenZip = path.resolve('resources/7zip/7z.exe')

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

function makeZip(dir, target) {
  execFileSync(sevenZip, ['a', '-tzip', '-mx=0', target, '.'], {
    cwd: dir,
    stdio: 'ignore',
  })
  return fs.readFileSync(target)
}

;(async () => {
  const fixture = fs.mkdtempSync(path.join(data, 'fixture-'))
  const hlaeDir = path.join(fixture, 'hlae')
  const ffDir = path.join(fixture, 'ff')
  fs.mkdirSync(path.join(hlaeDir, 'x64'), { recursive: true })
  fs.mkdirSync(ffDir, { recursive: true })
  fs.writeFileSync(path.join(hlaeDir, 'HLAE.exe'), 'component-update-test-hlae')
  fs.writeFileSync(path.join(hlaeDir, 'x64', 'AfxHookSource2.dll'), 'component-update-test-hook')
  fs.writeFileSync(path.join(ffDir, 'ffmpeg.exe'), 'component-update-test-ffmpeg')
  fs.writeFileSync(path.join(ffDir, 'ffprobe.exe'), 'component-update-test-ffprobe')
  const hlaeZip = path.join(fixture, 'hlae_2_195_0.zip')
  const ffZip = path.join(fixture, 'ffmpeg-9.1-test.zip')
  makeZip(hlaeDir, hlaeZip)
  makeZip(ffDir, ffZip)

  const files = new Map([
    ['hlae_2_195_0.zip', fs.readFileSync(hlaeZip)],
    ['ffmpeg-9.1-test.zip', fs.readFileSync(ffZip)],
  ])
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname.slice(1))
    if (name === 'manifest.json') {
      const body = Buffer.from(
        JSON.stringify({
          version: remoteVersion,
          bundles: [
            {
              name: 'hlae',
              file: 'hlae_2_195_0.zip',
              url: `http://127.0.0.1:${server.address().port}/hlae_2_195_0.zip`,
              sha256: sha256(hlaeZip),
            },
            {
              name: 'ff',
              file: 'ffmpeg-9.1-test.zip',
              url: `http://127.0.0.1:${server.address().port}/ffmpeg-9.1-test.zip`,
              sha256: sha256(ffZip),
            },
          ],
        }),
      )
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(body)
      return
    }
    const body = files.get(name)
    if (!body) {
      res.writeHead(404)
      res.end()
      return
    }
    res.writeHead(200, {
      'Content-Type': 'application/zip',
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
    })
    res.end(body)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const channel = `http://127.0.0.1:${server.address().port}/manifest.json`

  const app = await electron.launch({
    ...(packaged ? { executablePath: path.resolve('release/win-unpacked/CS Demo Hub.exe'), args: [] } : { args: ['.'] }),
    env: {
      ...process.env,
      CS_DEMO_TEST_DATA: data,
      CS_DEMO_NO_AUTO_REFRESH: '1',
      CS_DEMO_NO_AUTO_UPDATE: '1',
      CS_DEMO_COMPONENTS: '1',
      CS_DEMO_STUDIO_TOOLS: baselineTools,
      CS_DEMO_COMPONENT_CHANNEL_URL: channel,
    },
    timeout: 30000,
  })
  try {
    const page = await app.firstWindow()
    await page.waitForSelector('.hero')
    let state
    for (let attempt = 0; attempt < 150; attempt++) {
      state = await page.evaluate(() => window.hub.studio('state'))
      if (state.components?.length) break
      if (state.componentsError) throw Error(state.componentsError)
      await page.waitForTimeout(1000)
    }
    assert.deepEqual(state.components, [manifest.version])

    await page.locator('.sidebar nav button').filter({ hasText: '高光工坊' }).click()
    await page.waitForSelector('.hsdrop')
    await page.locator('.flowSteps button').nth(3).click()
    const updateButton = page.getByRole('button', { name: '更新录制组件', exact: true })
    await updateButton.waitFor()
    await updateButton.click()

    for (let attempt = 0; attempt < 60; attempt++) {
      state = await page.evaluate(() => window.hub.studio('state'))
      if (state.components?.includes(remoteVersion)) break
      await page.waitForTimeout(500)
    }
    assert.deepEqual(state.components, [remoteVersion])
    assert.equal(state.componentsUpdating, false)
    for (const file of [
      'hlae/HLAE.exe',
      'hlae/x64/AfxHookSource2.dll',
      'hlae/ffmpeg/bin/ffmpeg.exe',
      'ff/ffmpeg.exe',
      'ff/ffprobe.exe',
    ]) {
      assert.ok(fs.existsSync(path.join(base, remoteVersion, file)), `missing ${file}`)
    }
    assert.equal(
      fs.readFileSync(path.join(base, remoteVersion, 'hlae/HLAE.exe'), 'utf8'),
      'component-update-test-hlae',
    )
    assert.ok(fs.existsSync(path.join(baselineTools, 'hlae/HLAE.exe')))
    assert.deepEqual(
      fs.readdirSync(path.join(base, remoteVersion)).filter((name) => name.endsWith('.zip')),
      [],
    )
    await page.evaluate(() => window.hub.studio('updateComponents'))
    let noop
    for (let attempt = 0; attempt < 30; attempt++) {
      noop = await page.evaluate(() => window.hub.studio('state'))
      if ((noop.status ?? '').includes('已是最新版本')) break
      await page.waitForTimeout(200)
    }
    assert.deepEqual(noop.components, [remoteVersion])
    assert.match(noop.status ?? '', /已是最新版本/)
    console.log(
      'COMPONENT_UPDATE_PASS: checked online manifest, verified and activated HLAE-2.195.0-FFmpeg-9.1, then reported it up to date',
    )
  } finally {
    await app.close()
    await new Promise((resolve) => server.close(resolve))
  }
})().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
