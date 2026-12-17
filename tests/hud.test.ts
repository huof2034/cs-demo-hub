import { describe, it, expect } from 'vitest'
import { resolveHud } from '../src/shared/hud'
import { validate } from '../src/main/ai/director'
import type { Highlight } from '../src/shared/studio'
describe('HUD and crosshair', () => {
  it('keeps HUD by default on a POV including a rejected camera path', () => {
    expect(resolveHud({}, {}, false, true)).toEqual({ visible: true, usePlayer: true })
  })
  it('hides HUD on cinematic paths', () =>
    expect(resolveHud({}, {}, true, true)).toEqual({ visible: false, usePlayer: false }))
  it('uses a green crosshair on missing codes', () =>
    expect(resolveHud({}, {}, false, false)).toEqual({ visible: true, usePlayer: false }))
  it('lets CS2 handle older unknown metadata', () => expect(resolveHud({}, {}, false).usePlayer).toBe(true))
  it('allows overriding crosshair and visibility separately', () => {
    expect(resolveHud({ crosshair: 'green', hud: 'show' }, {}, true, true)).toEqual({
      visible: true,
      usePlayer: false,
    })
    expect(resolveHud({ hud: 'hide' }, { hud: true }, true, true)).toEqual({ visible: true, usePlayer: true })
    expect(resolveHud({ hud: 'show' }, { hud: false }, false, true).visible).toBe(false)
  })
  it('persists display controls through local edit validation', () => {
    const edit = {
      clips: [{ start: 20, end: 90, ref: 'x', keys: [], angle: 'pov', speed: 1, hud: false }],
      grade: true,
      game: 1,
      music: 0,
      offset: 0,
      hud: 'auto',
      crosshair: 'player',
    }
    const pool = [{ id: 'x', min: 0, max: 100 } as Highlight]
    expect(validate(edit, pool)).toEqual(edit)
    expect(() => validate({ ...edit, hud: 'invalid' }, pool)).toThrow()
  })
})
