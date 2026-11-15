import { ArrowDownToLine, Check, CircleAlert, ExternalLink, LoaderCircle, RefreshCw, RotateCw } from 'lucide-react'
import type { UpdateState } from '../../shared/types'

type Props = { update: UpdateState; version: string; notify: (message: string) => void; compact?: boolean }
export function UpdatePanel({ update, version, notify, compact = false }: Props) {
  const busy = update.status === 'checking' || update.status === 'downloading'
  const call = (fn: () => Promise<unknown>) => { void fn().catch(e => notify((e as Error).message)) }
  const messages: Record<UpdateState['status'], string> = {
    idle: '启动时自动检查，下载和安装由你决定。', disabled: '开发模式不检查更新，请使用 Windows 安装版。',
    checking: '正在检查新版本…', available: `新版本 v${update.version} 已发布`, latest: '当前已是最新版本',
    downloading: `正在下载 v${update.version} · ${Math.floor(update.percent ?? 0)}%`,
    downloaded: `v${update.version} 已下载，可以重启安装`, error: update.message || '更新检查失败，请稍后重试。'
  }
  const action = update.status === 'downloaded'
    ? <button className="button primary" onClick={() => call(() => window.hub.installUpdate())}><RotateCw size={15} />重启安装</button>
    : update.status === 'available' || update.status === 'error' && update.version
      ? <button className="button primary" onClick={() => call(() => window.hub.downloadUpdate())}><ArrowDownToLine size={15} />{update.status === 'error' ? '重试下载' : '下载更新'}</button>
      : !compact && <button className="button" disabled={busy || update.status === 'disabled'} onClick={() => call(() => window.hub.checkUpdate())}><RefreshCw size={15} className={update.status === 'checking' ? 'spin' : ''} />检查更新</button>
  const icon = busy ? <LoaderCircle size={18} className="spin" /> : update.status === 'error' ? <CircleAlert size={18} /> : update.status === 'latest' || update.status === 'downloaded' ? <Check size={18} /> : <ArrowDownToLine size={18} />
  return <section className={compact ? 'update-notice' : 'settings-panel update-panel'} aria-label="软件更新" aria-live="polite">
    {!compact && <h2><RefreshCw size={18} />软件更新<span className="update-current">当前 v{version}</span></h2>}
    <div className="update-line">{compact && icon}<div><strong>{messages[update.status]}</strong>{!compact && <p>更新保留队伍、下载记录和 Demo 文件。</p>}</div><div className="update-actions">{action}{!compact && <button className="text-button" onClick={() => call(() => window.hub.openReleases())}>版本记录<ExternalLink size={13} /></button>}</div></div>
    {update.status === 'downloading' && <div className="progress-track" role="progressbar" aria-label="更新下载进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(update.percent ?? 0)}><div style={{ width: `${update.percent ?? 0}%` }} /></div>}
  </section>
}
