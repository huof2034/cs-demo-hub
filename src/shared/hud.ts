import type { Edit, TimelineClip } from './studio'

// A planned camera may become a POV after geometry validation.
// Decide using the *actual* path, including for independent source exports.
export function resolveHud(
  edit: Pick<Edit, 'hud' | 'crosshair'>,
  clip: Pick<TimelineClip, 'hud'>,
  hasPath: boolean,
  hasPlayerCode?: boolean,
) {
  const visible = clip.hud ?? (edit.hud === 'show' || (edit.hud !== 'hide' && !hasPath))
  return { visible, usePlayer: visible && edit.crosshair !== 'green' && hasPlayerCode !== false }
}
export function hudLabel(edit: Edit) {
  const mode = edit.hud === 'show' ? '全部显示' : edit.hud === 'hide' ? '全部隐藏' : '仅第一视角'
  const overrides = edit.clips.filter((c) => c.hud !== undefined).length
  return (
    'HUD ' +
    mode +
    (overrides ? ' · ' + overrides + ' 段单独设置' : '') +
    ' · ' +
    (edit.crosshair === 'green' ? '绿色准星' : '优先选手准星')
  )
}
