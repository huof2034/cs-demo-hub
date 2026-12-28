import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { hltvURL, isChallenge } from './parsers'
import { chromeWindow } from './chrome-window'

import { browserKind, detectBrowser, profilePath } from './browsers'
export { detectBrowser } from './browsers'
export interface DownloadResolution { url: string; headers: Record<string, string> }
/** The surface HLTV, player search and downloads need. Both the native Electron
 * window and the legacy Chrome/Edge source implement it. */
export interface HLTVBrowser {
  readonly verifying: boolean
  read(url: string, label?: string): Promise<string>
  fetchText(url: string, label?: string): Promise<string>
  resolveDownload(url: string, referer: string): Promise<DownloadResolution>
  show(): Promise<void>
  cancelVerification(): Promise<void>
  close(): Promise<void>
}
let cachedVersion = ''

/**
 * 读取本机 Chrome 版本，用来拼出普通窗口的 User-Agent。
 * 读取文件版本而不执行 chrome.exe，避免 Windows 上 --version 额外打开普通 Chrome。
 * 版本一致不保证网站一定接受无头会话；人工验证后保留原来的普通 Chrome 进程。
 */
export function chromeVersion(exe: string): string {
  if (cachedVersion) return cachedVersion
  try {
    const output = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-Item -LiteralPath '${exe.replace(/'/g, "''")}').VersionInfo.ProductVersion`], { encoding: 'utf8', windowsHide: true, timeout: 8_000 })
    cachedVersion = output.match(/\d+\.\d+\.\d+\.\d+/)?.[0] ?? ''
  } catch { cachedVersion = '' }
  return cachedVersion
}
export function browserUserAgent(exe: string): string {
  const version = chromeVersion(exe)
  return version ? `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version.split('.')[0]}.0.0.0 Safari/537.36` : ''
}
export interface LaunchOptions { headless?: boolean; userAgent?: string }
export function chromeArguments(profile: string, port: number, options: LaunchOptions = {}): string[] {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Chrome 调试端口必须是有效的非零端口')
  const args = [`--user-data-dir=${profile}`, '--remote-debugging-address=127.0.0.1', `--remote-debugging-port=${port}`, '--no-first-run', '--no-default-browser-check', '--window-size=1024,768', '--mute-audio']
  if (options.userAgent) args.push(`--user-agent=${options.userAgent}`)
  // 无头模式：日常取数完全没有窗口，屏幕和任务栏都看不到浏览器。
  if (options.headless) return [...args, '--headless=new', '--force-device-scale-factor=1', '--hide-scrollbars', 'about:blank']
  // 避免创建窗口时闪现，随后通过进程专属的 Win32 窗口操作彻底隐藏。
  return [...args, '--start-minimized', '--window-position=-32000,-32000', 'about:blank']
}
export async function allocateDebugPort(): Promise<number> {
  const server = createServer()
  const port = await new Promise<number>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', () => { const address = server.address(); if (!address || typeof address === 'string') reject(new Error('无法分配本地调试端口')); else resolve(address.port) }) })
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  return port
}
export class BrowserSource {
  browser?: Browser; context?: BrowserContext; page?: Page
  private child?: ChildProcess; private tail: Promise<unknown> = Promise.resolve(); private last = 0; private closed = false
  private fastLast = 0
  private generation = 0
  private visibility: 'hidden' | 'visible' | 'unknown' = 'unknown'
  /** headless：静默取数；window：可见窗口，只在确实需要人工验证时切换过去。 */
  private mode: 'headless' | 'window' = 'headless'
  verifying = false
  private get profile(): string { return profilePath(this.baseProfile, this.executable() || detectBrowser()) }
  constructor(private baseProfile: string, private executable: () => string, private status: (text: string, verifying: boolean) => void) {}
  changeBrowser(commit: () => void): Promise<void> {
    const next = this.tail.catch(() => {}).then(async () => {
      if (this.closed) throw new Error('软件正在退出')
      if (this.child) await this.stopChrome()
      if (this.closed) throw new Error('软件正在退出')
      this.verifying = false
      this.mode = 'headless'
      commit()
      this.status('', false)
    })
    this.tail = next
    return next
  }
  async start(): Promise<void> {
    if (this.closed) throw new Error('软件正在退出')
    if (this.browser?.isConnected() && this.page && !this.page.isClosed()) return
    if (this.child) await this.stopChrome()
    const exe = this.executable() || detectBrowser()
    if (!browserKind(exe) || !existsSync(exe)) throw new Error('未找到可用浏览器，请在设置中选择 Chrome 或 Microsoft Edge')
    await mkdir(this.profile, { recursive: true })
    await rm(join(this.profile, 'connection.json'), { force: true })
    const port = await allocateDebugPort()
    // Keep Edge in a single desktop session across navigation and user verification.
    if (browserKind(exe) === 'edge') this.mode = 'window'
    const headless = this.mode === 'headless'
    if (this.closed) throw new Error('软件正在退出')
    this.child = spawn(exe, chromeArguments(this.profile, port, { headless, userAgent: browserKind(exe) === 'chrome' ? browserUserAgent(exe) : undefined }), { windowsHide: true, stdio: 'ignore' })
    let spawnError: Error | undefined; this.child.once('error', e => { spawnError = e })
    let ready = false
    for (let i = 0; i < 100; i++) {
      if (spawnError) throw spawnError
      if (this.closed) { this.child?.kill(); throw new Error('软件正在退出') }
      if (this.child.exitCode !== null) throw new Error('专用浏览器已退出，请关闭软件专用的旧窗口后重试')
      try { const response = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(500) }); if (response.ok) { ready = true; break } } catch {}
      await delay(200)
    }
    if (!ready) { this.child.kill(); throw new Error('浏览器启动超时，请关闭软件专用的浏览器窗口后重试') }
    await writeFile(join(this.profile, 'connection.json'), JSON.stringify({ port, pid: this.child.pid }))
    if (this.closed) throw new Error('软件正在退出')
    this.browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
    this.context = this.browser.contexts()[0]
    this.page = this.context.pages()[0] ?? await this.context.newPage()
    this.page.setDefaultNavigationTimeout(45_000)
    this.visibility = 'unknown'
    if (!headless) await this.conceal()
  }
  /** 关闭当前浏览器进程，保留 mode，用于在无头与可见窗口之间切换。 */
  private async stopChrome(): Promise<void> {
    const child = this.child
    if (this.browser?.isConnected()) { try { const cdp = await this.browser.newBrowserCDPSession(); await cdp.send('Browser.close') } catch {} await this.browser.close().catch(() => {}) }
    this.browser = undefined; this.context = undefined; this.page = undefined
    this.visibility = 'unknown'
    await rm(join(this.profile, 'connection.json'), { force: true }).catch(() => {})
    if (child && child.exitCode === null && child.signalCode === null) await new Promise<void>(resolve => {
      const done = () => { clearTimeout(timer); child.off('exit', done); resolve() }
      const timer = setTimeout(done, 8_000)
      child.once('exit', done)
    })
    child?.unref(); if (this.child === child) this.child = undefined
    await delay(500)
  }
  /** 无头模式无法通过校验时，切到可见窗口让用户完成一次验证。 */
  private async useWindow(): Promise<void> {
    if (this.mode === 'window') return
    this.mode = 'window'
    await this.stopChrome()
    await this.start()
  }
  /** Keep the validated browser alive, but remove its window from both desktop and taskbar. */
  private async conceal(): Promise<void> {
    if (this.mode !== 'window' || this.visibility === 'hidden' || !this.child?.pid || !this.page || this.page.isClosed()) return
    for (let attempt = 0; attempt < 3; attempt++) {
      const state = await chromeWindow(this.child.pid, 'hide')
      if (this.closed || !this.page || this.page.isClosed()) return
      if (state.matched && !state.visible) { this.visibility = 'hidden'; return }
      await delay(150)
    }
    throw new Error('专用浏览器窗口未能隐藏，请重试；已有比赛缓存仍保留')
  }
  /** 仅在需要人工验证时把窗口移到屏幕内并置前；无头模式会先切换成可见窗口。 */
  private async reveal(): Promise<void> {
    if (this.mode === 'headless') { this.mode = 'window'; await this.stopChrome() }
    await this.start()
    const cdp = await this.context!.newCDPSession(this.page!)
    try {
      const { windowId } = await cdp.send('Browser.getWindowForTarget')
      // Restore before setting bounds: CDP rejects geometry changes while minimized.
      await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } })
      await cdp.send('Browser.setWindowBounds', { windowId, bounds: { left: 120, top: 80, width: 1120, height: 820 } })
      if (!this.child?.pid || !(await chromeWindow(this.child.pid, 'show')).visible) throw new Error('无法显示 HLTV 验证窗口，请重试')
      this.visibility = 'visible'
    } finally { await cdp.detach().catch(() => {}) }
    await this.page!.bringToFront()
  }
  async show(): Promise<void> { await this.reveal() }
  async cancelVerification(): Promise<void> {
    if (!this.verifying) return
    this.generation++
    await this.page?.close().catch(() => {})
    this.verifying = false
    this.status('', false)
  }
  private async finishRequest() {
    if (this.closed) return
    if (this.page?.isClosed()) {
      if (this.verifying) this.generation++
      this.verifying = false
    }
    try {
      if (!this.verifying) await this.conceal()
    } finally {
      this.status(this.verifying ? 'HLTV 验证尚未完成，请完成验证后重试' : '', this.verifying)
    }
  }
  run<T>(label: string, work: () => Promise<T>): Promise<T> {
    const generation = this.generation
    const next = this.tail.catch(() => {}).then(async () => {
      if (generation !== this.generation) throw new Error('已取消本次 HLTV 请求')
      if (this.closed) throw new Error('软件正在退出')
      await this.start()
      await delay(Math.max(0, 3000 - (Date.now() - this.last)))
      this.status(label, false)
      try { return await work() } finally {
        this.last = Date.now()
        await this.finishRequest()
      }
    })
    this.tail = next
    return next
  }
  private async goto(url: string) {
    try { return await this.page!.goto(hltvURL(url), { waitUntil: 'domcontentloaded' }) }
    catch (error) { if (this.closed) throw new Error('软件正在退出'); throw new Error(`HLTV 页面打开失败：${(error as Error).message}`) }
  }
  /**
   * 静默等待 Cloudflare 自动校验通过，期间不显示任何窗口。
   * 不要在这里刷新页面：校验通常 5～10 秒内自己完成，重新导航会把进度清零，反而逼出验证窗口。
   */
  private async waitSilently(limit: number): Promise<string> {
    const page = this.page!
    const deadline = Date.now() + limit
    let html = await page.content().catch(() => '')
    while (Date.now() < deadline && !this.closed) {
      await delay(700)
      if (page.isClosed() || this.closed) throw new Error('HLTV 浏览器已关闭')
      html = await page.content().catch(() => '')
      if (html && !isChallenge(html)) return html
    }
    return html
  }
  private async navigate(url: string): Promise<string> {
    if (this.closed || !this.page || this.page.isClosed()) throw new Error('HLTV 浏览器已关闭')
    let response = await this.goto(url)
    if (this.closed || !this.page || this.page.isClosed()) throw new Error('HLTV 浏览器已关闭')
    let html = await this.page.content()
    if (isChallenge(html)) {
      this.status('正在通过 HLTV 网站校验…', false)
      html = await this.waitSilently(this.mode === 'headless' ? 30_000 : 8_000)
    }
    if (isChallenge(html) && this.mode === 'headless') {
      // 无头仍被拦下才会出现可见窗口；用户完成验证后立刻隐藏，不再反复弹出。
      await this.useWindow()
      response = await this.goto(url)
      html = await this.waitSilently(8_000)
    }
    if (isChallenge(html)) {
      this.verifying = true
      await this.reveal()
      this.status('HLTV 需要网站验证，请在浏览器窗口中完成，关闭窗口可取消', true)
      const page = this.page!
      const deadline = Date.now() + 180_000
      while (Date.now() < deadline && !this.closed) {
        if (page.isClosed() || !this.verifying) throw new Error('网站验证已取消，可点击刷新重试')
        await delay(1000)
        html = await page.content().catch(() => '')
        if (html && !isChallenge(html)) break
      }
      if (this.closed || page.isClosed() || !this.verifying) throw new Error('网站验证已取消，可点击刷新重试')
      if (!html || isChallenge(html)) throw new Error('网站验证未完成，请稍后重试；已有缓存仍可查看')
    }
    // Challenge redirects can briefly expose a blank, non-challenge document.
    // Wait for the destination's actual content before returning its HTML.
    await this.page!.waitForFunction((requestedPath: string) => {
      const body = document.body?.innerText ?? ''
      if (/Just a moment|Attention Required|请稍候|请稍等/i.test(document.title)) return false
      if (requestedPath === '/results') return !!document.querySelector('.results-holder, .results-all, .results-sublist, .result-con') || /No results found|No matches found|No results with the chosen filters/i.test(body)
      if (requestedPath === '/search') { try { const data = JSON.parse(document.querySelector('pre')?.textContent || body); return Array.isArray(data) || typeof data === 'object' && data !== null } catch { return false } }
      if (requestedPath === '/events/archive') return !!document.querySelector('a.small-event') || /No events|No results/i.test(body)
      if (requestedPath === '/events') return !!document.querySelector('a.ongoing-event, .ongoing-events-holder') || /No events/i.test(body)
      if (requestedPath.startsWith('/events/')) return !!document.querySelector('.event-hub-title, .eventname, .event-header-component h1')
      if (requestedPath.startsWith('/matches/')) return !!document.querySelector('.teamsBox')
      return document.readyState !== 'loading' && body.length > 0
    }, new URL(url, 'https://www.hltv.org').pathname, { timeout: 45_000, polling: 250 }).catch(async () => {
      if (response?.status() === 429) await delay(15_000)
      throw new Error(response && response.status() >= 400 ? `HLTV 返回 ${response.status()}，页面尚未完成验证或加载，请重试` : 'HLTV 页面尚未加载到可读取内容，请稍后重试')
    })
    html = await this.page!.content()
    this.verifying = false
    await this.conceal()
    if (new URL(this.page!.url()).pathname === '/search') return await this.page!.locator('pre').count() ? await this.page!.locator('pre').first().innerText() : await this.page!.locator('body').innerText()
    return html
  }
  read(url: string, label = '正在读取 HLTV…'): Promise<string> { return this.run(label, () => this.navigate(url)) }
  /**
   * 轻量请求：在已通过验证的页面内用 fetch 读取，保持同一 Chrome 会话与 Cookie，
   * 但不走整页导航，也不用等导航冷却。用于搜索接口这类小请求。
   */
  fetchText(url: string, label = '正在查询 HLTV…'): Promise<string> {
    // Share the browser-operation queue with navigation so a search cannot hide an
    // active verification window or race a switch from headless to windowed Chrome.
    const generation = this.generation
    const next = this.tail.catch(() => {}).then(async () => {
      if (generation !== this.generation) throw new Error('已取消本次 HLTV 请求')
      if (this.closed) throw new Error('软件正在退出')
      await this.start()
      await delay(Math.max(0, 120 - (Date.now() - this.fastLast)))
      this.status(label, false)
      try {
        const page = this.page!
        if (!/^https:\/\/www\.hltv\.org\//.test(page.url())) await page.goto(hltvURL('/'), { waitUntil: 'domcontentloaded' })
        const result = await page.evaluate(async (target: string) => {
          try {
            const response = await fetch(target, { signal: AbortSignal.timeout(25000), credentials: 'include', cache: 'no-store', headers: { accept: 'application/json, text/plain, */*' } })
            return { status: response.status, text: await response.text() }
          } catch (error) { return { status: -1, text: String(error) } }
        }, hltvURL(url))
        if (isChallenge(result.text) || (result.status === 403 && isChallenge(await page.content()))) return await this.navigate(url)
        if (result.status === 403 || result.status === 429) throw new Error(`HLTV 返回 ${result.status}，请求过快或需要网站验证，请稍后重试`)
        if (result.status === -1) throw new Error('HLTV 连接中断或超时，请检查网络后重试')
        if (result.status < 200 || result.status >= 300) throw new Error(`HLTV 返回 ${result.status}，请稍后重试`)
        return result.text
      } finally {
        this.fastLast = Date.now()
        await this.finishRequest()
      }
    })
    this.tail = next
    return next as Promise<string>
  }
  async resolveDownload(url: string, referer: string): Promise<DownloadResolution> {
    return this.run('正在解析 Demo 下载地址…', async () => {
      let finalURL = url
      if (new URL(url).hostname === 'www.hltv.org') {
        await this.navigate(referer)
        const page = this.page!
        // Browsers emit the real redirected archive URL before any archive is saved.
        const downloadPromise = page.waitForEvent('download', { timeout: 45_000 })
        const cdp = await this.context!.newCDPSession(page)
        const probeDir = join(this.profile, 'download-probe')
        await mkdir(probeDir, { recursive: true })
        await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: probeDir, eventsEnabled: true })
        try {
          const navigation = page.goto(hltvURL(url), { waitUntil: 'domcontentloaded' }).catch(() => null)
          const download = await downloadPromise
          finalURL = download.url(); await download.cancel(); await navigation
        } catch {
          throw new Error('无法解析 Demo 下载链接；可能需要重新验证，或源站尚未提供文件')
        } finally { await cdp.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => {}); await cdp.detach(); await rm(probeDir, { recursive: true, force: true }) }
      }
      const parsed = new URL(finalURL)
      if (parsed.protocol !== 'https:' || !/(^|\.)hltv\.org$/.test(parsed.hostname)) throw new Error('Demo 下载地址不是受支持的 HLTV HTTPS 文件源')
      const cookies = await this.context!.cookies(finalURL)
      // Chromium manages its own User-Agent and validates referrers. Supplying
      // Referer as an arbitrary header is rejected by Electron's network layer.
      const headers: Record<string, string> = {}
      if (cookies.length) headers.Cookie = cookies.map(c => `${c.name}=${c.value}`).join('; ')
      return { url: finalURL, headers }
    })
  }
  async close(): Promise<void> {
    this.closed = true
    await this.stopChrome()
  }
}
