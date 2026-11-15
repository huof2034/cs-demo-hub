import type { UpdateState } from '../shared/types'

export interface UpdateDriver {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  allowPrerelease: boolean
  allowDowngrade: boolean
  on(event: string, listener: (...args: any[]) => void): unknown
  checkForUpdates(): Promise<unknown>
  downloadUpdate(): Promise<unknown>
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void
}

/** The renderer receives plain state only; feed URLs and installer paths stay in main. */
export class Updates {
  private value: UpdateState
  private checking?: Promise<UpdateState>
  private downloading?: Promise<UpdateState>
  constructor(private driver: UpdateDriver, enabled: boolean, private changed: () => void, private log: (error: unknown) => void) {
    this.value = { status: enabled ? 'idle' : 'disabled' }
    driver.autoDownload = false
    driver.autoInstallOnAppQuit = false
    driver.allowPrerelease = false
    driver.allowDowngrade = false
    driver.on('checking-for-update', () => this.set({ status: 'checking' }))
    driver.on('update-available', info => this.set({ status: 'available', version: info.version, checkedAt: Date.now() }))
    driver.on('update-not-available', () => this.set({ status: 'latest', checkedAt: Date.now() }))
    driver.on('download-progress', p => this.set({ ...this.value, status: 'downloading', percent: Math.max(0, Math.min(100, p.percent)), transferred: p.transferred, total: p.total }))
    driver.on('update-downloaded', info => this.set({ status: 'downloaded', version: info.version, percent: 100 }))
    driver.on('error', error => this.fail(error))
  }
  get state(): UpdateState { return { ...this.value } }
  private set(value: UpdateState): void { this.value = value; this.changed() }
  private fail(error: unknown): void {
    this.log(error)
    this.set({ status: 'error', version: ['downloading', 'error'].includes(this.value.status) ? this.value.version : undefined, message: '更新暂时不可用，请检查网络后重试。', checkedAt: Date.now() })
  }
  async check(): Promise<UpdateState> {
    if (['disabled', 'downloading', 'downloaded'].includes(this.value.status)) return this.state
    if (this.checking) return this.checking
    this.set({ status: 'checking' })
    this.checking = (async () => { try { await this.driver.checkForUpdates() } catch (e) { this.fail(e) } finally { this.checking = undefined } return this.state })()
    return this.checking
  }
  async download(): Promise<UpdateState> {
    if (this.downloading) return this.downloading
    if (this.value.status === 'downloaded') return this.state
    if (!this.value.version || !['available', 'error'].includes(this.value.status)) throw new Error('请先检查更新，确认有可用的新版本')
    this.set({ status: 'downloading', version: this.value.version, percent: 0 })
    this.downloading = (async () => { try { await this.driver.downloadUpdate() } catch (e) { this.fail(e) } finally { this.downloading = undefined } return this.state })()
    return this.downloading
  }
  assertReady(): void { if (this.value.status !== 'downloaded') throw new Error('更新尚未下载完成') }
  install(): void { this.assertReady(); this.driver.quitAndInstall(true, true) }
}
