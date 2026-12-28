import { describe, expect, it } from 'vitest'
import {
  isChallengeTitle,
  nativeNavigationAllowed,
  nativeResourceAllowed,
  probeSource,
  sameHltvPage,
  stableHltvUserAgent,
} from '../src/main/native-rules'

describe('native Electron HLTV navigation', () => {
  it('keeps the Chromium identity stable across application version upgrades', () => {
    const ua = stableHltvUserAgent('156.0.8078.100', '45.3.2')
    expect(ua).toBe(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.8078.100 Electron/45.3.2 Safari/537.36',
    )
    expect(ua).not.toContain('CSDemoHub')
  })

  it('recognizes challenge titles even when page JavaScript is busy', () => {
    expect(isChallengeTitle('请稍候…')).toBe(true)
    expect(isChallengeTitle('Just a moment...')).toBe(true)
    expect(isChallengeTitle('Attention Required! | Cloudflare')).toBe(true)
    expect(isChallengeTitle('Please Wait... | Cloudflare')).toBe(true)
    expect(isChallengeTitle('Verify you are human')).toBe(true)
    expect(isChallengeTitle('Counter-Strike Results | HLTV.org')).toBe(false)
    expect(isChallengeTitle('')).toBe(false)
  })

  it('keeps top-level navigation on HTTPS HLTV and its demo CDN', () => {
    expect(nativeNavigationAllowed('https://www.hltv.org/results?team=11283')).toBe(true)
    expect(nativeNavigationAllowed('https://hltv.org/')).toBe(true)
    expect(nativeNavigationAllowed('https://r2-demos.hltv.org/demos/1/file.rar')).toBe(true)
    expect(nativeNavigationAllowed('https://challenges.cloudflare.com/cdn-cgi/challenge-platform/')).toBe(true)
    expect(nativeNavigationAllowed('https://brunhild.challenges.cloudflare.com/cdn-cgi/')).toBe(true)
    expect(nativeNavigationAllowed('https://static.cloudflareinsights.com/')).toBe(false)
    expect(nativeNavigationAllowed('http://www.hltv.org/results')).toBe(false)
    expect(nativeNavigationAllowed('https://www.cloudflare.com/')).toBe(false)
    expect(nativeNavigationAllowed('https://evil.example/?next=hltv.org')).toBe(false)
    expect(nativeNavigationAllowed('https://hltv.org.evil.example/')).toBe(false)
    expect(nativeNavigationAllowed('file:///C:/x')).toBe(false)
    expect(nativeNavigationAllowed('not a url')).toBe(false)
  })

  it('blocks third-party ads while keeping HLTV and Cloudflare verification resources', () => {
    expect(nativeResourceAllowed('https://www.hltv.org/results?team=11283')).toBe(true)
    expect(nativeResourceAllowed('https://img-cdn.hltv.org/teamlogo/team.png')).toBe(true)
    expect(nativeResourceAllowed('https://r2-demos.hltv.org/demos/1/file.rar')).toBe(true)
    expect(nativeResourceAllowed('https://challenges.cloudflare.com/turnstile/v0/api.js')).toBe(true)
    expect(nativeResourceAllowed('https://brunhild.challenges.cloudflare.com/cdn-cgi/')).toBe(true)
    expect(nativeResourceAllowed('https://static.cloudflareinsights.com/beacon.min.js')).toBe(true)
    expect(nativeResourceAllowed('https://www.cloudflare.com/cdn-cgi/')).toBe(true)
    expect(nativeResourceAllowed('data:image/png;base64,AAAA')).toBe(true)
    expect(nativeResourceAllowed('https://doubleclick.net/ad.js')).toBe(false)
    expect(nativeResourceAllowed('https://www.google-analytics.com/collect')).toBe(false)
    expect(nativeResourceAllowed('https://fonts.gstatic.com/s/font.woff2')).toBe(false)
  })

  it('accepts the requested page only with a matching path and complete filters', () => {
    const target = new URL('https://www.hltv.org/results?team=11283&gameType=CS2&offset=0')
    expect(sameHltvPage('https://www.hltv.org/results?offset=0&gameType=CS2&team=11283', target)).toBe(true)
    expect(
      sameHltvPage(
        'https://www.hltv.org/results?team=11283&gameType=CS2&offset=0&__cf_chl_tk=transient',
        target,
      ),
    ).toBe(true)
    expect(sameHltvPage('https://www.hltv.org/results?team=11283&offset=100&gameType=CS2', target)).toBe(false)
    expect(sameHltvPage('https://www.hltv.org/results', target)).toBe(false)
    expect(sameHltvPage('https://www.hltv.org/matches/1/x', target)).toBe(false)
    expect(
      sameHltvPage('https://evil.example/results?team=11283&gameType=CS2&offset=0', target),
    ).toBe(false)
  })

  it('checks real page structures and does not treat an empty document as loaded', () => {
    const results = probeSource('/results')
    expect(results).toContain("path === '/results'")
    expect(results).toContain('No results with the chosen filters')
    expect(probeSource('/search')).toContain('JSON.parse(raw)')
    expect(probeSource('/matches/123/x')).toContain('.teamsBox')
    expect(probeSource('/events/archive')).toContain("path === '/events/archive'")
    expect(probeSource('/events/123/x')).toContain('.event-hub-title')
    expect(results).toContain('challenges.cloudflare.com')
  })
})
