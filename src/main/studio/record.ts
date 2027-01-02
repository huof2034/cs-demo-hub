import { WebSocketServer, type WebSocket } from 'ws'
import { randomUUID } from 'node:crypto'
import { join, dirname } from 'node:path'
import { spawn } from 'node:child_process'
import { readFile, writeFile, mkdir, link, copyFile, unlink } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { useServerPlayback } from './playback'
import { Startup, StartupError } from './startup'
import { stageScript, sessionRoots } from './session-file'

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
  mode?: 'background' | 'window' | 'monitor' | 'review'
  depth?: boolean
  reflections?: boolean
  sky?: number[]
  author?: boolean
  serverPlayback?: boolean
  deferred?: boolean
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
  let file: string | undefined
  let staged = false
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0, path: '/' + token, maxPayload: 8192 })
  await once(server, 'listening')
  let timer: NodeJS.Timeout | undefined, socket: WebSocket | undefined
  let flag: string | undefined
  let guard: NodeJS.Timeout | undefined
  const startup = new Startup()
  let stopWaiting: ((err: Error) => void) | undefined
  let closed = false
  let hide: Promise<void> | undefined
  const cancel = () => {
    if (socket?.readyState === 1) socket.send('cancel')
  }
  try {
    const addr = server.address()
    if (!addr || typeof addr === 'string') throw Error('本地回放服务不可用')
    const { clips, fps, rate } = opts
    const data = {
      token,
      demo,
      deferred: opts.deferred,
      url: 'ws://127.0.0.1:' + addr.port + '/' + token,
      output: opts.output.replaceAll('\\', '/'),
      clips,
      fps,
      rate,
      mode: opts.mode,
      depth: opts.depth,
      reflections: opts.reflections,
      sky:
        opts.sky?.length === 3
          ? opts.sky.map((n) => Math.min(255, Math.max(0, Math.round(n) || 0)))
          : undefined,
      gpu: opts.gpu,
      author: opts.author,
      serverPlayback: opts.serverPlayback ?? (await useServerPlayback({ source: opts.source, name: '' })),
    }
    if (/[";\r\n]/.test(opts.output + opts.home)) throw Error('录制目录包含不支持的字符')
    await mkdir(join(opts.home, 'cfg'), { recursive: true })
    await mkdir(opts.output, { recursive: true })
    file = await stageScript(
      token,
      (await readFile(opts.script, 'utf8')).replace('/*SESSION*/', () => JSON.stringify(data)),
      sessionRoots(opts.home, opts.hlae, stage),
    )
    if (dirname(file) !== join(opts.home, '.')) notify({ type: 'scriptPath' })
    const watch = file + '.watch'
    try {
      await link(opts.source, stage)
    } catch {
      await copyFile(opts.source, stage, 1)
    }
    staged = true
    signal.throwIfAborted()
    const cli =
      '-steam -insecure -afxDisableSteamStorage -novid -windowed -w ' +
      opts.width +
      ' -h ' +
      opts.height +
      ' +sv_lan 1 +mirv_script_load "' +
      file.replaceAll('\\', '/') +
      '"' +
      (opts.deferred ? '' : ' +playdemo ' + demo)
    const mode = opts.author ? 'window' : (opts.mode ?? 'window')
    const background = mode === 'background' || mode === 'monitor'
    // Preserve immediate backgrounding on the normal path. During recovery
    // wait for the first Demo ticks before touching the window.
    const allowHide = () =>
      writeFile(watch + '.hide', '', { flag: 'wx' }).catch(() => notify({ type: 'visible' }))
    if (background && !opts.deferred) hide = allowHide()
    {
      await writeFile(watch, '', { flag: 'wx' })
      flag = watch
      const helper = spawn(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          join(dirname(opts.script), 'window.ps1'),
          join(opts.game, 'game', 'bin', 'win64', 'cs2.exe'),
          demo,
          mode,
          String(process.pid),
          watch,
        ],
        { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] },
      )
      // Initialise the observer before asking HLAE to create a short-lived
      // process. If the helper is unavailable, the socket still works.
      let ready!: () => void
      const observed = new Promise<void>((resolve) => {
        ready = resolve
      })
      const lines = createInterface({ input: helper.stdout })
      lines.on('line', (line) => {
        if (closed) return
        const [type, ...rect] = line.trim().split(' ')
        if (type === 'observer') ready()
        if (type === 'started') startup.started = true
        if (type === 'window') startup.window = true
        if (type === 'exited' && !startup.playing) stopWaiting?.(startup.exited(rect[0]))
        if (['bounds', 'unfocused', 'hidden'].includes(type)) notify({ type, rect: rect.map(Number) })
      })
      helper.once('error', () => {
        ready()
        if (!closed && background) notify({ type: 'visible' })
      })
      helper.once('exit', (code) => {
        ready()
        if (code && !closed && background && !signal.aborted) notify({ type: 'visible' })
      })
      const deadline = setTimeout(ready, 3000)
      await observed
      clearTimeout(deadline)
    }
    signal.throwIfAborted()
    await new Promise<void>((ok, fail) => {
      stopWaiting = fail
      const alarm = (sec: number, error: () => Error) => {
        clearTimeout(timer)
        timer = setTimeout(() => {
          cancel()
          fail(error())
        }, sec * 1000)
      }
      alarm(100, () => startup.timeout())
      server.on('connection', (s) => {
        if (closed || socket) return s.close()
        startup.connected = true
        let saved = false
        const ends = new Set<number>()
        socket = s
        if (signal.aborted) cancel()
        s.on('message', (b) => {
          try {
            if (closed) return
            const msg = JSON.parse(b.toString())
            if (msg.type === 'hello') startup.hello = true
            if (msg.type === 'seek' || msg.type === 'watch') startup.playing = true
            if (!hide && background && startup.playing) hide = allowHide()
            notify(msg)
            if (msg.type === 'view') return
            if (msg.type === 'end') ends.add(msg.i)
            if (msg.type === 'saved') saved = true
            if (msg.type === 'finish') return msg.error ? fail(Error(msg.error)) : ok()
            if (opts.mode === 'background' || opts.mode === 'monitor') {
              clearTimeout(guard)
              const stuck = msg.type === 'progress' || msg.type === 'record'
              guard = setTimeout(
                () => {
                  notify({ type: 'recover' })
                  guard = setTimeout(() => {
                    void unlink(watch).catch(() => {})
                    notify({ type: 'visible' })
                  }, 8000)
                },
                stuck ? 12000 : 45000,
              )
            }
            if (opts.mode === 'review' && msg.type === 'watch') {
              clearTimeout(timer)
              return
            }
            alarm(opts.author || opts.mode === 'review' ? 1800 : 90, () =>
              startup.playing
                ? Error('回放定位或录制超时')
                : new StartupError('录制连接已就绪，但加载 Demo 超时'),
            )
          } catch {
            fail(Error('无效的回放事件'))
          }
        })
        s.once('close', () => {
          if (closed) return
          if (saved || (startup.playing && ends.size === clips.length)) return ok()
          if (startup.playing) return fail(Error('离线回放连接中断'))
          // Give the observer time to report a real exit code. A socket
          // disconnect on its own does not prove the process exited.
          alarm(1, () => new StartupError('回放脚本连接中断'))
        })
        s.on('error', (e) => fail(startup.playing ? e : new StartupError('回放脚本连接中断')))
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
        if (code !== 0 && !startup.connected) fail(new StartupError('HLAE 启动失败 ' + code))
      })
    })
  } finally {
    closed = true
    clearTimeout(timer)
    clearTimeout(guard)
    if (flag) await unlink(flag).catch(() => {})
    if (hide) {
      await hide
      if (file) await unlink(file + '.watch.hide').catch(() => {})
    }
    signal.removeEventListener('abort', cancel)
    socket?.close()
    server.close()
    if (file) await unlink(file).catch(() => {})
    if (staged) await unlink(stage).catch(() => {})
  }
}
