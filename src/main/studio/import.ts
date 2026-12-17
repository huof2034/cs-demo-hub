import { basename, join, extname } from 'node:path'
import { copyFile, mkdir, mkdtemp, stat, rm, writeFile, readdir, lstat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { createWriteStream } from 'node:fs'
import { spawn } from 'node:child_process'
import { Transform } from 'node:stream'
import { once } from 'node:events'
import { extractDemos, isCS2Demo, sevenZipPath, freeBytes } from '../archive'
import { run, hash } from './media'
import { scoreDemo, type Analysis } from '../../shared/studio'
import type { Asset } from './jobs'
const supported = /\.(dem|zip|rar|7z|gz|zst|bz2)$/i
export async function* sources(path: string): AsyncGenerator<string> {
  const s = await lstat(path)
  if (s.isSymbolicLink()) return
  if (s.isFile()) {
    if (supported.test(path)) yield path
    return
  }
  if (!s.isDirectory()) return
  for (const item of await readdir(path, { withFileTypes: true })) {
    if (item.isSymbolicLink() || item.name.startsWith('.') || item.name === 'node_modules') continue
    if (item.isDirectory() || supported.test(item.name)) yield* sources(join(path, item.name))
  }
}
async function streamDemo(path: string, file: string) {
  let remaining = Math.min(8 * 1024 ** 3, (await freeBytes(join(file, '..'))) - 512 * 1024 ** 2)
  const proc = spawn(sevenZipPath(), ['x', '-so', '-y', '--', path], {
    stdio: ['ignore', 'pipe', 'ignore'],
    windowsHide: true,
  })
  const close = once(proc, 'close')
  close.catch(() => {})
  try {
    await pipeline(
      proc.stdout,
      new Transform({
        transform(chunk, _, cb) {
          remaining -= chunk.length
          cb(remaining < 0 ? Error('解压超限') : null, chunk)
        },
      }),
      createWriteStream(file, { flags: 'wx' }),
    )
    if ((await close)[0] !== 0) throw Error('压缩数据损坏')
  } finally {
    proc.kill()
  }
}
export async function ingest(
  path: string,
  root: string,
  parser: string,
  protect: boolean,
  find: (id: string) => Asset | undefined,
  put: (a: Asset) => void,
) {
  const dir = join(root, 'assets')
  await mkdir(dir, { recursive: true })
  const work = await mkdtemp(join(dir, '.import-'))
  const ids: string[] = []
  try {
    const ext = extname(path).toLowerCase()
    let files = [path]
    if (['.gz', '.bz2', '.zst'].includes(ext)) {
      files = [join(work, 'input.dem')]
      await streamDemo(path, files[0])
    } else if (ext !== '.dem') files = (await extractDemos(path, work, 'studio', 1)).map((f) => f.path)
    for (const file of files) {
      if (!(await isCS2Demo(file))) throw Error('不是 CS2 Demo')
      const before = await stat(file)
      const id = await hash(file),
        old = find(id)
      ids.push(id)
      if (
        old &&
        Object.values(old.players).every((pl) => typeof pl.hasCrosshair === 'boolean') &&
        existsSync(old.source) &&
        (!protect || old.source === join(dir, id + '.dem'))
      )
        continue
      const a: Analysis = JSON.parse(await run(parser, [file]))
      const after = await stat(file)
      if (after.size !== before.size || after.mtimeMs !== before.mtimeMs || !a.rate || a.rate <= 0 || !a.map)
        throw Error('录像未下载完成或地图不可识别')
      const index = join(dir, id + '.json'),
        source = ext !== '.dem' || protect ? join(dir, id + '.dem') : file
      if (source !== file && !existsSync(source)) await copyFile(file, source, 1)
      await writeFile(index, JSON.stringify(a))
      const { tracks, events, ...summary } = a
      put({
        ...summary,
        id,
        source,
        index,
        date: old?.date,
        matchId: old?.matchId,
        fileTime: (await stat(path)).mtimeMs,
        name: basename(path),
        highlights: scoreDemo(a, id),
      })
    }
    return ids
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}
