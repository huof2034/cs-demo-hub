import { fxKey, sampleRate, cinema } from '../../shared/cinema'
import { createHash } from 'node:crypto'
import {
  presets,
  type EditProject,
  type RecordingJob,
  type DemoAsset,
  type Highlight,
  type TimelineClip,
} from '../../shared/studio'

export function takeKeys(
  job: Pick<RecordingJob, 'created' | 'preset' | 'kind'>,
  p: EditProject,
  asset: DemoAsset,
  h: Highlight,
  ref: TimelineClip,
  rate: number,
  serverPlayback = false,
) {
  const raw = job.kind === 'raw',
    [width, height] = presets[job.preset]
  const digest = (identity: unknown) =>
    createHash('sha256')
      .update(
        JSON.stringify([
          serverPlayback
            ? 'server-pov-v1'
            : !job.created || ['pov', 'opponent'].includes(ref.angle)
              ? 'hud-v3'
              : 'camera-v4',
          ...fxKey(p.look, job.kind === 'film' || job.kind === 'preview' ? ref.speed : 1),
          identity,
          raw,
          width,
          height,
          rate,
          p.edit.hud ?? 'auto',
          p.edit.crosshair ?? 'player',
          asset.players[ref.angle === 'opponent' ? h.opponent : h.player]?.hasCrosshair,
        ]),
      )
      .digest('hex')
  // Encoding speed is applied during composition. Only the requested capture rate
  // and camera inputs affect the recording. Also read both legacy key orders.
  const base = { hud: ref.hud, ref: ref.ref, start: ref.start, end: ref.end }
  const normal = { ...base, speed: 1, angle: ref.angle, keys: ref.keys }
  return [normal, ref, { ...base, angle: ref.angle, speed: ref.speed, keys: ref.keys }].map(digest)
}
export function projectKeys(p: EditProject, assets: DemoAsset[], available: Set<string>) {
  const index = new Map(assets.flatMap((a) => a.highlights.map((h) => [h.id, { a, h }] as const)))
  const result = new Set<string>(),
    seen = new Set<string>()
  const edits = [p.edit, ...p.past.map((x) => x.edit), ...p.future]
  for (const edit of edits)
    for (const clip of edit.clips) {
      const key = JSON.stringify([clip, edit.hud, edit.crosshair])
      if (seen.has(key)) continue
      seen.add(key)
      const found = index.get(clip.ref)
      if (!found) continue
      const { a, h } = found
      for (const [preset, [, , fps]] of Object.entries(presets)) {
        for (const kind of ['raw', 'film', 'angles'] as const) {
          const ref = kind === 'raw' ? { ...clip, angle: 'pov' as const, keys: [] } : clip
          const rate = sampleRate(fps, kind === 'film' ? clip.speed : 1, cinema(p.look))
          // Keep both old project takes and corrected recordings protected during storage cleanup.
          const profiles = ['current', 'server']
          if (!['pov', 'opponent'].includes(ref.angle)) profiles.push('legacy')
          for (const profile of profiles) {
            const created = profile === 'legacy' ? 0 : 1
            for (const id of takeKeys(
              { kind, preset, created },
              { ...p, edit },
              a,
              h,
              ref,
              rate,
              profile === 'server',
            ))
              if (available.has(id)) result.add(id)
          }
        }
      }
    }
  return result
}
