import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, open, readdir, realpath, rename, rm, stat, statfs } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { mapFromName } from './parsers'
import type { DemoFile } from '../shared/types'

export function sevenZipPath(): string {
  const packaged = process.resourcesPath && join(process.resourcesPath, '7zip', '7z.exe')
  if (packaged && existsSync(packaged)) return packaged
  return process.resourcesPath ? resolve(__dirname, '../../resources/7zip/7z.exe') : resolve('resources/7zip/7z.exe')
}
export function checkArchivePath(name: string): void {
  if (!name || isAbsolute(name) || /^[a-z]:/i.test(name) || name.includes(':') || name.includes('\0') || name.split(/[\\/]/).some(x => x === '..' || /[ .]$/.test(x) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(x))) throw new Error('压缩包包含不安全的文件路径')
}
export function isWithin(base: string, target: string): boolean { const r = relative(resolve(base), resolve(target)); return r !== '' && !r.startsWith('..') && !isAbsolute(r) }
export async function freeBytes(dir: string): Promise<number> { const s = await statfs(dir); return Number(s.bavail) * Number(s.bsize) }
async function command(args: string[]): Promise<string> {
  return new Promise((res, rej) => {
    const p = spawn(sevenZipPath(), args, { windowsHide: true }); let out = ''; let err = ''
    p.stdin.end()
    p.stdout.on('data', x => { out += x.toString(); if (out.length > 8_000_000) { p.kill(); rej(new Error('压缩包条目过多')) } }); p.stderr.on('data', x => { err += x.toString() })
    p.on('error', rej); p.on('close', code => code === 0 ? res(out) : rej(new Error(`解压组件返回 ${code}：${err.slice(-300) || out.slice(-300)}`)))
  })
}
export async function isCS2Demo(path: string): Promise<boolean> { const f = await open(path, 'r'); try { const b = Buffer.alloc(8); await f.read(b, 0, 8, 0); return b.subarray(0, 7).toString() === 'PBDEMS2' } finally { await f.close() } }
export async function extractDemos(archive: string, directory: string, taskId: string, matchId: number): Promise<DemoFile[]> {
  const destination = join(directory, 'demos'); await mkdir(destination, { recursive: true })
  if (archive.toLowerCase().endsWith('.dem')) {
    if (!await isCS2Demo(archive)) throw new Error('文件不是有效的 CS2 Demo（可能是旧版 CS:GO Demo 或下载失败）')
    const s = await stat(archive); return [{ id: randomUUID(), taskId, matchId, name: relative(directory, archive), path: archive, bytes: s.size, map: mapFromName(archive) }]
  }
  const listing = await command(['l', '-slt', '-sccUTF-8', '--', archive])
  const entries = listing.split('----------').slice(1).join('----------').split(/\r?\n\r?\n/).map(block => Object.fromEntries(block.split(/\r?\n/).map(line => line.match(/^([^=]+?) = (.*)$/)).filter((x): x is RegExpMatchArray => !!x).map(x => [x[1].trim(), x[2]]))).filter(e => e.Path)
  for (const e of entries) { checkArchivePath(e.Path); if (e['Symbolic Link'] || e['Hard Link'] || /L|(?:^|\s)l[rwxstST-]{9}/.test(e.Attributes ?? e.Mode ?? '')) throw new Error('压缩包包含链接，拒绝解压'); if (e.Encrypted === '+') throw new Error('首版不支持加密的 Demo 压缩包') }
  const files = entries.filter(e => /\.dem$/i.test(e.Path) && e.Folder !== '+')
  if (!files.length) throw new Error('压缩包中没有找到 .dem 文件')
  if (files.length > 200) throw new Error('压缩包中 Demo 数量异常')
  const needed = files.reduce((sum, e) => sum + Number(e.Size || 0), 0)
  if (needed + 512 * 1024 ** 2 > await freeBytes(directory)) throw new Error('磁盘空间不足，无法解压 Demo')
  const staging = join(directory, '.extracting'); await rm(staging, { recursive: true, force: true }); await mkdir(staging)
  try {
    await command(['x', '-y', '-spd', '-sccUTF-8', `-o${staging}`, '--', archive, ...files.map(f => f.Path)])
    const result: DemoFile[] = []
    for (const e of files) {
      const source = resolve(staging, e.Path); const actual = await realpath(source)
      if (!isWithin(staging, actual) || !await isCS2Demo(actual)) throw new Error('解压文件不是安全有效的 CS2 Demo')
      const name = e.Path.replace(/\\/g, '/').split('/').pop()!; const fileId = randomUUID(); const target = join(destination, `${fileId.slice(0, 8)}-${name}`)
      await rename(source, target)
      const s = await stat(target); let map = mapFromName(name)
      if (!map) { const f = await open(target, 'r'); try { const b = Buffer.alloc(65536); await f.read(b, 0, b.length, 0); map = mapFromName(b.toString('latin1')) } finally { await f.close() } }
      result.push({ id: fileId, taskId, matchId, name, path: target, bytes: s.size, map })
    }
    return result
  } catch (e) { for (const item of await readdir(destination)) { if (isWithin(directory, join(destination, item))) await rm(join(destination, item), { force: true }) } throw e }
  finally { await rm(staging, { recursive: true, force: true }) }
}
