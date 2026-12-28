import { net } from 'electron'
import { createWriteStream, existsSync } from 'node:fs'
import { mkdir, open, rm, stat } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import { join, extname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { Store } from './db'
import type { HLTVBrowser } from './browser'
import { extractDemos, freeBytes, isWithin } from './archive'
import { safeName } from './parsers'
import { MIN_SEGMENTED_BYTES, downloadConnections, splitSegments, validSegments } from './segments'
import type { DownloadSegment, DownloadTask, Match } from '../shared/types'

const SAVE_INTERVAL_MS = 400
const SPARE_BYTES = 512 * 1024 ** 2

/** 多连接分段的并发数、切分与续传校验在 segments.ts 中实现并单独测试。 */
export { downloadConnections, splitSegments, validSegments } from './segments'

class RangeUnsupported extends Error {}
interface Probe { ranged: boolean; total: number; etag?: string; modified?: string; contentType: string }

export class Downloads {
  private active?: string; private controller?: AbortController; private closing = false
  constructor(private db: Store, private browser: HLTVBrowser, private changed: () => void) {
    for (const task of db.tasks) if (['downloading', 'extracting', 'queued'].includes(task.state)) { task.state = 'paused'; task.speed = 0; task.error = '上次退出时任务已暂停，点击继续恢复'; this.save(task) }
  }
  private save(t: DownloadTask): void { this.db.put('task', t.id, t); this.changed() }
  /**
   * 进度保存不能覆盖用户刚设置的暂停/取消状态：以数据库中的最新状态为准，
   * 只合并进度字段。否则慢速网络下的下一次进度回调会把"暂停"改回"下载中"。
   */
  private saveProgress(t: DownloadTask): void {
    const latest = this.db.get<DownloadTask>('task', t.id)
    if (!latest || latest.state !== 'downloading') return
    this.save({ ...latest, bytes: t.bytes, total: t.total, speed: t.speed, segments: t.segments, etag: t.etag, modified: t.modified, filename: t.filename })
  }
  add(match: Match, sourceIndex: number): void {
    const source = match.demos?.[sourceIndex]; if (!source) throw new Error('没有找到可下载的 Demo')
    if (this.db.tasks.some(t => t.matchId === match.id && t.source.url === source.url && t.state !== 'cancelled')) throw new Error('这场比赛已有下载记录，请在下载管理中继续、重试或查看')
    const library = this.db.settings.libraryDir; if (!library) throw new Error('请先选择 Demo 保存目录')
    const id = randomUUID()
    this.save({ id, matchId: match.id, matchLabel: `${match.team1.name} vs ${match.team2.name}`, source, directory: join(library, 'matches', `${match.id}-${id.slice(0, 8)}`), state: 'queued', bytes: 0, total: 0, speed: 0, createdAt: Date.now(), files: [] })
    void this.pump()
  }
  async action(id: string, action: string): Promise<void> {
    const task = this.db.get<DownloadTask>('task', id); if (!task) throw new Error('下载任务不存在')
    if (task.state === 'extracting') throw new Error('正在完成解压，请等待后再操作')
    if (action === 'pause' || action === 'cancel') {
      if (task.state === 'completed') throw new Error('已完成的任务无法暂停或取消')
      task.state = action === 'pause' ? 'paused' : 'cancelled'; task.speed = 0; task.error = undefined; this.save(task)
      if (this.active === id) this.controller?.abort()
      else if (action === 'cancel') await this.removeOwned(task)
    } else if (action === 'resume' || action === 'retry') {
      if (!['paused', 'failed', 'cancelled'].includes(task.state)) return
      task.state = 'queued'; task.error = undefined; this.save(task); void this.pump()
    } else if (action === 'delete') {
      if (this.active === id) throw new Error('请先暂停下载，等待停止后再删除')
      await this.removeOwned(task); this.db.remove('task', id); this.changed()
    } else throw new Error('不支持的下载操作')
  }
  private async removeOwned(task: DownloadTask): Promise<void> {
    const expected = `${task.matchId}-${task.id.slice(0, 8)}`
    if (!task.directory.endsWith(`\\matches\\${expected}`) && !task.directory.endsWith(`/matches/${expected}`)) throw new Error('无法确认目录归属，未删除文件')
    if (isWithin(task.directory, join(task.directory, 'demos'))) await rm(task.directory, { recursive: true, force: true })
  }
  private async pump(): Promise<void> {
    if (this.active || this.closing) return
    const task = this.db.tasks.slice().reverse().find(t => t.state === 'queued'); if (!task) return
    this.active = task.id; this.controller = new AbortController()
    try { await this.perform(task, this.controller.signal) }
    catch (e) {
      const latest = this.db.get<DownloadTask>('task', task.id)!
      if (['paused', 'cancelled'].includes(latest.state)) { if (latest.state === 'cancelled') await this.removeOwned(latest).catch(() => {}) }
      else { latest.state = this.closing ? 'paused' : 'failed'; latest.speed = 0; latest.error = (e as Error).message; this.save(latest) }
    } finally { this.active = undefined; this.controller = undefined; void this.pump() }
  }
  private async perform(t: DownloadTask, signal: AbortSignal): Promise<void> {
    await mkdir(t.directory, { recursive: true })
    t.state = 'downloading'; t.speed = 0; this.save(t)
    const match = this.db.match(t.matchId); if (!match) throw new Error('比赛记录不存在')
    const { url, headers } = await this.browser.resolveDownload(t.source.url, match.url)
    signal.throwIfAborted()
    let filename = t.filename
    const guessed = decodeURIComponent(new URL(url).pathname.split('/').pop() || 'demo.rar')
    if (!filename) { filename = safeName(guessed); if (!/\.(rar|zip|7z|dem)$/i.test(filename)) filename = 'demo.rar'; t.filename = filename }
    const part = join(t.directory, `${filename}.part`); const archive = join(t.directory, filename)
    // Completed archives survive an extraction failure so retry can avoid another large transfer.
    if (!existsSync(archive)) {
      await this.transfer(t, url, headers, match.url, part, signal)
      signal.throwIfAborted()
      if (t.total && t.bytes !== t.total) throw new Error('下载文件长度与服务器声明不符，请重试')
      const header = await readPrefix(part)
      if (!isArchiveHeader(header, extname(filename))) { await rm(part, { force: true }); t.bytes = 0; t.segments = undefined; throw new Error('下载内容不是有效压缩包或 Demo，未保存为可播放文件') }
      const { rename } = await import('node:fs/promises'); await rename(part, archive)
    }
    signal.throwIfAborted(); t.state = 'extracting'; t.speed = 0; this.save(t)
    t.files = (await extractDemos(archive, t.directory, t.id, t.matchId)).map(file => ({ ...file, createdAt: Date.now() }))
    if (!filename.toLowerCase().endsWith('.dem')) await rm(archive, { force: true })
    t.state = 'completed'; t.error = undefined; t.speed = 0; this.save(t)
  }
  /** 先探测服务器是否支持 Range，再决定多连接分段还是单连接；失败时回退单连接。 */
  private async transfer(t: DownloadTask, url: string, baseHeaders: Record<string, string>, referrer: string, part: string, signal: AbortSignal): Promise<void> {
    const probe = await this.probe(url, baseHeaders, referrer, signal)
    if (/text\/html|application\/json/i.test(probe.contentType)) throw new Error('下载地址返回网页而不是 Demo，可能需要重新验证')
    const connections = downloadConnections()
    const resumable = validSegments(t.segments, probe.total) && t.total === probe.total && (!t.etag || !probe.etag || t.etag === probe.etag) && existsSync(part)
    if (probe.ranged && probe.total >= MIN_SEGMENTED_BYTES && connections > 1) {
      if (!resumable) {
        await rm(part, { force: true })
        t.segments = splitSegments(probe.total, connections)
        t.bytes = 0
      }
      t.total = probe.total; t.etag = probe.etag ?? t.etag; t.modified = probe.modified ?? t.modified
      if (t.total - t.bytes + SPARE_BYTES > await freeBytes(t.directory)) throw new Error('磁盘空间不足，无法下载 Demo')
      try { await this.segmented(t, url, baseHeaders, referrer, part, signal); return }
      catch (error) {
        // 服务器拒绝 Range（返回 200）或立即限流时回退单连接；已有进度则保留，等用户重试续传。
        if (!(error instanceof RangeUnsupported) || t.bytes > 0) throw error
        t.segments = undefined; t.total = 0; t.bytes = 0; t.etag = undefined; t.modified = undefined
        await rm(part, { force: true })
      }
    }
    if (t.segments) { t.segments = undefined; t.bytes = 0; t.total = 0; await rm(part, { force: true }) }
    await this.single(t, url, baseHeaders, referrer, part, signal)
  }
  private async probe(url: string, baseHeaders: Record<string, string>, referrer: string, signal: AbortSignal): Promise<Probe> {
    const response = await net.fetch(url, { headers: { ...baseHeaders, Range: 'bytes=0-0' }, referrer, signal, redirect: 'error' })
    const contentType = response.headers.get('content-type') || ''
    const range = /^bytes 0-0\/(\d+)$/.exec(response.headers.get('content-range') || '')
    const etag = response.headers.get('etag') ?? undefined
    const modified = response.headers.get('last-modified') ?? undefined
    await response.body?.cancel().catch(() => {})
    if (response.ok && range) return { ranged: true, total: Number(range[1]), etag, modified, contentType }
    const length = Number(response.headers.get('content-length') || 0)
    return { ranged: false, total: response.status === 200 ? length : 0, etag, modified, contentType }
  }
  private async single(t: DownloadTask, url: string, baseHeaders: Record<string, string>, referrer: string, part: string, signal: AbortSignal): Promise<void> {
    let offset = existsSync(part) ? (await stat(part)).size : 0
    if (offset && !t.etag && !t.modified) { offset = 0; await rm(part, { force: true }) }
    let reqHeaders = { ...baseHeaders, ...(offset ? { Range: `bytes=${offset}-`, 'If-Range': t.etag || t.modified! } : {}) }
    let response = await net.fetch(url, { headers: reqHeaders, referrer, signal, redirect: 'error' })
    if (response.status === 416 || (offset && response.status === 206 && (!response.headers.get('content-range')?.startsWith(`bytes ${offset}-`) || (t.etag && response.headers.get('etag') !== t.etag)))) {
      await response.body?.cancel(); offset = 0; await rm(part, { force: true }); reqHeaders = baseHeaders; response = await net.fetch(url, { headers: baseHeaders, referrer, signal, redirect: 'error' })
    }
    if (!response.ok || !response.body) throw new Error(`下载服务器返回 ${response.status}，请重试或重新完成网站验证`)
    if (response.status !== 206) offset = 0
    const contentType = response.headers.get('content-type') || ''
    if (/text\/html|application\/json/i.test(contentType)) { await response.body.cancel(); throw new Error('下载地址返回网页而不是 Demo，可能需要重新验证') }
    t.etag = response.headers.get('etag') ?? undefined; t.modified = response.headers.get('last-modified') ?? undefined
    t.total = Number(response.headers.get('content-length') || 0) + offset; t.bytes = offset
    if (t.total - offset + SPARE_BYTES > await freeBytes(t.directory)) { await response.body.cancel(); throw new Error('磁盘空间不足，无法下载 Demo') }
    let last = Date.now(); let lastBytes = offset
    const progress = new Transform({ transform: (chunk, _enc, callback) => {
      t.bytes += chunk.length
      const now = Date.now(); if (now - last >= SAVE_INTERVAL_MS && !signal.aborted) { t.speed = (t.bytes - lastBytes) * 1000 / (now - last); last = now; lastBytes = t.bytes; this.saveProgress(t) }
      callback(null, chunk)
    } })
    await pipeline(Readable.fromWeb(response.body as never), progress, createWriteStream(part, { flags: offset ? 'a' : 'w' }), { signal })
    signal.throwIfAborted()
  }
  /** 多连接分段：预分配 .part，各段用 Range 定位写入同一文件，进度记录在任务里可续传。 */
  private async segmented(t: DownloadTask, url: string, baseHeaders: Record<string, string>, referrer: string, part: string, signal: AbortSignal): Promise<void> {
    const segments = t.segments!
    const total = t.total
    const handle = await open(part, existsSync(part) ? 'r+' : 'w+')
    try {
      if ((await handle.stat()).size !== total) await handle.truncate(total)
      t.bytes = segments.reduce((sum, segment) => sum + segment.done, 0)
      let last = Date.now(); let lastBytes = t.bytes
      const tick = (force = false): void => {
        t.bytes = segments.reduce((sum, segment) => sum + segment.done, 0)
        const now = Date.now()
        if (force || now - last >= SAVE_INTERVAL_MS) { t.speed = (t.bytes - lastBytes) * 1000 / Math.max(1, now - last); last = now; lastBytes = t.bytes; this.saveProgress(t) }
      }
      await Promise.all(segments.map(segment => this.pipeSegment(t, segment, url, baseHeaders, referrer, handle, signal, tick)))
      tick(true); signal.throwIfAborted()
      if (t.bytes !== total) throw new Error('下载文件长度与服务器声明不符，请重试')
    } finally { await handle.close().catch(() => {}) }
  }
  private async pipeSegment(t: DownloadTask, segment: DownloadSegment, url: string, baseHeaders: Record<string, string>, referrer: string, handle: FileHandle, signal: AbortSignal, tick: () => void): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      const start = segment.start + segment.done
      if (start > segment.end) return
      try {
        const headers: Record<string, string> = { ...baseHeaders, Range: `bytes=${start}-${segment.end}` }
        if (t.etag || t.modified) headers['If-Range'] = (t.etag || t.modified)!
        const response = await net.fetch(url, { headers, referrer, signal, redirect: 'error' })
        if (response.status === 200) { await response.body?.cancel().catch(() => {}); throw new RangeUnsupported('下载服务器不支持分段请求') }
        if (response.status !== 206) {
          await response.body?.cancel().catch(() => {})
          throw new RangeUnsupported(`服务器不接受分段请求（HTTP ${response.status}）`)
        }
        if (!(response.headers.get('content-range') || '').startsWith(`bytes ${start}-`)) { await response.body?.cancel().catch(() => {}); throw new RangeUnsupported('服务器返回的分段范围不符') }
        if (!response.body) throw new Error('下载响应没有内容')
        const reader = response.body.getReader()
        const limit = segment.end + 1
        let position = start
        try {
          for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            signal.throwIfAborted()
            if (!value?.length) continue
            // 少数代理会忽略 Range 的结束位置；多写一个字节就会踩到下一段，必须截断。
            const room = limit - position
            if (room <= 0) { await reader.cancel().catch(() => {}); break }
            const chunk = value.length > room ? value.subarray(0, room) : value
            await handle.write(chunk, 0, chunk.length, position)
            position += chunk.length; segment.done = position - segment.start; tick()
            if (position >= limit) { await reader.cancel().catch(() => {}); break }
          }
        } finally { await reader.cancel().catch(() => {}) }
        if (segment.done !== segment.end - segment.start + 1) throw new Error('分段下载长度不符，请重试')
        return
      } catch (error) {
        if (signal.aborted || error instanceof RangeUnsupported || attempt >= 2) throw error
        await new Promise(resolve => setTimeout(resolve, 800 * (attempt + 1)))
      }
    }
  }
  get working(): boolean { return !!this.active || this.db.tasks.some(t => t.state === 'queued') }
  async close(): Promise<void> {
    this.closing = true
    if (this.active) { const t = this.db.get<DownloadTask>('task', this.active)!; if (t.state !== 'extracting') { t.state = 'paused'; t.speed = 0; this.save(t); this.controller?.abort() } }
    for (const t of this.db.tasks) if (t.state === 'queued') { t.state = 'paused'; this.save(t) }
    while (this.active) await new Promise(r => setTimeout(r, 100))
  }
}
async function readPrefix(path: string): Promise<Buffer> { const { open } = await import('node:fs/promises'); const file = await open(path); try { const b = Buffer.alloc(12); await file.read(b, 0, b.length, 0); return b } finally { await file.close() } }
export function isArchiveHeader(b: Buffer, extension: string): boolean { if (extension.toLowerCase() === '.dem') return b.subarray(0, 7).toString() === 'PBDEMS2'; return b.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) || b.subarray(0, 4).toString() === 'Rar!' || b.subarray(0, 6).equals(Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) }
