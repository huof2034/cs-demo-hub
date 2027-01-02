import { BrowserWindow, screen } from 'electron'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { svg } from './input-hud'
import { overlayAt, readInputs } from './inputs'
import { capture } from './record'
import { gameRunning, ensureSteam } from '../game'
import type { Settings } from '../../shared/types'

export async function replay(
  source: string,
  cfg: Settings,
  scripts: string,
  root: string,
  tools: string,
  signal: AbortSignal,
  notify: (s: string) => void,
) {
  await mkdir(root, { recursive: true })
  const data = await readInputs(scripts, root, source, signal)
  if (!data.size) throw Error('这份 Demo 没有可关联选手的操作记录，可以使用普通播放。')
  await ensureSteam(cfg.steamPath)
  if (await gameRunning()) throw Error('请先退出已有的 CS2')
  const panel = new BrowserWindow({
    show: false,
    frame: false,
    focusable: false,
    transparent: true,
    skipTaskbar: true,
    resizable: false,
    hasShadow: false,
    width: 338,
    height: 161,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  })
  try {
    panel.setAlwaysOnTop(true, 'screen-saver')
    panel.setIgnoreMouseEvents(true)
    await panel.loadURL(
      'data:text/html;charset=utf-8,' +
        encodeURIComponent(
          `<!doctype html><meta charset=utf-8><style>body{margin:0;overflow:hidden}svg{display:block;width:100%}</style><body></body>`,
        ),
    )
    let focused = false,
      enabled = true,
      previous = '',
      viewed = false
    const show = () => {
      if (!panel.isDestroyed()) {
        if (focused && enabled && viewed) {
          if (!panel.isVisible()) panel.showInactive()
        } else panel.hide()
      }
    }
    notify('正在打开专业复盘 · F9 切换键鼠显示')
    await capture(
      {
        mode: 'review',
        game: cfg.gamePath,
        source,
        home: join(root, 'movie'),
        output: join(root, 'movie'),
        script: join(scripts, 'session.js'),
        hlae: join(tools, 'hlae'),
        width: 1600,
        height: 900,
        rate: 64,
        fps: 60,
        clips: [],
      },
      (m) => {
        if (panel.isDestroyed()) return
        if (m.type === 'bounds') {
          const [x, y, w, h] = m.rect
          if (![x, y, w, h].every(Number.isFinite) || w < 200 || h < 160) return
          const bounds = screen.screenToDipRect(null, {
            x: x + Math.round((w * 46) / 1920),
            y: y + Math.round((h * 694) / 1080),
            width: Math.round((w * 338) / 1920),
            height: Math.round((h * 161) / 1080),
          })
          panel.setBounds(bounds)
          focused = true
        } else if (m.type === 'unfocused') focused = false
        else if (m.type === 'toggle') {
          enabled = m.watching
          viewed = false
        } else if (m.type === 'watch') {
          const hud = overlayAt(data.get(m.id), m.t, 64)
          viewed = !!hud
          const json = JSON.stringify(hud ? svg(hud) : '')
          if (json !== previous) {
            previous = json
            void panel.webContents
              .executeJavaScript('document.body.innerHTML=' + json + ';void 0')
              .catch(() => {})
          }
        } else return
        show()
      },
      signal,
    )
  } finally {
    if (!panel.isDestroyed()) panel.destroy()
  }
}
