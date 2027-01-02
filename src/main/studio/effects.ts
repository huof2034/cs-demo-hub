import { spawn } from 'node:child_process'
import { pipeline } from 'node:stream/promises'
import { once } from 'node:events'
import { join } from 'node:path'
import { stat, writeFile } from 'node:fs/promises'
import { type Cinema, needsDepth } from '../../shared/cinema'

export async function processShot(
  ff: string,
  scripts: string,
  take: string,
  look: Cinema,
  w: number,
  h: number,
  fps: number,
  speed: number,
  camera: boolean,
  hud: boolean,
  gpu: boolean,
  signal: AbortSignal,
  note: (s: string) => void,
  poses?: number[][],
) {
  const file = join(take, 'look.json'),
    video = join(take, 'video.mp4'),
    out = join(take, 'finish.mp4')
  const depth = join(take, 'z', 'depth.raw'),
    world = join(take, 'world', 'world.raw')
  const bytes = async (file: string) => (await stat(file).catch(() => null))?.size || 0
  const z = await bytes(depth),
    rgb = await bytes(world)
  if (hud && !rgb) throw Error('未取得独立界面层')
  if (z && [1, 3, 5].includes(look.floor) && (!rgb || !poses?.length)) note('场景层或机位缺失，已关闭倒影')
  if (!z && needsDepth(look)) note('深度缺失，已关闭地面、降水和空间雾')
  await writeFile(
    file,
    JSON.stringify({
      ...look,
      poses,
      w,
      h,
      fps,
      speed,
      camera,
      hud,
      depth: z ? depth : '',
      world: rgb ? world : '',
    }),
  )
  const codec = gpu
    ? ['h264_nvenc', '-preset', 'p4', '-b:v', fps >= 120 ? '100M' : '65M']
    : ['libx264', '-preset', 'veryfast', '-crf', '16']
  const exe = join(ff, 'ffmpeg.exe'),
    raw = ['-pix_fmt', 'rgb24', '-f', 'rawvideo']
  signal.throwIfAborted()
  const start = (path: string, args: string[]) =>
    spawn(path, args, { windowsHide: true, signal, stdio: 'pipe' })
  const dec = start(exe, ['-v', 'error', '-nostdin', '-threads', '3', '-i', video, ...raw, 'pipe:1'])
  const fx = start(join(scripts, 'parser.exe'), ['--fx', file])
  const enc = start(exe, [
    '-v',
    'error',
    '-nostdin',
    ...raw,
    '-s',
    w + 'x' + h,
    '-r',
    String(fps),
    '-i',
    'pipe:0',
    '-c:v',
    ...codec,
    '-pix_fmt',
    'yuv420p',
    '-n',
    out,
  ])
  const children = [dec, fx, enc]
  let detail = ''
  const done = children.map(async (child) => {
    child.stderr.on('data', (b) => {
      detail = (detail + b).slice(-250)
    })
    const [code] = await once(child, 'close')
    if (code !== 0) throw Error('特效合成失败 ' + detail)
  })
  try {
    await Promise.all([...done, pipeline(dec.stdout, fx.stdin), pipeline(fx.stdout, enc.stdin)])
    return out
  } finally {
    for (const child of children) if (child.exitCode === null) child.kill()
    await Promise.allSettled(done)
  }
}
