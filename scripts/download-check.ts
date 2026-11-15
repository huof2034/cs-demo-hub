import { app } from 'electron'
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import assert from 'node:assert/strict'
import { Downloads } from '../src/main/downloads'
import { Store } from '../src/main/db'
import { sevenZipPath } from '../src/main/archive'
import type { BrowserSource } from '../src/main/browser'
import type { Match } from '../src/shared/types'

const delay = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms))
app.setPath('userData', resolve('.test-data/download-runtime-profile'))
async function until(fn: () => boolean, timeout = 30000): Promise<void> { const until = Date.now() + timeout; while (!fn()) { if (Date.now() > until) throw Error('Test condition timed out'); await delay(50) } }
const sha = (buffer: Buffer): string => createHash('sha256').update(buffer).digest('hex')
app.whenReady().then(async () => {
  const root = resolve('.test-data/download-check'); await mkdir(root, { recursive: true })
  const db = new Store(join(root, 'hub.sqlite')); db.settings = { ...db.settings, libraryDir: root }
  // 8 MiB 夹具，超过分段阈值（4 MiB），同时保持测试时长可控。
  const fixtureBuffer = Buffer.concat([Buffer.from('PBDEMS2\0'), randomBytes(8 * 1024 ** 2 - 8)])
  const fixture = join(root, 'fixture-nuke.dem'); writeFileSync(fixture, fixtureBuffer)
  const fixtureSha = sha(fixtureBuffer)
  const zip = join(root, 'fixture.zip'); execFileSync(sevenZipPath(), ['a', '-tzip', '-mx=0', zip, fixture], { windowsHide: true, stdio: 'ignore' }); const data = readFileSync(zip)
  const ranges: { path: string; header: string }[] = []
  let active = 0; let maxActive = 0
  const serve = (req: IncomingMessage, res: ServerResponse): void => {
    const path = (req.url || '/').split('?')[0]
    const rangeHeader = req.headers.range
    if (rangeHeader) ranges.push({ path, header: rangeHeader })
    const supportsRange = path !== '/plain.zip'
    const match = supportsRange ? /^bytes=(\d+)-(\d*)$/.exec(rangeHeader || '') : null
    const start = match ? Number(match[1]) : 0
    const end = match && match[2] ? Math.min(Number(match[2]), data.length - 1) : data.length - 1
    if (start > end || start >= data.length) { res.writeHead(416, { 'Content-Range': `bytes */${data.length}` }); res.end(); return }
    active++; maxActive = Math.max(maxActive, active)
    res.writeHead(match ? 206 : 200, {
      'Content-Type': 'application/zip',
      'Content-Length': String(end - start + 1),
      ETag: '"fixture-v1"',
      'Accept-Ranges': 'bytes',
      ...(match ? { 'Content-Range': `bytes ${start}-${end}/${data.length}` } : {})
    })
    let offset = start
    const timer = setInterval(() => {
      if (offset > end) { clearInterval(timer); res.end(); return }
      const next = Math.min(end + 1, offset + 65536)
      res.write(data.subarray(offset, next)); offset = next
    }, 45)
    res.on('close', () => { clearInterval(timer); active-- })
  }
  const server = createServer((req, res) => {
    if (req.url === '/html.zip') { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<title>Just a moment</title>'); return }
    serve(req, res)
  })
  await new Promise<void>(res => server.listen(0, '127.0.0.1', res)); const port = (server.address() as { port: number }).port
  const browser = { resolveDownload: async (url: string) => ({ url, headers: {} }) } as unknown as BrowserSource
  const queue = new Downloads(db, browser, () => {})
  let resumed = queue
  const match: Match = { id: 123, url: 'https://www.hltv.org/matches/123/fixture', date: Date.now(), team1: { id: 1, name: 'Fixture A' }, team2: { id: 2, name: 'Fixture B' }, score1: 2, score2: 0, stars: 0, format: 'bo3', event: { name: 'Test fixture' }, followedTeamIds: [], demoStatus: 'available', detailAt: Date.now(), demos: [{ name: 'Fixture', url: `http://127.0.0.1:${port}/fixture.zip` }] }
  try {
    db.saveMatch(match); queue.add(match, 0); assert.throws(() => queue.add(match, 0))
    await until(() => db.tasks[0].bytes > 400_000); const id = db.tasks[0].id
    await queue.action(id, 'pause'); await until(() => !queue.working)
    const paused = db.tasks[0]; assert.equal(paused.state, 'paused')
    const pausedBytes = paused.bytes; const pausedSegments = paused.segments ?? []
    assert.ok(pausedSegments.length >= 2, 'expected segmented download to record multiple segments')
    assert.equal(pausedSegments.reduce((sum, segment) => sum + segment.done, 0), pausedBytes, 'segment progress must match reported bytes')
    const requestsAtPause = ranges.length
    // 模拟软件重启：分段进度落在 SQLite 里，新实例应能接着下载而不是从头开始。
    await queue.close()
    resumed = new Downloads(db, browser, () => {})
    await resumed.action(id, 'resume'); await until(() => db.tasks[0].state === 'completed' || db.tasks[0].state === 'failed')
    assert.equal(db.tasks[0].state, 'completed', db.tasks[0].error)
    assert.equal(db.tasks[0].files.length, 1)
    assert.equal(db.tasks[0].files[0].map, 'nuke')
    assert.equal(sha(readFileSync(db.tasks[0].files[0].path)), fixtureSha, 'segmented bytes must be stitched in the right order')
    assert.ok(ranges.length > requestsAtPause, 'resume must issue new range requests instead of restarting from zero')
    assert.ok(maxActive >= 2, `expected concurrent range requests, saw ${maxActive}`)
    const demoPath = db.tasks[0].files[0].path; await resumed.action(id, 'delete'); assert.equal(existsSync(demoPath), false); assert.equal(existsSync(fixture), true)

    // 不支持 Range 的服务器必须回退单连接并完整下载。
    const plain: Match = { ...match, id: 124, demos: [{ name: 'Plain', url: `http://127.0.0.1:${port}/plain.zip` }] }; db.saveMatch(plain); resumed.add(plain, 0)
    await until(() => db.tasks[0].state === 'completed' || db.tasks[0].state === 'failed')
    assert.equal(db.tasks[0].state, 'completed', db.tasks[0].error)
    assert.equal(db.tasks[0].segments, undefined)
    assert.equal(sha(readFileSync(db.tasks[0].files[0].path)), fixtureSha)

    const bad: Match = { ...match, id: 125, demos: [{ name: 'HTML', url: `http://127.0.0.1:${port}/html.zip` }] }; db.saveMatch(bad); resumed.add(bad, 0)
    await until(() => db.tasks[0].state === 'failed'); assert.match(db.tasks[0].error!, /网页而不是 Demo/)
    console.log(`DOWNLOAD_CHECK_PASS: segmented (max ${maxActive} connections), pause + restart resume, byte-exact merge, no-range fallback, extraction, duplicate prevention, safe deletion, HTML rejection`)
  } finally { await queue.close(); await resumed.close(); await new Promise<void>(res => server.close(() => res())); db.close(); await rm(root, { recursive: true, force: true }) }
}).then(() => app.exit(0)).catch(e => { console.error(e); app.exit(1) })
