import { resolveHud } from '../../shared/hud'
import type { Settings } from '../../shared/types'
import { join, parse } from 'node:path'
import { mkdir, copyFile, readFile, writeFile, rm, mkdtemp } from 'node:fs/promises'
import { takeKeys } from './cache'
import { expectsTravel, useServerPlayback } from './playback'
import { existsSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { ensureSteam, gameRunning } from '../game'
import { estimate } from '../../shared/production'
import { freeBytes } from '../archive'
import { capture } from './record'
import { nvenc, verify, verifyTake, compose, review, hash } from './media'
import { checkAngles, planCamera } from './camera'
import { presets, type RecordingJob, type EditProject, type DemoAsset, type Analysis } from '../../shared/studio'
export interface Asset extends DemoAsset {
  source: string
  index: string
}
export async function render(
  job: RecordingJob,
  p: EditProject,
  assets: Asset[],
  settings: Settings,
  root: string,
  tools: string,
  scripts: string,
  dest: string,
  song: string | undefined,
  signal: AbortSignal,
  notify: (s: string) => void,
) {
  const preset = presets[job.preset]
  const [width, height, fps] = preset
  const raw = job.kind === 'raw',
    separate = raw || job.kind === 'angles'
  const ff = join(tools, 'ff'),
    cache = join(root, 'takes')
  const output = join(dest, 'Studio-' + job.id)
  const modes = new Map<string, boolean>()
  const selected = new Set(p.edit.clips.map((c) => c.ref))
  for (const asset of assets) {
    if (asset.highlights.some((h) => selected.has(h.id))) modes.set(asset.id, await useServerPlayback(asset))
  }
  const items = p.edit.clips.map((clip, i) => {
    const asset = assets.find((a) => a.highlights.some((h) => h.id === clip.ref))!
    const h = asset.highlights.find((h) => h.id === clip.ref)!
    const speed = separate ? 1 : clip.speed
    const rate = speed < 1 ? Math.max(fps, 120) : fps
    const ref = raw ? { ...clip, angle: 'pov' as const, keys: [] } : clip
    const keys = takeKeys(job, p, asset, h, ref, rate, modes.get(asset.id))
    const folder = join(cache, keys.find((x) => existsSync(join(cache, x, 'done'))) || keys[0])
    return {
      asset,
      clip: ref,
      h,
      speed,
      ramp: !separate && clip.ramp,
      rate,
      folder,
      i,
      video: join(folder, 'clip.mp4'),
      audio: join(folder, 'audio.wav'),
      duration: ((ref.angle === 'opponent' ? Math.min(clip.end, h.first) : clip.end) - clip.start) / asset.rate,
      start: 0,
    }
  })
  if (!items.length) throw Error('请先选择高光')
  await mkdir(cache, { recursive: true })
  await mkdir(output, { recursive: true })
  // Earlier builds may have exported the same prefix repeatedly. Match by shot number, not file count.
  const resume = new Map<number, string>()
  const ready = new Set<string>()
  const label = (t: (typeof items)[number]) => '第 ' + (t.i + 1) + ' 段 · ' + t.asset.map + ' R' + t.h.round
  const validateTake = (t: (typeof items)[number], video = t.video, audio = t.audio) =>
    verifyTake(ff, video, audio, t.rate, width, height, t.duration, signal)
  notify('检查已有视频和录制缓存')
  for (let offset = 0; offset < items.length; offset += 3) {
    signal.throwIfAborted()
    await Promise.all(
      items.slice(offset, offset + 3).map(async (t) => {
        if (separate && (!modes.get(t.asset.id) || job.captureVersion === 2)) {
          const old = job.files.find(
            (f) =>
              f.endsWith('-' + (t.i + 1) + '-R' + t.h.round + '.mp4') &&
              existsSync(f) &&
              (!job.wav || existsSync(f + '.wav')),
          )
          if (old)
            try {
              await verify(ff, old, fps, width, height, t.duration, signal)
              resume.set(t.i, old)
              return
            } catch {
              signal.throwIfAborted()
            }
        }
        if (!existsSync(join(t.folder, 'done'))) return
        try {
          await validateTake(t)
          ready.add(t.folder)
        } catch (e) {
          signal.throwIfAborted()
          notify(label(t) + ' · 缓存需重录 · ' + String(e))
        }
      }),
    )
  }
  const pending = items.filter((t) => !resume.has(t.i) && !ready.has(t.folder))
  const bytes = pending.reduce((acc, t) => acc + t.duration * 18000000, 0)
  const written = items.reduce((acc, t) => acc + (resume.has(t.i) ? 0 : (t.duration / t.speed) * 18000000), 0)
  const extra = estimate(
    { ...p, edit: { ...p.edit, clips: pending.map((t) => t.clip) } },
    assets,
    job.preset,
    job.kind,
    job.wav,
  )
  const scratch = Math.max(bytes * 2, extra.cache)
  const same = parse(output).root.toLowerCase() === parse(cache).root.toLowerCase()
  if (
    (await freeBytes(output)) < written + (same ? scratch : 0) + 1024 ** 3 ||
    (await freeBytes(cache)) < scratch + 1024 ** 3
  )
    throw Error('录制或输出磁盘空间不足')
  const gpu = await nvenc(ff, signal)
  let fallbacks = 0
  job.progress = 0.7 * (1 - pending.length / items.length)
  for (const t of items)
    if (ready.has(t.folder) && !resume.has(t.i) && (await readFile(join(t.folder, 'done'), 'utf8')) === 'true')
      fallbacks++
  for (const asset of new Set(pending.map((t) => t.asset))) {
    if ((await hash(asset.source)) !== asset.id) throw Error('源录像已更改，请重新导入')
    const analysis: Analysis = JSON.parse(await readFile(asset.index, 'utf8'))
    for (const rate of new Set(pending.filter((t) => t.asset === asset).map((t) => t.rate))) {
      const group = [
        ...new Map(pending.filter((t) => t.asset === asset && t.rate === rate).map((t) => [t.folder, t])).values(),
      ]
      if (!group.length) continue
      signal.throwIfAborted()
      if (await gameRunning()) throw Error('请先退出已有的 CS2 实例再重试')
      const clips = group.map((t) => planCamera(analysis, t.h, t.clip))
      await checkAngles(
        join(scripts, 'MapCheck.exe'),
        settings.gamePath,
        analysis,
        clips,
        group.map((t) => t.clip),
        signal,
      )
      const lateral = clips.flatMap((shot, i) =>
        shot.fallback && ['side', 'orbit'].includes(group[i].clip.angle) ? [i] : [],
      )
      if (lateral.length) {
        const inputs = lateral.map((i) => group[i].clip)
        const mirrors = lateral.map((i) => planCamera(analysis, group[i].h, group[i].clip, true))
        await checkAngles(join(scripts, 'MapCheck.exe'), settings.gamePath, analysis, mirrors, inputs, signal)
        mirrors.forEach((shot, k) => {
          if (!shot.fallback) clips[lateral[k]] = shot
        })
      }
      const blocked = clips.flatMap((shot, i) =>
        shot.fallback && !['pov', 'custom', 'opponent'].includes(group[i].clip.angle) ? [i] : [],
      )
      if (blocked.length) {
        const alternatives = blocked.map((i) => ({
          ...group[i].clip,
          angle: group[i].clip.angle === 'follow' ? ('push' as const) : ('follow' as const),
        }))
        const shots = alternatives.map((clip, k) => planCamera(analysis, group[blocked[k]].h, clip))
        await checkAngles(join(scripts, 'MapCheck.exe'), settings.gamePath, analysis, shots, alternatives, signal)
        shots.forEach((shot, k) => {
          if (!shot.fallback) clips[blocked[k]] = shot
        })
      }
      fallbacks += clips.filter((c) => c.fallback).length
      await ensureSteam(settings.steamPath)
      if (await gameRunning()) throw Error('检测到其他 CS2 实例')
      const work = await mkdtemp(join(cache, 'record-'))
      const ended = new Set<number>()
      const failures: string[] = []
      try {
        notify('载入 ' + asset.map + ' · ' + rate + ' fps' + (modes.get(asset.id) ? ' · 完美录像兼容模式' : ''))
        await capture(
          {
            source: asset.source,
            serverPlayback: modes.get(asset.id),
            game: settings.gamePath,
            home: join(root, 'movie'),
            hlae: join(tools, 'hlae'),
            output: work,
            script: join(scripts, 'session.js'),
            width,
            height,
            rate: asset.rate,
            fps: rate,

            gpu,
            clips: clips.map((shot, i) => ({
              ...shot,
              checkTravel:
                shot.keys.length === 0 &&
                expectsTravel(analysis.tracks[shot.id] ?? [], shot.start, shot.end, asset.rate),
              manual: group[i].clip.angle === 'custom',
              display: resolveHud(p.edit, group[i].clip, shot.keys.length > 0, analysis.players[shot.id]?.hasCrosshair),
            })),
          },
          (m) => {
            if (m.type === 'record') notify('正在录制 ' + asset.map + ' · R' + group[m.i].h.round)
            if (m.type === 'end') {
              ended.add(m.i)
              job.progress += 0.7 / items.length
              notify('已完成 ' + ended.size + ' / ' + group.length)
            }
          },
          signal,
        )
      } finally {
        try {
          for (const n of ended) {
            const take = join(work, 'shot' + n, 'take0000'),
              t = group[n]
            try {
              const video = join(take, 'video.mp4'),
                audio = join(take, 'audio.wav')
              for (let attempt = 0; ; attempt++) {
                try {
                  await validateTake(t, video, audio)
                  break
                } catch (e) {
                  if (attempt >= 2 || signal.aborted) throw e
                  await delay(650)
                }
              }
              await mkdir(t.folder, { recursive: true })
              await rm(join(t.folder, 'done'), { force: true })
              await copyFile(join(take, 'video.mp4'), t.video)
              await copyFile(join(take, 'audio.wav'), t.audio)
              await writeFile(join(t.folder, 'done'), JSON.stringify(clips[n].fallback))
            } catch (e) {
              failures.push(label(t) + ' · ' + String(e))
            }
          }
        } finally {
          await rm(work, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
        }
      }
      for (let n = 0; n < 45 && (await gameRunning()); n++) await delay(1000)
      signal.throwIfAborted()
      if (failures.length) throw Error(failures[0] + '。重试只采集未通过校验的镜头。')
      if (ended.size !== group.length) throw Error('回放结束时有未完成的镜头，请重试')
    }
  }
  signal.throwIfAborted()
  notify('合成画面与声音')
  const suffix = job.files.length ? String(Date.now()) : '0'
  if (separate) {
    for (const t of items) {
      if (resume.has(t.i)) continue
      notify('正在导出 ' + label(t))
      const file = join(output, (raw ? 'POV-' : 'CAM-') + suffix + '-' + (t.i + 1) + '-R' + t.h.round + '.mp4')
      try {
        await compose(
          ff,
          [t],
          file,
          { gpu, params: preset, uncut: true, edit: { ...p.edit, grade: false, game: 1 } },
          signal,
        )
      } catch (e) {
        throw Error(label(t) + ' · ' + String(e))
      }
      job.files.push(file)
      if (job.wav) {
        const wav = file + '.wav'
        await copyFile(t.audio, wav)
        job.files.push(wav)
      }
      job.progress = 0.7 + (0.3 * (t.i + 1)) / items.length
      notify('已输出 ' + (t.i + 1) + ' / ' + items.length)
    }
  } else {
    const file = join(output, job.kind + '-' + suffix + '.mp4')
    await compose(
      ff,
      items,
      file,
      {
        gpu,
        params: preset,
        music: song,
        edit: p.edit,
        title: p.edit.title !== false ? items[0].asset.players[items[0].h.player]?.name : undefined,
      },
      signal,
    )
    job.files.push(file)
    const issues = await review(ff, file)
    if (issues.length) notify('请复查 ' + issues.length + ' 处黑帧或静止画面')
  }
  job.progress = 1
  return (
    (fallbacks ? '有 ' + fallbacks + ' 个机位回退主视角 · ' : '') +
    (job.message.includes('复查') ? job.message : '音视频校验通过')
  )
}
