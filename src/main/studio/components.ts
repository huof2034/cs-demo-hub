import { join } from 'node:path'
import { existsSync, createWriteStream } from 'node:fs'
import { mkdir, rm, rename, copyFile, mkdtemp } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { hash, run } from './media'
import { sevenZipPath } from '../archive'
export const bundles = [
  [
    'hlae',
    'https://github.com/advancedfx/advancedfx/releases/download/v2.193.2/hlae_2_193_2.zip',
    '44eec643c4abbe2965b17a0b5e0a9afce5cb77f437b1907a5dd359c021e0dd86',
  ],
  [
    'ff',
    'https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-9.1-essentials_build.zip',
    'b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd',
  ],
]
export const componentVersion = 'HLAE-2.193.2-FFmpeg-9.1'
export function installed(root: string) {
  return [
    'hlae/HLAE.exe',
    'hlae/x64/AfxHookSource2.dll',
    'hlae/ffmpeg/bin/ffmpeg.exe',
    'ff/ffprobe.exe',
    'ff/ffmpeg.exe',
  ].every((f) => existsSync(join(root, f)))
}
export async function provision(root: string, notify: (s: string) => void) {
  if (installed(root)) return
  await mkdir(join(root, '..'), { recursive: true })
  const tmp = await mkdtemp(root + '-install-')
  try {
    for (const [name, url, digest] of bundles) {
      notify('正在下载和校验 ' + name)
      const archive = join(tmp, name + '.zip')
      const response = await fetch(url, { signal: AbortSignal.timeout(240000) })
      if (!response.ok || !response.body) throw Error('下载失败 ' + response.status)
      await pipeline(response.body as any, createWriteStream(archive, { flags: 'wx' }))
      if ((await hash(archive)) !== digest) throw Error('组件校验失败，安装已中止')
      await run(sevenZipPath(), [
        name === 'ff' ? 'e' : 'x',
        archive,
        '-o' + join(tmp, name),
        '-y',
        ...(name === 'ff' ? ['-ir!ffmpeg.exe', '-ir!ffprobe.exe'] : []),
      ])
      await rm(archive)
    }
    await mkdir(join(tmp, 'hlae/ffmpeg/bin'), { recursive: true })
    await copyFile(join(tmp, 'ff/ffmpeg.exe'), join(tmp, 'hlae/ffmpeg/bin/ffmpeg.exe'))
    if (!installed(tmp)) throw Error('组件不完整')
    await rename(tmp, root)
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}
