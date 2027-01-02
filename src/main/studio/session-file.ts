import { open, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'

// CS2 may terminate in the Valve splash screen before the first WebSocket
// message if the +mirv_script_load argument contains non-ASCII characters.
// The profile, Demo source and output can keep their original Unicode paths.
export function scriptPaths(token: string, roots: string[]) {
  if (!/^[a-f0-9]{32}$/.test(token)) throw Error('无效的录制会话')
  return [...new Set(roots.filter(Boolean).map((root) => join(root, token + '.js')))].filter(
    (path) => path.length < 240 && !/[^\x20-\x7e]|[";]/.test(path),
  )
}

export async function stageScript(token: string, contents: string, roots: string[]) {
  for (const path of scriptPaths(token, roots)) {
    let handle
    try {
      handle = await open(path, 'wx', 0o600)
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (code && ['EACCES', 'EPERM', 'EROFS', 'ENOENT', 'ENOTDIR', 'ENAMETOOLONG'].includes(code)) continue
      throw err
    }
    try {
      try {
        await handle.writeFile(contents, 'utf8')
      } finally {
        await handle.close()
      }
      return path
    } catch (err) {
      await unlink(path).catch(() => {})
      throw err
    }
  }
  throw Error(
    '找不到可写的英文短路径用于加载录制脚本。请在存储管理中将录制缓存移到如 D:\\CSDH，原录像和成片目录可保留中文。',
  )
}

export function sessionRoots(home: string, hlae: string, stage: string) {
  return [home, tmpdir(), dirname(hlae), dirname(stage), dirname(process.execPath)]
}
