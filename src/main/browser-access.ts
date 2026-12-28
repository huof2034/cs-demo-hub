import type { BrowserMode } from '../shared/types'
import type { DownloadResolution, HLTVBrowser } from './browser'
import { BrowserSource } from './browser'
import { NativeBrowserSource } from './native-browser'

export interface BrowserAccessOptions {
  baseProfile: string
  executable: () => string
  mode: () => BrowserMode
  status: (text: string, verifying: boolean) => void
  log?: (message: string) => void
}

interface ActiveSource {
  mode: BrowserMode
  source: HLTVBrowser
  token: symbol
}

/**
 * Selects the software-native Electron window or one of the legacy Chrome/Edge
 * sources. All data requests share one queue so a search cannot hide or replace
 * an open website-verification window.
 */
export class BrowserAccess implements HLTVBrowser {
  private active?: ActiveSource
  private queue: Promise<unknown> = Promise.resolve()
  private generation = 0
  private closed = false

  constructor(private options: BrowserAccessOptions) {}

  get verifying(): boolean {
    return this.active?.source.verifying ?? false
  }

  private create(): ActiveSource {
    const mode = this.options.mode()
    const token = Symbol('hltv-browser')
    const status = (text: string, verifying: boolean) => {
      if (this.active?.token === token) this.options.status(text, verifying)
    }
    const source: HLTVBrowser =
      mode === 'native'
        ? new NativeBrowserSource(status, { log: this.options.log })
        : new BrowserSource(this.options.baseProfile, this.options.executable, status)
    const active = { mode, source, token }
    this.active = active
    return active
  }

  private current(): ActiveSource {
    if (this.closed) throw new Error('软件正在退出')
    return this.active ?? this.create()
  }

  private schedule<T>(work: (source: HLTVBrowser, generation: number) => Promise<T>): Promise<T> {
    const generation = this.generation
    const next = this.queue
      .catch(() => {})
      .then(async () => {
        if (this.closed) throw new Error('软件正在退出')
        if (generation !== this.generation) throw new Error('已取消本次 HLTV 请求')
        return await work(this.current().source, generation)
      })
    this.queue = next
    return next
  }

  read(url: string, label?: string): Promise<string> {
    return this.schedule((source) => source.read(url, label))
  }

  fetchText(url: string, label?: string): Promise<string> {
    return this.schedule((source) => source.fetchText(url, label))
  }

  resolveDownload(url: string, referer: string): Promise<DownloadResolution> {
    return this.schedule((source) => source.resolveDownload(url, referer))
  }

  async show(): Promise<void> {
    if (this.active?.source.verifying) await this.active.source.show()
  }

  async cancelVerification(): Promise<void> {
    if (!this.active?.source.verifying) return
    this.generation++
    await this.active.source.cancelVerification()
  }

  /** Change the saved Chrome/Edge executable without changing the access mode. */
  changeBrowser(commit: () => void): Promise<void> {
    return this.schedule(async (source) => {
      if (this.active?.mode === 'native') {
        commit()
      } else if (source instanceof BrowserSource) {
        await source.changeBrowser(commit)
      } else {
        commit()
      }
      this.options.status('', false)
    })
  }

  /** Switch between software-native access and the legacy Chrome/Edge paths. */
  switchMode(mode: BrowserMode, commit: () => void): Promise<void> {
    return this.schedule(async () => {
      const old = this.active
      if (old && old.mode !== mode) {
        this.active = undefined
        await old.source.close().catch(() => {})
      }
      commit()
      this.options.status('', false)
    })
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    this.generation++
    const active = this.active
    this.active = undefined
    if (active) await active.source.close().catch(() => {})
    this.options.status('', false)
  }
}
