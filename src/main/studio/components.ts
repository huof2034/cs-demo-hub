import { join, basename, dirname } from 'node:path'
import { existsSync, createWriteStream, readdirSync } from 'node:fs'
import { mkdir, rm, rename, copyFile, mkdtemp, readdir } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { hash, run } from './media'
import { sevenZipPath } from '../archive'
import rawManifest from '../../shared/component-manifest.json'
import {
  compareComponentVersions,
  parseComponentVersion,
  validateComponentManifest,
  type ComponentBundle,
  type ComponentManifest,
} from '../../shared/component-channel'

const bundledManifest = validateComponentManifest(rawManifest)
export const bundles = bundledManifest.bundles
export const componentVersion = bundledManifest.version
export const componentChannelUrl =
  process.env.CS_DEMO_COMPONENT_CHANNEL_URL ||
  'https://raw.githubusercontent.com/huof2034/cs-demo-hub/main/src/shared/component-manifest.json'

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

/** Installed component versions, oldest first. Only app-owned versioned folders with complete files count. */
export function installedVersions(base: string) {
  let names: string[] = []
  try {
    names = readdirSync(base, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
  } catch {
    return []
  }
  return names
    .filter((name) => parseComponentVersion(name))
    .filter((name) => installed(join(base, name)))
    .sort(compareComponentVersions)
    .map((version) => ({ version, root: join(base, version) }))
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
  list: ComponentBundle[],
  notify: (text: string) => void,
  archiveFor: (bundle: ComponentBundle, tmp: string) => Promise<string>,
) {
  await mkdir(dirname(root), { recursive: true })
  await cleanupTemps(root)
  const tmp = await mkdtemp(root + '-install-')
  try {
    for (const bundle of list) {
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
    // Do not move downloaded archives into the final component folder. Bundled
    // archives live outside tmp and are never touched.
    for (const entry of await readdir(tmp, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.toLowerCase().endsWith('.zip'))
        await rm(join(tmp, entry.name), { force: true })
    }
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
  await installArchives(root, bundles, notify, async (bundle) => {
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
  await installArchives(root, bundles, notify, async (bundle, tmp) => {
    const local = sourceDir ? join(sourceDir, bundle.file) : ''
    if (local && existsSync(local)) {
      notify('正在校验内置录制组件 ' + bundle.name)
      return local
    }
    notify('正在下载和校验 ' + bundle.name)
    const archive = join(tmp, bundle.file)
    const response = await fetch(bundle.url, { signal: AbortSignal.timeout(240000) })
    if (!response.ok || !response.body) throw Error('下载失败 ' + response.status)
    await pipeline(response.body as any, createWriteStream(archive, { flags: 'wx' }))
    return archive
  })
}

export async function fetchComponentManifest(url = componentChannelUrl): Promise<ComponentManifest> {
  let response: Response
  try {
    response = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'cs-demo-hub-component-updater' },
      signal: AbortSignal.timeout(20000),
    })
  } catch {
    throw Error('无法连接录制组件更新服务')
  }
  if (!response.ok) throw Error('检查录制组件更新失败 ' + response.status)
  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    throw Error('录制组件更新清单不是有效 JSON')
  }
  return validateComponentManifest(payload)
}

/** Download and verify the component versions described by a remote manifest. */
export async function provisionRemote(
  root: string,
  manifest: ComponentManifest,
  notify: (text: string) => void,
) {
  if (installed(root)) return
  await installArchives(root, manifest.bundles, notify, async (bundle, tmp) => {
    notify('正在下载和校验 ' + bundle.name)
    const archive = join(tmp, bundle.file)
    const response = await fetch(bundle.url, { signal: AbortSignal.timeout(240000) })
    if (!response.ok || !response.body) throw Error('下载失败 ' + response.status)
    await pipeline(response.body as any, createWriteStream(archive, { flags: 'wx' }))
    return archive
  })
}
