import { z } from 'zod'
import { mappedSeconds, type EditProject, type DemoAsset, type RecordingJob } from '../../shared/studio'
export type EditorSource = { path: string; width: number; height: number; fps: number; frames: number }
export type Cut = {
  source: number
  start: number
  end: number
  round?: number
  score?: number
  kills?: number
  angle?: string
}
export const decision = z.object({
  cuts: z
    .array(z.object({ index: z.number().int(), trimIn: z.number().int(), trimOut: z.number().int() }))
    .min(1)
    .max(100),
})
export function applyDecision(original: Cut[], input: unknown) {
  const { cuts } = decision.parse(input)
  return cuts.map(({ index, trimIn, trimOut }) => {
    const c = original[index]
    if (!c || trimIn < 0 || trimOut < 0 || c.end - c.start - trimIn - trimOut < 1)
      throw Error('剪辑结果超出已录素材，未写入工程')
    return { ...c, start: c.start + trimIn, end: c.end - trimOut }
  })
}
export function segments(
  sources: EditorSource[],
  job?: RecordingJob,
  p?: EditProject,
  assets: DemoAsset[] = [],
): Cut[] {
  if (!sources.length) throw Error('找不到已录制的视频')
  const raw = sources.map((s, source) => ({ source, start: 0, end: s.frames }))
  if (!p || !job || !p.edit.clips.length) return raw
  const separate = job.kind === 'raw' || job.kind === 'angles'
  if (separate && sources.length !== p.edit.clips.length)
    throw Error('录制任务与素材数量不一致，请先检查队列')
  let time = 0,
    frame = 0
  const cuts: Cut[] = []
  for (const [i, c] of p.edit.clips.entries()) {
    const a = assets.find((a) => a.highlights.some((h) => h.id === c.ref)),
      h = a?.highlights.find((h) => h.id === c.ref)
    if (!a || !h) throw Error('录制快照缺少选手事件，请改为手动选择视频')
    const end = c.angle === 'opponent' && job.kind !== 'raw' ? Math.min(c.end, h.first) : c.end
    const len = (end - c.start) / a.rate
    time += mappedSeconds(len, len, c.speed, c.ramp)
    const next = separate
      ? sources[i].frames
      : i === p.edit.clips.length - 1
        ? sources[0].frames
        : Math.round(time * sources[0].fps)
    if (next <= (separate ? 0 : frame) || (!separate && next > sources[0].frames))
      throw Error('时间线和视频长度不匹配')
    cuts.push({
      source: separate ? i : 0,
      start: separate ? 0 : frame,
      end: next,
      round: h.round,
      score: h.score,
      kills: h.count,
      angle: job.kind === 'raw' ? 'pov' : c.angle,
    })
    frame = next
  }
  return cuts
}
// MediaInfo reports integer milliseconds, while the MP4 track counts whole frames.
// A sub-millisecond discrepancy may require dropping the last frame. Larger
// discrepancies indicate a different or damaged source and must not be hidden.
export function alignDraftCuts(sources: EditorSource[], cuts: Cut[], durations: number[]) {
  let adjusted = 0
  const aligned = cuts.map((c) => {
    const { fps } = sources[c.source]
    const limit = durations[c.source]
    const over = Math.round((c.end * 1e6) / fps) - limit
    if (!Number.isSafeInteger(limit) || over > 1000 || (over > 0 && c.end - c.start === 1))
      throw Error('剪映读取的素材时长异常，请核对第 ' + (c.source + 1) + ' 个视频')
    if (over <= 0) return c
    adjusted++
    return { ...c, end: c.end - 1 }
  })
  return { aligned, adjusted }
}

export function planForJianying(name: string, sources: EditorSource[], cuts: Cut[], files: string[]) {
  const { width, height, fps } = sources[0]
  const us = (n: number) => Math.round((n * 1000000) / fps)
  let frames = 0,
    cursor = 0
  const main = cuts.map((c) => {
    const start = cursor
    frames += c.end - c.start
    // Round cumulative boundaries, never accumulate per-clip rounding error.
    const len = Math.min(us(frames) - start, us(c.end) - us(c.start) + Number(c.start > 0))
    const sourceStart = Math.min(us(c.start), us(c.end) - len)
    cursor += len
    if (Math.abs(cursor - us(frames)) > 1 || sourceStart < 0 || len <= 0)
      throw Error('片段无法对齐剪映帧率，请调整切点')
    return {
      asset_id: 'v' + c.source,
      source_start_us: sourceStart,
      target_start_us: start,
      duration_us: len,
    }
  })
  return {
    schema_version: '1.0',
    name,
    width,
    height,
    fps,
    assets: files.map((path, i) => ({ id: 'v' + i, path })),
    main,
  }
}
