import { z } from 'zod'
import { codex } from './codex'
import {
  angles,
  makeClip,
  mappedSeconds,
  type AIProfile,
  type EditProject,
  type Highlight,
  type Edit,
  type DemoAsset,
} from '../../shared/studio'

export const profileSchema = z.object({
  id: z.string().max(50),
  name: z.string().trim().min(1).max(60),
  protocol: z.enum(['codex', 'responses', 'chat']),
  url: z.string().max(400),
  model: z.string().max(128),
  timeout: z.number().int().min(10).max(600),
  max: z.number().int().min(128).max(16000),
  vision: z.boolean(),
  contextLimit: z.number().int().min(1000).max(2000000).optional(),
  effort: z.enum(['', 'low', 'medium', 'high']).optional(),
  priceIn: z.number().nonnegative().optional(),
  priceOut: z.number().nonnegative().optional(),
  budget: z.number().nonnegative().optional(),
})
const level = z.number().min(0).max(2)
const key = z.object({
  tick: z.number().int().nonnegative(),
  x: z.number().min(-32000).max(32000),
  y: z.number().min(-32000).max(32000),
  z: z.number().min(-32000).max(32000),
  rX: z.number().min(-180).max(180),
  rY: z.number().min(-360).max(360),
  rZ: z.number().min(-180).max(180),
  fov: z.number().min(20).max(130),
})
const clipSchema = z.object({
  hud: z.boolean().optional(),
  ref: z.string(),
  start: z.number().int(),
  end: z.number().int(),
  ramp: z.boolean().optional(),
  speed: z.number().min(0.5).max(2),
  angle: z.enum(angles),
  keys: z.array(key).max(200),
})
export function validate(value: unknown, hs: Highlight[]): Edit {
  const edit = z
    .object({
      clips: z.array(clipSchema).max(60),
      offset: z.number().min(0).max(1800),
      music: level,
      game: level,
      grade: z.boolean(),
      title: z.boolean().optional(),
      hud: z.enum(['auto', 'show', 'hide']).optional(),
      crosshair: z.enum(['player', 'green']).optional(),
    })
    .parse(value)
  for (const c of edit.clips) {
    const h = hs.find((h) => h.id === c.ref)
    if (
      !h ||
      c.start < h.min ||
      c.end > h.max ||
      c.end - c.start < 16 ||
      (c.angle === 'custom' && c.keys.length < 2) ||
      c.keys.some((k, i) => k.tick < c.start || k.tick > c.end || (i && k.tick <= c.keys[i - 1].tick))
    )
      throw Error('片段或关键帧超出回合范围、顺序错误或过短')
  }
  return edit
}
export function endpoint(p: AIProfile) {
  const url = new URL(p.url)
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)))
  )
    throw Error('请填写 HTTPS 服务根地址或本机回环地址')
  return url.href.replace(/\/+$/, '')
}
export const decision = z.object({
  reason: z.string().max(800),
  game: level,
  music: level,
  grade: z.boolean(),
  cuts: z
    .array(
      z.object({
        i: z.number().int().nonnegative(),
        start: z.number(),
        end: z.number(),
        speed: z.number().min(0.5).max(2),
        angle: z.enum(angles),
      }),
    )
    .min(1)
    .max(60),
})
const schema = z.toJSONSchema(decision)
export function sanitize(text: string, names: string[]) {
  let s = text.replace(/\d{16,20}/g, '[ID]').replace(/[a-z]:[\\/][^\n]+|\\\\[^\n]+|sk-[\w-]+/gi, '[已隐藏]')
  for (const n of names.filter(Boolean).sort((a, b) => b.length - a.length))
    s = s.replace(new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '选手')
  return s.slice(0, 1600)
}
export function context(p: EditProject, assets: DemoAsset[], pool: Highlight[], request: string) {
  const players = [
    ...new Set(
      assets
        .filter((a) => p.assets.includes(a.id))
        .flatMap((a) => a.highlights)
        .sort((a, b) => b.score - a.score || a.first - b.first)
        .map((h) => h.player),
    ),
  ]
  const list = pool.map((h, i) => {
    const a = assets.find((a) => a.id === h.asset)!
    return {
      i,
      player: players.indexOf(h.player),
      round: h.round,
      source: p.assets.indexOf(h.asset),
      score: h.score,
      tags: h.label,
      weapon: h.weapon,
      hits: h.hits?.map((t) => (t - h.min) / a.rate),
      originTick: h.min,
      rate: a.rate,
      first: (h.first - h.min) / a.rate,
      last: (h.last - h.min) / a.rate,
      start: (h.start - h.min) / a.rate,
      end: (h.end - h.min) / a.rate,
      max: (h.max - h.min) / a.rate,
    }
  })
  let position = 0
  const current = p.edit.clips.map((c, slot) => {
    const i = pool.findIndex((h) => h.id === c.ref)
    const h = pool[i]
    if (!h) return null
    const rate = assets.find((a) => a.id === h.asset)!.rate
    const at = position
    position += mappedSeconds((c.end - c.start) / rate, (c.end - c.start) / rate, c.speed, c.ramp)
    return {
      slot,
      at,
      until: position,
      i,
      start: (c.start - h.min) / rate,
      end: (c.end - h.min) / rate,
      angle: c.angle,
      speed: c.speed,
    }
  })
  return JSON.stringify({
    request: sanitize(
      request,
      assets.flatMap((a) => Object.values(a.players).map((x) => x.name)),
    ),
    target: p.target,
    energy: p.audio?.peaks,
    musicSeconds: p.audio?.duration,
    musicStart: p.edit.offset,
    beats: p.audio?.beats
      .filter((t) => t >= p.edit.offset)
      .slice(0, 250)
      .map((t) => t - p.edit.offset),
    current,
    list,
  })
}
export async function remote(
  p: AIProfile,
  secret: string,
  prompt: string,
  images: string[],
  signal: AbortSignal,
) {
  const responses = p.protocol === 'responses'
  const content = responses
    ? [
        { type: 'input_text', text: prompt },
        ...images.map((image_url) => ({ type: 'input_image', image_url })),
      ]
    : images.length
      ? [{ type: 'text', text: prompt }, ...images.map((url) => ({ type: 'image_url', image_url: { url } }))]
      : prompt
  const body = responses
    ? {
        model: p.model,
        input: [{ role: 'user', content }],
        store: false,
        max_output_tokens: p.max,
        text: { format: { type: 'json_schema', name: 'timeline', strict: true, schema } },
        ...(p.effort ? { reasoning: { effort: p.effort } } : {}),
      }
    : { model: p.model, messages: [{ role: 'user', content }], max_tokens: p.max }
  const res = await fetch(endpoint(p) + (responses ? '/responses' : '/chat/completions'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(secret ? { Authorization: 'Bearer ' + secret } : {}) },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(p.timeout * 1000)]),
  })
  if (!res.ok) throw Error('模型接口返回 HTTP ' + res.status)
  const json: any = await res.json()
  return responses
    ? json.output?.flatMap((x: any) => x.content || []).find((x: any) => x.type === 'output_text')?.text
    : json.choices?.[0]?.message?.content
}
export async function direct(
  p: AIProfile,
  secret: string,
  ctx: string,
  images: string[],
  signal: AbortSignal,
) {
  const prompt =
    '你是 CS2 个人高光影片剪辑师。根据本地比赛事件编排完整时间线，返回严格 JSON，无 Markdown。仅用候选编号 i。start 和 end 为相对该回合开始的秒数，不能超过 max，保留操作过程，默认使用 pov。current 中 at 和 until 是成片时间，不是素材时间。选择动作时检查 hits，禁止重复相同片段或从击杀中途开始。首杀前保留约 1.4 秒架枪，末杀后留 0.8 秒确认；相隔超过 6 秒的零散击杀分段，残局保留博弈。以一段短促的强操作开场，逐渐升级，把最强连杀落在音乐能量峰或结尾，优先对齐击杀与 beats。电影机位只能作为约 1.5 秒的入场铺垫或刚展示过的击杀的短回放，须在交火前切回 pov。主视角原速完整展示，避免重复慢放。素材不足自然结束。修改时保留其余片段。不要编造 custom。速度 0.5-2，game 和 music 为音量。reason 用中文说明改动。' +
    JSON.stringify(schema) +
    '\n' +
    ctx
  if (images.length && !p.vision) throw Error('未启用该模型的视觉能力')
  if (p.contextLimit && Buffer.byteLength(prompt) + p.max + images.length * 1200 > p.contextLimit)
    throw Error('超出保守估算的上下文限制，请减少候选数量或调整上限')
  const raw =
    p.protocol === 'codex'
      ? await codex({ model: p.model, images, prompt, schema, effort: p.effort }, signal)
      : await remote(p, secret, prompt, images, signal)
  if (typeof raw !== 'string' || raw.length > 80000) throw Error('没有收到有效分镜')
  let data
  try {
    data = decision.parse(JSON.parse(raw))
  } catch {
    throw Error('模型返回的分镜格式不合法，原时间线未变')
  }
  return data
}
export function convert(
  result: z.infer<typeof decision>,
  pool: Highlight[],
  assets: DemoAsset[],
  previous: Edit,
) {
  const clips = result.cuts.map((c) => {
    const h = pool[c.i]
    if (!h) throw Error('未知镜头编号')
    const rate = assets.find((a) => a.id === h.asset)!.rate
    return {
      ...makeClip(h),
      hud: previous.clips.find(
        (x) =>
          x.ref === h.id &&
          x.start === h.min + Math.round(c.start * rate) &&
          x.end === h.min + Math.round(c.end * rate),
      )?.hud,
      start: h.min + Math.round(c.start * rate),
      end: h.min + Math.round(c.end * rate),
      angle: c.angle,
      speed: c.speed,
      keys: c.angle === 'custom' ? previous.clips.find((x) => x.ref === h.id)?.keys || [] : [],
    }
  })
  return validate({ ...previous, ...result, clips }, pool)
}

