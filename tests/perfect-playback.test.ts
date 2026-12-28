import { describe, expect, it } from 'vitest'
import { serverPlayback, expectsTravel } from '../src/main/studio/playback'
import { takeKeys, projectKeys } from '../src/main/studio/cache'
import type { EditProject, DemoAsset, Highlight, TimelineClip } from '../src/shared/studio'

const header = (server: string) =>
  Buffer.from('PBDEMS2\0' + '\0'.repeat(8) + 'SourceTV Demo\0de_dust2\0' + server + '\0')
describe('offline demo compatibility', () => {
  it('identifies a renamed Perfect World demo from the embedded server path', () => {
    expect(serverPlayback(header('/data/cs2-linux-server/cs2/game/csgo'), 'renamed.dem')).toBe(true)
    expect(serverPlayback(Buffer.alloc(0), '9212345678901234567_0.zip')).toBe(true)
  })
  it('leaves 5E and tournament recordings on their normal playback path', () => {
    expect(serverPlayback(header('/data/cs2/game/csgo'), 'g161-test.zip')).toBe(false)
    expect(serverPlayback(header('/srcds/srv/game/csgo'), '9212345678901234567_0.zip')).toBe(false)
    expect(serverPlayback(header('unknown'), 'demo.dem')).toBe(false)
  })
  it('checks moving players without treating stationary holds as broken', () => {
    const sample = [
      [0, 0, 0],
      [16, 1, 12],
      [60, 2, 13],
      [96, 15, 170],
    ]
    expect(expectsTravel(sample, 0, 128, 64)).toBe(true)
    expect(expectsTravel(sample, 0, 100, 64)).toBe(false)
    expect(expectsTravel([], 0, 128, 64)).toBe(false)
  })
  it('never reuses legacy predicted POV takes as corrected takes and keeps both safe during cleanup', () => {
    const h = { id: 'ref', player: 'p' } as Highlight
    const ref = { ref: h.id, angle: 'pov', start: 10, end: 330, speed: 1, keys: [] } as TimelineClip
    const p = { edit: { clips: [ref] }, past: [], future: [] } as unknown as EditProject
    const a = { highlights: [h], players: {} } as DemoAsset
    const job = { preset: '1440p60', kind: 'film', created: 1 } as const
    const old = takeKeys(job, p, a, h, ref, 60)
    const fixed = takeKeys(job, p, a, h, ref, 60, true)
    expect(fixed.some((key) => old.includes(key))).toBe(false)
    const available = new Set([old[0], fixed[0]])
    expect(projectKeys(p, [a], available)).toEqual(available)
  })
})
