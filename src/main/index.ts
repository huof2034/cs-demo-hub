import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {searchPros,playerHistory} from './players'
import { Studio } from './studio'
import { protocol, app, BrowserWindow, clipboard, dialog, ipcMain, nativeTheme, shell } from 'electron'
import { existsSync } from 'node:fs'
import { appendFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Store } from './db'
import { BrowserAccess } from './browser-access'
import { browserKind, detectBrowser, findBrowsers } from './browsers'
import { stableHltvUserAgent } from './native-rules'
import { HLTV } from './hltv'
import { Downloads } from './downloads'
import { cleanStaging, detectGame, playDemo } from './game'
import { Library } from './library'
import { rank, teamIndex, eventIndex } from './suggest'
import { DEFAULT_RETENTION_DAYS, clampRetention } from './retention'
import electronUpdater from 'electron-updater'
import { Updates } from './updates'
import type { AppState, BrowserMode, DemoFile, DownloadTask, Match, Team } from '../shared/types'

protocol.registerSchemesAsPrivileged([{scheme:'studio-media',privileges:{standard:true,secure:true,stream:true,supportFetchAPI:true}}])
// Background retrieval must continue when the main window is minimized or
// covered. Chromium otherwise suspends the hidden HLTV renderer, so its data
// probe stops answering even though the session and page are healthy.
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-background-timer-throttling')
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
let studio:Studio
let promptActive=false
async function confirmStudio(message:string,detail:string):Promise<boolean>{
  const host=window
  if(!host||host.isDestroyed()||promptActive)return false
  const wc=host.webContents
  promptActive=true
  const id=randomUUID()
  return new Promise<boolean>(resolve=>{
    const cancel=()=>finish(false)
    const finish=(ok:boolean)=>{
      clearTimeout(timer)
      ipcMain.off('studio:answer',answer)
      wc.off('destroyed',cancel)
      wc.off('did-start-loading',cancel)
      promptActive=false
      if(!wc.isDestroyed())wc.send('studio:prompt',null)
      resolve(ok)
    }
    const answer=(evt:Electron.IpcMainEvent,key:string,ok:boolean)=>{
      if(evt.sender===wc&&evt.senderFrame===wc.mainFrame&&key===id)finish(ok===true)
    }
    const timer=setTimeout(cancel,300000)
    ipcMain.on('studio:answer',answer)
    wc.once('destroyed',cancel)
    wc.once('did-start-loading',cancel)
    if(host.isMinimized())host.restore()
    host.show()
    wc.send('studio:prompt',{id,message,detail})
  })
}
app.setName('CS Demo Hub')
app.setPath('userData', join(app.getPath('appData'), 'CS Demo Hub'))
if (process.env.CS_DEMO_TEST_DATA) app.setPath('userData', resolve(process.env.CS_DEMO_TEST_DATA))
let window: BrowserWindow | undefined; let store: Store; let source: BrowserAccess; let hltv: HLTV; let downloads: Downloads; let library: Library
let activity = ''; let verification = false; let busyCount = 0; let quitting = false; let closing = false
let activeEventId: number | undefined
let updates: Updates
const timers: NodeJS.Timeout[] = []
let browsers: AppState['browsers'] = {}
function normalizedBrowserMode(value: unknown): BrowserMode {
  return value === 'chrome' || value === 'edge' || value === 'native' ? value : 'native'
}
async function selectNative(): Promise<AppState> {
  if (source.verifying && busyCount) throw new Error('请先完成验证或关闭专用验证窗口，再切换浏览器')
  if (normalizedBrowserMode(store.settings.browserMode) !== 'native') {
    await source.switchMode('native', () => {
      store.settings = { ...store.settings, browserMode: 'native' }
      hltv.clearSearchCache()
    })
  }
  changed()
  return state()
}
async function selectBrowser(path: string, kind: 'chrome' | 'edge'): Promise<AppState> {
  if (!existsSync(path)) throw new Error('未找到所选浏览器，请重新选择 chrome.exe 或 msedge.exe')
  if (source.verifying && busyCount) throw new Error('请先完成验证或关闭专用验证窗口，再切换浏览器')
  const mode = normalizedBrowserMode(store.settings.browserMode)
  if (mode === kind) {
    if (store.settings.browserPath !== path) {
      await source.changeBrowser(() => {
        const s = store.settings
        store.settings = { ...s, browserPath: path, browserPaths: { ...s.browserPaths, ...browsers, [kind]: path } }
        hltv.clearSearchCache()
      })
    }
  } else {
    await source.switchMode(kind, () => {
      const s = store.settings
      store.settings = { ...s, browserMode: kind, browserPath: path, browserPaths: { ...s.browserPaths, ...browsers, [kind]: path } }
      hltv.clearSearchCache()
    })
  }
  browsers = findBrowsers(path, store.settings.browserPaths)
  changed()
  return state()
}
async function chooseBrowser(path: string): Promise<AppState> {
  const kind = browserKind(path)
  if (!kind || !existsSync(path)) throw new Error('请选择 chrome.exe 或 msedge.exe')
  return selectBrowser(path, kind)
}
function tutorialWanted(): boolean {
  if (process.env.CS_DEMO_TEST_DATA && process.env.CS_DEMO_SHOW_TUTORIAL !== '1') return false
  return store.settings.tutorialSeenVersion !== app.getVersion()
}
function state(): AppState { return { browsers, settings: store.settings, recent: store.recent, events: store.events, downloads: store.tasks.map(t => ({ ...t, files: t.files.map(f => ({ ...f, inProject:studio.inProject(t.matchId), kept:studio.storage.keep&&studio.inProject(t.matchId), missing: !existsSync(f.path) })) })), refresh: store.refresh, activity, verification, busy: busyCount > 0 || !!activity, version: app.getVersion(), update: updates.state, tutorial: tutorialWanted() } }
function changed(): void { if (!closing && store && window && !window.isDestroyed()) window.webContents.send('hub:state', state()) }
function log(error: unknown): void { try { const dir = join(app.getPath('userData'), 'logs'); mkdirSync(dir, { recursive: true }); appendFileSync(join(dir, 'app.log'), `${new Date().toISOString()} ${(error as Error)?.stack || error}\n`) } catch {} }
function note(text: string): void { try { const dir = join(app.getPath('userData'), 'logs'); mkdirSync(dir, { recursive: true }); appendFileSync(join(dir, 'app.log'), `${new Date().toISOString()} ${text}\n`) } catch {} }
function debugNote(text: string): void { if (process.env.CS_DEMO_NATIVE_DEBUG === '1') note(text) }
function integer(value: unknown): number { if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) throw new Error('无效的编号'); return value }
function query(value: unknown): string { if (typeof value !== 'string' || value.trim().length < 2 || value.length > 100) throw new Error('请输入 2–100 个字符进行搜索'); return value.trim() }
function fileById(value: unknown): DemoFile { if (typeof value !== 'string') throw new Error('无效的文件编号'); const file = store.tasks.flatMap(t => t.files).find(f => f.id === value); if (!file) throw new Error('Demo 文件不存在'); return file }
function register(name: string, fn: (...args: any[]) => unknown): void {
  ipcMain.handle(`hub:${name}`, async (event, ...args) => {
    if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('请求来源不受信任')
    if (closing) throw new Error('软件正在退出')
    try { return await fn(...args) } catch (e) { log(e); throw new Error((e as Error).message) }
  })
}
async function work<T>(fn: () => Promise<T>): Promise<T> { busyCount++; changed(); try { return await fn() } finally { busyCount--; changed() } }
// Only fixed HLTV URLs constructed by main-process handlers are allowed here.
function openWebsite(url: string): Promise<void> {
  const path = store.settings.browserPath
  if (!browserKind(path) || !existsSync(path)) return shell.openExternal(url)
  return new Promise((resolve, reject) => {
    const child = spawn(path, [url], { stdio: 'ignore', detached: true })
    child.once('error', reject)
    child.once('spawn', () => { child.unref(); resolve() })
  })
}
function autoRefresh() { return !process.env.CS_DEMO_NO_AUTO_REFRESH && store.settings.autoRefresh !== false }
function handlers(): void {
  register('studio',(command,value)=>{
    if(command==='repairLibrary')return work(async()=>{
      const missing=library.missing()
      if(!missing.length)throw Error('未发现可清理的记录，请检查下载盘是否已连接')
      if(await confirmStudio('移除 '+missing.length+' 条失效记录？','仅移除文件已不存在的本地库记录。不会删除任何文件。若只是暂时断开磁盘，请取消。')){
        await library.remove(missing.map(f=>f.id),'missing')
        changed()
      }
      return state()
    })
    if(command==='pros')return work(()=>searchPros(source,query(value)))
    if(command==='playerHistory')return work(async()=>{const rows=await playerHistory(source,integer(value));return rows.map(m=>store.saveMatch(m))})
    if(command==='storage')return studio.call(command,value).finally(changed)
    return studio.call(command,value)
  })
  register('state', () => state())
  register('dismissTutorial', () => {
    store.settings = { ...store.settings, tutorialSeenVersion: app.getVersion() }
    changed()
    return state()
  })
  register('refresh', () => work(async () => { await hltv.refreshRecent(); return state() }))
  register('cachedMatches', (kind, q) => {
    if (kind !== 'team' && kind !== 'event') throw new Error('请选择战队或赛事')
    const term = query(q).toLowerCase()
    return store.all<Match>('match').filter(m => (kind === 'team' ? [m.team1.name,m.team2.name] : [m.event.name])
      .some(name => name.toLowerCase().includes(term))).sort((a,b)=>b.date-a.date)
  })
  register('openResults', (kind, id) => {
    const params = new URLSearchParams({gameType:'CS2'})
    if (kind !== undefined) {
      if (kind !== 'team' && kind !== 'event') throw new Error('请选择战队或赛事')
      params.set(kind, String(integer(id)))
    }
    return openWebsite('https://www.hltv.org/results?' + params)
  })
  register('historyMatches', (kind, id, page) => work(() => hltv.historyMatches(kind, integer(id), integer(page))))
  register('historyTargets', (kind, q) => work(() => hltv.historyTargets(kind, query(q))))
  register('setAutoRefresh', enabled => {
    if (typeof enabled !== 'boolean') throw new Error('无效的刷新选项')
    store.settings = { ...store.settings, autoRefresh: enabled }
    changed()
    return state()
  })
  register('setBrowser', kind => {
    if (kind !== 'chrome' && kind !== 'edge') throw new Error('无效的浏览器类型')
    const path = findBrowsers(store.settings.browserPath, store.settings.browserPaths)[kind as 'chrome' | 'edge']
    if (!path) throw new Error('未找到浏览器，请手动选择路径')
    return selectBrowser(path, kind)
  })
  register('setBrowserMode', mode => {
    if (mode === 'native') return selectNative()
    if (mode !== 'chrome' && mode !== 'edge') throw new Error('无效的浏览器类型')
    const kind = mode as 'chrome' | 'edge'
    const path = findBrowsers(store.settings.browserPath, store.settings.browserPaths)[kind]
    if (!path) throw new Error('未找到浏览器，请手动选择路径')
    return selectBrowser(path, kind)
  })
  register('searchTeams', q => work(() => hltv.searchTeams(query(q))))
  register('follow', (team: Team, enabled: boolean) => {
    const id = integer(team?.id); const name = typeof team.name === 'string' ? team.name.slice(0, 100).trim() : ''; if (!name || typeof enabled !== 'boolean') throw new Error('无效的队伍信息')
    const s = store.settings; s.followedTeams = s.followedTeams.filter(t => t.id !== id)
    if (enabled) s.followedTeams.push({ id, name, logo: typeof team.logo === 'string' && team.logo.startsWith('https://') ? team.logo : undefined })
    store.settings = s; changed(); if (enabled && autoRefresh()) void work(() => hltv.refreshRecent()).catch(log); return state()
  })
  register('events', (kind: string, offset = 0, year?: number, month?: number) => work(async () => {
    if (!['ongoing', 'past'].includes(kind) || !Number.isSafeInteger(offset) || offset < 0 || offset > 100_000) throw new Error('无效的赛事分页参数')
    if (year !== undefined && (!Number.isInteger(year) || year < 2023 || year > new Date().getFullYear())) throw new Error('年份超出 CS2 赛事范围')
    if (month !== undefined && (!year || !Number.isInteger(month) || month < 1 || month > 12)) throw new Error('无效月份')
    return hltv.events(kind as 'ongoing' | 'past', offset, year, month)
  }))
  register('searchEvents', q => work(() => hltv.searchEvents(query(q))))
  register('suggest', (kind: unknown, value: unknown) => {
    if (kind !== 'teams' && kind !== 'events') throw new Error('无效的联想类型')
    const text = typeof value === 'string' ? value.trim() : ''
    if (text.length < 1 || text.length > 60) return []
    const matches = store.all<Match>('match')
    return rank(kind === 'teams' ? teamIndex(matches, store.settings.followedTeams) : eventIndex(matches, store.events), text, 8)
  })
  register('deleteFiles', async (ids: unknown) => {
    if (!Array.isArray(ids) || !ids.length || ids.length > 500 || ids.some(id => typeof id !== 'string')) throw new Error('无效的删除请求')
    const selected = [...new Set(ids as string[])].map(id => library.locate(id)).filter((found): found is NonNullable<typeof found> => Boolean(found))
    if (!selected.length) throw new Error('选中的 Demo 已不存在，请刷新后重试')
    const size = selected.reduce((sum, found) => sum + (Number(found.file.bytes) || 0), 0)
    const r = await dialog.showMessageBox(window!, { type: 'warning', title: '删除本地 Demo', message: `删除选中的 ${selected.length} 个 Demo？`, detail: `共 ${(size / 1024 ** 2).toFixed(1)} MB。文件会从磁盘删除且无法恢复；收藏只影响自动清理，手动删除仍会生效。`, buttons: ['取消', '删除'], defaultId: 0, cancelId: 0 })
    if (r.response !== 1) return state()
    const result = await library.remove(selected.map(found => found.file.id))
    note(`手动删除：${result.files} 个 Demo，${(result.bytes / 1024 ** 2).toFixed(1)} MB`)
    changed(); return state()
  })
  register('favoriteFile', (id: unknown, favorite: unknown) => {
    if (typeof id !== 'string' || typeof favorite !== 'boolean') throw new Error('无效的收藏请求')
    library.favorite(id, favorite); changed(); return state()
  })
  register('setRetention', (days: unknown) => {
    const value = clampRetention(days)
    store.settings = { ...store.settings, retentionDays: value }; changed()
    void cleanupLibrary().catch(log)
    return state()
  })
  register('event', (id: number, force = false) => work(async () => { activeEventId = integer(id); return hltv.event(id, force === true) }))
  register('detail', id => work(() => hltv.detail(integer(id))))
  register('eventForMatch', id => work(async () => { const result = await hltv.eventForMatch(integer(id)); activeEventId = result.event.id; return result }))
  register('download', (id, index) => work(async () => {
    if (!store.settings.libraryDir) await chooseDirectory()
    if (!store.settings.libraryDir) return state()
    if (!Number.isSafeInteger(index) || index < 0 || index > 50) throw new Error('无效的下载源')
    downloads.add(await hltv.detail(integer(id)), index); return state()
  }))
  register('task', async (id, action) => {
    if (typeof id !== 'string' || !['pause', 'resume', 'cancel', 'retry', 'delete'].includes(action)) throw new Error('无效的下载操作')
    if (action === 'delete') { const t = store.get<DownloadTask>('task', id); if (!t) throw new Error('任务不存在'); if(t.files.some(f=>studio.protected(f.path)))throw Error('录像正在被工坊引用或分析'); const r = await dialog.showMessageBox(window!, { type: 'warning', title: '删除 Demo', message: `删除 ${t.matchLabel} 的下载文件与记录？`, detail: '此操作只删除该任务管理的文件，无法撤销。', buttons: ['保留', '删除'], defaultId: 0, cancelId: 0 }); if (r.response !== 1) return state() }
    if(action==='delete'){
      const t=store.get<DownloadTask>('task',id)
      if(t?.state==='completed'&&t.files.length){await library.remove(t.files.map(f=>f.id));changed();return state()}
    }
    await downloads.action(id, action); return state()
  })
  register('chooseDirectory', async () => { await chooseDirectory(); return state() })
  register('choosePath', async kind => {
    if (!['steamPath', 'gamePath', 'browserPath'].includes(kind)) throw new Error('无效的路径类型')
    const r = await dialog.showOpenDialog(window!, { title: kind === 'gamePath' ? '选择 CS2 根目录（包含 game 子目录）' : kind === 'steamPath' ? '选择 steam.exe' : '选择 chrome.exe 或 msedge.exe', properties: kind === 'gamePath' ? ['openDirectory'] : ['openFile'], ...(kind === 'gamePath' ? {} : { filters: [{ name: '可执行文件', extensions: ['exe'] }] }) })
    if (!r.canceled) {
      const p = r.filePaths[0]
      if (kind === 'browserPath') return chooseBrowser(p)
      if (kind === 'gamePath' ? !existsSync(join(p, 'game', 'bin', 'win64', 'cs2.exe')) : !/[\\/]steam\.exe$/i.test(p)) throw new Error('选择的路径无效，请检查文件或目录')
      store.settings = { ...store.settings, [kind]: p }
      changed()
    }
    return state()
  })
  register('detect', async () => {
    const { gamePath, steamPath } = await detectGame(store.settings)
    const detected = findBrowsers(store.settings.browserPath, store.settings.browserPaths)
    const fallback = detectBrowser(store.settings.browserPath, detected)
    if (store.settings.gamePath !== gamePath || store.settings.steamPath !== steamPath) {
      store.settings = { ...store.settings, gamePath, steamPath }
    }
    if (fallback !== store.settings.browserPath) {
      await source.changeBrowser(() => {
        const s = store.settings
        store.settings = { ...s, browserPath: fallback, browserPaths: { ...s.browserPaths, ...detected } }
      })
    } else if (JSON.stringify(detected) !== JSON.stringify(store.settings.browserPaths ?? {})) {
      store.settings = { ...store.settings, browserPaths: { ...store.settings.browserPaths, ...detected } }
    }
    browsers = findBrowsers(store.settings.browserPath, store.settings.browserPaths)
    changed()
    return state()
  })
  register('play', async id => { const result = await playDemo(fileById(id), store.settings); if (!result.started) clipboard.writeText(result.command); return result })
  register('openFile', id => { const file = fileById(id); if (!existsSync(file.path)) throw new Error('文件已被移动或删除'); shell.showItemInFolder(file.path) })
  register('openHLTV', id => { const m = store.match(integer(id)); if (!m) throw new Error('比赛不存在'); return openWebsite(`https://www.hltv.org/matches/${m.id}/match`) })
  register('showVerification', () => source.verifying && source.show())
  register('cancelVerification', () => source.cancelVerification())
  register('checkUpdate', () => updates.check())
  register('downloadUpdate', () => updates.download())
  register('openReleases', () => shell.openExternal('https://github.com/huof2034/cs-demo-hub/releases/latest'))
  register('installUpdate', async () => {
    if(studio.busy||studio.editorBusy||studio.maintaining||studio.importing)throw Error('请等待工坊任务完成')
    updates.assertReady()
    if (downloads.working) {
      const r = await dialog.showMessageBox(window!, { type: 'question', title: '重启并安装更新', message: '安装更新需要退出软件', detail: '下载将暂停，解压会在完成后退出。更新后可以继续下载，已保存的 Demo 和设置会保留。', buttons: ['稍后安装', '暂停并安装'], defaultId: 0, cancelId: 0 })
      if (r.response !== 1) return
    }
    await shutdown(true)
  })
}
async function chooseDirectory(): Promise<void> { const r = await dialog.showOpenDialog(window!, { title: '选择 Demo 保存目录', properties: ['openDirectory', 'createDirectory'] }); if (!r.canceled) { store.settings = { ...store.settings, libraryDir: r.filePaths[0] }; changed() } }
async function cleanupLibrary(): Promise<void> {
  if (!store || closing) return
  const result = await library.cleanup(store.settings.retentionDays ?? DEFAULT_RETENTION_DAYS)
  if(result.tasks || result.records)changed()
  if (result.files) { note(`自动清理：删除 ${result.files} 个超过保留期的 Demo，共 ${(result.bytes / 1024 ** 2).toFixed(1)} MB`); changed() }
}
async function shutdown(installUpdate = false): Promise<void> {
  if (closing) { debugNote('shutdown skipped: already closing'); return }
  debugNote(`shutdown begin installUpdate=${installUpdate}`)
  closing = true; timers.forEach(clearInterval)
  studio.close()
  debugNote('shutdown studio.close returned')
  await source.close()
  debugNote('shutdown source closed')
  await downloads.close()
  debugNote('shutdown downloads closed')
  if (!process.env.CS_DEMO_TEST_DATA) await cleanStaging(store.settings.gamePath).catch(log)
  store.close()
  debugNote('shutdown store closed')
  quitting = true
  if (installUpdate) updates.install()
  else app.quit()
  debugNote(`shutdown app.quit called installUpdate=${installUpdate}`)
}
async function boot(): Promise<void> {
  app.userAgentFallback = stableHltvUserAgent(process.versions.chrome, process.versions.electron)
  store = new Store(join(app.getPath('userData'), 'hub.sqlite'))
  browsers = findBrowsers(store.settings.browserPath, store.settings.browserPaths)
  store.settings = {
    ...await detectGame(store.settings),
    browserPath: detectBrowser(store.settings.browserPath, browsers),
    browserMode: normalizedBrowserMode(store.settings.browserMode),
  }
  if (store.settings.retentionDays === undefined) store.settings = { ...store.settings, retentionDays: DEFAULT_RETENTION_DAYS }
  source = new BrowserAccess({
    baseProfile: join(app.getPath('userData'), 'hltv-browser'),
    executable: () => store.settings.browserPath,
    mode: () => store.settings.browserMode ?? 'native',
    status: (text, v) => { activity = text; verification = v; changed() },
    log: (message) => note(message),
  })
  hltv = new HLTV(store, source, changed); downloads = new Downloads(store, source, changed); studio=new Studio(store,confirmStudio,log); library = new Library(store,path=>studio.protected(path),id=>studio.storage.keep&&studio.inProject(id))
  updates = new Updates(electronUpdater.autoUpdater, app.isPackaged && !app.getVersion().includes('beta') && process.platform === 'win32' && !process.env.CS_DEMO_NO_AUTO_UPDATE, changed, log)
  handlers()
  app.setAppUserModelId('top.huof2034.csdemo')
  nativeTheme.themeSource = 'dark'
  window = new BrowserWindow({ width: 1440, height: 950, minWidth: 1080, minHeight: 720, backgroundColor: '#121518', title: 'CS Demo Hub', titleBarStyle: 'hidden', titleBarOverlay: { color: '#14181d', symbolColor: '#d6dce3', height: 39 }, icon: app.isPackaged ? join(process.resourcesPath, 'icon.png') : join(__dirname, '../../resources/icon.png'), autoHideMenuBar: true, webPreferences: { preload: join(__dirname, '../preload/index.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', e => e.preventDefault())
  window.on('close', e => {
    if (quitting) return
    e.preventDefault()
    debugNote(`main-window close event closing=${closing}`)
    void (async () => {
      if (closing) { debugNote('main-window close ignored: already closing'); return }
      if (studio.maintaining || studio.busy || studio.editorBusy || studio.importing || studio.installing || studio.ai) { debugNote('main-window close blocked by studio task'); await dialog.showMessageBox(window!,{message:'工坊任务进行中，请先等待完成或取消任务'});return }
      if (downloads.working) { debugNote('main-window close asks about downloads'); const r = await dialog.showMessageBox(window!, { type: 'question', title: '暂停下载并退出？', message: '还有下载或解压任务正在进行', detail: '退出会暂停下载，解压会在安全完成后退出；下次打开可继续。', buttons: ['返回继续', '暂停并退出'], defaultId: 0, cancelId: 0 }); if (r.response !== 1) { debugNote('main-window close cancelled at download prompt'); return } }
      debugNote('main-window calling shutdown')
      await shutdown()
    })().catch(log)
  })
  if (process.env.ELECTRON_RENDERER_URL) await window.loadURL(process.env.ELECTRON_RENDERER_URL)
  else await window.loadFile(join(__dirname, '../renderer/index.html'))
  if (!process.env.CS_DEMO_TEST_DATA) await cleanStaging(store.settings.gamePath).catch(log)
  void cleanupLibrary().catch(log)
  if (autoRefresh()) void work(() => hltv.refreshRecent()).catch(log)
  if (app.isPackaged && !process.env.CS_DEMO_NO_AUTO_UPDATE) timers.push(setTimeout(() => { void updates.check().catch(log) }, 8000))
  timers.push(setInterval(() => { if(!autoRefresh() || source.verifying || busyCount) return; void work(async () => { await hltv.refreshRecent(); if (activeEventId && store.get<any>('event', activeEventId)?.status === 'ongoing') await hltv.event(activeEventId, true) }).catch(log) }, 30 * 60_000))
  if (!process.env.CS_DEMO_TEST_DATA) timers.push(setInterval(() => { void cleanStaging(store.settings.gamePath).catch(log) }, 60_000))
  timers.push(setInterval(() => { void cleanupLibrary().catch(log) }, 6 * 3600_000))
}
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => { if (window) { if (window.isMinimized()) window.restore(); window.focus() } })
  app.whenReady().then(boot).catch(e => { log(e); dialog.showErrorBox('CS Demo Hub 启动失败', (e as Error).message); app.exit(1) })
  app.on('before-quit', e => {
    debugNote(`before-quit quitting=${quitting} closing=${closing} hasStore=${!!store}`)
    if (!quitting && store) { e.preventDefault(); void shutdown() }
  })
  process.on('uncaughtException', log); process.on('unhandledRejection', log)
}
