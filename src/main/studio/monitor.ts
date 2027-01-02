import { join } from 'node:path'
import { readFile, open, mkdtemp, rm, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { run } from './media'

export class Monitor {
  private root = ''
  private path = ''
  private at = 0
  private start = 0
  private live = false
  private time = 0
  private job = ''
  private index = 0
  private mode = ''
  private status = ''
  private files = new Map<string, { file: string; index: number }>()
  async reset(job: string, dir = tmpdir()) {
    await this.close()
    this.job = job
    this.status = '准备就绪'
    await mkdir(dir, { recursive: true })
    this.root = await mkdtemp(join(dir, 'csdh-monitor-'))
  }
  async close() {
    this.stop()
    this.files.clear()
    const root = this.root
    this.root = ''
    if (root) await rm(root, { force: true, recursive: true, maxRetries: 3 }).catch(() => {})
  }
  resolve(id: string) {
    return this.files.get(id)?.file
  }
  begin(path: string, index: number, mode: string) {
    this.path = path
    this.index = index
    this.mode = mode
    this.at = Date.now()
    this.live = true
    this.time = 0
    this.start = Date.now()
    this.status = mode === 'background' ? '后台采集中' : '正在缓冲'
  }
  tick(time: number) {
    this.at = Date.now()
    this.time = time
  }
  stop() {
    this.live = false
    this.path = ''
    this.status = '已停止采集'
  }
  async replay(ff: string, video: string, audio: string, index: number, signal: AbortSignal) {
    if (!this.root) return
    const id = randomUUID(),
      file = join(this.root, id + '.mp4')
    await run(
      join(ff, 'ffmpeg.exe'),
      [
        '-v',
        'error',
        '-nostdin',
        '-i',
        video,
        '-i',
        audio,
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-shortest',
        '-movflags',
        '+faststart',
        '-n',
        file,
      ],
      signal,
    )
    this.files.set(id, { file, index })
  }
  async snapshot(after: number) {
    const result = {
      job: this.job,
      index: this.index,
      live: this.live,
      time: this.time,
      mode: this.mode,
      status: this.status,
      image: '',
      audio: '',
      offset: 0,
      rate: 0,
      replays: [...this.files].map(([id, { index }]) => ({ id, index })),
    }
    if (!this.path || !this.live || this.mode === 'background') return result
    const path = this.path
    try {
      if (this.mode === 'monitor') result.image = (await readFile(join(path, 'live.jpg'))).toString('base64')
      const delta = Math.abs((Date.now() - this.start) / 1000 - result.time)
      if (delta > 0.45 || Date.now() - this.at > 550) {
        result.status = this.mode === 'window' ? '录制中 · 监听缓冲' : '跟随最新帧 · 声音缓冲中'
        return result
      }
      // Only stream complete stereo PCM samples while real time and game time agree.
      const file = await open(join(path, 'audio.wav'), 'r')
      try {
        const header = Buffer.alloc(44)
        await file.read(header, 0, 44, 0)
        const rate = header.readUInt32LE(24)
        if (
          header.toString('ascii', 36, 40) !== 'data' ||
          header.readUInt16LE(20) !== 1 ||
          header.readUInt16LE(22) !== 2 ||
          header.readUInt16LE(34) !== 16 ||
          ![44100, 48000].includes(rate)
        )
          return result
        const end = Math.min(Math.floor(((await file.stat()).size - 44) / 4), Math.floor(result.time * rate))
        if (end <= 0 || result.time - end / rate > 0.35) return result
        const from = Math.max(
          end - Math.floor(rate * 0.28),
          Number.isSafeInteger(after) && after >= 0 && after <= end ? after : 0,
        )
        result.offset = end
        result.rate = rate
        if (end === from) return result
        const pcm = Buffer.alloc((end - from) * 4)
        const { bytesRead } = await file.read(pcm, 0, pcm.length, 44 + from * 4)
        if (bytesRead === pcm.length) {
          result.audio = pcm.toString('base64')
          result.status = '同步监听'
        }
      } finally {
        await file.close()
      }
    } catch {
      result.status = '等待采集缓冲 · 完成后可回听原声'
    }
    return result
  }
}
