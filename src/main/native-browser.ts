import {
  BrowserWindow,
  session,
  type DownloadItem,
  type Event as ElectronEvent,
  type Session,
  type WebContents,
} from 'electron'
import { setTimeout as delay } from 'node:timers/promises'
import { hltvURL, isChallenge } from './parsers'
import type { DownloadResolution, HLTVBrowser } from './browser'
import {
  isChallengeTitle,
  nativeNavigationAllowed,
  nativeResourceAllowed,
  probeSource,
  sameHltvPage,
} from './native-rules'

/** Independent persistent Chromium session owned by CS Demo Hub itself. */
export const NATIVE_HLTV_PARTITION = 'persist:hltv'
const VERIFICATION_TEXT = 'HLTV 需要网站验证，请在验证窗口中完成，关闭窗口可取消'
const PENDING_TEXT = 'HLTV 验证尚未完成，请完成验证后重试'
const PROBE_TIMEOUT_MS = 3_000
const PAGE_TEXT_TIMEOUT_MS = 5_000
const PAGE_FETCH_TIMEOUT_MS = 35_000
const COOKIE_FLUSH_TIMEOUT_MS = 2_500

export interface NativeOptions {
  partition?: string
  /** How long a challenge may auto-solve without showing a window. */
  silentWaitMs?: number
  /** How long to wait for page content before reporting a navigation failure. */
  navigationWaitMs?: number
  /** How long the user gets to finish an interactive website verification. */
  verificationWaitMs?: number
  log?: (message: string) => void
}

interface PageProbe {
  title: string
  href: string
  readyState: string
  challenge: boolean
  content: boolean
  bodyLength: number
}

interface PendingDownload {
  expected: string
  accept: (url: string) => void
}

export class NativeBrowserSource implements HLTVBrowser {
  private win?: BrowserWindow
  private boundSession?: Session
  private queue: Promise<unknown> = Promise.resolve()
  private last = 0
  private fastLast = 0
  private closed = false
  private generation = 0
  private documentGeneration = 0
  private readyGeneration = 0
  private lastNavigationCode = 0
  private probeRequest?: { path: string; promise: Promise<PageProbe | undefined> }
  private pendingDownload?: PendingDownload
  private lastLoadError = ''
  private partition: string
  private verbose = false
  verifying = false

  constructor(
    private status: (text: string, verifying: boolean) => void,
    private options: NativeOptions = {},
  ) {
    this.partition = options.partition ?? NATIVE_HLTV_PARTITION
    const envSilent = Number(process.env.CS_DEMO_NATIVE_SILENT_MS)
    if (options.silentWaitMs === undefined && Number.isFinite(envSilent) && envSilent > 0) {
      this.options = { ...options, silentWaitMs: envSilent }
    }
    this.verbose = process.env.CS_DEMO_NATIVE_DEBUG === '1'
  }

  private log(message: string): void {
    try {
      this.options.log?.(message)
    } catch {
      // Logging must never break data retrieval.
    }
  }

  private trace(message: string): void {
    if (this.verbose) this.log(`[native] ${message}`)
  }

  private get contents(): WebContents | undefined {
    const win = this.win
    return win && !win.isDestroyed() ? win.webContents : undefined
  }

