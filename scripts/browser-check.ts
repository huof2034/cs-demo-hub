import { BrowserSource, detectBrowser, browserUserAgent } from '../src/main/browser'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

const profile = process.env.CS_DEMO_BROWSER_PROFILE || join(process.env.APPDATA || '', 'CS Demo Hub', 'hltv-browser')
const exe = detectBrowser()

function chromeWindows(): string {
  const script = `
$out=@()
Get-Process chrome -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object { $out += ("{0}|{1}" -f $_.Id,$_.MainWindowTitle) }
if ($out.Count -eq 0) { 'none' } else { $out -join ';' }`
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' }).trim()
}

const seen: string[] = []
const sampler = setInterval(() => { try { const w = chromeWindows(); if (w !== 'none' && !seen.includes(w)) seen.push(w) } catch {} }, 500)

const source = new BrowserSource(profile, () => exe, (text, verifying) => { if (text) console.log('STATUS', verifying ? '[verify]' : '[work]', text) })

;(async () => {
  console.log('CHROME', exe, 'UA', browserUserAgent(exe))
  const started = Date.now()
  const html = await source.read('/results', '测试读取近期比赛…')
  console.log('READ_MS', Date.now() - started, 'LEN', html.length, 'HAS_RESULTS', /result-con|results-holder/.test(html), 'CHALLENGE', /<title>\s*(Just a moment|Attention Required)/i.test(html))
  const json = await source.fetchText('/search?term=falcon', '测试搜索…')
  console.log('SEARCH_LEN', json.length, 'SAMPLE', json.slice(0, 120).replace(/\s+/g, ' '))
  clearInterval(sampler)
  console.log('WINDOWS_SEEN', seen.length ? seen.join(' || ') : 'none')
  await source.close()
  console.log('CLOSED')
  process.exit(0)
})().catch(async error => { clearInterval(sampler); console.log('ERR', (error as Error).message); console.log('WINDOWS_SEEN', seen.length ? seen.join(' || ') : 'none'); await source.close().catch(() => {}); process.exit(1) })
