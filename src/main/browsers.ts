import { statSync } from 'node:fs'
import { win32 } from 'node:path'
import type { BrowserKind, BrowserPaths } from '../shared/types'

const locations = {
  chrome: 'Google/Chrome/Application/chrome.exe',
  edge: 'Microsoft/Edge/Application/msedge.exe',
}

export function browserKind(exe: string): BrowserKind | undefined {
  if (!exe || !win32.isAbsolute(exe)) return
  const name = win32.basename(exe).toLowerCase()
  return name === 'msedge.exe' ? 'edge' : name === 'chrome.exe' ? 'chrome' : undefined
}

export function profilePath(base: string, exe: string): string {
  return browserKind(exe) === 'edge' ? base + '-edge' : base
}

export function findBrowsers(
  saved = '',
  custom: BrowserPaths = {},
  exists = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false,
  roots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA],
): BrowserPaths {
  const result: BrowserPaths = {}
  for (const kind of ['chrome', 'edge'] as const) {
    const candidates = [saved, custom[kind], ...roots.map((root) => root && win32.join(root, locations[kind]))]
    const path = candidates.find((p) => p && browserKind(p) === kind && exists(p))
    if (path) result[kind] = path
  }
  return result
}

export function detectBrowser(saved = '', paths = findBrowsers(saved)): string {
  return paths[browserKind(saved) ?? 'chrome'] || paths.chrome || paths.edge || ''
}