  /** The window exists for the whole app session, hidden by default. */
  private ensureWindow(): BrowserWindow {
    if (this.closed) throw new Error('软件正在退出')
    const existing = this.win
    if (existing && !existing.isDestroyed()) return existing
    const win = new BrowserWindow({
      title: 'CS Demo Hub · HLTV',
      width: 1120,
      height: 820,
      show: false,
      skipTaskbar: true,
      autoHideMenuBar: true,
      backgroundColor: '#121518',
      webPreferences: {
        partition: this.partition,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        devTools: false,
        backgroundThrottling: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
      },
    })
    this.win = win
    this.documentGeneration = 0
    this.readyGeneration = 0
    this.lastNavigationCode = 0
    this.probeRequest = undefined
    this.log('已创建 HLTV 原生窗口（默认隐藏）')
    const contents = win.webContents
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.setAudioMuted(true)
    contents.on('will-attach-webview', (event) => event.preventDefault())
    contents.on('will-navigate', (event) => {
      if (!event.isMainFrame) return
      if (!nativeNavigationAllowed(event.url)) {
        this.options.log?.(`阻止 HLTV 窗口导航：${event.url}`)
        event.preventDefault()
      }
    })
    contents.on('will-redirect', (event) => {
      if (!event.isMainFrame) return
      if (!nativeNavigationAllowed(event.url)) {
        this.options.log?.(`阻止 HLTV 窗口重定向：${event.url}`)
        event.preventDefault()
      }
    })
    contents.on('did-navigate', (_event, url, httpResponseCode) => {
      this.documentGeneration++
      this.lastNavigationCode = httpResponseCode
      this.probeRequest = undefined
      this.trace(`did-navigate ${httpResponseCode} ${url}`)
    })
    contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (isMainFrame) {
        this.documentGeneration++
        this.probeRequest = undefined
        this.trace(`did-navigate-in-page ${url}`)
      }
    })
    contents.on('dom-ready', () => {
      this.readyGeneration++
      this.trace(`dom-ready title=${JSON.stringify(contents.getTitle())}`)
    })
    contents.on('did-finish-load', () => {
      this.readyGeneration++
      this.trace(`did-finish-load title=${JSON.stringify(contents.getTitle())}`)
    })
    contents.on('page-title-updated', (_event, title) => {
      this.trace(`page-title-updated ${JSON.stringify(title)}`)
    })
    contents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
      if (isMainFrame && code !== -3) this.lastLoadError = `${code} ${description} ${url}`
      if (isMainFrame) this.trace(`did-fail-load ${code} ${description} ${url}`)
    })
    contents.on('render-process-gone', () => {
      if (!win.isDestroyed()) win.destroy()
    })
    win.on('closed', () => {
      if (this.win === win) this.win = undefined
      if (this.verifying) {
        this.generation++
        this.verifying = false
        this.log('HLTV 验证窗口被关闭，本次验证取消')
        this.status('网站验证窗口已关闭，可点击刷新重试', false)
      }
      this.pendingDownload = undefined
      this.probeRequest = undefined
      this.unbindSession()
    })
    this.bindSession()
    return win
  }

  private bindSession(): void {
    if (this.boundSession) return
    const ses = session.fromPartition(this.partition)
    this.boundSession = ses
    ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    // HLTV's pages are heavily overloaded with third-party ad/tracking media.
    // Blocking those while keeping HLTV and Cloudflare verification resources
    // makes the hidden window answer its data probes much sooner.
    ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
      const allowed = nativeResourceAllowed(details.url)
      if (!allowed) this.trace(`blocked ${details.resourceType} ${details.url}`)
      callback({ cancel: !allowed })
    })
    ses.on('will-download', this.handleDownload)
  }

  private unbindSession(): void {
    const ses = this.boundSession
    if (!ses) return
    this.boundSession = undefined
    ses.removeListener('will-download', this.handleDownload)
  }

  /** Demo downloads are resolved through Chromium's own download pipeline. */
  private handleDownload = (event: ElectronEvent, item: DownloadItem): void => {
    const chain = item.getURLChain()
    const finalURL = chain.at(-1) || item.getURL()
    // The actual transfer is performed by downloads.ts with range support.
    event.preventDefault()
    const pending = this.pendingDownload
    if (!pending || !chain.includes(pending.expected)) return
    this.pendingDownload = undefined
    pending.accept(finalURL)
  }

  /**
   * A Cloudflare challenge can keep page JavaScript busy for a long time.
   * Never let one executeJavaScript call hold the request loop: reuse a single
   * outstanding probe, wait at most three seconds, and let the browser-level
   * document title drive the verification window in the meantime.
   */
  private async probe(path: string): Promise<PageProbe | undefined> {
    const contents = this.contents
    if (!contents) return undefined
    let request = this.probeRequest
    if (!request || request.path !== path) {
      let promise!: Promise<PageProbe | undefined>
      promise = contents
        .executeJavaScript(probeSource(path), false)
        .then(
          (value) => value as PageProbe,
          () => undefined,
        )
        .finally(() => {
          if (this.probeRequest?.promise === promise) this.probeRequest = undefined
        })
      request = { path, promise }
      this.probeRequest = request
    }
    return (await Promise.race([
      request.promise,
      delay(PROBE_TIMEOUT_MS).then(() => undefined),
    ])) as PageProbe | undefined
  }

  private async pageText(path: string): Promise<string> {
    const contents = this.contents
    if (!contents) throw new Error('网站验证窗口已关闭，可点击刷新重试')
    const read =
      path === '/search'
        ? contents.executeJavaScript(
            'document.querySelector("pre")?.textContent ?? document.body?.textContent ?? ""',
          )
        : contents.executeJavaScript('document.documentElement?.outerHTML ?? ""')
    const guarded = read.then(
      (value) => (typeof value === 'string' ? value : ''),
      () => '',
    )
    return (await Promise.race([
      guarded,
      delay(PAGE_TEXT_TIMEOUT_MS).then(() => ''),
    ])) as string
  }

  private async flushCookies(): Promise<void> {
    const flush = this.boundSession?.cookies.flushStore()
    if (!flush) return
    try {
      await Promise.race([flush.catch(() => undefined), delay(COOKIE_FLUSH_TIMEOUT_MS)])
    } catch {
      // Cookies are also flushed when the app closes normally.
    }
  }

  private async revealVerificationWindow(): Promise<void> {
    const win = this.win
    if (!win || win.isDestroyed()) throw new Error('网站验证窗口已关闭，可点击刷新重试')
    win.setSkipTaskbar(false)
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    this.verifying = true
    this.log(
      `HLTV 验证窗口显示：${this.contents?.getTitle() || '(无标题)'} ${this.contents?.getURL() ?? ''}`,
    )
  }

  private async hideWindow(): Promise<void> {
    const win = this.win
    if (!win || win.isDestroyed()) return
    win.setSkipTaskbar(true)
    for (let attempt = 0; attempt < 3 && win.isVisible(); attempt++) {
      win.hide()
      if (win.isVisible()) await delay(100)
    }
    if (win.isVisible()) throw new Error('HLTV 验证窗口未能隐藏，请重试；已有缓存仍保留')
  }

  /** Verification is done only once the real requested content is readable. */
  private async completeVerification(label: string): Promise<void> {
    if (!this.verifying) return
    await this.hideWindow()
    this.verifying = false
    this.log(`HLTV 验证完成，窗口已隐藏：${this.contents?.getURL() ?? ''}`)
    this.status(label, false)
    await this.flushCookies()
  }

  async show(): Promise<void> {
    if (!this.verifying) return
    await this.revealVerificationWindow()
  }

  async cancelVerification(): Promise<void> {
    if (!this.verifying) return
    this.log('用户取消 HLTV 验证')
    this.generation++
    this.verifying = false
    try {
      await this.hideWindow()
    } catch {
      // The pending operation will report the failure to the renderer.
    }
    this.status('', false)
  }

  private schedule<T>(label: string, fast: boolean, work: (generation: number) => Promise<T>): Promise<T> {
    const generation = this.generation
    const next = this.queue
      .catch(() => {})
      .then(async () => {
        if (this.closed) throw new Error('软件正在退出')
        if (generation !== this.generation) throw new Error('已取消本次 HLTV 请求')
        const wait = Math.max(0, (fast ? 120 : 3000) - (Date.now() - (fast ? this.fastLast : this.last)))
        if (wait) await delay(wait)
        this.status(label, this.verifying)
        try {
          const result = await work(generation)
          await this.completeVerification(label)
          return result
        } finally {
          if (fast) this.fastLast = Date.now()
          else this.last = Date.now()
          await this.finishRequest()
        }
      })
    this.queue = next
    return next
  }

  private async finishRequest(): Promise<void> {
    if (this.closed) return
    try {
      if (!this.verifying) await this.hideWindow()
    } catch {
      // A visible window is more important than masking the original error.
    }
    this.status(this.verifying ? PENDING_TEXT : '', this.verifying)
  }

  private async navigate(url: string, label: string, generation: number): Promise<string> {
    const target = new URL(hltvURL(url))
    const win = this.ensureWindow()
    const contents = win.webContents
    const startDocument = this.documentGeneration
    const startReady = this.readyGeneration
    this.lastLoadError = ''
    this.trace(`navigate ${target.href}`)
    // A download navigation rejects the load promise even though will-download
    // delivers the final URL, so rejections are only diagnostics here.
    void contents.loadURL(target.href).catch((error: Error) => {
      const message = String(error?.message || error)
      if (!/ERR_ABORTED/.test(message)) this.lastLoadError = message
    })
    return await this.waitForPage(target, label, generation, startDocument, startReady)
  }

  private async waitForPage(
    target: URL,
    label: string,
    generation: number,
    startDocument: number,
    startReady: number,
  ): Promise<string> {
    const path = target.pathname
    const started = Date.now()
    const silentWait = this.options.silentWaitMs ?? 20_000
    const navigationWait = this.options.navigationWaitMs ?? 45_000
    const verifyWait = this.options.verificationWaitMs ?? 180_000
    let challengeAt = 0
    let verifyDeadline = this.verifying ? Date.now() + verifyWait : 0
    let probedAt = 0
    let gateLoggedAt = 0
    while (!this.closed) {
      if (generation !== this.generation) throw new Error('网站验证已取消，可点击刷新重试')
      if (!this.contents) throw new Error('网站验证窗口已关闭，可点击刷新重试')
      const challenge = isChallengeTitle(this.contents.getTitle()) || this.lastNavigationCode === 403
      if (challenge) {
        if (!challengeAt) {
          challengeAt = Date.now()
          this.trace(
            `challenge-start title=${JSON.stringify(this.contents.getTitle())} code=${this.lastNavigationCode} url=${this.contents.getURL()}`,
          )
          if (!this.verifying) this.status('正在通过 HLTV 网站校验…', false)
        }
      } else {
        if (challengeAt) {
          challengeAt = 0
          this.trace(
            `challenge-clear title=${JSON.stringify(this.contents.getTitle())} code=${this.lastNavigationCode} url=${this.contents.getURL()}`,
          )
          if (!this.verifying) this.status(label, false)
        }
        // Do not inject JavaScript while Cloudflare is challenging the page.
        // A 403/challenge document must first become a healthy 2xx document,
        // then we wait for its DOM before asking for the parsed content.
        const healthyDocument =
          this.lastNavigationCode >= 200 && this.lastNavigationCode < 400
        const freshDocument =
          this.documentGeneration > startDocument && this.readyGeneration > startReady
        if (!(healthyDocument && freshDocument)) {
          if (Date.now() - gateLoggedAt >= 2000) {
            gateLoggedAt = Date.now()
            this.trace(
              `probe-gate title=${JSON.stringify(this.contents.getTitle())} code=${this.lastNavigationCode} doc=${this.documentGeneration}/${startDocument} ready=${this.readyGeneration}/${startReady}`,
            )
          }
        }
        if (healthyDocument && freshDocument && Date.now() - probedAt >= 500) {
          probedAt = Date.now()
          this.trace(
            `probe-start title=${JSON.stringify(this.contents.getTitle())} code=${this.lastNavigationCode} doc=${this.documentGeneration} ready=${this.readyGeneration}`,
          )
          const probe = await this.probe(path)
          this.trace(
            probe
              ? `probe-result challenge=${probe.challenge} content=${probe.content} body=${probe.bodyLength} title=${JSON.stringify(probe.title)} href=${probe.href}`
              : 'probe-result none',
          )
          if (probe?.challenge && !probe.content) {
            challengeAt = Date.now()
            if (!this.verifying) this.status('正在通过 HLTV 网站校验…', false)
          } else if (probe?.content && sameHltvPage(probe.href, target)) {
            const text = await this.pageText(path)
            this.trace(`content-ready length=${text.length}`)
            if (text) {
              await this.completeVerification(label)
              this.status(label, false)
              return text
            }
          }
        }
      }
      const now = Date.now()
      if (!this.verifying) {
        if (challengeAt && now - challengeAt >= silentWait) {
          verifyDeadline = now + verifyWait
          await this.revealVerificationWindow()
          this.status(VERIFICATION_TEXT, true)
        } else if (!challengeAt && now - started >= navigationWait) {
          const detail = this.lastLoadError ? `（${this.lastLoadError}）` : ''
          this.log(
            `HLTV 页面未加载完成：${this.contents?.getTitle() || '(无标题)'} ${this.contents?.getURL() ?? ''}${detail}`,
          )
          throw new Error(`HLTV 页面尚未加载到可读取内容，请稍后重试${detail}`)
        }
      } else if (now >= verifyDeadline) {
        this.log(
          `HLTV 验证超时，窗口保留：${this.contents?.getTitle() || '(无标题)'} ${this.contents?.getURL() ?? ''}`,
        )
        throw new Error('HLTV 网站验证未完成，请稍后重试；已有缓存仍可查看')
      }
      await delay(700)
    }
    throw new Error('软件正在退出')
  }

  private async fetchInPage(url: string, label: string, generation: number): Promise<string> {
    const target = hltvURL(url)
    const win = this.ensureWindow()
    const contents = win.webContents
    if (!/^https:\/\/www\.hltv\.org\//.test(contents.getURL())) {
      // First request in the window: navigate straight to the real endpoint.
      // An extra visit to the home page only creates another chance for a
      // website challenge before the actual query.
      return await this.navigate(url, label, generation)
    }
    if (!this.contents) throw new Error('网站验证窗口已关闭，可点击刷新重试')
    if (isChallengeTitle(contents.getTitle()) || this.lastNavigationCode === 403) {
      this.trace(
        `fetch-in-page needs navigation title=${JSON.stringify(contents.getTitle())} code=${this.lastNavigationCode}`,
      )
      return await this.navigate(url, label, generation)
    }
    this.trace(
      `fetch-in-page title=${JSON.stringify(contents.getTitle())} code=${this.lastNavigationCode} url=${contents.getURL()}`,
    )
    const request = contents
      .executeJavaScript(
        `(async (target) => {
          try {
            const response = await fetch(target, {
              signal: AbortSignal.timeout(25000),
              credentials: 'include',
              cache: 'no-store',
              headers: { accept: 'application/json, text/plain, */*' },
            });
            return { status: response.status, text: await response.text() };
          } catch (error) {
            return { status: -1, text: String(error) };
          }
        })(${JSON.stringify(target)})`,
      )
      .then(
        (value) => value as { status?: number; text?: string },
        () => undefined,
      )
    const result = (await Promise.race([
      request,
      delay(PAGE_FETCH_TIMEOUT_MS).then(() => undefined),
    ])) as { status?: number; text?: string } | undefined
    if (!result) {
      if (!this.contents) throw new Error('网站验证窗口已关闭，可点击刷新重试')
      this.trace('fetch-result none (timeout)')
      // A long-running challenge can block page JavaScript. A full navigation
      // gives the browser a fresh document and surfaces the challenge window.
      return await this.navigate(url, label, generation)
    }
    const status = typeof result.status === 'number' ? result.status : -1
    const text = typeof result?.text === 'string' ? result.text : ''
    this.trace(`fetch-result status=${status} challenge=${isChallenge(text)} length=${text.length}`)
    if (isChallenge(text)) return await this.navigate(url, label, generation)
    if (status === 403) {
      const current = await this.probe(new URL(contents.getURL()).pathname)
      const titleChallenge = isChallengeTitle(contents.getTitle())
      if (current ? current.challenge : titleChallenge) return await this.navigate(url, label, generation)
      throw new Error('HLTV 返回 403，请求过快或需要网站验证，请稍后重试')
    }
    if (status === 429) throw new Error('HLTV 返回 429，请求过快或需要网站验证，请稍后重试')
    if (status === -1) throw new Error('HLTV 连接中断或超时，请检查网络后重试')
    if (status < 200 || status >= 300) throw new Error(`HLTV 返回 ${status}，请稍后重试`)
    await this.completeVerification(label)
    return text
  }

  /**
   * Use Chromium's real download pipeline to discover the final archive URL.
   * This clears the challenge through the normal visible window when needed.
   */
  private async waitForDownload(
    target: URL,
    referer: string,
    label: string,
    generation: number,
  ): Promise<string> {
    await this.navigate(referer, label, generation)
    const contents = this.contents
    if (!contents) throw new Error('网站验证窗口已关闭，可点击刷新重试')
    let found = ''
    this.pendingDownload = {
      expected: target.href,
      accept: (url) => {
        found = url
      },
    }
    this.lastLoadError = ''
    void contents.loadURL(target.href).catch((error: Error) => {
      const message = String(error?.message || error)
      if (!/ERR_ABORTED|ERR_FAILED/.test(message)) this.lastLoadError = message
    })
    const started = Date.now()
    const silentWait = this.options.silentWaitMs ?? 20_000
    const navigationWait = this.options.navigationWaitMs ?? 45_000
    const verifyWait = this.options.verificationWaitMs ?? 180_000
    let challengeAt = 0
    let verifyDeadline = this.verifying ? Date.now() + verifyWait : 0
    try {
      while (!this.closed) {
        if (found) {
          this.trace(`download-found ${found}`)
          await this.completeVerification(label)
          this.status(label, false)
          return found
        }
        if (generation !== this.generation) throw new Error('网站验证已取消，可点击刷新重试')
        if (!this.contents) throw new Error('网站验证窗口已关闭，可点击刷新重试')
        // Only the browser-level title and HTTP status are inspected here.
        // No page JavaScript runs while a download challenge is being solved.
        const challenge =
          isChallengeTitle(this.contents.getTitle()) || this.lastNavigationCode === 403
        if (challenge) {
          if (!challengeAt) {
            challengeAt = Date.now()
            this.trace(
              `download-challenge-start title=${JSON.stringify(this.contents.getTitle())} code=${this.lastNavigationCode}`,
            )
          }
        } else {
          if (challengeAt) {
            this.trace(
              `download-challenge-clear title=${JSON.stringify(this.contents.getTitle())} code=${this.lastNavigationCode}`,
            )
          }
          challengeAt = 0
        }
        const now = Date.now()
        if (!this.verifying) {
          if (challengeAt && now - challengeAt >= silentWait) {
            verifyDeadline = now + verifyWait
            await this.revealVerificationWindow()
            this.status(VERIFICATION_TEXT, true)
          } else if (!challengeAt && now - started >= navigationWait) {
            this.log(
              `Demo 下载地址解析超时：${this.contents?.getTitle() || '(无标题)'} ${this.contents?.getURL() ?? ''}`,
            )
            throw new Error('无法解析 Demo 下载链接；可能需要重新验证，或源站尚未提供文件')
          }
        } else if (now >= verifyDeadline) {
          this.log(
            `HLTV 验证超时，窗口保留：${this.contents?.getTitle() || '(无标题)'} ${this.contents?.getURL() ?? ''}`,
          )
          throw new Error('HLTV 网站验证未完成，请稍后重试；已有缓存仍可查看')
        }
        await delay(700)
      }
      throw new Error('软件正在退出')
    } finally {
      this.pendingDownload = undefined
    }
  }

  async resolveDownload(url: string, referer: string): Promise<DownloadResolution> {
    const label = '正在解析 Demo 下载地址…'
    return await this.schedule(label, false, async (generation) => {
      let finalURL = url
      if (new URL(url).hostname === 'www.hltv.org') {
        const target = new URL(hltvURL(url))
        finalURL = await this.waitForDownload(target, referer, label, generation)
      }
      const parsed = new URL(finalURL)
      if (parsed.protocol !== 'https:' || !/(^|\.)hltv\.org$/i.test(parsed.hostname)) {
        throw new Error('Demo 下载地址不是受支持的 HLTV HTTPS 文件源')
      }
      const contents = this.contents
      if (!contents) throw new Error('网站验证窗口已关闭，可点击刷新重试')
      const cookies = await contents.session.cookies.get({ url: finalURL })
      const headers: Record<string, string> = {}
      if (cookies.length) headers.Cookie = cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; ')
      return { url: finalURL, headers }
    })
  }

  read(url: string, label = '正在读取 HLTV…'): Promise<string> {
    return this.schedule(label, false, (generation) => this.navigate(url, label, generation))
  }

  fetchText(url: string, label = '正在查询 HLTV…'): Promise<string> {
    return this.schedule(label, true, (generation) => this.fetchInPage(url, label, generation))
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    this.generation++
    this.verifying = false
    this.pendingDownload = undefined
    this.probeRequest = undefined
    const ses = this.boundSession
    this.unbindSession()
    const win = this.win
    this.win = undefined
    if (win && !win.isDestroyed()) win.destroy()
    if (ses) {
      try {
        await Promise.race([
          ses.cookies.flushStore().catch(() => undefined),
          delay(COOKIE_FLUSH_TIMEOUT_MS),
        ])
      } catch {
        // Best effort during shutdown.
      }
      ses.flushStorageData()
    }
    this.status('', false)
  }
}
