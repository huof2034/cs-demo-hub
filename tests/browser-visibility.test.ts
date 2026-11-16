import { afterEach, describe, expect, it, vi } from 'vitest'
import { BrowserSource } from '../src/main/browser'
import { chromeWindow } from '../src/main/chrome-window'

vi.mock('../src/main/chrome-window', () => ({ chromeWindow: vi.fn(async () => ({ matched: 1, visible: 0 })) }))
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks() })
const challenge = '<title>Just a moment...</title><body>Local test fixture</body>'
const ready = '<div class="results-holder">Results</div>'

function fixture() {
  const status = vi.fn(); const source = new BrowserSource('unused-test-profile', () => '', status)
  const internal = source as any
  internal.mode = 'window'; internal.child = { pid: 123 }; internal.visibility = 'visible'
  vi.spyOn(source, 'start').mockResolvedValue()
  return { source, internal, status }
}

describe('verification window visibility', () => {
  it('keeps the window visible through a blank challenge redirect, and hides only after readable results', async () => {
    const { source, internal, status } = fixture(); let loaded = false; let finish!: () => void; let reads = 0
    internal.page = { goto: async () => ({ status: () => 403 }), content: async () => loaded ? ready : reads++ === 0 ? challenge : '<html><body></body></html>', isClosed: () => false, url: () => 'https://www.hltv.org/results', waitForFunction: vi.fn(() => new Promise<void>(resolve => { finish = () => { loaded = true; resolve() } })) }
    vi.spyOn(internal, 'waitSilently').mockResolvedValue(challenge)
    vi.spyOn(internal, 'reveal').mockResolvedValue(undefined)
    const pending = source.read('/results')
    await vi.waitFor(() => expect(internal.page.waitForFunction).toHaveBeenCalled(), { timeout: 2500 })
    expect(source.verifying).toBe(true); expect(chromeWindow).not.toHaveBeenCalled()
    finish(); expect(await pending).toBe(ready)
    expect(source.verifying).toBe(false); expect(chromeWindow).toHaveBeenCalledExactlyOnceWith(123, 'hide')
    expect(status).toHaveBeenLastCalledWith('', false)
  })
  it('leaves an unfinished verification visible rather than hiding the window on timeout', async () => {
    const { source, internal, status } = fixture(); let reads = 0
    internal.page = { goto: async () => ({ status: () => 403 }), content: async () => reads++ === 0 ? challenge : '<body></body>', isClosed: () => false, waitForFunction: async () => { throw Error('not ready') } }
    vi.spyOn(internal, 'waitSilently').mockResolvedValue(challenge); vi.spyOn(internal, 'reveal').mockResolvedValue(undefined)
    const pending = expect(source.read('/results')).rejects.toThrow('尚未完成验证或加载')
    await pending
    expect(source.verifying).toBe(true); expect(chromeWindow).not.toHaveBeenCalled(); expect(status).toHaveBeenLastCalledWith(expect.any(String), true)
  })
  it('queues searches behind a verification so another request cannot hide or replace its browser', async () => {
    const { source, internal } = fixture(); let finish!: () => void
    const evaluate = vi.fn(async () => ({ status: 200, text: '[]' }))
    internal.page = { isClosed: () => false, url: () => 'https://www.hltv.org/results', evaluate }
    const active = source.run('verify', async () => { source.verifying = true; await new Promise<void>(resolve => { finish = resolve }); source.verifying = false })
    await vi.waitFor(() => expect(source.verifying).toBe(true))
    const search = source.fetchText('/search?term=falc'); await Promise.resolve(); expect(evaluate).not.toHaveBeenCalled()
    finish(); await active; expect(await search).toBe('[]'); expect(chromeWindow).toHaveBeenCalledTimes(1)
  })
})
