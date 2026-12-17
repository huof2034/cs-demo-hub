import { constants, existsSync } from 'node:fs'
import { copyFile, mkdir, lstat, readdir, realpath, rmdir, unlink, statfs } from 'node:fs/promises'
import { join, resolve, dirname, parse, basename, sep } from 'node:path'
import type { Store } from '../db'
import type { Asset } from './jobs'
import { hash } from './media'
import { projectKeys } from './cache'
import type { EditProject, StudioState } from '../../shared/studio'
export type StorageConfig = { assets: string; takes: string; limit: number; keep: boolean }
export const GiB = 1024 ** 3
export function config(db: Store, root: string): StorageConfig {
  return db.get<StorageConfig>('storage', 'main') ?? { assets: root, takes: root, limit: 0, keep: false }
}
export const sizeLabel = (bytes: number) => (bytes / GiB).toFixed(2) + ' GiB'
export async function space(dir: string) {
  let p = resolve(dir)
  while (!existsSync(p) && p !== dirname(p)) p = dirname(p)
  const info = await statfs(p)
  return info.bavail * info.bsize
}
async function plainDir(dir: string) {
  if (!existsSync(dir)) return false
  if ((await realpath(dir)).toLowerCase() !== resolve(dir).toLowerCase() || !(await lstat(dir)).isDirectory())
    throw Error('请使用真实目录，不能经过链接或联接点')
  return true
}
async function fileInfo(path: string) {
  const f = await lstat(path)
  if (!f.isFile() || f.isSymbolicLink()) throw Error('不是普通缓存文件，已停止操作')
  return { path, size: f.size, time: f.mtimeMs }
}
const names = ['clip.mp4', 'audio.wav', 'done']
async function takesAt(root: string) {
  const dir = join(root, 'takes')
  const all = []
  if (await plainDir(dir))
    for (const id of await readdir(dir)) {
      if (!/^[0-9a-f]{64}$/.test(id)) continue
      const folder = join(dir, id)
      if (!(await plainDir(folder))) continue
      const entries = await readdir(folder)
      if (entries.length !== names.length || !names.every((n) => entries.includes(n))) continue
      const files = await Promise.all(names.map((n) => fileInfo(join(folder, n))))
      all.push({ id, folder, files, bytes: files.reduce((n, f) => n + f.size, 0), time: files[2].time })
    }
  return all
}
export function references(db: Store, assets: Asset[], available: Set<string>) {
  const state = db.get<StudioState>('studio', 'state')
  const projects = [...(state?.projects || []), ...db.all<{ p: EditProject }>('snapshot').map((x) => x.p)]
  const groups = new Map<string, Set<string>>()
  for (const p of projects) {
    const keys = groups.get(p.id) ?? new Set<string>()
    for (const key of projectKeys(p, assets, available)) keys.add(key)
    groups.set(p.id, keys)
  }
  return groups
}
export async function inventory(db: Store, c: StorageConfig, assets: Asset[], shared: boolean) {
  const takes = await takesAt(c.takes)
  const groups = references(db, assets, new Set(takes.map((t) => t.id)))
  const used = new Set([...groups.values()].flatMap((keys) => [...keys]))
  const unused = shared ? [] : takes.filter((t) => !used.has(t.id)).sort((a, b) => a.time - b.time)
  const sizes = new Map<string, number>()
  for (const a of assets) {
    let sum = 0
    for (const ext of ['dem', 'json']) {
      const file = join(c.assets, 'assets', a.id + '.' + ext)
      if (file === (ext === 'dem' ? a.source : a.index) && existsSync(file))
        sum += (await fileInfo(file)).size
    }
    sizes.set(a.id, sum)
  }
  const projects = db.get<StudioState>('studio', 'state')!.projects.map((p) => ({
    name: p.name,
    assets: p.assets.reduce((n, k) => n + (sizes.get(k) || 0), 0),
    takes: takes.reduce((n, t) => n + (groups.get(p.id)?.has(t.id) ? t.bytes : 0), 0),
  }))
  const summary = {
    ...c,
    projects,
    shared,
    assetSize: [...sizes.values()].reduce((a, b) => a + b, 0),
    takeSize: takes.reduce((n, t) => n + t.bytes, 0),
    count: takes.length,
    unused: unused.reduce((n, t) => n + t.bytes, 0),
    freeAssets: await space(c.assets),
    freeTakes: await space(c.takes),
  }
  return { summary, unused }
}
export async function prune(report: Awaited<ReturnType<typeof inventory>>, target = 0) {
  let remaining = report.summary.takeSize
  for (const item of report.unused) {
    if (remaining <= target) break
    if (!(await plainDir(item.folder))) continue
    for (const f of item.files.slice().reverse()) {
      const now = await fileInfo(f.path)
      if (now.size !== f.size || now.time !== f.time) throw Error('缓存已变化，请重新检查')
      await unlink(f.path)
    }
    await rmdir(item.folder).catch(() => {})
    remaining -= item.bytes
  }
  return report.summary.takeSize - remaining
}
type Part = 'assets' | 'takes' | 'both'
export async function migrate(
  db: Store,
  old: StorageConfig,
  assets: Asset[],
  base: string,
  part: Part,
  progress: (s: string) => void,
) {
  if (!['both', 'assets', 'takes'].includes(part) || !base || resolve(base) === parse(resolve(base)).root)
    throw Error('请选择专用子目录')
  const next = { ...old }
  const copies: { src: string; dst: string; size: number }[] = []
  const updated = structuredClone(assets)
  for (const kind of ['assets', 'takes'] as const) {
    if (part !== 'both' && part !== kind) continue
    const from = join(old[kind], kind),
      to = join(base, kind)
    const a = resolve(from).toLowerCase(),
      b = resolve(to).toLowerCase()
    if (a === b) continue
    if (a.startsWith(b + sep) || b.startsWith(a + sep)) throw Error('新旧目录不能相互包含')
    await mkdir(to, { recursive: true })
    await plainDir(to)
    if (!(await plainDir(from)) && kind === 'assets' && assets.length) throw Error('原素材目录不可用')
    next[kind] = base
    if (kind === 'assets') {
      for (const asset of updated) {
        if (!/^[0-9a-f]{64}$/.test(asset.id)) throw Error('素材编号无效')
        for (const field of ['index', 'source'] as const) {
          const src = asset[field]
          if (src !== join(from, asset.id + (field === 'index' ? '.json' : '.dem'))) {
            if (field === 'index') throw Error('素材索引位置异常，请检查')
            continue
          }
          const dst = join(to, basename(src))
          copies.push({ src, dst, size: (await fileInfo(src)).size })
          asset[field] = dst
        }
      }
    } else
      for (const t of await takesAt(old.takes)) {
        for (const f of t.files)
          copies.push({ src: f.path, dst: join(to, t.id, basename(f.path)), size: f.size })
      }
  }
  if (
    (await space(base)) <
    copies.reduce((n, f) => n + (existsSync(f.dst) ? 0 : f.size), 0) + 256 * 1024 ** 2
  )
    throw Error('目标磁盘空间不足')
  const verified: Array<{ src: string; dst: string; size: number; sha256: string }> = []
  for (const [i, f] of copies.entries()) {
    progress('复制与校验 ' + (i + 1) + ' / ' + copies.length)
    await mkdir(dirname(f.dst), { recursive: true })
    await plainDir(dirname(f.dst))
    const before = await fileInfo(f.src)
    const original = await hash(f.src)
    const fresh = !existsSync(f.dst)
    if (fresh) await copyFile(f.src, f.dst, constants.COPYFILE_EXCL)
    await fileInfo(f.dst)
    if ((await hash(f.dst)) !== original || (await fileInfo(f.src)).time !== before.time) {
      if (fresh) await unlink(f.dst).catch(() => {})
      throw Error('文件冲突或校验失败，原数据未切换。请选择空目录重试')
    }
    verified.push({ ...f, sha256: original })
  }
  db.transaction(() => {
    for (const a of updated) db.put('studioAsset', a.id, a)
    db.put('storage', 'main', next)
    db.put('migration', String(Date.now()), verified)
  })
  return { next, updated, verified }
}
