const CHALLENGE_TITLE_PATTERN =
  '^(Just a moment|Attention Required|Please Wait|Checking your browser|Verify you are human|请稍候|请稍等)'

function isHltvHost(hostname: string): boolean {
  return hostname === 'hltv.org' || hostname.endsWith('.hltv.org')
}

function isChallengeHost(hostname: string): boolean {
  return hostname === 'challenges.cloudflare.com' || hostname.endsWith('.challenges.cloudflare.com')
}

function isCloudflareHost(hostname: string): boolean {
  return (
    hostname === 'cloudflare.com' ||
    hostname.endsWith('.cloudflare.com') ||
    hostname === 'cloudflareinsights.com' ||
    hostname.endsWith('.cloudflareinsights.com')
  )
}

/**
 * The hidden HLTV window only needs HTML, its own assets and Cloudflare's
 * verification assets. Blocking advertising/tracking resources and third-party
 * media keeps the page's main thread free, so content probes answer quickly
 * and the website does not waste time loading banners.
 */
export function nativeResourceAllowed(input: string): boolean {
  try {
    const url = new URL(input)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return true
    return isHltvHost(url.hostname) || isCloudflareHost(url.hostname)
  } catch {
    return true
  }
}

/**
 * Electron normally puts the application name and version into the UA, which
 * would discard Cloudflare clearance on every app update. Keep the Chromium
 * identity stable instead; the version match is what ordinary Chrome exposes.
 */
export function stableHltvUserAgent(chrome: string, electron: string): string {
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chrome} Electron/${electron} Safari/537.36`
}

/** The browser process exposes the document title even when page JavaScript is busy. */
export function isChallengeTitle(title: string): boolean {
  return new RegExp(CHALLENGE_TITLE_PATTERN, 'i').test(title.trim())
}

/**
 * Main-frame navigations stay inside HLTV (including the HLTV-owned demo CDN).
 * challenges.cloudflare.com is the only external host the verification widget
 * may navigate itself to; it is part of the normal verification flow.
 */
export function nativeNavigationAllowed(input: string): boolean {
  try {
    const url = new URL(input)
    if (url.protocol !== 'https:') return false
    return isHltvHost(url.hostname) || isChallengeHost(url.hostname)
  } catch {
    return false
  }
}

/**
 * Compare a committed document URL with the page we asked for. Extra query
 * parameters are allowed because Cloudflare can leave its own transient token
 * on an otherwise complete, correctly filtered page.
 */
export function sameHltvPage(href: string, target: URL): boolean {
  try {
    const url = new URL(href)
    if (url.protocol !== 'https:' || !isHltvHost(url.hostname)) return false
    if (url.pathname !== target.pathname) return false
    return [...target.searchParams.entries()].every(([key, value]) =>
      url.searchParams.getAll(key).includes(value),
    )
  } catch {
    return false
  }
}

/**
 * Runs inside the HLTV document. It reports only a compact state so polling a
 * large results page never transfers the whole HTML on every tick.
 */
export function probeSource(path: string): string {
  return `(() => {
    const path = ${JSON.stringify(path)};
    const title = String(document.title || '');
    const body = document.body;
    let cachedBodyText = null;
    const pageText = () => {
      if (cachedBodyText === null) cachedBodyText = body ? String(body.textContent || '') : '';
      return cachedBodyText;
    };
    let content = false;
    if (path === '/results') {
      content = !!document.querySelector('.results-holder, .results-all, .results-sublist, .result-con')
        || /No results found|No matches found|No results with the chosen filters/i.test(pageText());
    } else if (path === '/search') {
      const raw = document.querySelector('pre')?.textContent || pageText();
      try {
        const data = JSON.parse(raw);
        content = Array.isArray(data) || (!!data && typeof data === 'object');
      } catch { content = false; }
    } else if (path.startsWith('/matches/')) {
      content = !!document.querySelector('.teamsBox, .standard-headline');
    } else if (path === '/events/archive') {
      content = !!document.querySelector('a.small-event') || /No events|No results/i.test(pageText());
    } else if (path === '/events') {
      content = !!document.querySelector('a.ongoing-event, .ongoing-events-holder') || /No events/i.test(pageText());
    } else if (path.startsWith('/events/')) {
      content = !!document.querySelector('.event-hub-title, .eventname, .event-header-component h1');
    } else {
      content = document.readyState !== 'loading' && pageText().length > 0;
    }
    const challenge = new RegExp(${JSON.stringify(CHALLENGE_TITLE_PATTERN)}, 'i').test(title.trim())
      || (!content && (
        !!document.querySelector('#challenge-running, #challenge-error-text')
        || typeof window._cf_chl_opt !== 'undefined'
        || !!document.querySelector('iframe[src*="challenges.cloudflare.com"], #challenge-form')
      ));
    return {
      title,
      href: location.href,
      readyState: document.readyState,
      challenge,
      content,
      bodyLength: pageText().length,
    };
  })()`
}
