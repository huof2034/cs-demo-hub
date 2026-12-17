import { it, expect } from 'vitest'
import { checkTracks } from '../src/main/studio/media'
import { directorScope } from '../src/main/ai/director'
import { planCamera } from '../src/main/studio/camera'
import {
  mappedSeconds,
  demoTime,
  makeClip,
  type Analysis,
  type Highlight,
  type EditProject,
  type DemoAsset,
} from '../src/shared/studio'
const h = {
  id: 'a',
  asset: 'x',
  min: 0,
  max: 400,
  start: 0,
  end: 320,
  first: 192,
  last: 192,
  hits: [192],
  player: '76561198074762801',
} as Highlight
const c = makeClip(h)
const p = { edit: { clips: [c, c, c], game: 1, music: 0.4, offset: 1, grade: false } } as EditProject
const assets = [{ id: 'x', rate: 64, highlights: [h] }] as DemoAsset[]
it('detects a three-frame take with a complete audio track before reusing it', () => {
  const v = { avg_frame_rate: '60/1', width: 2560, height: 1440, nb_frames: 3, duration: 0.05 }
  expect(() => checkTracks(v, { duration: 5.02 }, 60, 2560, 1440, 5)).toThrow(/3 帧/)
  expect(() => checkTracks({ ...v, duration: 5 }, { duration: 5.02 }, 60, 2560, 1440, 5)).toThrow()
  expect(checkTracks({ ...v, duration: 5, nb_frames: 300 }, { duration: 5.02 }, 60, 2560, 1440, 5)).toBe(5)
  expect(() => checkTracks({ ...v, duration: 'N/A' }, { duration: 5 }, 60, 2560, 1440, 5)).toThrow()
})
it('keeps file time separate from verified match time', () => {
  const t = Date.UTC(2026, 10, 1)
  expect(demoTime({ fileTime: t })).toContain('文件时间')
  expect(demoTime({ fileTime: t, date: t - 100000 })).toContain('比赛时间')
  expect(demoTime({})).toBe('时间未知')
})
it('preserves unselected cuts, global mix and verified POV during local AI changes', () => {
  const scope = directorScope(p, assets, [h], [1, 1])
  expect(scope.view.edit.offset).toBe(6)
  const edit = scope.apply({
    cuts: [{ i: 0, start: 0, end: 5, speed: 1, angle: 'orbit' }],
    grade: true,
    reason: 'test',
    game: 0,
    music: 0,
  })
  expect(edit.clips[0]).toEqual(c)
  expect(edit.clips.at(-1)).toEqual(c)
  expect(edit.game).toBe(1)
  expect(edit.grade).toBe(false)
  expect(edit.clips[1].end).toBeLessThan(h.first)
  expect(edit.clips[2].angle).toBe('pov')
  expect(() => directorScope(p, assets, [h], [-1, 3])).toThrow()
})
it('uses continuous eased time mapping with normal speed at either boundary', () => {
  const at = (t: number) => mappedSeconds(t, 5, 0.5, true)
  expect(at(5)).toBe(9)
  expect(at(2.5)).toBe(4.5)
  expect(at(0.001)).toBeCloseTo(0.001, 5)
  expect(at(5) - at(4.999)).toBeCloseTo(0.001, 5)
})
it('smooths movement and avoids snapping the camera when player aim wraps', () => {
  const a = {
    rate: 64,
    players: { [h.player]: {} },
    tracks: {
      [h.player]: Array.from({ length: 21 }, (_, i) => [
        16 * i,
        i * 4,
        100,
        0,
        i % 2 ? -179 : 179,
        0,
        100,
        0,
        2,
        1,
      ]),
    },
  } as unknown as Analysis
  const shot = planCamera(a, h, { ...c, angle: 'push' })
  expect(shot.keys.length).toBeGreaterThan(20)
  expect(shot.keys[0].fov).toBeGreaterThan(shot.keys.at(-1)!.fov)
  expect(Math.max(...shot.keys.slice(1).map((v, i) => Math.abs(v.x - shot.keys[i].x)))).toBeLessThan(8)
})
