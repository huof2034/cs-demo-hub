// Offline fixture. Invalid Demo path ensures no game can launch on a cache miss.
const { _electron } = require('playwright-core')
const { DatabaseSync } = require('node:sqlite')
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const crypto = require('node:crypto')
const http = require('node:http')
const dir = fs.mkdtempSync(path.resolve('.test-data/review-check-'))
console.log(dir)
let count = 0
const server = http.createServer((req, res) => {
  let body = ''
  req.on('data', (data) => (body += data))
  req.on('end', () => {
    assert.equal(req.url, '/v1/chat/completions')
    assert(body.includes('data:image/jpeg;base64,'))
    assert(!body.includes('PRIVATE_PLAYER'))
    count++
    res.setHeader('Content-Type', 'application/json')
    res.end(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                cuts: [{ i: 0, start: 0, end: 2, angle: 'pov', speed: 1 }],
                reason: 'local test',
                grade: count === 1,
                game: 1,
                music: 0.25,
              }),
            },
          },
        ],
      }),
    )
  })
})
async function run() {
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const componentManifest = require('../src/shared/component-manifest.json')
  const cli = path.join(
    process.env.LOCALAPPDATA,
    'CSDH-Studio',
    componentManifest.version,
    'ff',
    'ffmpeg.exe',
  )
  const clip = { ref: 'clip', start: 0, end: 128, speed: 1, angle: 'pov', keys: [] }
  const id = crypto
    .createHash('sha256')
    .update(JSON.stringify(['hud-v3', clip, false, 1280, 720, 30, 'auto', 'player', false]))
    .digest('hex')
  const cache = path.join(dir, 'CSDH-Studio', 'takes', id)
  fs.mkdirSync(cache, { recursive: true })
  execFileSync(
    cli,
    [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=1280x720:r=30:d=2',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=420:duration=2',
      '-map',
      '0:v',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      path.join(cache, 'clip.mp4'),
      '-map',
      '1:a',
      path.join(cache, 'audio.wav'),
    ],
    { windowsHide: true },
  )
  fs.writeFileSync(path.join(cache, 'done'), 'false')
  const db = new DatabaseSync(path.join(dir, 'hub.sqlite'))
  db.exec('create table documents(kind text,id text,value text,primary key(kind,id))')
  const put = (k, id, data) =>
    db.prepare('insert into documents values (?,?,?)').run(k, id, JSON.stringify(data))
  put('studioAsset', 'demo', {
    source: path.join(dir, 'missing.dem'),
    id: 'demo',
    map: 'de_test',
    rounds: [],
    rate: 64,
    players: { test: { name: 'PRIVATE_PLAYER', hasCrosshair: false } },
    highlights: [
      {
        id: 'clip',
        player: 'test',
        asset: 'demo',
        hits: [64],
        first: 64,
        last: 64,
        round: 1,
        min: 0,
        max: 128,
        start: 0,
        end: 128,
        score: 98,
        label: 'ACE',
        weapon: 'AK',
      },
    ],
  })
  const project = {
    name: 'Test',
    id: 'project',
    players: [],
    assets: ['demo'],
    images: true,
    notes: [],
    past: [],
    future: [],
    target: 5,
    revision: 1,
    edit: { game: 1, music: 0.25, offset: 0, grade: false, clips: [clip] },
  }
  put('studio', 'state', {
    projects: [project],
    assets: [],
    active: 'project',
    output: dir,
    watch: [],
    accounts: [],
    jobs: [],
    profiles: [
      {
        id: 'mock',
        name: 'LOCAL FIXTURE',
        model: 'test',
        protocol: 'chat',
        url: 'http://127.0.0.1:' + server.address().port + '/v1',
        vision: true,
        timeout: 20,
        max: 1000,
      },
    ],
    revision: 0,
  })
  db.close()
  const app = await _electron.launch({
    args: ['.'],
    env: { ...process.env, CS_DEMO_TEST_DATA: dir, CS_DEMO_NO_AUTO_REFRESH: '1' },
  })
  try {
    const page = await app.firstWindow()
    await page.waitForSelector('.hero')
    await page.evaluate(() =>
      new MutationObserver(() => document.querySelector('dialog[open] .accept')?.click()).observe(
        document.body,
        { subtree: true, attributes: true, attributeFilter: ['open'] },
      ),
    )
    const st = await page.evaluate(() => window.hub.studio('reviewLoop', { id: 'mock', request: 'test' }))
    console.log(st.jobs.map((j) => [j.status, j.message, j.revision]))
    assert.equal(count, 2)
    assert.equal(st.jobs.length, 3)
    assert.equal(st.jobs[0].revision, st.projects[0].revision)
    assert(st.jobs.every((j) => j.status === '完成' && fs.existsSync(j.files[0])))
    console.log('PASS: two reviews, 3 previews, current cut rendered')
  } finally {
    await app.close()
  }
}
run()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => server.close())
