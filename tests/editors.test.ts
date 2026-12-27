import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DemoAsset, EditProject, RecordingJob } from '../src/shared/studio'

vi.mock('../src/main/ai/codex', () => ({ codex: vi.fn() }))

import { codex } from '../src/main/ai/codex'
import {
  directCuts,
  editorNameError,
  nextDraftName,
  findDraft,
  usedSources,
  type EditorSource,
} from '../src/main/studio/editors'
import { draftName, draftNameError } from '../src/shared/editor-name'
import {
  alignDraftCuts,
  applyDecision,
  planForJianying,
  segments,
  type Cut,
} from '../src/main/studio/editor-plan'

const sources: EditorSource[] = [
  { path: 'D:\\clips\\one.mp4', width: 2560, height: 1440, fps: 60, frames: 300 },
  { path: 'D:\\clips\\two.mp4', width: 2560, height: 1440, fps: 60, frames: 120 },
]
const asset = {
  id: 'asset',
  rate: 64,
  highlights: [
    { id: 'h1', start: 64, end: 200, first: 150, count: 2, round: 4, score: 80 },
    { id: 'h2', start: 200, end: 320, first: 250, count: 1, round: 5, score: 70 },
  ],
} as unknown as DemoAsset
const edit: EditProject = {
  id: 'project',
  name: '集锦',
  assets: ['asset'],
  players: [],
  edit: {
    clips: [
      { ref: 'h1', start: 64, end: 200, speed: 1, keys: [] } as any,
      { ref: 'h2', start: 200, end: 320, speed: 1, keys: [] } as any,
    ] as any,
    game: 1,
    music: 0.3,
    offset: 0,
    grade: true,
  },
  past: [],
  future: [],
  notes: [],
  images: false,
  target: 60,
  revision: 1,
}

beforeEach(() => {
  vi.mocked(codex).mockReset()
})

describe('editor plans', () => {
  it('applies Codex trim and reorder decisions within source bounds', () => {
    const original: Cut[] = [
      { source: 0, start: 10, end: 100, round: 2, kills: 2, angle: 'pov' },
      { source: 1, start: 0, end: 120, round: 3, kills: 1, angle: 'side' },
    ]
    expect(
      applyDecision(original, {
        cuts: [
          { index: 1, trimIn: 0, trimOut: 10 },
          { index: 0, trimIn: 4, trimOut: 0 },
        ],
      }),
    ).toEqual([
      { source: 1, start: 0, end: 110, round: 3, kills: 1, angle: 'side' },
      { source: 0, start: 14, end: 100, round: 2, kills: 2, angle: 'pov' },
    ])
    expect(() => applyDecision(original, { cuts: [{ index: 0, trimIn: 90, trimOut: 20 }] })).toThrow()
    expect(() => applyDecision(original, { cuts: [{ index: 99, trimIn: 0, trimOut: 0 }] })).toThrow()
  })

  it('maps a recorded film-job timeline into non-overlapping source ranges', () => {
    const job = {
      id: 'job',
      kind: 'film',
      files: ['D:\\out\\film-0.mp4'],
      status: '完成',
    } as unknown as RecordingJob
    const cuts = segments(sources.slice(0, 1), job, edit, [asset])
    expect(cuts.length).toBe(2)
    expect(cuts[0].start).toBe(0)
    expect(cuts[0].end).toBeGreaterThan(0)
    expect(cuts[1].start).toBe(cuts[0].end)
    expect(cuts[1].end).toBe(300)
    expect(cuts[1].round).toBe(5)
  })

  it('maps separate raw recordings one-to-one and rejects mismatched counts', () => {
    const job = { id: 'job', kind: 'raw', files: [], status: '完成' } as unknown as RecordingJob
    const cuts = segments(sources, job, edit, [asset])
    expect(cuts).toEqual([
      expect.objectContaining({ source: 0, start: 0, end: 300, round: 4 }),
      expect.objectContaining({ source: 1, start: 0, end: 120, round: 5 }),
    ])
    const one = { ...edit, edit: { ...edit.edit, clips: edit.edit.clips.slice(0, 1) } }
    expect(() => segments(sources, job, one, [asset])).toThrow()
  })

  it('builds a Jianying main track on the output frame grid', () => {
    const cuts: Cut[] = [
      { source: 0, start: 0, end: 180, round: 1, kills: 1, angle: 'pov' },
      { source: 0, start: 240, end: 300, round: 2, kills: 2, angle: 'side' },
    ]
    const plan = planForJianying('draft', sources.slice(0, 1), cuts, ['id/1.mp4'])
    expect(plan.width).toBe(2560)
    expect(plan.fps).toBe(60)
    expect(plan.assets).toEqual([{ id: 'v0', path: 'id/1.mp4' }])
    expect(plan.main.map((part) => part.duration_us)).toEqual([3_000_000, 1_000_000])
    expect(plan.main.map((part) => part.target_start_us)).toEqual([0, 3_000_000])
    expect(plan.main.map((part) => part.source_start_us)).toEqual([0, 4_000_000])
  })

  it('drops unused sources and remaps source indexes', () => {
    const output = usedSources(sources, [
      { source: 1, start: 0, end: 60 },
      { source: 1, start: 10, end: 80 },
    ])
    expect(output.sources).toEqual([sources[1]])
    expect(output.cuts.map((cut) => cut.source)).toEqual([0, 0])
    expect(() => usedSources(sources, [{ source: 0, start: 0, end: 999 }])).toThrow()
  })

  it('rejects unsafe or ambiguous project names and recognizes the draft list shape', () => {
    expect(editorNameError('CSDH-MCP-Test')).toBeUndefined()
    expect(editorNameError('')).toBeTruthy()
    expect(editorNameError('..')).toBeTruthy()
    expect(editorNameError('bad/name')).toBeTruthy()
    expect(
      findDraft({ projects: [{ project_id: '1', draft_name: 'CSDH-MCP-Test' }] }, 'CSDH-MCP-Test'),
    ).toEqual({
      project_id: '1',
      draft_name: 'CSDH-MCP-Test',
    })
    expect(
      findDraft({ projects: [{ project_id: '1', draft_name: 'other' }] }, 'CSDH-MCP-Test'),
    ).toBeUndefined()
  })

  it('sends only clip metadata to Codex and validates its result', async () => {
    vi.mocked(codex).mockResolvedValueOnce(JSON.stringify({ cuts: [{ index: 0, trimIn: 10, trimOut: 20 }] }))
    const cuts = await directCuts(
      [{ source: 0, start: 0, end: 300, round: 4, kills: 3, angle: 'pov' }],
      60,
      '保留残局',
    )
    expect(cuts).toEqual([{ source: 0, start: 10, end: 280, round: 4, kills: 3, angle: 'pov' }])
    const input = vi.mocked(codex).mock.calls[0]?.[0]
    if (!input) throw Error('Codex was not called')
    const prompt = input.prompt
    expect(prompt).toContain('保留残局')
    expect(prompt).toContain('"frames":300')
    expect(prompt).not.toMatch(/D:\\\\|\.mp4|[A-Za-z]:[\\/]/)
    vi.mocked(codex).mockResolvedValueOnce('not json')
    await expect(directCuts(cuts, 60, '')).rejects.toThrow('JSON')
  })
})

