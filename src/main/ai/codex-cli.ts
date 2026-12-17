import { execFile } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { win32 } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
async function storeLocation(env: NodeJS.ProcessEnv) {
  // Resolve the current user's registered package on each launch. Store upgrades
  // change the versioned directory, and DeskBox does not inherit Codex's PATH.
  const ps = win32.join(env.SystemRoot || 'C:\\Windows', 'System32\\WindowsPowerShell\\v1.0\\powershell.exe')
  const query = [
    '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)',
    "Get-AppxPackage -Name OpenAI.Codex -ErrorAction Stop | Where-Object PackageFamilyName -eq 'OpenAI.Codex_2p2nqsd0c76g0' | Select-Object -First 1 -ExpandProperty InstallLocation",
  ].join('; ')
  const { stdout } = await run(ps, ['-NoProfile', '-NonInteractive', '-Command', query], {
    env,
    windowsHide: true,
    timeout: 8000,
    encoding: 'utf8',
  })
  return stdout.trim()
}

export async function resolveCodexCli(
  env: NodeJS.ProcessEnv,
  lookup = storeLocation,
  isFile = async (file: string) =>
    stat(file).then(
      (s) => s.isFile(),
      () => false,
    ),
) {
  // Use an explicit path, never a bare executable name in the temporary working directory.
  const search = env.Path ?? env.PATH ?? ''
  for (const part of search.split(';')) {
    const dir = part.trim().replace(/^"(.*)"$/, '$1')
    if (!/^[a-z]:[\\/]/i.test(dir)) continue
    const exe = win32.join(dir, 'codex.exe')
    if (await isFile(exe)) return exe
  }
  const root = await lookup(env).catch(() => {
    throw Error('PATH 中没有 Codex CLI，且无法查询 Windows 应用安装位置。请检查 PowerShell 和 Codex 安装。')
  })
  if (!/^[a-z]:[\\/]/i.test(root))
    throw Error('未找到 Codex，请安装 Codex 桌面应用或将 codex.exe 所在目录加入 PATH。')
  const exe = win32.join(root, 'app', 'resources', 'codex.exe')
  if (!(await isFile(exe))) throw Error('已找到 Codex 桌面应用，但无法访问内置 CLI，请检查应用安装。')
  return exe
}
