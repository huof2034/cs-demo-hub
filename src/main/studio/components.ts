import { join, basename, dirname } from 'node:path'
import { existsSync, createWriteStream } from 'node:fs'
import { mkdir, rm, rename, copyFile, mkdtemp, readdir } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { hash, run } from './media'
import { sevenZipPath } from '../archive'
import manifest from '../../shared/component-manifest.json'

export const bundles = manifest.bundles
export const componentVersion = manifest.version

export function installed(root: string) {
  return [
    'hlae/HLAE.exe',
    'hlae/x64/AfxHookSource2.dll',
    'hlae/ffmpeg/bin/ffmpeg.exe',
    'ff/ffprobe.exe',
    'ff/ffmpeg.exe',
  ].every((f) => existsSync(join(root, f)))
}

/** True when the installer supplied both component archives. */
export function bundledReady(sourceDir: string) {
  return bundles.every((bundle) => existsSync(join(sourceDir, bundle.file)))
}

async function cleanupTemps(root: string) {
  const parent = dirname(root)
  const prefix = basename(root) + '-install-'
  try {
    for (const name of await readdir(parent)) {
      if (name.startsWith(prefix)) await rm(join(parent, name), { recursive: true, force: true })
    }
  } catch {
    // The parent is normally created below; nothing to clean if it is missing.
  }
}

async function installArchives(
  root: string,
  notify: (text: string) => void,
  archiveFor: (bundle: (typeof bundles)[number], tmp: string) => Promise<string>,
) {
  await mkdir(dirname(root), { recursive: true })
  await cleanupTemps(root)
  const tmp = await mkdtemp(root + '-install-')
  try {
    for (const bundle of bundles) {
      const archive = await archiveFor(bundle, tmp)
      if ((await hash(archive)) !== bundle.sha256) throw Error('组件校验失败，安装已中止')
      await run(sevenZipPath(), [
        bundle.name === 'ff' ? 'e' : 'x',
        archive,
        '-o' + join(tmp, bundle.name),
        '-y',
        ...(bundle.name === 'ff' ? ['-ir!ffmpeg.exe', '-ir!ffprobe.exe'] : []),
      ])
    }
    await mkdir(join(tmp, 'hlae/ffmpeg/bin'), { recursive: true })
    await copyFile(join(tmp, 'ff/ffmpeg.exe'), join(tmp, 'hlae/ffmpeg/bin/ffmpeg.exe'))
    if (!installed(tmp)) throw Error('组件不完整')
    // A failed previous install can leave an incomplete directory. Replace only
    // the app-owned versioned component directory after the new copy is complete.
    await rm(root, { recursive: true, force: true })
    await rename(tmp, root)
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}

/** Install only from the archives bundled by the installer; never touches the network. */
export async function provisionBundled(
  root: string,
  sourceDir: string,
  notify: (text: string) => void,
) {
  if (installed(root)) return
  if (!bundledReady(sourceDir)) throw Error('内置录制组件文件缺失，请重新安装软件')
  await installArchives(root, notify, async (bundle) => {
    notify('正在校验内置录制组件 ' + bundle.name)
    const archive = join(sourceDir, bundle.file)
    if (!existsSync(archive)) throw Error('内置录制组件缺失：' + bundle.file)
    return archive
  })
}

/**
 * Manual repair/install. Prefer the bundled archives when present and fall back
 * to the fixed upstream URLs for source builds that were not prepared with them.
 */
export async function provision(
  root: string,
  notify: (text: string) => void,
  sourceDir?: string,
) {
  if (installed(root)) return
  await installArchives(root, notify, async (bundle, tmp) => {
    const local = sourceDir ? join(sourceDir, bundle.file) : ''
    if (local && existsSync(local)) {
      notify('正在校验内置录制组件 ' + bundle.name)
      return local
    }
    notify('正在下载和校验 ' + bundle.name)
    const archive = join(tmp, bundle.name + '.zip')
    const response = await fetch(bundle.url, { signal: AbortSignal.timeout(240000) })
    if (!response.ok || !response.body) throw Error('下载失败 ' + response.status)
    await pipeline(response.body as any, createWriteStream(archive, { flags: 'wx' }))
    return archive
  })
}
