const { _electron: electron } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve('.test-data')
fs.mkdirSync(root, { recursive: true })
const data = fs.mkdtempSync(path.join(root, 'components-check-'))
const tools = path.join(data, 'CSDH-Studio', 'HLAE-2.193.2-FFmpeg-9.1')
const packaged = process.argv.includes('--packaged')

;(async () => {
  assert.ok(
    fs.existsSync(path.resolve('resources/studio/components/hlae_2_193_2.zip')) &&
      fs.existsSync(path.resolve('resources/studio/components/ffmpeg-9.1-essentials_build.zip')),
    'Run npm run prepare:components before test:components',
  )
  const app = await electron.launch({
    ...(packaged ? { executablePath: path.resolve('release/win-unpacked/CS Demo Hub.exe'), args: [] } : { args: ['.'] }),
    env: {
      ...process.env,
      CS_DEMO_TEST_DATA: data,
      CS_DEMO_NO_AUTO_REFRESH: '1',
      CS_DEMO_NO_AUTO_UPDATE: '1',
      CS_DEMO_COMPONENTS: '1',
      CS_DEMO_STUDIO_TOOLS: tools,
    },
    timeout: 30000,
  })
  try {
    const page = await app.firstWindow()
    await page.waitForSelector('.hero')
    let state
    for (let attempt = 0; attempt < 120; attempt++) {
      state = await page.evaluate(() => window.hub.studio('state'))
      if (state.components?.length) break
      if (state.componentsError) throw Error(state.componentsError)
      if (!state.componentsPreparing && attempt > 5) {
        throw Error('内置录制组件未开始准备')
      }
      await page.waitForTimeout(1000)
    }
    assert.deepEqual(state.components, ['HLAE-2.193.2-FFmpeg-9.1'])
    assert.equal(state.componentsError ?? '', '')
    for (const file of [
      'hlae/HLAE.exe',
      'hlae/x64/AfxHookSource2.dll',
      'hlae/ffmpeg/bin/ffmpeg.exe',
      'ff/ffmpeg.exe',
      'ff/ffprobe.exe',
    ]) {
      assert.ok(fs.existsSync(path.join(tools, file)), `missing ${file}`)
    }
    assert.ok(fs.existsSync(path.join(tools, 'hlae', 'LICENSES', 'advancedfx', 'THIRDPARTY.yml')))
    console.log(`COMPONENTS_PASS${packaged ? ' (packaged)' : ''}: bundled zips extracted and verified without network`)
  } finally {
    await app.close()
  }
})().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