describe('local Jianying draft contract', () => {
  it('cleans both automatic and user-provided names before invoking Codex', () => {
    expect(draftName('我的集锦')).toBe('我的集锦 - 剪映')
    expect(draftName('示例 · 个人高光')).toBe('示例 个人高光 - 剪映')
    expect(draftName('示例', '系列 · 剪映')).toBe('系列 剪映')
    for (const unsafe of ['...', 'CON', 'aux.mp4', 'LPT9', '🌟', 'a/b:3', '中'.repeat(80)]) {
      const clean = draftName('', unsafe)
      expect(draftNameError(clean)).toBeUndefined()
      const duplicate = nextDraftName('', unsafe, (n) => n === clean)
      expect(duplicate).not.toBe(clean)
      expect(draftNameError(duplicate)).toBeUndefined()
    }
    expect(draftNameError('我的集锦 · 剪映')).toBeTruthy()
  })

  it('only trims a terminal overshoot from MediaInfo millisecond rounding', () => {
    const src = [{ ...sources[0], frames: 6395 }]
    const cuts = [
      { source: 0, start: 0, end: 5855 },
      { source: 0, start: 5855, end: 6395 },
    ]
    const { aligned, adjusted } = alignDraftCuts(src, cuts, [106583000])
    expect(adjusted).toBe(1)
    expect(aligned.map((c) => c.end)).toEqual([5855, 6394])
    expect(alignDraftCuts(src, cuts, [106584000]).adjusted).toBe(0)
    expect(() => alignDraftCuts(src, cuts, [105000000])).toThrow()
    expect(() => alignDraftCuts(src, [{ source: 0, start: 6394, end: 6395 }], [106583000])).toThrow()
    const plan = planForJianying('draft', src, aligned, ['id/1.mp4'])
    expect(plan.main[1].duration_us + plan.main[1].source_start_us).toBeLessThanOrEqual(106583000)
  })

  it('keeps reordered clips frame-aligned without gaps', () => {
    const cuts = Array.from({ length: 80 }, (_, i) => ({ source: 0, start: i, end: i + 2 }))
    const plan = planForJianying('draft', sources.slice(0, 1), cuts, ['1.mp4'])
    let next = 0
    plan.main.forEach((item, i) => {
      expect(item.target_start_us).toBe(next)
      next += item.duration_us
      expect(Math.abs(next - Math.round(((i + 1) * 2e6) / 60))).toBeLessThanOrEqual(1)
    })
  })
})
