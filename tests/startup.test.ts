import { describe, expect, it } from 'vitest'
import { Startup, StartupError } from '../src/main/studio/startup'
import { diagnose } from '../src/shared/production'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

describe('dedicated replay startup', () => {
  it('separates a missing process, missing window, script and handshake', () => {
    const s = new Startup()
    expect(s.timeout().message).toContain('未检测到专用')
    s.started = true
    expect(s.timeout().message).toContain('未检测到游戏窗口')
    s.window = true
    expect(s.timeout().message).toContain('录制脚本未连接')
    s.connected = true
    expect(s.timeout().message).toContain('就绪消息')
  })

  it('retains a Windows exit code and never interprets a startup exit as a successful take', () => {
    const s = new Startup()
    s.window = true
    const error = s.exited('0xC0000005')
    expect(error).toBeInstanceOf(StartupError)
    expect(error.message).toContain('窗口出现后、握手前退出（退出码 0xC0000005）')
    expect(diagnose(error.message)).toContain('退出码')
    expect(s.exited('unknown').message).not.toContain('unknown')
    s.hello = true
    expect(s.exited().message).toContain('加载 Demo 时')
    s.playing = true
    expect(s.exited()).not.toBeInstanceOf(StartupError)
  })

  it.each([true, false])(
    'retries a transient loopback failure and plays exactly once (deferred=%s)',
    async (deferred) => {
      const log: string[] = []
      const on = () => {}
      const mirv = {
        events: { recordStart: { on }, recordEnd: { on }, cViewRenderSetupView: { on } },
        exec: (s: string) => log.push(s),
        connect_async: async () => {
          log.push('connect')
          if (log.length === 1) throw Error('connection refused')
          return {
            out: { send: async (s: string) => log.push(JSON.parse(s).type) },
            in: { next: () => new Promise(() => {}) },
          }
        },
      }
      const script = readFileSync('resources/studio/session.js', 'utf8')
      runInNewContext(script.replace('/*SESSION*/', JSON.stringify({ deferred, demo: 'hs2_demo.dem' })), {
        mirv,
      })
      await new Promise((resolve) => setImmediate(resolve))
      expect(log.slice(0, 3)).toEqual(['connect', 'connect', 'hello'])
      expect(log.filter((x) => x.startsWith('playdemo'))).toEqual(deferred ? ['playdemo hs2_demo.dem'] : [])
      expect(log).not.toContain('quit')
    },
  )
})
