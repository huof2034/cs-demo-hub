// Real Windows NSIS updater exercise, isolated from the production installation.
// Builds 0.0.1/0.0.2 under a separate app ID, serves a loopback feed, then uninstalls.
const { _electron: electron } = require('playwright-core')
const { DatabaseSync } = require('node:sqlite')
const { spawn, execFileSync } = require('node:child_process')
const fs = require('node:fs/promises')
const path = require('node:path')
const http = require('node:http')
const assert = require('node:assert/strict')
const { extractFile } = require('@electron/asar')
const root = path.resolve('.test-data/ui-refresh/update-check')
const installed = path.join(root, 'installed')
const data = path.join(root, 'data')
const executable = path.join(installed, 'CS Demo Hub Update Test.exe')
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
function run(file, args) { return new Promise((resolve, reject) => { const child = spawn(file, args, { stdio: 'inherit', windowsHide: true }); child.on('error', reject); child.on('exit', c => c === 0 ? resolve() : reject(Error(`${path.basename(file)} exit ${c}`))) }) }
function testProcesses() {
  const command = "Get-CimInstance Win32_Process -Filter \"name = 'CS Demo Hub Update Test.exe'\" | Select-Object ProcessId,ExecutablePath | ConvertTo-Json -Compress"
  const text = execFileSync('powershell.exe', ['-NoProfile', '-Command', command], { encoding: 'utf8', windowsHide: true }).trim()
  if (!text) return []
  return [JSON.parse(text)].flat().filter(p => p.ExecutablePath?.toLowerCase() === executable.toLowerCase())
}
;(async () => {
  await fs.mkdir(root, { recursive: true })
  const server = http.createServer(async (req, res) => {
    try { const name = decodeURIComponent(new URL(req.url, 'http://localhost').pathname.slice(1)); if (!name || path.basename(name) !== name) throw Error('invalid path'); const file = path.join(root, 'new', name); const body = await fs.readFile(file); res.setHeader('Content-Length', body.length); res.end(body) } catch { res.writeHead(404); res.end() }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  let app
  try {
    const pkg = require('../package.json')
    // NSIS restarts via the user shell, which may drop inherited environment variables.
    // The test-only compiled bootstrap pins isolation across that restart; production is untouched.
    const runtime = path.join(root, 'runtime'); await fs.mkdir(runtime, { recursive: true })
    await fs.writeFile(path.join(runtime, 'index.js'), `process.env.CS_DEMO_TEST_DATA = ${JSON.stringify(data)}; process.env.CS_DEMO_NO_AUTO_REFRESH = '1';\n` + await fs.readFile('out/main/index.js', 'utf8'))
    for (const [folder, version] of [['old', '0.0.1'], ['new', '0.0.2']]) {
      const config = { ...pkg.build, appId: 'top.huof2034.csdemo.update-test', productName: 'CS Demo Hub Update Test', files: [{ from: 'out', to: 'out', filter: ['**/*', '!main/index.js'] }, { from: runtime, to: 'out/main', filter: ['index.js'] }, 'package.json', 'LICENSE'], directories: { output: path.join(root, folder) }, extraMetadata: { version, name: 'cs-demo-hub-update-test' }, nsis: { ...pkg.build.nsis, createDesktopShortcut: false, createStartMenuShortcut: false }, publish: [{ provider: 'generic', url: `http://127.0.0.1:${server.address().port}/` }] }
      const configPath = path.join(root, `${folder}.json`); await fs.writeFile(configPath, JSON.stringify(config))
      await run(process.execPath, ['node_modules/electron-builder/out/cli/cli.js', '--win', 'nsis', '--x64', '--publish', 'never', '--config', configPath])
    }
    await fs.mkdir(data, { recursive: true }); const db = new DatabaseSync(path.join(data, 'hub.sqlite'))
    db.exec('CREATE TABLE IF NOT EXISTS documents(kind TEXT,id TEXT,value TEXT,PRIMARY KEY(kind,id))')
    const settings = { libraryDir: path.join(root, 'demo-files'), steamPath: '', gamePath: '', browserPath: '', followedTeams: [{ id: 11283, name: 'Falcons' }] }
    db.prepare('INSERT OR REPLACE INTO documents VALUES(?,?,?)').run('settings', 'main', JSON.stringify(settings)); db.close()
    await run(path.join(root, 'old', 'CS-Demo-Hub-Setup-0.0.1-x64.exe'), ['/S', `/D=${installed}`])
    const env = { ...process.env, CS_DEMO_TEST_DATA: data, CS_DEMO_NO_AUTO_REFRESH: '1' }; delete env.CS_DEMO_NO_AUTO_UPDATE
    app = await electron.launch({ executablePath: executable, env })
    let page = await app.firstWindow(); await page.waitForSelector('.hero')
    assert.equal((await page.evaluate(() => window.hub.state())).version, '0.0.1')
    const available = await page.evaluate(() => window.hub.checkUpdate()); assert.equal(available.status, 'available'); assert.equal(available.version, '0.0.2')
    assert.equal((await page.evaluate(() => window.hub.state())).update.status, 'available')
    const downloaded = await page.evaluate(() => window.hub.downloadUpdate()); assert.equal(downloaded.status, 'downloaded')
    console.log('UPDATE_DOWNLOAD_PASS: actual NSIS package downloaded and SHA-512 verified by electron-updater')
    await page.getByRole('button', { name: '重启安装', exact: true }).click()
    await app.waitForEvent('close', { timeout: 20000 }).catch(() => {})
    app = undefined
    let upgraded = false
    for (let i=0; i<90; i++) {
      await wait(1000)
      try { const metadata = JSON.parse(extractFile(path.join(installed, 'resources/app.asar'), 'package.json').toString()); if (metadata.version === '0.0.2' && testProcesses().length) { upgraded = true; break } } catch {}
    }
    assert.ok(upgraded, 'updated executable must be installed and restarted')
    // Close only the restarted process belonging to this exact isolated test path.
    for (const p of testProcesses()) { try { process.kill(p.ProcessId) } catch {} }
    await wait(1200)
    app = await electron.launch({ executablePath: executable, env })
    page = await app.firstWindow(); await page.waitForSelector('.hero'); const state = await page.evaluate(() => window.hub.state())
    assert.equal(state.version, '0.0.2'); assert.equal(state.settings.libraryDir, settings.libraryDir); assert.equal(state.settings.followedTeams[0].id, 11283)
    console.log('UPDATE_INSTALL_PASS: 0.0.1 -> 0.0.2, restarted, custom install path and settings retained')
  } finally {
    if (app) await app.close().catch(() => {})
    for (const p of testProcesses()) { try { process.kill(p.ProcessId) } catch {} }
    try { const name = (await fs.readdir(installed)).find(n => /^Uninstall.*\.exe$/i.test(n)); if (name) await run(path.join(installed, name), ['/S']) } catch (e) { console.error('Test uninstall:', e.message) }
    await new Promise(resolve => server.close(resolve))
  }
})().catch(e => { console.error(e); process.exitCode = 1 })
