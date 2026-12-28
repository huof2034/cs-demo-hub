import { WebSocketServer, type WebSocket } from 'ws'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { readFile, writeFile, mkdir, link, copyFile, unlink } from 'node:fs/promises'
import { once } from 'node:events'
import { useServerPlayback } from './playback'

export interface Capture {
  game: string
  source: string
  home: string
  hlae: string
  script: string
  output: string
  width: number
  height: number
  rate: number
  fps: number
  gpu?: boolean
  author?: boolean
  serverPlayback?: boolean
  clips: {
    slot: number
    id: string
    start: number
    end: number
    keys: unknown[]
    manual?: boolean
    checkTravel?: boolean
    display?: { visible: boolean; usePlayer: boolean }
  }[]
}
export async function capture(opts: Capture, notify: (m: any) => void, signal: AbortSignal) {
  const token = randomUUID().replaceAll('-', '')
  const demo = 'hs2_' + token + '.dem'
  const stage = join(opts.game, 'game', 'csgo', demo)
  const file = join(opts.home, token + '.js')
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0, path: '/' + token, maxPayload: 8192 })
  await once(server, 'listening')
  let timer: NodeJS.Timeout | undefined, socket: WebSocket | undefined
  const cancel = () => socket?.send('cancel')
  try {
    const addr = server.address()
    if (!addr || typeof addr === 'string') throw Error('本地回放服务不可用')
    const { clips, fps, rate } = opts
    const data = {
      token,
      demo,
      url: 'ws://127.0.0.1:' + addr.port + '/' + token,
      output: opts.output.replaceAll('\\', '/'),
      clips,
      fps,
      rate,
      gpu: opts.gpu,
      author: opts.author,
      serverPlayback: opts.serverPlayback ?? (await useServerPlayback({ source: opts.source, name: '' })),
    }
    if (/[";\r\n]/.test(opts.output + opts.home)) throw Error('录制目录包含不支持的字符')
    await mkdir(join(opts.home, 'cfg'), { recursive: true })
    await mkdir(opts.output, { recursive: true })
    await writeFile(
      file,
      (await readFile(opts.script, 'utf8')).replace('/*SESSION*/', () => JSON.stringify(data)),
      { flag: 'wx' },
    )
    try {
      await link(opts.source, stage)
    } catch {
      await copyFile(opts.source, stage, 1)
    }
    signal.throwIfAborted()
    const cli =
      '-steam -insecure -afxDisableSteamStorage -novid -windowed -w ' +
      opts.width +
      ' -h ' +
      opts.height +
      ' +sv_lan 1 +mirv_script_load "' +
      file.replaceAll('\\', '/') +
      '" +playdemo ' +
      demo
    await new Promise<void>((ok, fail) => {
      const alarm = (sec: number, msg: string) => {
        clearTimeout(timer)
        timer = setTimeout(() => {
          cancel()
          fail(Error(msg))
        }, sec * 1000)
      }
      alarm(100, '离线回放握手超时，请检查 HLAE 与 CS2 版本')
      server.on('connection', (s) => {
        if (socket) return s.close()
        let saved = false
        const ends = new Set<number>()
        socket = s
        if (signal.aborted) cancel()
        s.on('message', (b) => {
          try {
            const msg = JSON.parse(b.toString())
            notify(msg)
            if (msg.type === 'end') ends.add(msg.i)
            if (msg.type === 'saved') saved = true
            if (msg.type === 'finish') return msg.error ? fail(Error(msg.error)) : ok()
            alarm(opts.author ? 1800 : msg.type === 'record' ? 600 : 90, '回放定位或录制超时')
          } catch {
            fail(Error('无效的回放事件'))
          }
        })
        s.once('close', () => (saved || ends.size === clips.length ? ok() : fail(Error('离线回放意外退出'))))
        s.on('error', fail)
      })
      signal.addEventListener('abort', cancel, { once: true })
      const child = spawn(
        join(opts.hlae, 'HLAE.exe'),
        [
          '-noConfig',
          '-customLoader',
          '-noGui',
          '-autoStart',
          '-programPath',
          join(opts.game, 'game', 'bin', 'win64', 'cs2.exe'),
          '-hookDllPath',
          join(opts.hlae, 'x64', 'AfxHookSource2.dll'),
          '-addEnv',
          'USRLOCALCSGO=' + opts.home,
          '-cmdLine',
          cli,
        ],
        { cwd: opts.hlae, windowsHide: true, stdio: 'ignore' },
      )
      child.once('error', fail)
      child.once('exit', (code) => {
        if (code !== 0) fail(Error('HLAE 启动失败 ' + code))
      })
    })
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', cancel)
    socket?.close()
    server.close()
    await unlink(file).catch(() => {})
    await unlink(stage).catch(() => {})
  }
}
