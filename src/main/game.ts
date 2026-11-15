import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { existsSync } from 'node:fs'
import { copyFile, link, mkdir, readFile, readdir, rm, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import { freeBytes, isCS2Demo, isWithin } from './archive'
import type { DemoFile, Settings } from '../shared/types'

const exec = promisify(execFile)
const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))
let launchGraceUntil = 0
let launching = false
export function demoLaunchTarget(file: DemoFile, gamePath: string): { directory: string; path: string; filename: string; command: string } {
  const directory = join(gamePath, 'game', 'csgo')
  const hash = createHash('sha256').update(file.id).digest('hex').slice(0, 16)
  const filename = `csdh_m${file.matchId}_${hash}.dem`
  return { directory, path: join(directory, filename), filename, command: `playdemo "${filename}"` }
}
/**
 * CS2 启动参数。`+playdemo` 只有在 `-insecure` 下才会被引擎真正执行：
 * 安全模式（VAC）下引擎只记录一条 DELAYED COMMAND，随后进入主菜单便不再播放；
 * 实测同一文件、同一台机器，加 `-insecure` 后 3 秒即进入回放（2026-11-15）。
 * `-novid` 跳过启动动画，缩短等待。
 */
export function launchArguments(demoPath: string): string[] { return ['-insecure', '-novid', '+playdemo', demoPath] }
export function isManagedRootDemo(name: string): boolean { return /^csdh_m\d+_[a-f0-9]{16}\.dem$/.test(name) }
export async function detectGame(settings: Settings): Promise<Settings> {
  let steamPath = settings.steamPath
  if (!existsSync(steamPath)) {
    try { const { stdout } = await exec('reg.exe', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], { windowsHide: true }); const dir = stdout.match(/SteamPath\s+REG_SZ\s+(.+)/i)?.[1].trim(); if (dir) steamPath = join(dir, 'steam.exe') } catch {}
    if (!existsSync(steamPath)) steamPath = 'C:\\Program Files (x86)\\Steam\\steam.exe'
  }
  const roots: string[] = []
  if (existsSync(steamPath)) {
    const root = steamPath.replace(/[\\/]steam\.exe$/i, ''); roots.push(root)
    try { const vdf = await readFile(join(root, 'steamapps', 'libraryfolders.vdf'), 'utf8'); for (const m of vdf.matchAll(/"path"\s*"([^"]+)"/g)) roots.push(m[1].replace(/\\\\/g, '\\')) } catch {}
  }
  let gamePath = settings.gamePath
  if (!existsSync(join(gamePath, 'game', 'bin', 'win64', 'cs2.exe'))) {
    for (const root of roots) { try { const manifest = await readFile(join(root, 'steamapps', 'appmanifest_730.acf'), 'utf8'); const dir = manifest.match(/"installdir"\s*"([^"]+)"/)?.[1]; if (dir) { const candidate = join(root, 'steamapps', 'common', dir); if (existsSync(join(candidate, 'game', 'bin', 'win64', 'cs2.exe'))) { gamePath = candidate; break } } } catch {} }
  }
  return { ...settings, steamPath: existsSync(steamPath) ? steamPath : '', gamePath: existsSync(join(gamePath, 'game', 'bin', 'win64', 'cs2.exe')) ? gamePath : '' }
}
export async function gameRunning(): Promise<boolean> { try { const { stdout } = await exec('tasklist.exe', ['/FI', 'IMAGENAME eq cs2.exe', '/FO', 'CSV', '/NH'], { windowsHide: true }); return /"cs2\.exe"/i.test(stdout) } catch { throw new Error('无法检测 CS2 运行状态，请稍后重试') } }
export async function steamRunning(): Promise<boolean> { try { const { stdout } = await exec('tasklist.exe', ['/FI', 'IMAGENAME eq steam.exe', '/FO', 'CSV', '/NH'], { windowsHide: true }); return /"steam\.exe"/i.test(stdout) } catch { return false } }
/**
 * 直接启动 cs2.exe 需要 Steam 已运行（Steam 提供登录态）。Steam 未运行时会尝试拉起，
 * 并等待它真正起来；超时则给出可操作提示，不谎报播放成功。
 */
export async function ensureSteam(steamPath: string): Promise<void> {
  if (await steamRunning()) return
  try { spawn(steamPath, [], { detached: true, stdio: 'ignore' }).unref() } catch { throw new Error('Steam 未运行且无法自动启动，请手动打开 Steam 并登录后重试') }
  for (let attempt = 0; attempt < 45; attempt++) {
    await sleep(2000)
    if (await steamRunning()) { await sleep(6000); return }
  }
  throw new Error('Steam 启动超时，请手动打开并登录 Steam 后重试')
}
async function startCS2(exe: string, demoPath: string): Promise<void> {
  const child = spawn(exe, launchArguments(demoPath), { detached: true, windowsHide: false, stdio: 'ignore', cwd: dirname(exe) })
  await new Promise<void>((resolve, reject) => { child.once('error', reject); child.once('spawn', () => resolve()) })
  const earlyExit = await new Promise<number | undefined>(resolve => {
    const timer = setTimeout(() => resolve(undefined), 5000)
    child.once('exit', code => { clearTimeout(timer); resolve(code ?? -1) })
  })
  if (earlyExit !== undefined) throw new Error(`CS2 启动后立即退出（退出码 ${earlyExit}）。请确认 Steam 已登录并可正常启动游戏；也可等游戏手动打开后，在控制台执行下方命令。`)
  child.unref()
}
export async function playDemo(file: DemoFile, settings: Settings): Promise<{ command: string; started: boolean; message: string }> {
  const cs2 = join(settings.gamePath, 'game', 'bin', 'win64', 'cs2.exe')
  if (!existsSync(settings.steamPath) || !existsSync(cs2)) throw new Error('未找到有效的 Steam/CS2，请在设置中重新检测或指定路径')
  if (!existsSync(file.path)) throw new Error('Demo 文件已被移动或删除')
  if (!await isCS2Demo(file.path)) throw new Error('这不是有效的 CS2 Demo 文件')
  const { directory: folder, path: target, command } = demoLaunchTarget(file, settings.gamePath)
  await mkdir(folder, { recursive: true })
  if (!existsSync(target)) { try { await link(file.path, target) } catch { if ((await stat(file.path)).size + 256 * 1024 ** 2 > await freeBytes(folder)) throw new Error('游戏所在磁盘空间不足，无法暂存 Demo'); await copyFile(file.path, target) } }
  if (await gameRunning()) return { command, started: false, message: 'CS2 正在运行。请先退出游戏，再点击播放；也可复制命令在游戏控制台执行。' }
  if (launching) throw new Error('正在启动 CS2，请稍候再试')
  launching = true
  try {
    await ensureSteam(settings.steamPath)
    launchGraceUntil = Date.now() + 120_000
    try { await startCS2(cs2, target) }
    catch (error) { launchGraceUntil = 0; throw error }
  } finally { launching = false }
  return { command, started: true, message: '已启动 CS2 并请求加载回放，通常数秒后进入比赛画面，底部出现回放控制条。此次启动为观赛模式（已关闭 VAC），看完回放请退出游戏重新打开，再进行匹配。' }
}
export async function cleanStaging(gamePath: string, isRunning: () => Promise<boolean> = gameRunning): Promise<void> {
  if (!gamePath || Date.now() < launchGraceUntil || await isRunning()) return
  const root = join(gamePath, 'game', 'csgo')
  if (existsSync(root)) for (const name of await readdir(root)) { const target = join(root, name); if (isManagedRootDemo(name) && isWithin(root, target)) await rm(target, { force: true }) }
  const folder = join(gamePath, 'game', 'csgo', 'replays', 'cs-demo-hub')
  if (!existsSync(folder)) return
  for (const name of await readdir(folder)) { const target = join(folder, name); if (/^m\d+_[a-f0-9]{16}\.dem$/.test(basename(target)) && isWithin(folder, target)) await rm(target, { force: true }) }
}