// A scoped request can only refer to material in the selected slots.
export function directorScope(p: EditProject, assets: DemoAsset[], ranked: Highlight[], range?: number[]) {
  const all = p.edit.clips
  const [from, to] = range ?? [0, all.length - 1]
  if (
    range &&
    (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to >= all.length)
  )
    throw Error('请重新选择要修改的镜头范围')
  const active = all.slice(from, to + 1)
  const refs = new Set(active.map((c) => c.ref))
  const used = assets.flatMap((a) => a.highlights).filter((h) => refs.has(h.id))
  const pool = range ? used : [...used, ...ranked.filter((h) => !refs.has(h.id))].slice(0, 150)
  const seconds = (clips: Edit['clips']) =>
    clips.reduce((sum, c) => {
      const d = (c.end - c.start) / assets.find((a) => a.highlights.some((h) => h.id === c.ref))!.rate
      return sum + mappedSeconds(d, d, c.speed, c.ramp)
    }, 0)
  const view = range
    ? {
        ...p,
        edit: { ...p.edit, clips: active, offset: p.edit.offset + seconds(all.slice(0, from)) },
        target: seconds(active),
      }
    : p
  return {
    view,
    pool,
    apply: (result: z.infer<typeof decision>) => {
      const plan = convert(result, pool, assets, view.edit)
      const clips: Edit['clips'] = []
      for (const c of plan.clips) {
        const h = pool.find((x) => x.id === c.ref)!
        const rate = assets.find((a) => a.id === h.asset)!.rate
        if (
          clips.some((x) => x.ref === c.ref && x.start === c.start && x.end === c.end && x.angle === c.angle)
        )
          continue
        const hits = h.hits?.length ? h.hits : [h.first]
        const visible = hits.filter((t) => t >= c.start && t < c.end)
        const replay =
          visible.length &&
          clips.some(
            (x) => x.angle === 'pov' && x.ref === c.ref && visible.every((t) => x.start <= t && x.end > t),
          )
        if (c.angle !== 'pov' && c.angle !== 'custom') {
          const lead = hits.find((t) => t >= c.start)
          if (!replay && visible.length) {
            const cut = visible[0] - Math.round(0.95 * rate)
            if (cut - c.start >= rate && clips.length + plan.clips.length < 60)
              clips.push({ ...c, start: Math.max(c.start, cut - Math.round(rate * 1.8)), end: cut, speed: 1 })
            c.start = clips.at(-1)?.end === cut ? cut : c.start
            c.angle = 'pov'
            c.speed = 1
          } else if (replay) {
            c.start = Math.max(c.start, visible.at(-1)! - Math.round(rate * 1.1))
            c.end = Math.min(c.end, visible.at(-1)! + Math.round(rate * 0.85))
          } else if (lead != null && lead - c.start > rate * 2.5)
            c.start = Math.max(c.start, c.end - Math.round(rate * 1.8))
        }
        if (c.angle === 'pov' && visible.length) {
          const prev = clips.at(-1)
          if (prev?.ref !== c.ref || prev.end !== c.start)
            c.start = Math.max(h.min, Math.min(c.start, visible[0] - Math.round(0.7 * rate)))
          c.end = Math.min(h.max, Math.max(c.end, visible.at(-1)! + Math.round(0.55 * rate)))
        }
        const match = active.find(
          (x) =>
            x.ref === c.ref &&
            x.start === c.start &&
            x.end === c.end &&
            x.angle === c.angle &&
            x.speed === c.speed,
        )
        clips.push(match ?? (c.speed !== 1 ? { ...c, ramp: true } : c))
      }
      const next = range
        ? { ...p.edit, clips: [...all.slice(0, from), ...clips, ...all.slice(to + 1)] }
        : { ...plan, clips }
      return validate(
        next,
        assets.flatMap((a) => a.highlights),
      )
    },
  }
}
