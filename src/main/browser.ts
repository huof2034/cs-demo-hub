import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { hltvURL, isChallenge } from './parsers'

export function detectBrowser(): string {
  return ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'].find(existsSync) ?? ''
}
export function chromeArguments(profile: string, port: number): string[] {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Chrome 调试端口必须是有效的非零端口')
  return [`--user-data-dir=${profile}`, '--remote-debugging-address=127.0.0.1', `--remote-debugging-port=${port}`, '--no-first-run', '--no-default-browser-check', '--start-minimized', 'about:blank']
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
  verifying = false
  constructor(private profile: string, private executable: () => string, private status: (text: string, verifying: boolean) => void) {}
  async start(): Promise<void> {
    if (this.browser?.isConnected() && this.page && !this.page.isClosed()) return
    if (this.closed) throw new Error('软件正在退出')
    const exe = this.executable() || detectBrowser()
    if (!exe || !existsSync(exe)) throw new Error('未找到 Chrome，请安装 Chrome 或在设置中指定路径')
    await mkdir(this.profile, { recursive: true })
    await rm(join(this.profile, 'connection.json'), { force: true })
    const port = await allocateDebugPort()
    this.child = spawn(exe, chromeArguments(this.profile, port), { windowsHide: true, stdio: 'ignore' })
    let spawnError: Error | undefined; this.child.once('error', e => { spawnError = e })
    let ready = false
    for (let i = 0; i < 100; i++) {
      if (spawnError) throw spawnError
      if (this.closed) { this.child.kill(); throw new Error('软件正在退出') }
      if (this.child.exitCode !== null) throw new Error('Chrome 已退出，请关闭软件专用的旧窗口后重试')
      try { const response = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(500) }); if (response.ok) { ready = true; break } } catch {}
      await delay(200)
    }
    if (!ready) { this.child.kill(); throw new Error('浏览器启动超时，请关闭软件专用的浏览器窗口后重试') }
    await writeFile(join(this.profile, 'connection.json'), JSON.stringify({ port, pid: this.child.pid }))
    this.browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
    this.context = this.browser.contexts()[0]
    this.page = this.context.pages()[0] ?? await this.context.newPage()
    this.page.setDefaultNavigationTimeout(45_000)
    await this.minimize()
  }
  private async minimize(): Promise<void> {
    try { const cdp = await this.context!.newCDPSession(this.page!); const { windowId } = await cdp.send('Browser.getWindowForTarget'); await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'minimized' } }); await cdp.detach() } catch {}
  }
  async show(): Promise<void> {
    await this.start()
    try { const cdp = await this.context!.newCDPSession(this.page!); const { windowId } = await cdp.send('Browser.getWindowForTarget'); await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } }); await cdp.detach() } catch {}
    await this.page!.bringToFront()
  }
  run<T>(label: string, work: () => Promise<T>): Promise<T> {
    const next = this.tail.catch(() => {}).then(async () => {
      if (this.closed) throw new Error('软件正在退出')
      await this.start()
      await delay(Math.max(0, 3000 - (Date.now() - this.last)))
      this.status(label, false)
      try { return await work() } finally { this.last = Date.now(); this.verifying = false; this.status('', false) }
    })
    this.tail = next
    return next
  }
  private async navigate(url: string): Promise<string> {
    const page = this.page!
    const response = await page.goto(hltvURL(url), { waitUntil: 'domcontentloaded' })
    let html = await page.content()
    const challenged = isChallenge(html)
    if (challenged) {
      this.verifying = true; this.status('HLTV 需要网站验证，请在浏览器窗口中完成；关闭窗口可取消', true)
      await this.show()
      const deadline = Date.now() + 180_000
      while (Date.now() < deadline && !this.closed) {
        if (page.isClosed()) throw new Error('网站验证已取消，可点击刷新重试')
        await delay(1000)
        html = await page.content().catch(() => '')
        if (html && !isChallenge(html)) break
      }
      if (!html || isChallenge(html)) throw new Error('网站验证未完成，请稍后重试；已有缓存仍可查看')
    }
    // Challenge redirects can briefly expose a blank, non-challenge document.
    // Wait for the destination's actual content before returning its HTML.
    await page.waitForFunction((requestedPath: string) => {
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
    html = await page.content()
    if (challenged) { this.verifying = false; await this.minimize() }
    if (new URL(page.url()).pathname === '/search') return await page.locator('pre').count() ? await page.locator('pre').first().innerText() : await page.locator('body').innerText()
    return html
  }
  read(url: string, label = '正在读取 HLTV…'): Promise<string> { return this.run(label, () => this.navigate(url)) }
  async resolveDownload(url: string, referer: string): Promise<{ url: string; headers: Record<string, string> }> {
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
    if (this.browser?.isConnected()) { try { const cdp = await this.browser.newBrowserCDPSession(); await cdp.send('Browser.close') } catch {} await this.browser.close().catch(() => {}) }
    await rm(join(this.profile, 'connection.json'), { force: true }).catch(() => {})
    this.child?.unref(); this.child = undefined
  }
}
